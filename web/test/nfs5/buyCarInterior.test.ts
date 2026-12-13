/** Салон Porsche: вибраний колір салону переходить у куплену машину. */
import { describe, expect, it } from 'vitest';
import { buyCar, newCareer } from '@nfs5/fe/career';
import type { CarRecord } from '@nfs5/formats/carDb';

describe('NFS5: купівля в салоні', () => {
  it('колір салону — у машину гаража; заводський (0) не пишеться', () => {
    const s = newCareer('тест');
    s.cash = 100000;
    const c = { id: 161, price: 20000 } as unknown as CarRecord;
    expect(buyCar(s, c, 2, 3)).toBe(true);
    expect(s.garage.at(-1)).toMatchObject({ carId: 161, color: 2, interior: 3 });
    expect(buyCar(s, c, 1)).toBe(true);
    expect(s.garage.at(-1)!.interior).toBeUndefined();
    expect(s.cash).toBe(100000 - 40000);
  });
});
