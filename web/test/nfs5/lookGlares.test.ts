import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { carGlareRecords, lampIntensities } from '@nfs5/render/carGlares';
import { NFS5_DIR } from '../gameDirs';

const rgb = (c: { r: number; g: number; b: number }) => [c.r, c.g, c.b].map((x) => Math.round(x * 255));

const CAR = join(NFS5_DIR, 'GameData', 'CarModel', '993.crp');

describe.skipIf(!existsSync(CAR))('NFS5 відблиски ламп (ef)', () => {
  if (!existsSync(CAR)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const crp = parseCrp(new Uint8Array(readFileSync(CAR)));

  it('993: 10 записів × дзеркальна копія, лампи й кольори', () => {
    const r = carGlareRecords(crp);
    expect(r.length).toBe(20);
    const head = r.filter((g) => g.name === 'GlareHeadLight');
    expect(head.map((g) => g.lamp)).toEqual([0, 1]);
    expect(head[0].pos.x).toBeCloseTo(0.59, 2);
    expect(head[1].pos.x).toBeCloseTo(-0.59, 2);
    expect(head[0].pos.z).toBeCloseTo(1.81, 2); // перед машини порту — +z
    expect(head[0].normal.z).toBeGreaterThan(0.99); // світить уперед
    expect(head[0].size).toBeCloseTo(0.4, 2);
    expect(head[0].cone).toBe(true);
    expect(rgb(head[0].color1)).toEqual([255, 242, 168]);
    const brake = r.filter((g) => g.name === 'GlareBrake1');
    expect(brake.map((g) => g.lamp)).toEqual([2, 3]);
    expect(brake[0].normal.z).toBeLessThan(0); // світить назад
    expect(rgb(brake[0].color1)).toEqual([255, 0, 0]);
    expect(carGlareRecords(crp, true).length).toBeGreaterThan(20); // з блиском хрому
  });

  it('лампи: стоп 1 з гальмом, 0,6 як габарит; поворотники блимають у протифазі', () => {
    const a = lampIntensities({ headlights: true, brake: false, reverse: false, left: true, right: false, hazard: false, time: 0.1 });
    expect([a[0], a[1], a[4], a[6], a[5]]).toEqual([1, 1, 1, 0, 0]);
    expect(a[2]).toBeCloseTo(0.6, 5);
    const b = lampIntensities({ headlights: false, brake: true, reverse: true, left: true, right: false, hazard: false, time: 0.6 });
    expect([b[0], b[2], b[4], b[6], b[8]]).toEqual([0, 1, 0, 1, 1]);
  });
});
