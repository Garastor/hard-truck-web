import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { articleTransform, parseCrp } from '@nfs5/formats/crp';
import { FLARE_RECORD, parseFlareDat } from '@nfs5/formats/flareDat';
import { isTemplate } from '@nfs5/render/crpScene';
import { trackFlarePoints } from '@nfs5/render/trackFlares';
import { NFS5_DIR } from '../gameDirs';

const DAT = join(NFS5_DIR, 'GameData', 'Render', 'flare.dat');
const AUTOBAHN = join(NFS5_DIR, 'GameData', 'Track', 'autobahn.crp');

describe.skipIf(!existsSync(DAT))('NFS5 ліхтарі траси (flare.dat, ef тип 2)', () => {
  it('flare.dat: 39 записів по 0x8C до останнього байта, ідентифікатори відсортовані', () => {
    const raw = new Uint8Array(readFileSync(DAT));
    const defs = parseFlareDat(raw);
    expect(defs.length * FLARE_RECORD).toBe(raw.byteLength);
    expect(defs.length).toBe(39);
    expect(defs.map((d) => d.id)).toEqual([...defs.map((d) => d.id)].sort());
    expect(defs.every((d) => d.flags === 4)).toBe(true);
    const stry = defs.find((d) => d.id === 'stry')!;
    expect(stry.layers.map((l) => l?.texture)).toEqual(['GLAR', 'GLAR']);
    expect(stry.layers[0]!.color >>> 0).toBe(0x6fffffff);
    expect(stry.layers[1]!.color >>> 0).toBe(0x8aff8f4c);
    expect(stry.layers[0]!.size).toBeCloseTo(15.38, 2);
    expect(stry.layers[1]!.size).toBeCloseTo(73.85, 2);
    expect([stry.on, stry.off]).toEqual([0, 0]);
    const wrna = defs.find((d) => d.id === 'wrna')!;
    expect(wrna.layers[0]).toBeNull();
    expect([wrna.on, wrna.off]).toEqual([30, 30]);
    const lamp = defs.find((d) => d.id === 'lamp')!;
    expect(lamp.layers.map((l) => l?.texture)).toEqual(['SPIK', 'BLUR']);
  });

  it.skipIf(!existsSync(AUTOBAHN))('Autobahn: відблиски статей траси (без шаблонів), без дублікатів LOD', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(AUTOBAHN)));
    const matrixOf = (a: (typeof crp.articles)[number]) => {
      const tr = articleTransform(crp, a, 0);
      return tr ? new THREE.Matrix4().fromArray(tr) : null;
    };
    const pts = trackFlarePoints(crp, crp.articles.filter((a) => !isTemplate(crp, a, matrixOf(a))), matrixOf);
    const ids: Record<string, number> = {};
    for (const p of pts) ids[p.id] = (ids[p.id] ?? 0) + 1;
    expect(ids.stry).toBe(153);
    expect(ids.tuno).toBe(198);
    expect(ids.helw).toBe(74);
    expect(pts.length).toBe(463);
    // Напрям — угору (у 456 з 471 записів рівно (0, 1, 0)).
    expect(pts.filter((p) => p.dir.y > 0.99).length).toBeGreaterThan(440);
  });
});
