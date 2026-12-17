/**
 * Деталі машини у фізиці (`0x49cb50`, re/notes/nfs5/drive.md «Деталі у фізиці»): кожна встановлена деталь
 * `FEData/Data/nfs5.prt` (до 20 слотів `car+0x768`) змінює параметри `.sim` перед похідними величинами. Якість і
 * пошкодження деталі тут не діють. Машини 959, 928, GT2, GT3 (ім'я AI `cfg+0x2a8`) в оригіналі деталей не беруть; порт дає
 * 959 і 928 куплені копії деталей 964 Turbo і 944 (відступ на прохання користувача, `fe/repair.ts` `PART_DONORS`) — без заміни двигуна й
 * коробки та без зовнішніх (типи 6, 10).
 * Порт: дані `.sim` у одиницях файлу (`formats/sim.ts`) — множники ті самі, заниження — у мм.
 */
import type { SimData } from '../formats/sim';

export const PART_RECORD = 0x168;

/** Поля деталі, що діють на фізику. */
export interface PartPhysics {
  id: number;
  type: number;
  name: string;
  /** +0x54 — додана маса, кг; +0x58 — зміна найбільшої швидкості, % (vmax ÷ (1 + v/100)). */
  mass: number;
  vmaxPct: number;
  /** +0xC0, +0xC4 — параметри типу (гальма, пружини, шини, аеро; коробка — головна пара). */
  p: number;
  q: number;
  /** +0xC8 — клас шин (0 вуличні, 1 дощові, 2 гоночні). */
  tireClass: number;
  /** +0xEA — передач уперед, +0xEC — час перемикання (тіки; не «Gear Box» — додається). */
  gearCount: number;
  shiftTicks: number;
  /** +0xF0 — 8 передавальних чисел [задня, нейтраль, 1…6]; +0x110 — 21 точка моменту, lb·ft. */
  gears: number[];
  torque: number[];
}

export function parsePartPhysics(d: Uint8Array): Map<number, PartPhysics> {
  if (d.length % PART_RECORD !== 0) throw new Error(`nfs5.prt: розмір ${d.length} не кратний ${PART_RECORD}`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out = new Map<number, PartPhysics>();
  for (let o = 0; o < d.length; o += PART_RECORD) {
    let e = o + 0x28;
    while (e < o + 0x46 && d[e]) e++;
    const f = (k: number) => v.getFloat32(o + k, true);
    const id = v.getUint32(o, true);
    out.set(id, {
      id,
      type: v.getInt16(o + 0x26, true),
      name: String.fromCharCode(...d.subarray(o + 0x28, e)),
      mass: f(0x54),
      vmaxPct: f(0x58),
      p: f(0xc0),
      q: f(0xc4),
      tireClass: v.getInt32(o + 0xc8, true),
      gearCount: v.getInt16(o + 0xea, true),
      shiftTicks: v.getInt16(o + 0xec, true),
      gears: Array.from({ length: 8 }, (_, k) => f(0xf0 + k * 4)),
      torque: Array.from({ length: 21 }, (_, k) => f(0x110 + k * 4)),
    });
  }
  return out;
}

/**
 * Копії деталей для 959 і 928 (відступ, `fe/repair.ts` `PART_DONORS`): номер копії — `k · DUP_PART_STEP + номер
 * оригіналу`; фізика бере дані оригіналу (`sourcePartId`).
 */
export const DUP_PART_STEP = 100000;
export const sourcePartId = (id: number) => id % DUP_PART_STEP;

/** Машини без деталей у фізиці (ім'я AI). */
const NO_PARTS = /^(gt2|gt3)$/i;
/** 959 і 928: в оригіналі теж без деталей; порт бере куплені деталі донора без заміни двигуна, коробки й зовнішніх. */
const DONOR_PARTS = /^(959|928)$/i;

/** `.sim` машини з урахуванням деталей (нова копія; `ai` — ім'я `.ais` без розширення). */
export function applyParts(sim: SimData, parts: PartPhysics[], ai?: string | null): SimData & { tireClass?: number } {
  const s: SimData & { tireClass?: number } = { ...sim, gears: [...sim.gears], torqueLbFt: [...sim.torqueLbFt] };
  if (!parts.length || (ai && NO_PARTS.test(ai))) return s;
  if (ai && DONOR_PARTS.test(ai)) {
    parts = parts.filter((x) => x.name !== 'Engine' && x.name !== 'Gear Box' && x.type !== 6 && x.type !== 10);
    if (!parts.length) return s;
  }
  const peak0 = Math.max(0, ...sim.torqueLbFt);
  const muScale = (k: number) => (s.grip *= k);
  // Заміна двигуна — першою, додатки (вихлоп, чип…) — після неї (ГІПОТЕЗА: слоти оригіналу мають сталий порядок, у
  // меню порту куплений двигун дописується в кінець і інакше стер би додатки).
  const order = parts.slice(0, 20).sort((a, b) => +(b.type === 1 && b.name === 'Engine') - +(a.type === 1 && a.name === 'Engine'));
  for (const x of order) {
    if (!x.type) continue;
    s.mass += x.mass;
    s.topSpeedMph /= x.vmaxPct * 0.01 + 1;
    const { p, q } = x;
    switch (x.type) {
      case 1:
        if (x.name === 'Engine') s.torqueLbFt = [...x.torque];
        else {
          if (x.name === 'Turbo') s.boost = 1;
          else if (x.name === 'Supercharged') s.boost = 2;
          s.torqueLbFt = s.torqueLbFt.map((t, i) => t + x.torque[i] * 0.67);
        }
        break;
      case 2:
        s.brakeDecel *= (p + 3) * 0.25;
        break;
      case 3:
        if (x.name === 'Gear Box') {
          s.shiftTicks = x.shiftTicks;
          s.gearCount = x.gearCount;
          s.finalDrive = p;
          s.gears = x.gears.slice(0, 2 + x.gearCount);
        } else s.shiftTicks += x.shiftTicks;
        break;
      case 4:
        s.stiffness *= (p + 4) * 0.2;
        s.lateralSplit *= (p + 4) * 0.2;
        muScale((p + 15) * 0.0625);
        s.rollGain /= (p + 3) * 0.25;
        s.lowering = q;
        break;
      case 5:
        s.pitchDamp /= (p + 4) * 0.2;
        s.rollDamp /= (p + 4) * 0.2;
        muScale((p + 11) / 12);
        break;
      case 8:
        s.stiffness *= (p + 4) * 0.2;
        muScale((p + 11) / 12);
        s.rollGain /= (p + 3) * 0.25;
        break;
      case 6:
        s.downforceFront *= p * 0.005 + 1;
        s.downforceRear *= q * 0.005 + 1;
        break;
      case 9: {
        const m = s.grip * 3;
        const a = (m + p) / (m + 1);
        const b = (m + q) / (m + 1) + a;
        s.grip *= (b + 1) / 3;
        s.weightFront *= ((2 * a) / b + 1) * 0.5;
        s.tireClass = x.tireClass;
        break;
      }
    }
  }
  // Найбільша швидкість росте з піком моменту: × (пік/пік_файлу + 3)/4.
  const peak = Math.max(0, ...s.torqueLbFt);
  if (peak0 > 0) s.topSpeedMph *= (peak / peak0 + 3) * 0.25;
  return s;
}

/**
 * Налаштування гаража (екран `carsetup`/`gearratio` оригіналу, `0x4f29a0` — межі й кроки, `0x4ef500` — заводські).
 * Значення — як на повзунках оригіналу; немає поля — заводське.
 */
export interface DriveTuning {
  /** Притискна сила перед/зад, 0…100, крок 1 (50). */
  downforceF?: number;
  downforceR?: number;
  /** Гальмівний баланс (перед), 30…70 %, крок 1 (50). */
  brakeBias?: number;
  /** Висота кузова, −20…20 мм, крок 1 (0) — замінює заниження від пружин. */
  rideHeight?: number;
  /** Хід підвіски, −30…30 мм, крок 1 (0). */
  suspension?: number;
  /** Сходження, −5…5, крок 0,1 (0). */
  steeringToe?: number;
  /** Жорсткість амортизаторів, 0,7…1,5, крок 0,01 (1). */
  shockRate?: number;
  /** Тиск шин перед/зад, 25…45 psi, крок 1 (30). */
  tireF?: number;
  tireR?: number;
  /**
   * Додатки до передавальних чисел (GearN), крок 0,05: [0] — задня (Gear0, ±0,5), [1…6] — передачі 1…6 (±0,5, ±0,45,
   * −0,4…0,405, ±0,35, ±0,3, ±0,25), [7] — головна пара (Gear7, ±0,5). Призначення — за підписами `carsetup.lay`
   * (Gear0 навпроти «REVERSE», Gear7 — «FINAL»).
   */
  gears?: number[];
}

/** Межі повзунків оригіналу: [мін, макс, крок, заводське]. */
export const TUNING_RANGE: Record<Exclude<keyof DriveTuning, 'gears'>, [number, number, number, number]> = {
  downforceF: [0, 100, 1, 50],
  downforceR: [0, 100, 1, 50],
  brakeBias: [30, 70, 1, 50],
  rideHeight: [-20, 20, 1, 0],
  suspension: [-30, 30, 1, 0],
  steeringToe: [-5, 5, 0.1, 0],
  shockRate: [0.7, 1.5, 0.01, 1],
  tireF: [25, 45, 1, 30],
  tireR: [25, 45, 1, 30],
};
/** Межі додатків передач [Gear0 … Gear7]: ± (Gear3 — −0,4…+0,405). */
export const GEAR_RANGE: [number, number][] = [[-0.5, 0.5], [-0.5, 0.5], [-0.45, 0.45], [-0.4, 0.405], [-0.35, 0.35], [-0.3, 0.3], [-0.25, 0.25], [-0.5, 0.5]];

/**
 * Налаштування гаража у фізиці (кінець `0x49cb50`, після деталей; `cfg+0xF0…0x140`, числа 16.16). Одиниці порту —
 * файлові: баланс і згасання — %, хід і висота — мм.
 */
export function applyTuning<T extends SimData>(sim: T, t: DriveTuning): T {
  const s: T = { ...sim, gears: [...sim.gears] };
  const v = (k: Exclude<keyof DriveTuning, 'gears'>) => {
    const [lo, hi, , def] = TUNING_RANGE[k];
    const x = t[k];
    return typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : def;
  };
  // Притискна сила: множник (x·0,02 + 1)/2, найбільша швидкість ÷ (F + R + 3)/5.
  const fF = (v('downforceF') * 0.02 + 1) * 0.5;
  const fR = (v('downforceR') * 0.02 + 1) * 0.5;
  s.topSpeedMph /= (fF + fR + 3) * 0.2;
  s.downforceFront *= fF;
  s.downforceRear *= fR;
  // Передачі: додатки до головної пари й до передач (нейтраль не чіпається).
  const g = t.gears ?? [];
  const add = (i: number) => {
    const x = g[i];
    return typeof x === 'number' && Number.isFinite(x) ? Math.max(GEAR_RANGE[i][0], Math.min(GEAR_RANGE[i][1], x)) : 0;
  };
  s.finalDrive += add(7);
  for (let i = 1; i <= 6; i++) if (s.gears.length > i + 1) s.gears[i + 1] += add(i);
  if (s.gears.length) s.gears[0] += add(0);
  // Баланс гальм: частка перед += (x/100 − 0,5)/2.
  s.brakeFront += (v('brakeBias') - 50) * 0.5;
  // Сходження.
  s.toe += v('steeringToe');
  // Амортизатори: жорсткість × (x + 2)/3, μ × (ж + 9)/10, згасання += (1 − x)·0,2, крен ÷ (ж + 1)/2.
  const rate = v('shockRate');
  s.stiffness *= (rate + 2) / 3;
  s.grip *= (s.stiffness + 9) * 0.1;
  s.pitchDamp += (1 - rate) * 20;
  s.rollDamp += (1 - rate) * 20;
  s.rollGain /= (s.stiffness + 1) * 0.5;
  // Хід підвіски: += x мм, μ і крен × / ÷ (1 + x/1000).
  const susp = v('suspension');
  s.travel += susp;
  s.grip *= susp * 0.001 + 1;
  s.rollGain /= susp * 0.001 + 1;
  // Висота кузова: заниження = x мм (замінює пружини), крен ÷ (6·x/1000 + 1). Без поля — як після деталей.
  if (typeof t.rideHeight === 'number') s.lowering = v('rideHeight');
  s.rollGain /= s.lowering * 0.006 + 1;
  // Тиск шин: x/30 (нижче 1 — ще × 10/11); μ × (F + R + 8)/10, частка ваги перед × (2F/(F + R) + 1)/2.
  const tire = (x: number) => (x / 30 < 1 ? (x / 30) * (10 / 11) : x / 30);
  const pF = tire(v('tireF'));
  const pR = tire(v('tireR'));
  s.grip *= (pF + pR + 8) * 0.1;
  s.weightFront *= ((2 * pF) / (pF + pR) + 1) * 0.5;
  return s;
}
