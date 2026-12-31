/**
 * Знос і ремонт машин кар'єри (екрани `garage.lay`, `repair.lay`). Правила — з реверсу Porsche.exe
 * (`re/notes/nfs5/fe.md`, «Знос і ремонт»):
 * - пошкодження групи вузлів D (0…100) — середнє пошкоджень деталей її типів; на екрані — стан = 100 − D;
 * - загальне — рівне середнє 9 груп; після заїзду деталь отримує середнє зон за своєю маскою × (1,5 − якість·0,005);
 * - ремонт групи коштує Σ Pinf·⌊2·D⌋/100 за її деталями, обнуляє їх; грошей замало — нічого не ремонтує;
 * - вартість машини падає за таблицею загального пошкодження (−1…−26 %).
 * Деталі машини — заводський набір із суперників подій `nfs5.trn` (машина суперника + її деталі; 51 машина). Для
 * решти порт бере деталі моделі машини не новіші за її рік, від кожної назви — найновішу (*гіпотеза*). Пошкодження
 * зберігається по групі, не по деталі.
 */
import type { CarRecord } from '../formats/carDb';
import type { PartRecord } from '../formats/prt';
import type { TrnEvent } from '../formats/trn';
import { DUP_PART_STEP } from '../physics/parts';

export const GROUPS = ['ENGINE', 'BRAKES', 'TRANSMISSION', 'SUSPENSION', 'SHOCKS', 'BODYWORK', 'SWAYBARS', 'TIRES', 'COSMETIC'] as const;
export type Group = (typeof GROUPS)[number];
export type Wear = Partial<Record<Group, number>>;

/** Типи деталей `nfs5.prt` у групі (BODYWORK — середнє типів 6 і 7). */
export const GROUP_TYPES: Record<Group, number[]> = {
  ENGINE: [1], BRAKES: [2], TRANSMISSION: [3], SUSPENSION: [4], SHOCKS: [5], BODYWORK: [6, 7], SWAYBARS: [8], TIRES: [9],
  COSMETIC: [10],
};

/** Ключі `damageNodes` результату їзди → група. */
const NODE_KEYS: Record<string, Group> = {
  engine: 'ENGINE', brakes: 'BRAKES', transmission: 'TRANSMISSION', suspension: 'SUSPENSION', shocks: 'SHOCKS',
  bodywork: 'BODYWORK', swaybars: 'SWAYBARS', tires: 'TIRES', cosmetic: 'COSMETIC',
};

/** Річна інфляція цін деталей, % (Porsche.exe 0x5ba4a4, з 1-го року після випуску деталі). */
const INFLATION = [1, 2, 2, 2, 2, 3, 4, 5, 4, 5, 6, 7, 8, 12, 4, 5, 4, 2, 3, 2, 3, 4, 3, 5, 6, 7, 2, 4, 5, 8, 9, 2, 5, 4, 6, 3,
  7, 4, 7, 6, 6, 4, 7, 3, 6, 8, 3, 4, 5, 2, 4, 3, 4, 2, 5, 2, 1, 3, 7, 5, 4, 3];

/** Зміна вартості машини за загальним пошкодженням: [до D включно, %] (0x5b7c48). */
const VALUE_BY_DAMAGE: [number, number][] = [[5, -1], [10, -6], [15, -11], [25, -16], [100, -26]];

/** Сімейство машини (`nfs5.car` 0x115) → модель деталей у `nfs5.prt`. */
const FAMILY_MODEL: Record<string, string> = {
  '901': '911', '930T': '911 (930)', '964': '911 (964)', '965T': '911 (964)', '993': '911 (993)', '993T': '911 (993)',
  '996': '911 (996)', '996T': '911 (996)', boxster: 'Boxster',
};

/** Модель деталей `nfs5.prt` для машини (сімейство `nfs5.car` → назва моделі). */
export const modelOf = (car: CarRecord) => FAMILY_MODEL[car.family] ?? car.family;

/**
 * Деталі 959 і 928 GTS — **відступ від оригіналу на прохання користувача** (в оригіналі цих деталей немає, і фізика 959/928
 * деталей не бере). Порт робить власні копії деталей схожої моделі з іменем моделі машини: 959 — з 964 Turbo
 * (`911 (964)`, без компресорів), 928 — з 944 (без турбо). Копія: номер `base + номер оригіналу` (фізика бере дані оригіналу —
 * `sourcePartId`), модель — модель машини, рік зсунуто на `shift` (964 Turbo 1991 → 959 1987), ціна й назва — як в
 * оригіналу. Не копіюються зовнішні (диски, обвіси — шари моделі донора; типи 6 і 10) і заміна двигуна «Engine»
 * (крива моменту донора зробила б машину повільнішою).
 */
export interface PartDonor {
  /** Модель деталей `nfs5.prt`, з якої копіюються. */
  model: string;
  base: number;
  shift: number;
  /** Назви, яких не копіювати. */
  skip: string[];
}
export const PART_DONORS: Readonly<Record<string, PartDonor>> = {
  // 959 — твін-турбо: реальний тюнінг (Canepa) — турбіни, інтеркулери, вихлоп, підвіска 959 S; компресорів немає.
  '959': { model: '911 (964)', base: DUP_PART_STEP, shift: -4, skip: ['Supercharger'] },
  // 928 — атмосферний V8: турбо Porsche не ставив, реальний тюнінг — вихлоп, колектори, чип і компресор (до ~+70 к. с.).
  '928': { model: '944', base: 2 * DUP_PART_STEP, shift: 0, skip: ['Turbo'] },
};
/** Деталі `nfs5.prt` разом із копіями для 959 і 928 (`PART_DONORS`). */
export function withDonorParts(parts: PartRecord[]): PartRecord[] {
  const out = [...parts];
  for (const [model, d] of Object.entries(PART_DONORS))
    for (const p of parts)
      if (p.model === d.model && !p.looks.length && p.type !== 6 && p.type !== 10 && p.name !== 'Engine' && !d.skip.includes(p.name))
        out.push({ ...p, id: d.base + p.id, model, year: p.year + d.shift });
  return out;
}
/** Машина з копіями деталей іншої моделі (`PART_DONORS`). */
export const isDonorCar = (car: CarRecord) => modelOf(car) in PART_DONORS;
/** Деталі копій, яких немає в крамниці (лише заводські: двигун і коробка донора лишаються «стандартними»). */
export const donorStockOnly = (p: PartRecord) => p.name === 'Engine (Standard)' || p.name === 'Gear Box';
/** Заводські деталі двигуна копій: без впливу на момент (найдешевші — «стандартні»). */
const DONOR_STOCK_ENGINE = new Set([
  'Engine (Standard)', 'Air Intake', 'Computer Chip', 'Flywheel', 'Throttle Body', 'Fuel Injector', 'Exhaust', 'Turbo', 'Intercooler',
]);

/**
 * Заводський набір машини з копіями деталей: від кожної назви — найдешевша, не новіша за рік машини (*своє*). Турбо й
 * інтеркулер — лише якщо копії є (959 з 964 Turbo); у 928 (з 944) — без турбо: найдешевше турбо 944 теж нейтральне, але
 * атмосферній 928 його не ставимо.
 */
function donorStock(car: CarRecord, parts: PartRecord[]): PartRecord[] {
  const model = modelOf(car);
  const turbo = model === '959';
  const best = new Map<string, PartRecord>();
  for (const p of parts) {
    if (p.model !== model || p.year > car.year) continue;
    if (p.type === 1 ? !DONOR_STOCK_ENGINE.has(p.name) || (!turbo && (p.name === 'Turbo' || p.name === 'Intercooler')) : p.type === 7) continue;
    const k = `${p.type}/${p.name}`;
    const b = best.get(k);
    if (!b || p.price < b.price || (p.price === b.price && p.id < b.id)) best.set(k, p);
  }
  return [...best.values()];
}

/** Заводські набори деталей машин із суперників подій `nfs5.trn`: номер машини → номери деталей. */
export function stockParts(events: TrnEvent[]): Map<number, number[]> {
  const m = new Map<number, number[]>();
  for (const e of events) for (const r of e.rivals ?? []) if (r.parts.length && !m.has(r.car)) m.set(r.car, r.parts);
  return m;
}

/**
 * Деталі машини: заводський набір з `stock` (stockParts), інакше — набір суперника тієї ж моделі, найближчий за
 * роком, інакше — модель сімейства, не новіші за рік машини, від кожної назви найновіша (усе — *гіпотези*).
 */
export function carParts(car: CarRecord, parts: PartRecord[], stock?: Map<number, number[]>): PartRecord[] {
  if (isDonorCar(car)) return donorStock(car, parts);
  // Заводський набір із запису машини (`nfs5.car` +0x3BC; `0x4ee9a0` кладе його в машину при появі в гравця).
  if (car.stockParts.length) {
    const byId = new Map(parts.map((p) => [p.id, p]));
    const own = car.stockParts.map((i) => byId.get(i)).filter((p): p is PartRecord => !!p);
    if (own.length) return own;
  }
  const ids = stock?.get(car.id);
  if (ids) {
    const byId = new Map(parts.map((p) => [p.id, p]));
    const own = ids.map((i) => byId.get(i)).filter((p): p is PartRecord => !!p);
    if (own.length) return own;
  }
  const model = modelOf(car);
  // Немає свого набору — набір суперника тієї ж моделі (за моделлю серійного двигуна), найближчий за роком
  // (*гіпотеза*): найновіша деталь кожної назви — це вже покращення (двигун «Engine» підміняє криву моменту).
  if (stock) {
    const byId = new Map(parts.map((p) => [p.id, p]));
    let best: PartRecord[] | null = null;
    let bestD = Infinity;
    for (const ids of stock.values()) {
      const set = ids.map((i) => byId.get(i)).filter((p): p is PartRecord => !!p);
      const eng = set.find((p) => p.type === 1 && p.name === 'Engine (Standard)');
      if (!eng || eng.model !== model) continue;
      const d = Math.abs(eng.year - car.year);
      if (d < bestD) [best, bestD] = [set, d];
    }
    if (best) return best;
  }
  let own = parts.filter((p) => p.model === model);
  // Немає деталей своєї моделі (GT2, GT3, 928, 959) — деталі будь-якої моделі свого року.
  if (!own.length) own = parts;
  const best = new Map<string, PartRecord>();
  for (const p of own) {
    const k = `${p.type}/${p.name}`;
    const b = best.get(k);
    const fits = p.year <= car.year;
    const bFits = b ? b.year <= car.year : false;
    if (!b || (fits && (!bFits || p.year > b.year)) || (!fits && !bFits && p.year < b.year)) best.set(k, p);
  }
  return [...best.values()];
}

/** Ціна деталі в рік `year` з інфляцією (цілі, як в оригіналі). */
export function inflatedPrice(p: PartRecord, year: number): number {
  const n = Math.max(0, Math.min(INFLATION.length, year - p.year));
  let pct = 0;
  for (let i = 0; i < n; i++) pct += INFLATION[i];
  return p.price + Math.trunc((p.price * pct) / 100);
}

/** Група деталі за її типом (`nfs5.prt` +0x26); тип поза групами — null. */
export function groupOfType(type: number): Group | null {
  for (const g of GROUPS) if (GROUP_TYPES[g].includes(type)) return g;
  return null;
}

/**
 * Вартість деталі в машині (`0x518220`): Pinf·(100 − min(100, ⌊2·D + 20⌋))/100 — ціла деталь коштує 80 % ціни,
 * кожен відсоток зносу знімає ще 2 % (та сама ставка, що й ремонт `0x518880`), не нижче 0. D — знос групи деталі
 * (порт зберігає знос по групах).
 */
export function partValue(p: PartRecord, w: Wear | undefined, year: number): number {
  const g = groupOfType(p.type);
  const d = g ? groupDamage(w, g) : 0;
  const k = Math.max(0, Math.min(100, Math.trunc(2 * d + 20)));
  return Math.trunc(((100 - k) * inflatedPrice(p, year)) / 100);
}

/** Знос для їзди (`DriveOptions.wear`): ключі груп малими літерами, лише ненульові. */
export function driveWear(w: Wear): Partial<Record<Lowercase<Group>, number>> {
  const out: Partial<Record<Lowercase<Group>, number>> = {};
  for (const g of GROUPS) if ((w[g] ?? 0) > 0) out[g.toLowerCase() as Lowercase<Group>] = Math.round(w[g]! * 10) / 10;
  return out;
}

/** Пошкодження групи 0…100. */
export const groupDamage = (w: Wear | undefined, g: Group) => w?.[g] ?? 0;

/** Загальне пошкодження: рівне середнє 9 груп. */
export function overallDamage(w: Wear | undefined): number {
  return GROUPS.reduce((s, g) => s + groupDamage(w, g), 0) / GROUPS.length;
}

/** Вартість ремонту групи в рік `year`. */
export function repairCost(w: Wear | undefined, g: Group, parts: PartRecord[], year: number): number {
  const d = groupDamage(w, g);
  if (d <= 0) return 0;
  const k = Math.trunc(2 * d);
  return parts.filter((p) => GROUP_TYPES[g].includes(p.type))
    .reduce((s, p) => s + Math.trunc((inflatedPrice(p, year) * k) / 100), 0);
}

/** Скільки коштує ремонт вибраних груп; OVERALL — усіх. */
export function totalCost(w: Wear | undefined, picked: Iterable<Group | 'OVERALL'>, parts: PartRecord[], year: number): number {
  const set = new Set<Group>();
  for (const g of picked) for (const x of g === 'OVERALL' ? GROUPS : [g]) set.add(x);
  let sum = 0;
  for (const g of set) sum += repairCost(w, g, parts, year);
  return sum;
}

/** Відремонтувати вибрані групи: повертає нові пошкодження. */
export function repaired(w: Wear | undefined, picked: Iterable<Group | 'OVERALL'>): Wear {
  const out: Wear = { ...w };
  for (const g of picked) for (const x of g === 'OVERALL' ? GROUPS : [g]) delete out[x];
  return out;
}

/** Множник вартості машини за загальним пошкодженням (1 − 1…26 %). */
export function valueFactor(w: Wear | undefined): number {
  const d = overallDamage(w);
  // Ціла машина — без знижки (в оригіналі й 0 % дає −1 %, але порт рахує продаж від ціни купівлі, не від вартості).
  if (d <= 0) return 1;
  const row = VALUE_BY_DAMAGE.find(([max]) => d <= max) ?? VALUE_BY_DAMAGE[VALUE_BY_DAMAGE.length - 1];
  return 1 + row[1] / 100;
}

/**
 * Додати пошкодження заїзду. `zones` (10 зон машини, 0…100) розкладаються на деталі за масками `nfs5.prt`:
 * деталь = середнє зон маски × (1,5 − якість·0,005), група — середнє своїх деталей. Без зон — `nodes` їзди.
 * Пошкодження групи — не більше 100.
 */
export function addRaceWear(w: Wear | undefined, parts: PartRecord[], zones?: number[], nodes?: Record<string, number>): Wear {
  const out: Wear = { ...w };
  const add = (g: Group, d: number) => {
    if (!(d > 0)) return;
    out[g] = Math.min(100, groupDamage(out, g) + d);
  };
  if (zones && zones.length >= 8) {
    for (const g of GROUPS) {
      const list: number[] = [];
      for (const t of GROUP_TYPES[g]) {
        const ps = parts.filter((p) => p.type === t);
        // Тип без деталей дає 0 і все одно входить у середнє (як BODYWORK в оригіналі).
        if (!ps.length) {
          list.push(0);
          continue;
        }
        let s = 0;
        for (const p of ps) {
          const idx = p.masks.map((m, i) => (m ? i : -1)).filter((i) => i >= 0 && i < zones.length);
          const avg = idx.length ? idx.reduce((a, i) => a + (zones[i] ?? 0), 0) / idx.length : 0;
          s += avg * (1.5 - p.quality * 0.005);
        }
        list.push(s / ps.length);
      }
      if (list.length) add(g, list.reduce((a, b) => a + b, 0) / list.length);
    }
  } else if (nodes) {
    for (const [k, v] of Object.entries(nodes)) if (NODE_KEYS[k]) add(NODE_KEYS[k], v);
  }
  return out;
}
