/**
 * Кар'єра «Еволюція» NFS5 — стан і правила (екрани — fe/index.ts). Дані — події `nfs5.trn` (formats/trn.ts) і
 * машини `nfs5.car` (ціни, роки). Правил оригіналу в даних немає (вони в `Porsche.exe`, не розбирались), тож
 * усе нижче, що не з файлів, — **гіпотеза порту**, позначена в коментарях.
 *
 * - Три ери (`festrings` 521…523): головні події ери — за зростанням номера (`id`), відкриваються по черзі; коли всі
 *   пройдені (місце 1…3), відкривається бонусна подія ери (одна машина, призів 0 — перемога дає машину) і наступна
 *   ера. Клубні події (524…526) — відкриті, щойно відкрита їхня ера, проходяться скільки завгодно.
 * - Рік кар'єри — рік найстаршої дозволеної машини першої непройденої головної події ери (*гіпотеза*): від нього
 *   залежить, що продає салон (машини років [рік − 5, рік], не гоночні).
 * - Гроші: старт 11 000 $ (реверс 0x501340, шаблон `XXDefXX.sav`: рівно на '50 356 1100), внесок — перед першим заїздом,
 *   приз заїзду — за місце, приз турніру — за підсумкове місце за очками (10, 8, 6, 5, 4, 3, 2, 1 — *гіпотеза*).
 *   Продаж — 70 % від ціни купівлі (*гіпотеза*; знос і ремонт поки не враховуються).
 *
 * Збереження — у слоті вибраного гравця (`nfs5.players.v1`, fe/profiles.ts; раніше — `nfs5.career.v1`). Результат заїзду їзда пише в `nfs5.result.v1`
 * (RaceResult); меню при старті читає його, зараховує до активної події й стирає.
 */
import { currentProfile, updateProfile } from './profiles';
import type { CarRecord } from '../formats/carDb';
import type { TrnEvent, TrnRace } from '../formats/trn';
import type { PartRecord } from '../formats/prt';
import { addRaceWear, stockParts, valueFactor, type Wear } from './repair';
import { installedParts } from './upgrades';
import { updateMarket, type UsedCar } from './usedCars';

export const RESULT_KEY = 'nfs5.result.v1';

export const START_CASH = 11000;
export const ERAS = [521, 522, 523] as const;
export const CLUBS = [524, 525, 526] as const;
/** Очки за місця 1…8 у заїзді (*гіпотеза*). */
export const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
/** Частка ціни купівлі при продажу (*гіпотеза*). */
export const SELL_RATE = 0.7;
/** Скільки років салон продає машину як нову (*гіпотеза*). */
export const NEW_CAR_YEARS = 5;

export interface OwnedCar {
  carId: number;
  /** Колір кузова — номер у палітрі `nfs5.car` з 0 (fe/paint.ts; до 2026-12-12 — секція `.clr`). */
  color: number;
  /** Ціна купівлі ($; 0 — виграна). */
  paid: number;
  /** Пошкодження груп вузлів 0…100 (fe/repair.ts); немає — машина ціла. */
  wear?: Wear;
  /** Встановлені деталі (номери `nfs5.prt`, fe/upgrades.ts); немає — заводський набір. */
  parts?: number[];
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

/** Подія в процесі: номер запису `nfs5.trn`, наступний заїзд, очки 8 учасників (0 — гравець). */
export interface ActiveEvent {
  event: number;
  race: number;
  points: number[];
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

/** Бонусна подія ери: одна машина, без призів (550 A, 935 «Moby Dick», GT1). */
export const isBonus = (e: TrnEvent) => e.cars.length === 1 && e.prizes.every((p) => p === 0);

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

/** Рік кар'єри (*гіпотеза*): рік найстаршої машини першої непройденої головної події відкритої ери. */
export function careerYear(s: CareerState, all: TrnEvent[], cars: CarRecord[]): number {
  const year = (e: TrnEvent) => Math.min(...e.cars.map((id) => cars.find((c) => c.id === id)?.year ?? 9999));
  const main = eraEvents(all, s.era);
  const next = main.find((e) => !done(s, e)) ?? main[main.length - 1];
  return next ? year(next) : 1950;
}

/** Машини салону: серійні (не гоночні) машини років [рік − NEW_CAR_YEARS, рік]. */
export function dealerCars(s: CareerState, all: TrnEvent[], cars: CarRecord[]): CarRecord[] {
  const y = careerYear(s, all, cars);
  return cars.filter((c) => c.group < 2 && c.price > 0 && c.year <= y && c.year >= y - NEW_CAR_YEARS);
}

export function buyCar(s: CareerState, c: CarRecord, color: number): boolean {
  if (s.cash < c.price) return false;
  s.cash -= c.price;
  s.garage.push({ carId: c.id, color, paid: c.price });
  s.current = s.garage.length - 1;
  return true;
}

/** Ціна продажу: частка ціни купівлі, зменшена за пошкодженням (як вартість машини в оригіналі). */
export const sellValue = (o: OwnedCar) => Math.round(o.paid * SELL_RATE * valueFactor(o.wear));

/** Купити вживану машину `k` з ринку: знос переходить у гараж як є. */
export function buyUsed(s: CareerState, k: number): boolean {
  const u = s.market?.[k];
  if (!u || s.cash < u.asking) return false;
  s.cash -= u.asking;
  s.garage.push({ carId: u.carId, color: u.color, paid: u.asking, ...(u.wear ? { wear: u.wear } : {}) });
  s.market!.splice(k, 1);
  s.current = s.garage.length - 1;
  return true;
}

export function sellCar(s: CareerState, k: number): boolean {
  const o = s.garage[k];
  if (!o || s.active?.car === k) return false;
  s.cash += sellValue(o);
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
    s.active = { event: e.index, race: 0, points: Array(e.opponents + 1).fill(0), car: s.current, places: [] };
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
  s.market = updateMarket(s.market ?? [], cars, careerYear(s, all, cars));
  const n = a.points.length;
  if (!r.finished) {
    s.news.push(`${trackName(r.track)}: заїзд не завершено — спробуйте ще раз`);
    return;
  }
  const place = Math.max(1, Math.min(n, Math.round(r.place)));
  const order = r.order && r.order.length === n ? r.order : fillOrder(n, place, r.ts);
  order.forEach((who, k) => (a.points[who] += POINTS[k] ?? 0));
  const prize = race.prizes[place - 1] ?? 0;
  s.cash += prize;
  a.places.push(place);
  a.race++;
  s.news.push(`${trackName(r.track)}: ${place}-е місце${prize ? `, приз ${money(prize)}` : ''}`);
  if (a.race < e.races.length) return;

  // Підсумок події: місце за очками (за рівних — гравець вище).
  const me = a.points[0];
  const rank = 1 + a.points.slice(1).filter((p) => p > me).length;
  const total = e.prizes[rank - 1] ?? 0;
  s.cash += total;
  s.active = null;
  s.news.push(`Підсумок: ${rank}-е місце${total ? `, приз ${money(total)}` : ''}`);
  const eraBefore = s.era;
  const eraWasDone = eraEvents(all, eraBefore).every((m) => done(s, m));
  if (rank <= 3) {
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

export function money(v: number): string {
  return `$${Math.round(v).toLocaleString('en-US')}`;
}
