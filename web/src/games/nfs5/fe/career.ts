/**
 * Кар'єра «Еволюція» NFS5 — стан і правила (екрани — fe/index.ts). Дані — події `nfs5.trn` (formats/trn.ts) і
 * машини `nfs5.car` (ціни, роки). Правил оригіналу в даних немає (вони в `Porsche.exe`, не розбирались), тож
 * усе нижче, що не з файлів, — **гіпотеза порту**, позначена в коментарях.
 *
 * - Три ери (`festrings` 521…523): головні події ери — за зростанням номера (`id`), відкриваються по черзі; коли всі
 *   пройдені (місце 1…3), відкривається бонусна подія ери (одна машина, призів 0 — перемога дає машину) і наступна
 *   ера. Клубні події (524…526) — відкриті, щойно відкрита їхня ера, проходяться скільки завгодно.
 * - Рік кар'єри — таблиця оригіналу (`0x5b8670`): кожна головна подія, пройдена вперше, переводить рік на наступний
 *   (1950, 1956, … 2000; 17 років — 17 головних подій). Від року залежить, що продає салон (машини років [рік − 5, рік],
 *   не гоночні — *гіпотеза*).
 * - Гроші й залік — реверс (`0x503960`, `0x503660`, `0x4edf00`, re/notes/nfs5/fe.md): старт 11 000 $ (`0x501340`), внесок —
 *   перед першим заїздом; за заїзд — приз за місце й бонус гравцеві (1–3 місце: B, B/2, B/4); очки — 9 − місце;
 *   після останнього заїзду — приз турніру за місцем у заліку (за очками, за рівних — більша сума призів і бонусів,
 *   далі менший час; події «на час» — за сумарним часом). Головна подія пройдена з місцем 1…3 (інакше результати
 *   стираються), клубна — щоразу, коли зіграно всі заїзди. Продаж — 70 % від ціни купівлі (*гіпотеза*).
 *
 * Збереження — у слоті вибраного гравця (`nfs5.players.v1`, fe/profiles.ts; раніше — `nfs5.career.v1`). Результат заїзду їзда пише в `nfs5.result.v1`
 * (RaceResult); меню при старті читає його, зараховує до активної події й стирає.
 */
import { currentProfile, updateProfile } from './profiles';
import type { CarRecord } from '../formats/carDb';
import type { TrnEvent, TrnRace } from '../formats/trn';
import type { PartRecord } from '../formats/prt';
import { addRaceWear, stockParts, type Wear } from './repair';
import { installedParts, valueParts } from './upgrades';
import { careerCar, saleEndOf, updateMarket, usedValue, usedZones, type CarParts, type UsedCar } from './usedCars';

export const RESULT_KEY = 'nfs5.result.v1';

export const START_CASH = 11000;
export const ERAS = [521, 522, 523] as const;
export const CLUBS = [524, 525, 526] as const;
/** Очки за місця 1…8 у заїзді: 9 − місце (реверс `0x503960`). */
export const POINTS = [8, 7, 6, 5, 4, 3, 2, 1];
/** Частка бонусу заїзду гравцеві за місця 1…3 (константи `0x5b23f0`, `0x5b2468`). */
export const BONUS_SHARE = [1, 0.5, 0.25];
/** Роки кар'єри (`0x5b8670`): рік переходить на наступний за першого проходження кожної головної події. */
export const CAREER_YEARS = [1950, 1956, 1960, 1965, 1969, 1970, 1973, 1975, 1978, 1982, 1988, 1989, 1993, 1996, 1997, 1999, 2000];
/** Пробіг машини за заїзд кар'єри (`0x4edf00`: +3000). */
export const RACE_MILEAGE = 3000;
/** Частка ціни купівлі при продажу (*гіпотеза*). */
export const SELL_RATE = 0.7;

export interface OwnedCar {
  carId: number;
  /** Колір кузова — номер у палітрі `nfs5.car` з 0 (fe/paint.ts; до 2026-12-12 — секція `.clr`). */
  color: number;
  /** Ціна купівлі ($; 0 — виграна). */
  paid: number;
  /** Пошкодження груп вузлів 0…100 (fe/repair.ts); немає — машина ціла. */
  wear?: Wear;
  /**
   * 10 зон пошкодження вигляду 0…99 (`car+0x6a8`) — для моделі в гаражі (`NFS5.3DCAR` з `damage=1`). Переходять з
   * вживаної при купівлі; ремонт кузова («зовнішній вигляд») чи всього — обнуляє. Немає — ціла.
   */
  zones?: number[];
  /** Пробіг (оригінал: +3000 за заїзд кар'єри, `+0x698`); немає — 0. */
  miles?: number;
  /** Перемоги машини (`+0x69c`); немає — 0. */
  wins?: number;
  /** Встановлені деталі (номери `nfs5.prt`, fe/upgrades.ts); немає — заводський набір. */
  parts?: number[];
  /** Збережений набір налаштувань («зберегти» / «завантажити» в налаштуваннях). */
  savedTuning?: import('./tuning').Tuning;
  /** Налаштування гаража (fe/tuning.ts); немає — заводські. */
  tuning?: import('./tuning').Tuning;
  /**
   * Фарбування (paintshop.lay): номери в палітрі `nfs5.car` — смуга 1 (`s1`), смуга 2 (`s2`), салон (`interior`);
   * `pkg` — пакет смуг 0…7 (`packages.ini`, 0 — без смуг). Немає — як у секції `.clr` кольору `color`.
   */
  s1?: number;
  s2?: number;
  interior?: number;
  pkg?: number;
  /**
   * Власні кольори (0xRRGGBB, редактор «custom...»; в оригіналі машина зберігає ARGB) — перемагають номери палітри
   * для кузова, смуг і салону.
   */
  custom?: { body?: number; s1?: number; s2?: number; int?: number };
  /** Гоночний номер 0…99 (`CHANGEDECAL`, `.RACENUMBER`); немає — без номера. */
  decal?: number;
}

/** Подія в процесі: номер запису `nfs5.trn`, наступний заїзд, залік 8 учасників (0 — гравець). */
export interface ActiveEvent {
  event: number;
  race: number;
  /** Сума очок (9 − місце) за зіграні заїзди. */
  points: number[];
  /** Сума часу, с (у подіях «на час» — залік). */
  times?: number[];
  /** Сума призів і бонусів (другий ключ заліку за очками). */
  money?: number[];
  /** Машина гравця в цій події (номер у гаражі). */
  car: number;
  /** Місця гравця в зіграних заїздах. */
  places: number[];
}

export interface CareerState {
  version: 1;
  player: string;
  cash: number;
  /** Відкрита ера 0…2. */
  era: number;
  garage: OwnedCar[];
  /** Вибрана машина (номер у гаражі; -1 — гараж порожній). */
  current: number;
  /** Скільки разів подію пройдено (місце 1…3): номер запису → кількість. */
  completed: Record<number, number>;
  active: ActiveEvent | null;
  /** Останнє повідомлення (підсумок заїзду чи турніру) — показується один раз. */
  news: string[];
  /** Заїзд, запущений з меню: після повернення з їзди чекаємо `nfs5.result.v1` не старіший за `ts`. */
  pending: { event: number; race: number; ts: number } | null;
  /** Вибрана в списку подія (номер запису `nfs5.trn`). */
  selected: number;
  /** Ринок вживаних машин (fe/usedCars.ts); оновлюється після кожного заїзду. */
  market?: UsedCar[];
  /**
   * Склад деталей гравця (`PartsMarket` оригіналу, вектор `DAT_0069a0ec`): номери `nfs5.prt`, повтори можливі. Купівля
   * кладе сюди, «встановити» бере звідси, «зняти» й замінена деталь — сюди; машині показуються сумісні (модель).
   */
  parts?: number[];
  /**
   * Щойно закрита ера 0…2 (усі її події пройдено цим заїздом) — меню один раз показує `endofera` (ролик
   * `er<N+2>pc-av.mad`) і стирає поле. Як в оригіналі (0x503ad0 → 0x4d3420): лише після заїзду, що закрив еру.
   */
  eraEnd?: number | null;
}

/**
 * Результат заїзду, який пише їзда (`nfs5.result.v1`). Обов'язкові `place` і `finished`; `order` — порядок фінішу
 * учасників (0 — гравець, 1…N — суперники в порядку старту); без нього місця суперників розставляє меню.
 */
export interface RaceResult {
  /** Час запису, мс (Date.now()). */
  ts: number;
  track: string;
  reverse: boolean;
  /** Чи доїхав гравець до фінішу (false — вийшов з заїзду). */
  finished: boolean;
  /** Місце гравця 1…8. */
  place: number;
  /** Час гравця, с. */
  time?: number;
  order?: number[];
  /** Час кожного учасника, с (індекс як в `order`: 0 — гравець); хто не доїхав — оцінка за середньою швидкістю. */
  times?: number[];
  /** Випробування Factory Driver: штрафні секунди, провал, номер запису `nfs5.fac`. */
  penalties?: number;
  failed?: boolean;
  mission?: number;
  /** Пошкодження гравця наприкінці заїзду (лише з увімкненими пошкодженнями): 10 зон 0…100 (`car+0x4e4`). */
  damageZones?: number[];
  /** Пошкодження вузлів 0…100 тими самими формулами, що й у фізиці (physics/damage.ts); окремих вузлів немає — пропущено. */
  damageNodes?: Partial<Record<'engine' | 'brakes' | 'transmission' | 'suspension' | 'shocks' | 'bodywork' | 'swaybars' | 'tires', number>>;
}

export function newCareer(player = 'гравець'): CareerState {
  return {
    version: 1, player, cash: START_CASH, era: 0, garage: [], current: -1, completed: {}, active: null, news: [],
    pending: null, selected: 0,
  };
}

/** Кар'єра вибраного гравця (fe/profiles.ts; кожен гравець — свій слот). */
export function loadCareer(): CareerState | null {
  const s = currentProfile()?.career;
  return s && s.version === 1 ? { ...newCareer(s.player), ...s } : null;
}

export function saveCareer(s: CareerState): void {
  updateProfile((p) => {
    s.player = p.name;
    p.career = s;
  });
}

export function takeResult(): RaceResult | null {
  try {
    const r = JSON.parse(localStorage.getItem(RESULT_KEY) ?? 'null') as RaceResult | null;
    localStorage.removeItem(RESULT_KEY);
    return r;
  } catch {
    return null;
  }
}

/** Бонусна подія ери (`nfs5.trn` 0xE4 = 2: 550 A, 935 «Moby Dick», GT1). */
export const isBonus = (e: TrnEvent) => e.bonusEvent;

/** Головні події ери за порядком проходження. */
export function eraEvents(all: TrnEvent[], era: number): TrnEvent[] {
  return all.filter((e) => e.era === ERAS[era] && !isBonus(e)).sort((a, b) => a.id - b.id);
}

export function bonusEvent(all: TrnEvent[], era: number): TrnEvent | null {
  return all.find((e) => e.era === ERAS[era] && isBonus(e)) ?? null;
}

export const done = (s: CareerState, e: TrnEvent) => (s.completed[e.index] ?? 0) > 0;

/** Чи відкрита подія для гравця. */
export function isOpen(s: CareerState, all: TrnEvent[], e: TrnEvent): boolean {
  const club = CLUBS.indexOf(e.era as (typeof CLUBS)[number]);
  if (club >= 0) return club <= s.era;
  const era = ERAS.indexOf(e.era as (typeof ERAS)[number]);
  if (era < 0 || era > s.era) return false;
  const main = eraEvents(all, era);
  if (isBonus(e)) return main.every((m) => done(s, m));
  const k = main.indexOf(e);
  return main.slice(0, k).every((m) => done(s, m));
}

/**
 * Поточна подія після зарахування (`0x503ad0`): перша в поточній ері головна (не бонусна, +0xE4 ≠ 2), ще не пройдена.
 * Усе пройдено — null (меню бере першу відкриту непройдену).
 */
export function nextEvent(s: CareerState, all: TrnEvent[]): TrnEvent | null {
  return eraEvents(all, s.era).find((e) => !done(s, e)) ?? null;
}

/** Події, які видно в списку: відкриті ери (головні, бонус, клубні). */
export function visibleEvents(s: CareerState, all: TrnEvent[]): TrnEvent[] {
  const out: TrnEvent[] = [];
  for (let era = 0; era <= s.era; era++) {
    out.push(...eraEvents(all, era));
    const b = bonusEvent(all, era);
    if (b) out.push(b);
  }
  for (let era = 0; era <= s.era; era++) out.push(...all.filter((e) => e.era === CLUBS[era]).sort((a, b) => a.id - b.id));
  return out;
}

/**
 * Рік кар'єри (`0x5db764`): крок таблиці `CAREER_YEARS` за перше проходження кожної не клубної події (`0x503ad0`) —
 * головної й бонусної (550 A, Moby Dick, GT1: в оригіналі бонусна теж зсуває рік на крок). `cars` — для сумісності.
 */
export function careerYear(s: CareerState, all: TrnEvent[], cars?: CarRecord[]): number {
  void cars;
  const n = all.filter((e) => !e.club && ERAS.includes(e.era as (typeof ERAS)[number]) && done(s, e)).length;
  return CAREER_YEARS[Math.min(n, CAREER_YEARS.length - 1)];
}

/**
 * Машини салону (`DealerCar.Car` = список `DAT_00691a00`, `0x4f3e40`): записи гравця (+0x1F4 = 0), не гоночні й не
 * Factory Driver (група ≠ 2, 3), рік моделі ≤ рік кар'єри ≤ останній рік продажу (+0x202). Тож 550 A Spyder
 * продається 1970–1978, «Moby Dick» — 1989–1993, GT1 — у 2000, як в оригіналі. Плюс бонусні 959 і 928 GTS
 * (`EXTRA_CARS`, відступ на прохання користувача).
 */
export function dealerCars(s: CareerState, all: TrnEvent[], cars: CarRecord[]): CarRecord[] {
  const y = careerYear(s, all, cars);
  return cars.filter((c) => careerCar(c) && c.year <= y && y <= saleEndOf(c));
}

export function buyCar(s: CareerState, c: CarRecord, color: number, interior = 0): boolean {
  if (s.cash < c.price) return false;
  s.cash -= c.price;
  s.garage.push({ carId: c.id, color, paid: c.price, ...(interior > 0 ? { interior } : {}) });
  s.current = s.garage.length - 1;
  return true;
}

/**
 * Ціна продажу — поточна вартість машини, як в оригіналі (`0x4f8e50`, та сама формула, що й ціна вживаної на
 * ринку): ціна × коеф[рік кар'єри] + поправки за пробіг, знос і перемоги. Тож вживана, куплена побитою й
 * відремонтована, продається дорожче (знос −26 % → −1 %), а старі моделі з роками дорожчають. Оригінал продає через
 * ринок (пропозиція — вартість ±3 % після заїзду, `0x4f91c0`); порт продає одразу за вартістю (відступ).
 */
export const sellValue = (o: OwnedCar, car: CarRecord | undefined, year: number, parts?: CarParts) =>
  car ? usedValue(car, o.wear, year, o.miles ?? 0, o.wins ?? 0, parts) : 0;

/** Купити вживану машину `k` з ринку: знос переходить у гараж як є. */
export function buyUsed(s: CareerState, k: number): boolean {
  const u = s.market?.[k];
  if (!u || s.cash < u.asking) return false;
  s.cash -= u.asking;
  // Машина переходить як є (0x4f72d0): знос, пробіг, перемоги.
  s.garage.push({
    carId: u.carId, color: u.color, paid: u.asking, ...(u.wear ? { wear: u.wear } : {}),
    ...(usedZones(u).some((z) => z > 0) ? { zones: [...usedZones(u)] } : {}),
    ...(u.parts?.length ? { parts: [...u.parts] } : {}),
    ...(u.mileage ? { miles: u.mileage } : {}), ...(u.wins ? { wins: u.wins } : {}),
  });
  s.market!.splice(k, 1);
  s.current = s.garage.length - 1;
  return true;
}

/** Продати машину `k` за ціною `value` (`sellValue`). */
export function sellCar(s: CareerState, k: number, value: number): boolean {
  const o = s.garage[k];
  if (!o || s.active?.car === k) return false;
  s.cash += value;
  s.garage.splice(k, 1);
  if (s.active && s.active.car > k) s.active.car--;
  s.current = s.garage.length ? Math.min(Math.max(0, s.current > k ? s.current - 1 : s.current), s.garage.length - 1) : -1;
  return true;
}

/** Чому подію не можна почати вибраною машиною (null — можна). */
export function cannotEnter(s: CareerState, all: TrnEvent[], e: TrnEvent): 'locked' | 'nocar' | 'car' | 'cash' | null {
  if (!isOpen(s, all, e)) return 'locked';
  const o = s.garage[s.current];
  if (!o) return 'nocar';
  if (!e.cars.includes(o.carId)) return 'car';
  if (!(s.active?.event === e.index) && s.cash < e.entryFee) return 'cash';
  return null;
}

/** Почати подію (сплатити внесок) або продовжити активну. Повертає наступний заїзд. */
export function enter(s: CareerState, e: TrnEvent): TrnRace {
  if (s.active?.event !== e.index) {
    s.cash -= e.entryFee;
    const n = e.opponents + 1;
    s.active = { event: e.index, race: 0, points: Array(n).fill(0), times: Array(n).fill(0), money: Array(n).fill(0), car: s.current, places: [] };
  }
  return e.races[s.active.race];
}

export function forfeit(s: CareerState): void {
  s.active = null;
}

/**
 * Після повернення з їзди: якщо з меню було запущено заїзд кар'єри — зарахувати результат (`nfs5.result.v1`) або,
 * якщо його немає чи він старий, повідомити, що заїзд не завершено. Повертає true, коли був заїзд кар'єри.
 */
/**
 * Оновити ринок вживаних (`updateMarket`: частина машин продається, з'являються нові, ціни — на поточний рік). Оригінал —
 * лише після заїзду кар'єри (`0x4edd00`); порт ще й на кожному вході в «Еволюцію» (`fe/index.ts` `openCareer`) —
 * **відступ на прохання користувача** («якщо перезайти в режим еволюції, то список вживаних машин оновлювався»).
 * Куплені машини вже в гаражі, продаж гравця миттєвий і на ринок не йде — їх оновлення не зачіпає.
 */
export function renewMarket(s: CareerState, all: TrnEvent[], cars: CarRecord[], parts?: PartRecord[], rand: () => number = Math.random): void {
  const stock = parts ? stockParts(all) : undefined;
  s.market = updateMarket(s.market ?? [], cars, careerYear(s, all, cars), rand,
    parts ? (c, ids) => valueParts(c, ids, parts, stock) : undefined);
}

export function settlePending(s: CareerState, all: TrnEvent[], cars: CarRecord[], trackName: (file: string) => string, parts?: PartRecord[]): boolean {
  const p = s.pending;
  if (!p) return false;
  s.pending = null;
  const r = takeResult();
  if (r && r.ts >= p.ts && s.active?.event === p.event && s.active.race === p.race) applyResult(s, all, r, cars, trackName, parts);
  else s.news.push('Заїзд не завершено — результат не зараховано');
  return true;
}

/** Детермінований розклад суперників по місцях, коли їзда не передала `order`. */
function fillOrder(n: number, place: number, seed: number): number[] {
  const rivals = Array.from({ length: n - 1 }, (_, i) => i + 1);
  let x = seed >>> 0 || 1;
  for (let i = rivals.length - 1; i > 0; i--) {
    x = (x * 1103515245 + 12345) >>> 0;
    const j = x % (i + 1);
    [rivals[i], rivals[j]] = [rivals[j], rivals[i]];
  }
  rivals.splice(place - 1, 0, 0);
  return rivals;
}

/**
 * Зарахувати результат заїзду до активної події: приз заїзду, очки; після останнього заїзду — підсумкове місце,
 * приз турніру, «пройдено» (місце 1…3), бонусна машина, наступна ера. Повідомлення — у `s.news`.
 */
export function applyResult(s: CareerState, all: TrnEvent[], r: RaceResult, cars: CarRecord[], trackName: (file: string) => string, parts?: PartRecord[]): void {
  const a = s.active;
  if (!a) return;
  const e = all[a.event];
  const race = e.races[a.race];
  if (!race) return;
  // Знос: пошкодження заїзду додаються до машини й лишаються до ремонту (і після незавершеного заїзду).
  const own = s.garage[a.car];
  const rec = own && cars.find((c) => c.id === own.carId);
  if (own && rec && parts && (r.damageZones || r.damageNodes)) {
    own.wear = addRaceWear(own.wear, installedParts(rec, own.parts, parts, stockParts(all)), r.damageZones, r.damageNodes);
  }
  // Ринок вживаних машин оновлюється після кожного заїзду кар'єри (реверс: обробник після заїзду).
  renewMarket(s, all, cars, parts);
  const n = a.points.length;
  if (!r.finished) {
    s.news.push(`${trackName(r.track)}: заїзд не завершено — спробуйте ще раз`);
    return;
  }
  const place = Math.max(1, Math.min(n, Math.round(r.place)));
  const order = r.order && r.order.length === n ? r.order : fillOrder(n, place, r.ts);
  const times = raceTimes(order, r);
  a.times ??= Array(n).fill(0);
  a.money ??= Array(n).fill(0);
  // Кожному учаснику (0x503960): очки 9 − місце, час, приз за місце; гравцеві ще бонус за 1…3 місце.
  order.forEach((who, k) => {
    a.points[who] += POINTS[k] ?? 0;
    a.times![who] += times[who] ?? 0;
    a.money![who] += race.prizes[k] ?? 0;
  });
  const prize = race.prizes[place - 1] ?? 0;
  const bonus = Math.trunc(race.bonus * (BONUS_SHARE[place - 1] ?? 0));
  a.money[0] += bonus;
  s.cash += prize + bonus;
  if (own) {
    own.miles = (own.miles ?? 0) + RACE_MILEAGE;
    // Оригінал додає перемогу за кожного переможця заїзду (і суперника — схоже на помилку); порт — лише за перемогу гравця.
    if (place === 1) own.wins = (own.wins ?? 0) + 1;
  }
  a.places.push(place);
  a.race++;
  const got = [prize && `приз ${money(prize)}`, bonus && `бонус ${money(bonus)}`].filter(Boolean).join(', ');
  s.news.push(`${trackName(r.track)}: ${place}-е місце${got ? `, ${got}` : ''}`);
  if (a.race < e.races.length) return;

  const rank = standing(e, a, 0);
  const total = e.prizes[rank - 1] ?? 0;
  s.cash += total;
  s.active = null;
  s.news.push(`Підсумок: ${rank}-е місце${total ? `, приз ${money(total)}` : ''}`);
  const eraBefore = s.era;
  const eraWasDone = eraEvents(all, eraBefore).every((m) => done(s, m));
  // Клубна подія зараховується щоразу (0x503ad0), головна — з місцем 1…3; інакше результати стираються.
  if (e.club || rank <= 3) {
    s.completed[e.index] = (s.completed[e.index] ?? 0) + 1;
    if (isBonus(e) && rank === 1) {
      const c = cars.find((x) => x.id === e.cars[0]);
      if (c && !s.garage.some((o) => o.carId === c.id)) {
        s.garage.push({ carId: c.id, color: 0, paid: 0 });
        s.news.push(`Виграно машину: ${c.name}`);
      }
    }
  }
  if (!eraWasDone && eraEvents(all, eraBefore).every((m) => done(s, m))) s.eraEnd = eraBefore;
  if (s.era < ERAS.length - 1 && eraEvents(all, s.era).every((m) => done(s, m))) s.era++;
  if (s.era !== eraBefore) s.news.push('Відкрито нову еру!');
}

/**
 * Час кожного учасника заїзду (індекс — номер учасника, 0 — гравець). Без `r.times` (старі результати) — *гіпотеза*:
 * гравець — свій час, решта — +1 % за кожне місце від гравця.
 */
function raceTimes(order: number[], r: RaceResult): number[] {
  const out: number[] = [];
  const base = r.time ?? 0;
  const at = order.indexOf(0);
  order.forEach((who, k) => {
    const t = r.times?.[who];
    out[who] = t !== undefined && Number.isFinite(t) ? t : base * (1 + 0.01 * (k - at));
  });
  return out;
}

/**
 * Місце учасника `who` у заліку події (`0x503660` + сортування `0x502880`): за очками — очки спадом, далі сума призів
 * і бонусів спадом, далі час зростанням; «на час» — час зростанням, далі сума спадом. За повної рівності — нижчий номер
 * учасника вище (бульбашка оригіналу стабільна).
 */
export function standing(e: TrnEvent, a: ActiveEvent, who: number): number {
  const n = a.points.length;
  const t = a.times ?? Array(n).fill(0);
  const m = a.money ?? Array(n).fill(0);
  const idx = Array.from({ length: n }, (_, i) => i);
  idx.sort((x, y) =>
    e.byTime
      ? t[x] - t[y] || m[y] - m[x] || x - y
      : a.points[y] - a.points[x] || m[y] - m[x] || t[x] - t[y] || x - y,
  );
  return idx.indexOf(who) + 1;
}

export function money(v: number): string {
  return `$${Math.round(v).toLocaleString('en-US')}`;
}
