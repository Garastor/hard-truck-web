import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseCarDb } from '@nfs5/formats/carDb';
import { parseCarGauges, cockpitNeedles } from '@nfs5/formats/carGauges';
import { parseFsh } from '@nfs5/formats/fsh';
import { NFS5_DIR } from '../gameDirs';

const CAR = `${NFS5_DIR}/FEData/Data/nfs5.car`;
const DASH = `${NFS5_DIR}/GameData/DashHud`;

describe.skipIf(!existsSync(CAR))('NFS5 прилади машин (nfs5.car) і шкали DashHud', () => {
  if (!existsSync(CAR)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const raw = new Uint8Array(readFileSync(CAR));
  const db = parseCarDb(raw);
  const g = parseCarGauges(raw);
  const fsh = (f: string) => parseFsh(new Uint8Array(readFileSync(`${DASH}/${f}`)));

  it('993: шкали й стрілки як у fe_out.txt', () => {
    const i = db.findIndex((c) => c.crp === '993');
    expect(g[i].kmh).toEqual({ style: 4, units: 300, needle: 2, startAngle: -40, degreesPerUnit: 0.91, pivot: 18 });
    expect(g[i].tach).toEqual({ style: 6, units: 800, needle: 2, startAngle: -18, degreesPerUnit: 0.32, pivot: 18 });
    expect(g[i].tach0).toBeCloseTo(-0.37, 5);
    expect(g[i].speedo100).toBeCloseTo(0.07, 5);
    const n = cockpitNeedles(g[i], 0, 0);
    expect(n[11]).toBeCloseTo(0.37 * 2 * Math.PI, 4);
  });

  it('356 (перший запис) — як fe_out.txt: 200 поділок від −45° по 1,35°, тахометр стиль 1', () => {
    expect(g[0].kmh).toMatchObject({ style: 0, units: 200, startAngle: -45, degreesPerUnit: 1.35, pivot: 18 });
    expect(g[0].tach).toMatchObject({ style: 1, units: 600, startAngle: -48, degreesPerUnit: 0.5 });
  });

  it('стилі всіх машин є у файлах шкал і стрілок', () => {
    const tach = fsh('tach.fsh').images.length;
    const kmh = fsh('speedK.fsh').images.length;
    const mph = fsh('speedM.fsh').images.length;
    const needle = fsh('needle.fsh').images.length;
    const needle2 = fsh('needle2.fsh').images.length;
    for (const x of g) {
      expect(x.tach.style).toBeLessThan(tach);
      expect(x.kmh.style).toBeLessThan(kmh);
      expect(x.mph.style).toBeLessThan(mph);
      expect(x.tach.needle).toBeLessThan(Math.min(needle, needle2) - 1);
    }
    expect(fsh('needle.fsh').images[5]).toMatchObject({ width: 20, height: 20 });
  });
});
