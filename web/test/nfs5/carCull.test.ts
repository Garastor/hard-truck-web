/** Відсікання граней машини — за блоком стану матеріалу (`mt`+0x110): скло кабріолета видно й зсередини. */
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseCrp } from '@nfs5/formats/crp';
import { parseTpg } from '@nfs5/formats/tpg';
import { buildCar } from '@nfs5/render/crpScene';

const DIR = 'D:/Games/Need For Speed - Porsche Unleashed/GameData/CarModel/';
const has = existsSync(DIR + '356_1.crp');

describe('NFS5: двобічні матеріали машини', () => {
  it.skipIf(!has)('356 Speedster, 356, 550, Boxster: матеріали з cull 0 — обидва боки, з відсіканням — лицьовий', () => {
    for (const [name, style] of [['356A', 10], ['356_1', 1], ['550', 0], ['boxster', 0]] as const) {
      const crp = parseCrp(new Uint8Array(readFileSync(`${DIR}${name}.crp`)));
      const windows = crp.materials.filter((m) => m.name === 'CarWindow');
      expect(windows.length, name).toBeGreaterThan(0);
      expect(windows.some((m) => m.cull === 0), name).toBe(true);
      expect(crp.materials.some((m) => m.cull === 1), name).toBe(true);
      const tpg = parseTpg(new Uint8Array(readFileSync(`${DIR}${name}.tpg`)));
      const car = buildCar(crp, tpg, tpg.styles[style] ?? null, new Map(), { driver: null, merge: false, roofDown: true });
      const sides = new Map<string, Set<THREE.Side>>();
      car.group.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (!(o as THREE.Mesh).isMesh || !m || Array.isArray(m)) return;
        const def = m.userData.def as { name: string; cull?: number } | undefined;
        if (!def) return;
        expect(m.side, `${name} ${def.name}`).toBe(def.cull === 0 ? THREE.DoubleSide : THREE.FrontSide);
        if (!sides.has(def.name)) sides.set(def.name, new Set());
        sides.get(def.name)!.add(m.side);
      });
      // Рамки, скло й дзеркало кабріолетів — двобічні.
      expect([...sides.values()].some((s) => s.has(THREE.DoubleSide)), name).toBe(true);
    }
  });
});
