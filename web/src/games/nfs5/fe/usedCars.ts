/**
 * Ринок вживаних машин кар'єри (екран `usedcars.lay`). Правила — з реверсу Porsche.exe (`re/notes/nfs5/fe.md`,
 * «Вживані машини»), спрощено:
 * - ринок — постійний список (до 25 машин), оновлюється після кожного заїзду кар'єри; на старті кар'єри порожній;
 * - продані (`0x4f7e90`): X = 100 − загальне пошкодження + перемоги/5 + поправка пробігу за віком +
 *   100·(V − A)/V (V — нова вартість, A — ціна з минулого оновлення: подорожчалі зникають частіше); X ≤ 99 — не
 *   продається, 100…104 — 80 %, 105…109 — 90 %, ≥ 110 — продано;
 * - нові (`0x4f80c0`): кожна модель гравця (+0x1F4 = 0 — без трафіку й міліції, група ∉ {2, 3}, з ціною), старша
 *   за рік кар'єри щонайменше на 2 роки (плюс бонусні 959 і 928 GTS — `EXTRA_CARS`, відступ), з'являється з імовірністю за віком (`AGE_CUT`: rand%60 ≥ поріг; 7–10 років
 *   — ніколи, 16+ — 92 %); список повний — іде найстаріший запис;
 * - стан: пробіг, знос кожної групи й перемоги — випадкові з чотирьох діапазонів (6 / 15 / 60 / 19 %);
 * - ціна — вартість машини за формулою оригіналу (`0x4f8e50`, покроково цілими): base = ціна × коефіцієнт року
 *   (`nfs5.car` 0x20C, з 1948) + base × (% пробігу + % зносу + перемоги) / 100, не менше 5 % base (деталі — не
 *   враховано, *спрощення*); купівля переносить знос у гараж як є.
 */
import { VALUE_YEAR0, VALUE_YEARS, byEraClass, type CarRecord } from '../formats/carDb';
import type { PartRecord } from '../formats/prt';
import { GROUPS, GROUP_TYPES, overallDamage, partValue, type Wear } from './repair';

/** Деталі машини для вартості: встановлені (з тюнінгом) і заводський набір (обидва — `installedParts`). */
export interface CarParts {
  installed: readonly PartRecord[];
  stock: readonly PartRecord[];
}

export interface UsedCar {
  carId: number;
  /** Секція `.clr` (у порту — 0; в оригіналі випадкова з палітри моделі). */
  color: number;
  /** Ціна продавця ($), перераховується після кожного заїзду. */
  asking: number;
  /** Пробіг (одиниці оригіналу — *гіпотеза*: милі). */
  mileage: number;
  /** Перемоги машини. */
  wins: number;
  wear?: Wear;
  /** 10 зон пошкодження вигляду 0…99 (`+0x6a8`); немає — старий запис (зони — `usedZones`). */
  zones?: number[];
  /** Встановлені деталі (номери `nfs5.prt`, з тюнінгом — `.sav` оригіналу); немає — заводський набір. */
  parts?: number[];
}

/** Деталі машини за номерами (`ids`; немає — заводський набір) — `installedParts`. */
export type PartsOf = (c: CarRecord, ids?: number[]) => PartRecord[];

/** Деталі вживаної для вартості: встановлені (`u.parts`) і заводські. */
export function usedParts(u: UsedCar, c: CarRecord, partsOf?: PartsOf): CarParts | undefined {
  if (!partsOf) return undefined;
  const stock = partsOf(c);
  return stock.length || u.parts?.length ? { installed: u.parts?.length ? partsOf(c, u.parts) : stock, stock } : undefined;
}

/** Найбільше машин на ринку. */
export const MARKET_MAX = 25;
/** Знижка за пробіг (%): до 5, 10, 15, 20 тис. і більше (`0x4f8e50`). */
const MILEAGE_PCT: [number, number][] = [[5000, 0], [10000, -10], [15000, -15], [20000, -25], [Infinity, -30]];
/** Знижка за загальне пошкодження (trunc, %): до 5, 10, 15, 25 і більше (`0x5b7c48`; ціла машина — теж −1 %). */
const DAMAGE_PCT: [number, number][] = [[5, -1], [10, -6], [15, -11], [25, -16], [Infinity, -26]];
/**
 * Поправка X продажу за пробігом і віком (`0x4f7e90`): вік ≤ 10 / ≤ 20 / ≤ 30 / більше років — бонус за пробіг
 * до 500, до 2000, до 5000 і межа, від якої −1 (між — 0).
 */
const SALE_MILEAGE: { bonus: [number, number, number]; over: number }[] = [
  { bonus: [3, 2, 1], over: 5000 }, { bonus: [4, 3, 2], over: 10000 }, { bonus: [8, 6, 4], over: 15000 }, { bonus: [15, 10, 5], over: 20000 },
];
/** Поріг появи моделі за віком (роки від 0): rand%60 ≥ поріг — з'являється; старші — 5. */
const AGE_CUT = [5, 10, 15, 20, 25, 35, 50, 70, 80, 80, 70, 50, 40, 30, 20, 10];
/** Чотири діапазони [від, до) з імовірностями 6 / 15 / 60 / 19 %. */
const MILEAGE: [number, number][] = [[0, 1], [2000, 15000], [15000, 25000], [25000, 100000]];
const WEAR: [number, number][] = [[0, 1], [1, 20], [20, 40], [40, 100]];
const WINS: [number, number][] = [[0, 1], [1, 2], [3, 10], [11, 50]];

export type Rand = () => number;

/** Ціле 0…n−1. */
const ri = (rand: Rand, n: number) => Math.floor(rand() * n) % n;

function band(rand: Rand, bands: [number, number][]): number {
  const p = ri(rand, 100);
  const [lo, hi] = bands[p <= 5 ? 0 : p <= 20 ? 1 : p <= 80 ? 2 : 3];
  return lo + ri(rand, Math.max(1, hi - lo));
}

/**
 * Вартість машини в рік `year` (`0x4f8e50`): base = ціна × коеф[рік]/100; + base·(% пробігу + % зносу + перемоги %)
 * + Σ вартості встановлених деталей − Σ вартості заводських (цілих) (`0x518220`, `partValue`); не менше 5 % base.
 * Тож знос знижує ціну двічі: відсотком за загальний знос і вартістю кожної побитої деталі (2 % її ціни за відсоток —
 * стільки ж, скільки її ремонт). Тому побита вживана дешева, а ремонт повертає своє й знімає знижку за знос.
 * Перевищення пробігу на межі — «до» включно (*гіпотеза*). Без `parts` — без доданку деталей.
 */
export function usedValue(car: CarRecord, wear: Wear | undefined, year: number, mileage = 0, wins = 0, parts?: CarParts): number {
  const coef = car.valueByYear?.[Math.max(0, Math.min(VALUE_YEARS - 1, year - VALUE_YEAR0))] ?? 100;
  const base = Math.trunc((car.price * coef) / 100);
  const mPct = (MILEAGE_PCT.find(([max]) => mileage <= max) ?? MILEAGE_PCT[MILEAGE_PCT.length - 1])[1];
  const d = Math.trunc(overallDamage(wear));
  const dPct = (DAMAGE_PCT.find(([max]) => d <= max) ?? DAMAGE_PCT[DAMAGE_PCT.length - 1])[1];
  let pv = 0;
  if (parts) {
    for (const p of parts.installed) pv += partValue(p, wear, year);
    for (const p of parts.stock) pv -= partValue(p, undefined, year);
  }
  const v = pv + base + Math.trunc((base * mPct) / 100) + Math.trunc((base * dPct) / 100) + Math.trunc((base * wins) / 100);
  const min = Math.trunc(base * 0.05);
  return v < min ? min : v;
}

/**
 * Нова вживана (`0x4f82c0` → знос `0x4f8590`): 10 зон вигляду — кожна з діапазону зносу; деталь `Body` (тип 10) —
 * середнє зон (Σ·0,1), кожна інша деталь — свій випадковий знос. Група — середнє деталей своїх типів (`0x4ef580`;
 * тип без деталей — 0). `parts` — деталі машини (`installedParts`); без них — знос одразу по групах (старий порт).
 */
export function makeUsed(car: CarRecord, year: number, rand: Rand = Math.random, parts: PartRecord[] = []): UsedCar {
  const wear: Wear = {};
  const zones = Array.from({ length: 10 }, () => band(rand, WEAR));
  const body = zones.reduce((a, b) => a + b, 0) * 0.1;
  if (parts.length) {
    const pd = parts.map((p) => (p.type === 10 && p.name === 'Body' ? body : band(rand, WEAR)));
    for (const g of GROUPS) {
      const per = GROUP_TYPES[g].map((t) => {
        const ds = pd.filter((_, i) => parts[i].type === t);
        return ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : 0;
      });
      const d = Math.round((per.reduce((a, b) => a + b, 0) / per.length) * 10) / 10;
      if (d > 0) wear[g] = d;
    }
  } else {
    for (const g of GROUPS) {
      const d = band(rand, WEAR);
      if (d > 0) wear[g] = d;
    }
  }
  const w = Object.keys(wear).length ? wear : undefined;
  const mileage = band(rand, MILEAGE);
  const wins = band(rand, WINS);
  const cp = parts.length ? { installed: parts, stock: parts } : undefined;
  return { carId: car.id, color: 0, asking: usedValue(car, w, year, mileage, wins, cp), mileage, wins, wear: w, zones };
}

/** Поправка X продажу за пробігом (вік машини в роках). */
function saleMileage(mileage: number, age: number): number {
  const row = SALE_MILEAGE[age <= 10 ? 0 : age <= 20 ? 1 : age <= 30 ? 2 : 3];
  if (mileage <= 500) return row.bonus[0];
  if (mileage <= 2000) return row.bonus[1];
  if (mileage <= 5000) return row.bonus[2];
  return mileage > row.over ? -1 : 0;
}

/** Чи продано машину з ринку до наступного заїзду: V — нова вартість, A — ціна продавця, age — вік моделі. */
function sold(u: UsedCar, rand: Rand, value: number, age: number): boolean {
  const trend = value > 0 ? Math.trunc((100 * (value - u.asking)) / value) : 0;
  const x = 100 - Math.trunc(overallDamage(u.wear)) + Math.floor(u.wins / 5) + saleMileage(u.mileage, age) + trend;
  if (x <= 99) return false;
  if (x >= 110) return true;
  return ri(rand, 100) < (x >= 105 ? 90 : 80);
}

/** Оновити ринок після заїзду кар'єри в рік `year`. */
/**
 * Перерахувати ціни ринку на рік `year` (ASKING := вартість `0x4f8e50`, як крок (в) оновлення після заїзду). Порт
 * робить це й на вході на екран вживаних і перед купівлею: між заїздами рік не змінюється, тож для ринку порту ціна
 * та сама; виправляє ціни, імпортовані з `.sav` оригіналу чи збережені старішою формулою порту.
 */
export function repriceMarket(market: UsedCar[], cars: CarRecord[], year: number, partsOf?: PartsOf): void {
  const byId = new Map(cars.map((c) => [c.id, c]));
  for (const u of market) {
    const c = byId.get(u.carId);
    if (c) u.asking = usedValue(c, u.wear, year, u.mileage, u.wins, usedParts(u, c, partsOf));
  }
}

/**
 * Бонусні машини (група 2, `+0x204`: в оригіналі — лише швидка гонка й мережа) у салоні й на ринку вживаних кар'єри —
 * **відступ від оригіналу на прохання користувача**: змагань для них немає, лише купити й мати в гаражі. Значення —
 * останній рік продажу в салоні: 959 — з даних (`+0x202`: 1987–1988, у кар'єрі — 1988); 928 GTS у даних — лише 1992,
 * якого немає серед років кар'єри, тож реальні 1992–1995 (*гіпотеза*: роки випуску, не дані гри).
 */
export const EXTRA_CARS: Readonly<Record<string, number | null>> = { '959': null, '928 GTS': 1995 };
/** Машина продається в кар'єрі (салон, ринок): звичайна машина гравця чи бонусна з `EXTRA_CARS`. */
export const careerCar = (c: CarRecord) =>
  (c.kind ?? 0) === 0 && c.price > 0 && (c.group < 2 || (c.group === 2 && c.model in EXTRA_CARS));
/** Останній рік продажу в салоні (`+0x202`; для `EXTRA_CARS` — їхній). */
export const saleEndOf = (c: CarRecord) => (c.group === 2 ? EXTRA_CARS[c.model] ?? c.saleEnd : c.saleEnd);

export function updateMarket(
  market: UsedCar[], cars: CarRecord[], year: number, rand: Rand = Math.random, partsOf?: PartsOf,
): UsedCar[] {
  const byId = new Map(cars.map((c) => [c.id, c]));
  const out = market.filter((u) => {
    const c = byId.get(u.carId);
    if (!c) return false;
    const v = usedValue(c, u.wear, year, u.mileage, u.wins, usedParts(u, c, partsOf));
    if (sold(u, rand, v, year - c.year)) return false;
    u.asking = v;
    return true;
  });
  for (const c of cars) {
    if (!careerCar(c) || c.year >= year - 1) continue;
    if (ri(rand, 60) < (AGE_CUT[year - c.year] ?? 5)) continue;
    if (out.length >= MARKET_MAX) out.shift();
    out.push(makeUsed(c, year, rand, partsOf?.(c)));
  }
  return out;
}

/**
 * 10 зон пошкодження вигляду (0…100) вживаної машини для моделі в полі `NFS5.3DCAR` з `damage=1` (0x4c0520 подає
 * зони машини `+0x6a8` у рендер). В оригіналі ринок зберігає зони (у `.sav` — 0…99), а групи рахує з них; порт
 * зберігає лише групи, тож зони — навпаки, із зовнішнього кузова: COSMETIC (рядок «кузов» екрана; деталі типу 10
 * «Body» з масками зон — їх перебирає 0x4f0750). Група з зон (`addRaceWear`) = середнє зон × (1,5 − якість·0,005),
 * тож зона ≈ COSMETIC / 1,5 (якість деталі — 0) × (0,7…1,3) зі сталим розкидом за машиною (*гіпотеза*, до реверсу
 * генератора ринку `0x4f82c0`).
 */
export function usedZones(u: UsedCar): number[] {
  if (u.zones?.length) return u.zones;
  const base = (u.wear?.COSMETIC ?? 0) / 1.5;
  if (!(base > 0)) return [];
  let s = (u.carId * 7919 + u.mileage * 31 + u.wins) >>> 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  return Array.from({ length: 10 }, () => Math.min(100, Math.round(base * (0.7 + rnd() * 0.6))));
}

/**
 * Список «машина» екрана вживаних: ринок за ерою, класом і роком, як гараж і одиночна гра (`byEraClass`; ВІДСТУП на
 * прохання користувача — в оригіналі машини йдуть у порядку появи на ринку). `i` — номер у `market`; машин, яких
 * немає в `nfs5.car`, у списку немає.
 */
export function marketOrder(market: readonly UsedCar[], carById: (id: number) => CarRecord | undefined): { i: number; u: UsedCar; c: CarRecord }[] {
  return byEraClass(
    market.flatMap((u, i) => {
      const c = carById(u.carId);
      return c ? [{ i, u, c }] : [];
    }),
    (x) => x.c,
  );
}
