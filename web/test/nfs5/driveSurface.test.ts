import { describe, expect, it } from 'vitest';
import { surfaceGrip } from '@nfs5/physics/car';

describe('NFS5: зчеплення за поверхнею (0x4a1900, таблиці 0x5d0d50 / 0x5d0e4c)', () => {
  it('суха: асфальт 1 / 0,9 / 1,1, сніг 0,675 / 0,75 / 0,6, лід 0,6 / 0,75 / 0,5; 12+ — 1', () => {
    expect([0, 1, 2].map((c) => surfaceGrip(1, c, false, false))).toEqual([1, 0.9, 1.1]);
    expect([0, 1, 2].map((c) => surfaceGrip(9, c, false, false))).toEqual([0.675, 0.75, 0.6]);
    expect([0, 1, 2].map((c) => surfaceGrip(8, c, false, false))).toEqual([0.6, 0.75, 0.5]);
    expect(surfaceGrip(13, 0, false, false)).toBe(1);
    // Молодші 4 біти — тип; старші біти (клас стін) не заважають.
    expect(surfaceGrip(0x98, 0, false, false)).toBe(0.6);
  });

  it('мокра таблиця — суха з переставленими «вуличні ↔ дощові»', () => {
    for (let s = 0; s < 12; s++) {
      expect(surfaceGrip(s, 0, true, false)).toBe(surfaceGrip(s, 1, false, false));
      expect(surfaceGrip(s, 1, true, false)).toBe(surfaceGrip(s, 0, false, false));
      expect(surfaceGrip(s, 2, true, false)).toBe(surfaceGrip(s, 2, false, false));
    }
  });

  it('суперникам гра сама міняє шини під погоду', () => {
    // У дощ вуличні → дощові (мокра таблиця, колонка 1 = суха колонка 0)…
    expect(surfaceGrip(1, 0, true, true)).toBe(1.0);
    // …на сухому дощові → вуличні.
    expect(surfaceGrip(1, 1, false, true)).toBe(1.0);
  });
});
