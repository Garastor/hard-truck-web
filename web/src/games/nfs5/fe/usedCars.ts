/**
 * Ринок вживаних машин кар'єри (екран `usedcars.lay`). Правила — з реверсу Porsche.exe (`re/notes/nfs5/fe.md`,
 * «Вживані машини»), спрощено:
 * - ринок — постійний список (до 25 машин), оновлюється після кожного заїзду кар'єри; на старті кар'єри порожній;
 * - продані: X = 100 − загальне пошкодження + перемоги/5; X ≤ 99 — не продається, 100…104 — 80 %, 105…109 — 90 %,
 *   ≥ 110 — продано;
 * - нові: кожна модель гравця (група < 2, з ціною), старша за рік кар'єри щонайменше на 2 роки, з'являється з
 *   імовірністю за віком (`AGE_CUT`: rand%60 ≥ поріг); список повний — іде найстаріший запис;
 * - стан: пробіг, знос кожної групи й перемоги — випадкові з чотирьох діапазонів (6 / 15 / 60 / 19 %);
 * - ціна — вартість машини за формулою оригіналу (`0x4f8e50`): ціна × коефіцієнт року (`nfs5.car` 0x20C) з
 *   поправками за пробіг, знос і перемоги, не менше 5 % (деталі — не враховано, *спрощення*); купівля переносить
 *   знос у гараж як є.
 */
import { VALUE_YEAR0, type CarRecord } from '../formats/carDb';
import { GROUPS, overallDamage, valueFactor, type Wear } from './repair';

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
  const coef = car.valueByYear?.[Math.max(0, Math.min(51, year - VALUE_YEAR0))] ?? 100;
  const base = (car.price * coef) / 100;
  const mPct = (MILEAGE_PCT.find(([max]) => mileage <= max) ?? MILEAGE_PCT[MILEAGE_PCT.length - 1])[1];
  const f = valueFactor(wear) + mPct / 100 + wins / 100;
  return Math.round(Math.max(base * 0.05, base * f));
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

/** Чи продано машину з ринку до наступного заїзду. */
function sold(u: UsedCar, rand: Rand): boolean {
  const x = 100 - Math.trunc(overallDamage(u.wear)) + Math.floor(u.wins / 5);
  if (x <= 99) return false;
  if (x >= 110) return true;
  return ri(rand, 100) < (x >= 105 ? 90 : 80);
}

/** Оновити ринок після заїзду кар'єри в рік `year`. */
export function updateMarket(market: UsedCar[], cars: CarRecord[], year: number, rand: Rand = Math.random): UsedCar[] {
  const byId = new Map(cars.map((c) => [c.id, c]));
  const out = market.filter((u) => byId.has(u.carId) && !sold(u, rand));
  for (const u of out) u.asking = usedValue(byId.get(u.carId)!, u.wear, year, u.mileage, u.wins);
  for (const c of cars) {
    if (c.group >= 2 || c.price <= 0 || c.year >= year - 1) continue;
    if (ri(rand, 60) < (AGE_CUT[year - c.year] ?? 5)) continue;
    if (out.length >= MARKET_MAX) out.shift();
    out.push(makeUsed(c, year, rand));
  }
  return out;
}
