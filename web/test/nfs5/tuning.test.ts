/**
 * Налаштування машини (fe/tuning.ts): кроки, межі, передачі, що йде в їзду.
 */
import { describe, expect, it } from 'vitest';
import { driveTuning, gearRow, gearText, signed, step, stepGear, tuned, STEPS, GEAR_STEPS } from '@nfs5/fe/tuning';

describe('NFS5 налаштування машини', () => {
  it('кроки повзунків у межах ±STEPS; 0 — поле прибирається', () => {
    let t = step({}, 'rideHeight', 3);
    expect(t).toEqual({ rideHeight: 3 });
    t = step(t, 'rideHeight', 10);
    expect(t.rideHeight).toBe(STEPS);
    expect(step(t, 'rideHeight', -STEPS)).toEqual({});
    expect(tuned({})).toBe(false);
  });

  it('передачі: Gear7 — головна (рядок 0), Gear0 — задня (7); множник у їзду', () => {
    expect(gearRow('Gear7')).toBe(0);
    expect(gearRow('Gear0')).toBe(7);
    expect(gearRow('Gear3')).toBe(3);
    let t = stepGear({}, 1, 2);
    expect(t.gears).toEqual([0, 2, 0, 0, 0, 0, 0, 0]);
    expect(stepGear(t, 1, -2)).toEqual({});
    t = stepGear(t, 0, 99);
    expect(t.gears![0]).toBe(GEAR_STEPS);
    expect(driveTuning({ ...t, brakeBias: -2 })).toEqual({ brakeBias: -2, gears: [1.2, 1.04, 1, 1, 1, 1, 1, 1] });
    expect(driveTuning({})).toBeUndefined();
    expect(gearText(2)).toBe('×1.04');
    expect([signed(2), signed(-3), signed(0)]).toEqual(['+2', '−3', '0']);
  });
});
