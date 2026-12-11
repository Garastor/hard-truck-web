import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseFsh } from '@nfs5/formats/fsh';
import { buildPrecipitation } from '@nfs5/render/precipitation';
import { NFS5_DIR } from '../gameDirs';

const file = `${NFS5_DIR}/GameData/Render/particle.fsh`;

describe('NFS5: опади (дощ і сніг навколо камери)', () => {
  it.skipIf(!existsSync(file))('кількість за інтенсивністю, ≤ 20 нових за кадр, частинки в об’ємі камери', () => {
    const p = buildPrecipitation(parseFsh(new Uint8Array(readFileSync(file))));
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(100, 5, 50);
    p.update(cam, 1 / 60, 1, 0.3);
    expect(p.counts()).toEqual([20, 20]);
    for (let i = 0; i < 40; i++) {
      cam.position.z -= 0.5;
      p.update(cam, 1 / 60, 1, 0.3);
    }
    // 1·300 − 0,5 → 300; 0,3·300 − 0,5 → 90.
    expect(p.counts()).toEqual([300, 90]);
    const local = new THREE.Vector3();
    for (const m of p.object.children as THREE.Mesh[]) {
      const a = m.geometry.getAttribute('position');
      for (let i = 0; i < m.geometry.drawRange.count; i += 3) {
        local.fromBufferAttribute(a, i);
        cam.worldToLocal(local);
        expect(Math.abs(local.x)).toBeLessThanOrEqual(15.01);
        expect(local.y).toBeGreaterThanOrEqual(-3.6);
        expect(local.y).toBeLessThanOrEqual(10.01);
        expect(-local.z).toBeGreaterThanOrEqual(0.99);
        expect(-local.z).toBeLessThanOrEqual(30.01);
      }
    }
    // Малою інтенсивністю (n < 3) — нуль нових; зайві зникають лише при обгортанні.
    p.update(cam, 1 / 60, 0.005, 0);
    expect(p.counts()[0]).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) p.update(cam, 1 / 60, 0.005, 0);
    expect(p.counts()[0]).toBe(0);
  });
});
