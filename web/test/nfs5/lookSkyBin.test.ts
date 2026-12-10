/**
 * Атмосфера неба NFS5 (`Track/Sky/*.bin`) і слайси трас на файлах гри. Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atmosphereAt, parseSkyBin, weatherAt } from '@nfs5/formats/skyBin';
import { parseCrp } from '@nfs5/formats/crp';
import { nearestSlice, trackSlices } from '@nfs5/formats/slices';
import { NFS5_SKY } from '@nfs5/files';
import { NFS5_DIR } from '../gameDirs';

const DATA = join(NFS5_DIR, 'GameData');
const has = existsSync(join(DATA, 'Track/Sky'));
const bin = (t: string) => parseSkyBin(new Uint8Array(readFileSync(join(DATA, 'Track/Sky', NFS5_SKY[t].bin))));

describe.skipIf(!has)('NFS5: атмосфера неба', () => {
  it('усі .bin трас — версія 9, ключі впорядковано за слайсом', () => {
    for (const t of Object.keys(NFS5_SKY)) {
      const b = bin(t);
      expect(b.version, t).toBe(9);
      expect(b.horizon.cols, t).toBeGreaterThan(0);
      for (const keys of [b.weather, b.atmosphere])
        for (let k = 1; k < keys.length; k++) expect(keys[k].slice, t).toBeGreaterThan(keys[k - 1].slice);
    }
  });

  it('Alps: слайси, туман густішає від теплого до синього, сніг', () => {
    const slices = trackSlices(parseCrp(new Uint8Array(readFileSync(join(DATA, 'Track/alps.crp')))));
    expect(slices.length / 3).toBe(2105);
    expect(nearestSlice(slices, slices[30], 0, slices[32])).toBe(10);
    const b = bin('alps');
    const n = slices.length / 3;
    const fogs = b.atmosphere.map((k) => atmosphereAt(b, k.slice, n).worldFog);
    expect(Math.min(...fogs)).toBeLessThan(0.002);
    expect(Math.max(...fogs)).toBeGreaterThan(0.01);
    expect(b.atmosphere.some((k) => k.precip2 > 0)).toBe(true);
    const w = weatherAt(b, 0, n);
    expect(w).toBeGreaterThanOrEqual(0);
    expect(w).toBeLessThanOrEqual(1);
  });

  it('Monaco1 — без туману, чорне тло', () => {
    const b = bin('monaco1');
    for (const k of b.atmosphere) expect(atmosphereAt(b, k.slice, 1000).worldFog).toBeLessThanOrEqual(3e-6);
    const bg = [2, 1, 0].map((l) => b.backgrounds[l]).find((x) => x);
    if (bg && !bg.useSkyFog) expect(Math.max(...bg.a)).toBeLessThan(20);
  });
});
