/**
 * Ринок вживаних машин кар'єри (екран `usedcars.lay`). Правила — з реверсу Porsche.exe (`re/notes/nfs5/fe.md`,
 * «Вживані машини»), спрощено:
 * - ринок — постійний список (до 25 машин), оновлюється після кожного заїзду кар'єри; на старті кар'єри порожній;
 * - продані: X = 100 − загальне пошкодження + перемоги/5; X ≤ 99 — не продається, 100…104 — 80 %, 105…109 — 90 %,
 *   ≥ 110 — продано;
 * - нові: кожна модель гравця (група < 2, з ціною), старша за рік кар'єри щонайменше на 2 роки, з'являється з
 *   імовірністю за віком (`AGE_CUT`: rand%60 ≥ поріг); список повний — іде найстаріший запис;
 * - стан: пробіг, знос кожної групи й перемоги — випадкові з чотирьох діапазонів (6 / 15 / 60 / 19 %);
 * - ціна — вартість машини зі зносом (`valueFactor`) від ціни нової × `SELL_RATE` (у оригіналі ще рік, пробіг,
 *   перемоги й деталі — не відтворено, *спрощення*); купівля переносить знос у гараж як є.
 */
import type { CarRecord } from '../formats/carDb';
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
/** Частка ціни нової для вартості вживаної — та сама, що в продажу машини гравця (career.ts `SELL_RATE`). */
const RATE = 0.7;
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

/** Вартість вживаної: ціна нової × частка × знижка за знос. */
export const usedValue = (car: CarRecord, wear?: Wear) => Math.round(car.price * RATE * valueFactor(wear));

export function makeUsed(car: CarRecord, rand: Rand = Math.random): UsedCar {
  const wear: Wear = {};
  for (const g of GROUPS) {
    const d = band(rand, WEAR);
    if (d > 0) wear[g] = d;
  }
  const w = Object.keys(wear).length ? wear : undefined;
  return { carId: car.id, color: 0, asking: usedValue(car, w), mileage: band(rand, MILEAGE), wins: band(rand, WINS), wear: w };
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
  for (const u of out) u.asking = usedValue(byId.get(u.carId)!, u.wear);
  for (const c of cars) {
    if (c.group >= 2 || c.price <= 0 || c.year >= year - 1) continue;
    if (ri(rand, 60) < (AGE_CUT[year - c.year] ?? 5)) continue;
    if (out.length >= MARKET_MAX) out.shift();
    out.push(makeUsed(c, rand));
  }
  return out;
}
