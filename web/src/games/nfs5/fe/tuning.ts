/**
 * Налаштування машини в гаражі (екран `carsetup.lay` + панель передач `gearratio.lay`). Поля — accessor'и оригіналу:
 * повзунки RideHeight, ShockRate, Suspension, SteeringToe, BrakeBias; кнопки ± FDownForce/RDownForce,
 * FTirePressure/RTirePressure; передачі Gear0…Gear7. Значення — як на повзунках оригіналу: межі й крок — з екрана
 * Porsche.exe (`0x4f29a0`), заводські — `0x4ef500` (реверс «Їзди», `physics/parts.ts` TUNING_RANGE / GEAR_RANGE).
 */
export const TUNING_KEYS = [
  'rideHeight', 'shockRate', 'suspension', 'steeringToe', 'brakeBias', 'downforceF', 'downforceR', 'tireF', 'tireR',
] as const;
export type TuningKey = (typeof TUNING_KEYS)[number];

export interface Tuning extends Partial<Record<TuningKey, number>> {
  /** Додатки до передавальних чисел за accessor'ами `Gear0…Gear7` (0 — заводське). */
  gears?: number[];
}

/** Межі, крок і заводське значення кожного поля. */
export const RANGE: Record<TuningKey, { min: number; max: number; step: number; stock: number; digits: number }> = {
  downforceF: { min: 0, max: 100, step: 1, stock: 50, digits: 0 },
  downforceR: { min: 0, max: 100, step: 1, stock: 50, digits: 0 },
  brakeBias: { min: 30, max: 70, step: 1, stock: 50, digits: 0 },
  rideHeight: { min: -20, max: 20, step: 1, stock: 0, digits: 0 },
  suspension: { min: -30, max: 30, step: 1, stock: 0, digits: 0 },
  steeringToe: { min: -5, max: 5, step: 0.1, stock: 0, digits: 1 },
  shockRate: { min: 0.7, max: 1.5, step: 0.01, stock: 1, digits: 2 },
  tireF: { min: 25, max: 45, step: 1, stock: 30, digits: 0 },
  tireR: { min: 25, max: 45, step: 1, stock: 30, digits: 0 },
};
/** Передачі: межі додатка за `GearN` (n = 0…7), крок 0,05. Gear3 — −0,4…+0,405, як в оригіналі. */
export const GEAR_RANGE: [number, number][] = [
  [-0.5, 0.5], [-0.5, 0.5], [-0.45, 0.45], [-0.4, 0.405], [-0.35, 0.35], [-0.3, 0.3], [-0.25, 0.25], [-0.5, 0.5],
];
export const GEAR_STEP = 0.05;
export const GEAR_ROWS = 8;

/** Accessor оригіналу → поле. */
export const ACCESSOR_KEY: Record<string, TuningKey> = {
  RideHeight: 'rideHeight', ShockRate: 'shockRate', Suspension: 'suspension', SteeringToe: 'steeringToe',
  BrakeBias: 'brakeBias', FDownForce: 'downforceF', RDownForce: 'downforceR', FTirePressure: 'tireF', RTirePressure: 'tireR',
};

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;
const fit = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Поточне значення поля (немає — заводське; поза межами — обрізане). */
export function value(t: Tuning | undefined, key: TuningKey): number {
  const r = RANGE[key];
  const v = t?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? fit(v, r.min, r.max) : r.stock;
}

/** Поставити значення поля (обрізається й округлюється до кроку; заводське — поле прибирається). */
export function set(t: Tuning, key: TuningKey, v: number): Tuning {
  const r = RANGE[key];
  const x = round(fit(r.stock + Math.round((v - r.stock) / r.step) * r.step, r.min, r.max), r.digits + 2);
  const out: Tuning = { ...t };
  if (Math.abs(x - r.stock) > 1e-9) out[key] = round(x, r.digits);
  else delete out[key];
  return out;
}

export const step = (t: Tuning, key: TuningKey, d: number) => set(t, key, value(t, key) + d * RANGE[key].step);

/** Поставити повзунок за часткою ширини 0…1. */
export const setFraction = (t: Tuning, key: TuningKey, f: number) =>
  set(t, key, RANGE[key].min + fit(f, 0, 1) * (RANGE[key].max - RANGE[key].min));

/** Частка повзунка 0…1 для значення. */
export const fraction = (t: Tuning | undefined, key: TuningKey) =>
  (value(t, key) - RANGE[key].min) / (RANGE[key].max - RANGE[key].min);

export const gearValue = (t: Tuning | undefined, n: number) => {
  const v = t?.gears?.[n];
  return typeof v === 'number' && Number.isFinite(v) ? fit(v, GEAR_RANGE[n][0], GEAR_RANGE[n][1]) : 0;
};

export function stepGear(t: Tuning, n: number, d: number): Tuning {
  const g = Array.from({ length: GEAR_ROWS }, (_, k) => gearValue(t, k));
  g[n] = round(fit(g[n] + d * GEAR_STEP, GEAR_RANGE[n][0], GEAR_RANGE[n][1]), 3);
  const out: Tuning = { ...t };
  if (g.some((x) => x)) out.gears = g;
  else delete out.gears;
  return out;
}

/** Чи щось змінено від заводського. */
export const tuned = (t?: Tuning) =>
  !!t && (TUNING_KEYS.some((k) => Math.abs(value(t, k) - RANGE[k].stock) > 1e-9) || (t.gears ?? []).some((_, n) => gearValue(t, n) !== 0));

/**
 * Для їзди (`DriveOptions.tuning`): значення повзунків оригіналу, лише змінені поля (у порту налаштування діють лише
 * за наявності поля; `rideHeight` без зміни — не передається, щоб заниження лишалося від пружин). Без змін — нічого.
 */
export function driveTuning(t?: Tuning): Partial<Record<TuningKey, number>> & { gears?: number[] } | undefined {
  if (!t || !tuned(t)) return undefined;
  const out: Partial<Record<TuningKey, number>> & { gears?: number[] } = {};
  for (const k of TUNING_KEYS) {
    const v = value(t, k);
    if (Math.abs(v - RANGE[k].stock) > 1e-9) out[k] = v;
  }
  const g = Array.from({ length: GEAR_ROWS }, (_, n) => gearValue(t, n));
  if (g.some((x) => x)) out.gears = g;
  return out;
}

/** Текст значення поля з потрібною кількістю знаків. */
export const valueText = (t: Tuning | undefined, key: TuningKey) => value(t, key).toFixed(RANGE[key].digits);
/** Додаток передачі текстом: «0», «+0.10», «−0.05». */
export const gearText = (v: number) => (v > 0 ? `+${v.toFixed(2)}` : v < 0 ? `−${(-v).toFixed(2)}` : '0');
