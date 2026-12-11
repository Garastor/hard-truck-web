/**
 * Налаштування машини (fe/tuning.ts): значення повзунків оригіналу, межі й кроки, що йде в їзду.
 */
import { describe, expect, it } from 'vitest';
import { driveTuning, fraction, gearText, setFraction, step, stepGear, tuned, value, valueText } from '@nfs5/fe/tuning';

describe('NFS5 налаштування машини', () => {
  it('заводські значення, крок і межі; заводське — поле прибирається', () => {
    expect(value({}, 'tireF')).toBe(30);
    expect(value({}, 'brakeBias')).toBe(50);
    let t = step({}, 'tireF', 3);
    expect(t).toEqual({ tireF: 33 });
    t = step(t, 'tireF', 100);
    expect(t.tireF).toBe(45);
    expect(step({ tireF: 31 }, 'tireF', -1)).toEqual({});
    expect(step({}, 'shockRate', 5)).toEqual({ shockRate: 1.05 });
    expect(step({}, 'steeringToe', -3)).toEqual({ steeringToe: -0.3 });
    expect(valueText({ shockRate: 1.05 }, 'shockRate')).toBe('1.05');
    expect(tuned({})).toBe(false);
  });

  it('повзунок: частка ширини ↔ значення', () => {
    expect(setFraction({}, 'brakeBias', 1)).toEqual({ brakeBias: 70 });
    expect(setFraction({}, 'brakeBias', 0.5)).toEqual({});
    expect(fraction({ downforceF: 25 }, 'downforceF')).toBe(0.25);
    expect(value({ rideHeight: 99 }, 'rideHeight')).toBe(20);
  });

  it('передачі: додатки кроком 0,05 у межах GearN; у їзду — лише змінене', () => {
    let t = stepGear({}, 1, 2);
    expect(t.gears).toEqual([0, 0.1, 0, 0, 0, 0, 0, 0]);
    expect(stepGear(t, 1, -2)).toEqual({});
    t = stepGear(t, 6, 99);
    expect(t.gears![6]).toBe(0.25);
    t = stepGear(t, 3, 99);
    expect(t.gears![3]).toBe(0.405);
    expect(driveTuning({ ...t, brakeBias: 60, tireF: 30 })).toEqual({ brakeBias: 60, gears: [0, 0.1, 0, 0.405, 0, 0, 0.25, 0] });
    expect(driveTuning({ tireF: 30 })).toBeUndefined();
    expect([gearText(0.1), gearText(-0.05), gearText(0)]).toEqual(['+0.10', '−0.05', '0']);
  });
});
