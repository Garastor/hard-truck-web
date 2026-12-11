import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseCrp } from '@nfs5/formats/crp';
import { buildRainDrops, glassFrom, windshieldPoints } from '@nfs5/render/rainDrops';
import { NFS5_DIR } from '../gameDirs';

const file = `${NFS5_DIR}/GameData/CarModel/993.crp`;
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

describe('NFS5: краплі на лобовому склі (Wn)', () => {
  it.skipIf(!existsSync(file))('скло 993 з запису Wn, кількість за дощем і площею, краплі в межах скла', () => {
    const pts = windshieldPoints(parseCrp(new Uint8Array(readFileSync(file))))!;
    expect(pts.length).toBe(4);
    const g = glassFrom(pts);
    // Верх (±0,50; 1,257), низ (±0,63; 0,897): ширина верху 1,0, площа ≈ 0,49.
    expect(g.width).toBeCloseTo(1.0, 2);
    expect(g.area).toBeCloseTo(0.49, 1);
    expect(g.up.y).toBeGreaterThan(0.5);
    // Скло нахилене назад: угору — до салону (z порту зменшується).
    expect(g.up.z).toBeLessThan(0);
    const drops = buildRainDrops(pts, null, lcg(5));
    for (let i = 0; i < 120; i++) drops.update(1 / 30, 1, 0, 10, true);
    const n = drops.count();
    expect(n).toBeGreaterThan(40);
    expect(n).toBeLessThanOrEqual(Math.trunc(150 * g.area));
    // Без дощу — зникають (альфа спадає з віку 60).
    for (let i = 0; i < 600; i++) drops.update(1 / 30, 0, 0, 10, true);
    expect(drops.count()).toBe(0);
  });
});
