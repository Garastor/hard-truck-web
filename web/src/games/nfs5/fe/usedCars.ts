/**
 * Ринок вживаних машин кар'єри (екран `usedcars.lay`). Правила — з реверсу Porsche.exe (`re/notes/nfs5/fe.md`,
 * «Вживані машини»), спрощено:
 * - ринок — постійний список (до 25 машин), оновлюється після кожного заїзду кар'єри; на старті кар'єри порожній;
 * - продані (`0x4f7e90`): X = 100 − загальне пошкодження + перемоги/5 + поправка пробігу за віком +
 *   100·(V − A)/V (V — нова вартість, A — ціна з минулого оновлення: подорожчалі зникають частіше); X ≤ 99 — не
 *   продається, 100…104 — 80 %, 105…109 — 90 %, ≥ 110 — продано;
 * - нові (`0x4f80c0`): кожна модель гравця (+0x1F4 = 0 — без трафіку й міліції, група ∉ {2, 3}, з ціною), старша
 *   за рік кар'єри щонайменше на 2 роки, з'являється з імовірністю за віком (`AGE_CUT`: rand%60 ≥ поріг; 7–10 років
 *   — ніколи, 16+ — 92 %); список повний — іде найстаріший запис;
 * - стан: пробіг, знос кожної групи й перемоги — випадкові з чотирьох діапазонів (6 / 15 / 60 / 19 %);
 * - ціна — вартість машини за формулою оригіналу (`0x4f8e50`, покроково цілими): base = ціна × коефіцієнт року
 *   (`nfs5.car` 0x20C, з 1948) + base × (% пробігу + % зносу + перемоги) / 100, не менше 5 % base (деталі — не
 *   враховано, *спрощення*); купівля переносить знос у гараж як є.
 */
import { VALUE_YEAR0, VALUE_YEARS, type CarRecord } from '../formats/carDb';
import { GROUPS, overallDamage, type Wear } from './repair';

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
 * Вартість вживаної в рік `year`: base = ціна × коеф[рік]/100; + base·(% пробігу + % зносу + перемоги %); не менше
 * 5 % base. Перевищення пробігу на межі — «до» включно (*гіпотеза*).
 */
export function usedValue(car: CarRecord, wear: Wear | undefined, year: number, mileage = 0, wins = 0): number {
  const coef = car.valueByYear?.[Math.max(0, Math.min(VALUE_YEARS - 1, year - VALUE_YEAR0))] ?? 100;
  const base = Math.trunc((car.price * coef) / 100);
  const mPct = (MILEAGE_PCT.find(([max]) => mileage <= max) ?? MILEAGE_PCT[MILEAGE_PCT.length - 1])[1];
  const d = Math.trunc(overallDamage(wear));
  const dPct = (DAMAGE_PCT.find(([max]) => d <= max) ?? DAMAGE_PCT[DAMAGE_PCT.length - 1])[1];
  const v = base + Math.trunc((base * mPct) / 100) + Math.trunc((base * dPct) / 100) + Math.trunc((base * wins) / 100);
  const min = Math.trunc(base * 0.05);
  return v < min ? min : v;
}

export function makeUsed(car: CarRecord, year: number, rand: Rand = Math.random): UsedCar {
  const wear: Wear = {};
  for (const g of GROUPS) {
    const d = band(rand, WEAR);
    if (d > 0) wear[g] = d;
  }
  const w = Object.keys(wear).length ? wear : undefined;
  const mileage = band(rand, MILEAGE);
  const wins = band(rand, WINS);
  return { carId: car.id, color: 0, asking: usedValue(car, w, year, mileage, wins), mileage, wins, wear: w };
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
export function updateMarket(market: UsedCar[], cars: CarRecord[], year: number, rand: Rand = Math.random): UsedCar[] {
  const byId = new Map(cars.map((c) => [c.id, c]));
  const out = market.filter((u) => {
    const c = byId.get(u.carId);
    if (!c) return false;
    const v = usedValue(c, u.wear, year, u.mileage, u.wins);
    if (sold(u, rand, v, year - c.year)) return false;
    u.asking = v;
    return true;
  });
  for (const c of cars) {
    if ((c.kind ?? 0) !== 0 || c.group >= 2 || c.price <= 0 || c.year >= year - 1) continue;
    if (ri(rand, 60) < (AGE_CUT[year - c.year] ?? 5)) continue;
    if (out.length >= MARKET_MAX) out.shift();
    out.push(makeUsed(c, year, rand));
  }
  return out;
}

/**
 * 10 зон пошкодження вигляду (0…100) машини зі зносом `wear` для моделі в полі `NFS5.3DCAR` з `damage=1` (вживані,
 * гараж, фарбування; 0x4c0520 подає зони машини `+0x6a8` у рендер). В оригіналі ринок зберігає зони (у `.sav` — 0…99), а групи рахує з них; порт
 * зберігає лише групи, тож зони — навпаки, із зовнішнього кузова: COSMETIC (рядок «кузов» екрана; деталі типу 10
 * «Body» з масками зон — їх перебирає 0x4f0750). Група з зон (`addRaceWear`) = середнє зон × (1,5 − якість·0,005),
 * тож зона ≈ COSMETIC / 1,5 (якість деталі — 0) × (0,7…1,3) зі сталим розкидом за машиною (*гіпотеза*, до реверсу
 * генератора ринку `0x4f82c0`).
 */
export function wearZones(wear: Wear | undefined, carId: number): number[] {
  const base = (wear?.COSMETIC ?? 0) / 1.5;
  if (!(base > 0)) return [];
  // Розкид — лише за моделлю: куплена вживана в гаражі виглядає так само, як на ринку (пробіг потім росте).
  let s = (carId * 7919 + 17) >>> 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  return Array.from({ length: 10 }, () => Math.min(100, Math.round(base * (0.7 + rnd() * 0.6))));
}

/** Зони вживаної машини ринку (`wearZones`). */
export const usedZones = (u: UsedCar): number[] => wearZones(u.wear, u.carId);
