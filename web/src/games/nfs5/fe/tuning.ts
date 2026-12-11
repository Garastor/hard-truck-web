/**
 * Налаштування машини в гаражі (екран `carsetup.lay` + панель передач `gearratio.lay`). Поля — accessor'и оригіналу:
 * повзунки RideHeight, ShockRate, Suspension, SteeringToe, BrakeBias; кнопки ± FDownForce/RDownForce,
 * FTirePressure/RTirePressure; передачі Gear0…Gear7. Значення — кроки від заводського (0); межі й крок —
 * *гіпотеза*, доки «Їзда» не дасть діапазони оригіналу (cfg+0x114…0x140).
 */
export const TUNING_KEYS = [
  'rideHeight', 'shockRate', 'suspension', 'steeringToe', 'brakeBias', 'downforceF', 'downforceR', 'tireF', 'tireR',
] as const;
export type TuningKey = (typeof TUNING_KEYS)[number];

export interface Tuning extends Partial<Record<TuningKey, number>> {
  /** Кроки передач: [головна пара, 1-ша … 6-та, задня]; множник = 1 + крок·`GEAR_STEP`. */
  gears?: number[];
}

/** Межа кроку повзунків і кнопок ±. */
export const STEPS = 5;
/** Межа кроку передачі й ціна кроку (множник передавального числа). */
export const GEAR_STEPS = 10;
export const GEAR_STEP = 0.02;
/** Рядків передач: головна, 1…6, задня. */
export const GEAR_ROWS = 8;

/** Accessor оригіналу → поле. */
export const ACCESSOR_KEY: Record<string, TuningKey> = {
  RideHeight: 'rideHeight', ShockRate: 'shockRate', Suspension: 'suspension', SteeringToe: 'steeringToe',
  BrakeBias: 'brakeBias', FDownForce: 'downforceF', RDownForce: 'downforceR', FTirePressure: 'tireF', RTirePressure: 'tireR',
};
/** `GearN` → рядок у `gears`: Gear7 — головна пара (FINAL), Gear1…6 — передачі, Gear0 — задня (*гіпотеза* за підписами). */
export const gearRow = (acc: string): number => {
  const n = Number(acc.replace('Gear', ''));
  return n === 7 ? 0 : n === 0 ? 7 : n;
};

const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, Math.round(v)));

export function step(t: Tuning, key: TuningKey, d: number): Tuning {
  const v = clamp((t[key] ?? 0) + d, STEPS);
  const out: Tuning = { ...t };
  if (v) out[key] = v;
  else delete out[key];
  return out;
}

export function stepGear(t: Tuning, row: number, d: number): Tuning {
  const g = Array.from({ length: GEAR_ROWS }, (_, k) => t.gears?.[k] ?? 0);
  g[row] = clamp(g[row] + d, GEAR_STEPS);
  const out: Tuning = { ...t };
  if (g.some((x) => x)) out.gears = g;
  else delete out.gears;
  return out;
}

/** Чи щось змінено від заводського. */
export const tuned = (t?: Tuning) => !!t && (TUNING_KEYS.some((k) => t[k]) || !!t.gears?.some((x) => x));

/** Для їзди (`DriveOptions.tuning`): кроки повзунків як є, передачі — множниками. Без змін — нічого. */
export function driveTuning(t?: Tuning): Record<string, number | number[]> | undefined {
  if (!t || !tuned(t)) return undefined;
  const out: Record<string, number | number[]> = {};
  for (const k of TUNING_KEYS) if (t[k]) out[k] = t[k]!;
  if (t.gears?.some((x) => x)) out.gears = t.gears.map((s) => Math.round((1 + s * GEAR_STEP) * 1000) / 1000);
  return out;
}

/** Текст значення: «0», «+2», «−3». */
export const signed = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0');
/** Множник передачі текстом: «×1.04». */
export const gearText = (s: number) => `×${(1 + s * GEAR_STEP).toFixed(2)}`;
