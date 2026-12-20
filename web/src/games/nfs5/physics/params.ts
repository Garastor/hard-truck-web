/**
 * Параметри руху з `.sim` у одиницях гри (реверс `Porsche.exe`: `0x49c6c0`, `0x49cb50`; re/notes/nfs5/drive.md) і
 * геометрія з моделі (колеса `WheelFront`/`WheelRear` — для вигляду й колізій).
 */
import type { SimData } from '../formats/sim';

/** миль/год → м/с, як у грі (`0x49c6c0`). */
const MPH = 0.44643;

export interface CarGeometry {
  /** Центри коліс у системі моделі (Three.js: ліво +x, перед +z): ПЛ, ПП, ЗЛ, ЗП. */
  wheels: [number, number, number][];
  wheelRadius: number;
  /** Габарити кузова (ширина, висота, довжина). */
  size: [number, number, number];
}

export interface CarSpec {
  name: string;
  mass: number;
  /** Колісна база, м (`f1`). */
  base: number;
  /** Окружність колеса, м: `(диск·25,4 + 2·профіль·ширина)·π/1000`. */
  circumference: number;
  /** Передачі: індекс 0 — задня, 1 — нейтраль, 2… — перша…; оберти двигуна на 1 м/с (`N_i`). */
  rpmPerMs: number[];
  /** Прискорення, м/с², на 1 lb·ft моменту на передачі (`K_i = N_i·0,1·ККД/маса`, людина ×1,05). */
  accelPerLbFt: number[];
  /** Найвища передача, яку вмикає автомат (індекс; овердрайв — лише якщо передостання не дає vmax). */
  topAuto: number;
  /** Крива моменту, lb·ft, 21 точка через 500 об/хв. */
  torque: number[];
  redline: number;
  /** Гальмування двигуном, частка моменту. */
  engineBrake: number;
  shiftTicks: number;
  frontDrive: number;
  weightFront: number;
  grip: number;
  cgHeight: number;
  steerLock: number;
  toe: number;
  brakeDecel: number;
  brakeFront: number;
  /** Притискна сила, м/с² на (м/с) на колесо (f51/f52 ×0,001). */
  downforceFront: number;
  downforceRear: number;
  pitchDamp: number;
  rollDamp: number;
  stiffness: number;
  /** Хід підвіски й заниження, м. */
  travel: number;
  lowering: number;
  pitchGain: number;
  rollGain: number;
  lateralSplit: number;
  pitchLimit: number;
  rollLimit: number;
  /** Найбільша швидкість, м/с, і коефіцієнт кубічного опору повітря (`a = S·v³`). */
  vmax: number;
  dragS: number;
  /** Клас шин: 0 вуличні, 1 дощові, 2 гоночні (GT1/GT2/GT3/935). */
  tireClass: number;
  aiLook: number;
  aiCurve: number;
  /** Геометрія моделі. */
  geo: CarGeometry;
}

/** Момент (lb·ft) за кривою на обертах rpm (лінійно за об/500). */
export function torqueAt(curve: number[], rpm: number): number {
  const x = Math.max(0, rpm) / 500;
  const i = Math.floor(x);
  if (i >= curve.length - 1) return curve[curve.length - 1];
  return curve[i] + (curve[i + 1] - curve[i]) * (x - i);
}

/**
 * `manual` — ручна коробка гравця: ×1,05 до тяги (і до опору, що з неї рахується) — `0x49cb50`, умова «запис гравця
 * +0xc == 0», а +0xc — це перемикач автомата (`0x658098`). Записи 2026-12-12 (заводська 996, автомат) без нього
 * збігаються на всіх передачах.
 */
/** Ручна коробка тягне сильніше. */
const MANUAL_PULL = 1.05;

/** Характеристики тієї самої машини з ручною коробкою (машина друга в мережі). */
export const manualSpec = (p: CarSpec): CarSpec => ({ ...p, accelPerLbFt: p.accelPerLbFt.map((a) => a * MANUAL_PULL) });

export function carSpec(sim: SimData, geo: CarGeometry, manual = false): CarSpec {
  const C = ((sim.rimInches * 25.4 + 2 * (sim.tireProfile / 100) * sim.tireWidth) * Math.PI) / 1000;
  const eff = sim.efficiency / 100;
  const rpmPerMs = sim.gears.map((g) => (g * sim.finalDrive * 60) / C);
  const accelPerLbFt = rpmPerMs.map((n) => ((n * 0.1 * eff) / sim.mass) * (manual ? MANUAL_PULL : 1));
  const vmax = sim.topSpeedMph * MPH;
  const top = rpmPerMs.length - 1;
  const rpmTop = Math.min(vmax * rpmPerMs[top], sim.redline);
  const dragS = (torqueAt(sim.torqueLbFt, rpmTop) * accelPerLbFt[top]) / vmax ** 3;
  // Овердрайв: якщо передостання на відсічці вже дає vmax — автомат найвищої не вмикає.
  const topAuto = top > 2 && sim.redline / rpmPerMs[top - 1] >= vmax ? top - 1 : top;
  const race = /GT[123]|935/i.test(sim.name) || /race/i.test(sim.name);
  return {
    name: sim.name,
    mass: sim.mass,
    base: sim.wheelbase / 1000,
    circumference: C,
    rpmPerMs,
    accelPerLbFt,
    topAuto,
    torque: sim.torqueLbFt,
    redline: sim.redline,
    engineBrake: sim.engineBrake / 100,
    shiftTicks: sim.shiftTicks,
    frontDrive: sim.frontDrive / 100,
    // 959 — примусово 0,4675 (`0x49cb50`).
    weightFront: /959/.test(sim.name) ? 0.4675 : sim.weightFront / 100,
    grip: sim.grip,
    cgHeight: sim.cgHeight / 100,
    steerLock: sim.steerLock,
    toe: sim.toe,
    brakeDecel: sim.brakeDecel,
    brakeFront: sim.brakeFront / 100,
    downforceFront: sim.downforceFront * 0.001,
    downforceRear: sim.downforceRear * 0.001,
    pitchDamp: sim.pitchDamp / 100,
    rollDamp: sim.rollDamp / 100,
    stiffness: sim.stiffness,
    travel: sim.travel / 1000,
    lowering: sim.lowering / 1000,
    pitchGain: sim.pitchGain * 0.001,
    rollGain: sim.rollGain * 0.001,
    lateralSplit: sim.lateralSplit || 1,
    pitchLimit: sim.pitchLimit,
    rollLimit: sim.rollLimit,
    vmax,
    dragS,
    tireClass: (sim as { tireClass?: number }).tireClass ?? (race ? 2 : 0),
    aiLook: sim.aiLook,
    aiCurve: sim.aiCurve,
    geo,
  };
}
