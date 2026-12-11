/**
 * Технічні дані машини з її текстів `FEData/Locale/<locFile>.loc` (formats/loc.ts, мова 0 — англійська). Рядки — з
 * панелей вітрини (`general.lay`, `performance.lay`, `chassis.lay`, `Showcase.Text(N)`):
 * 12 — потужність («300bhp @ 6800rpm»), 14 — крутний момент («258lb-ft @ 4600rpm»), 16 — розгін 0–60 миль/год, с,
 * 18 — максимальна швидкість («174 mph», буває «155 mph +»), 24 — маса («1320Kg»). Береться перше число рядка.
 */
import type { Loc } from './loc';

export interface CarSpecs {
  /** Потужність, к.с. (bhp). */
  power: number | null;
  /** Крутний момент, фунт-фут. */
  torque: number | null;
  /** Розгін 0–60 миль/год (0–97 км/год), с. */
  accel: number | null;
  /** Максимальна швидкість, миль/год. */
  topSpeed: number | null;
  /** Маса, кг. */
  mass: number | null;
}

export const SPEC_LINES = { power: 12, torque: 14, accel: 16, topSpeed: 18, mass: 24 } as const;

function firstNumber(s: string | null): number | null {
  const m = s?.match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

export function carSpecs(loc: Loc): CarSpecs {
  return {
    power: firstNumber(loc.get(SPEC_LINES.power)),
    torque: firstNumber(loc.get(SPEC_LINES.torque)),
    accel: firstNumber(loc.get(SPEC_LINES.accel)),
    topSpeed: firstNumber(loc.get(SPEC_LINES.topSpeed)),
    mass: firstNumber(loc.get(SPEC_LINES.mass)),
  };
}
