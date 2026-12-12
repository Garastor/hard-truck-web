import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { articleMeshes, articleTransform, parseCrp } from '@nfs5/formats/crp';
import { FLARE_RECORD, parseFlareDat } from '@nfs5/formats/flareDat';
import { isTemplate, uvAxesInUnit, uvInUnit } from '@nfs5/render/crpScene';
import { occluded, trackFlarePoints, trackOccluders } from '@nfs5/render/trackFlares';
import { NFS5_DIR } from '../gameDirs';

const DAT = join(NFS5_DIR, 'GameData', 'Render', 'flare.dat');
const AUTOBAHN = join(NFS5_DIR, 'GameData', 'Track', 'autobahn.crp');
const ALPS = join(NFS5_DIR, 'GameData', 'Track', 'alps.crp');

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

  it.skipIf(!existsSync(AUTOBAHN))('Autobahn: 62 оклюдери `Vis ` (стіни в плані XZ) ховають відблиски за ними', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(AUTOBAHN)));
    const occ = trackOccluders(crp);
    expect(occ.length / 4).toBe(62);
    // Відрізок поперек середини першої стіни її перетинає, такий самий поза кінцем стіни — ні.
    const [ax, az, bx, bz] = occ.subarray(0, 4);
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, nx = -(bz - az) / 4, nz = (bx - ax) / 4;
    expect(occluded(occ.subarray(0, 4), mx - nx, mz - nz, mx + nx, mz + nz)).toBe(true);
    const ox = bx + (bx - ax), oz = bz + (bz - az);
    expect(occluded(occ.subarray(0, 4), ox - nx, oz - nz, ox + nx, oz + nz)).toBe(false);
  });

  it.skipIf(!existsSync(AUTOBAHN))('Autobahn: ялинки (`fhpt`) без повтору UV — обрізання на краю, без «хрестиків» над верхівками', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(AUTOBAHN)));
    const meshes = crp.articles.flatMap((a) => articleMeshes(crp, a, 0)).filter((m) => crp.materials[m.material]?.texture === 'fhpt');
    expect(meshes.length).toBeGreaterThan(50);
    expect(uvInUnit(meshes)).toBe(true);
    // Дорога повторює текстуру — їй лишається повтор.
    const road = crp.articles.flatMap((a) => articleMeshes(crp, a, 0)).filter((m) => m.uvs.some((v) => v > 1.5));
    expect(uvInUnit(road)).toBe(false);
  });

  it.skipIf(!existsSync(ALPS))('Alps: смуга `cem3` біля серпантину — повтор лише по u, по v обрізання (без «дроту» над горами)', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(ALPS)));
    const meshes = crp.articles.flatMap((a) => articleMeshes(crp, a, 0)).filter((m) => crp.materials[m.material]?.texture === 'cem3');
    expect(meshes.length).toBeGreaterThan(10);
    expect(uvAxesInUnit(meshes)).toEqual([false, true]);
    expect(uvInUnit(meshes)).toBe(false);
  });
});
