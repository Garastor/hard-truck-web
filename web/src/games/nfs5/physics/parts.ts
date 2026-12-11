/**
 * Деталі машини у фізиці (`0x49cb50`, re/notes/nfs5/drive.md «Деталі у фізиці»): кожна встановлена деталь
 * `FEData/Data/nfs5.prt` (до 20 слотів `car+0x768`) змінює параметри `.sim` перед похідними величинами. Якість і
 * пошкодження деталі тут не діють. Машини 959, 928, GT2, GT3 (ім'я AI `cfg+0x2a8`) деталей не беруть.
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

/** Машини без деталей у фізиці (ім'я AI). */
const NO_PARTS = /^(959|928|gt2|gt3)$/i;

/** `.sim` машини з урахуванням деталей (нова копія; `ai` — ім'я `.ais` без розширення). */
export function applyParts(sim: SimData, parts: PartPhysics[], ai?: string | null): SimData & { tireClass?: number } {
  const s: SimData & { tireClass?: number } = { ...sim, gears: [...sim.gears], torqueLbFt: [...sim.torqueLbFt] };
  if (!parts.length || (ai && NO_PARTS.test(ai))) return s;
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
