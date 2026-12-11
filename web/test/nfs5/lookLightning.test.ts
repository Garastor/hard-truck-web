import { describe, expect, it } from 'vitest';
import { LightningPainter, Storm } from '@nfs5/render/lightning';

/** Детермінований генератор (LCG) — для повторюваних тестів. */
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

describe('NFS5: блискавки (кольори вершин купола)', () => {
  it('без грози спалахів немає; сильна гроза — спалах, точка в карті 16×16, ближче до зеніту', () => {
    const calm = new Storm(lcg(1));
    for (let i = 0; i < 2000; i++) calm.step(1, 0.03);
    expect(calm.flash).toBe(false);
    const s = new Storm(lcg(2));
    let flashes = 0;
    let was = false;
    for (let i = 0; i < 3000; i++) {
      s.step(1, 0.9);
      if (s.flash && !was) {
        flashes++;
        expect(s.level).toBe(2);
        // ρ ≤ 0,3: |X − 7,5| ≤ 15·0,15 + 1.
        expect(Math.abs(s.x - 7.5)).toBeLessThanOrEqual(3.3);
        expect(Math.abs(s.y - 7.5)).toBeLessThanOrEqual(3.3);
      }
      was = s.flash;
    }
    expect(flashes).toBeGreaterThan(5);
  });

  it('малювальник світлить вершини біля точки удару до межі ltmp і повертає карту після спалаху', () => {
    const s = new Storm(lcg(3));
    while (!s.flash) s.step(1, 0.2);
    const limits = new Uint8Array(49 * 3).fill(200);
    const p = new LightningPainter(limits, lcg(4));
    const base = new Float32Array(16 * 16 * 4).fill(50);
    const colors = base.slice();
    let max = 0;
    for (let i = 0; i < 300; i++) {
      if (!p.active) colors.set(base);
      p.call(s, colors, 1);
      s.step(1, 0); // нових ударів немає
      for (let n = 0; n < colors.length; n += 4) max = Math.max(max, colors[n]);
      // Альфа не змінюється, межа ltmp не перевищується.
      for (let n = 3; n < colors.length; n += 4) expect(colors[n]).toBe(50);
      for (let n = 0; n < colors.length; n += 4) expect(colors[n]).toBeLessThanOrEqual(200);
    }
    expect(max).toBe(200);
    expect(p.active).toBe(false);
  });
});
