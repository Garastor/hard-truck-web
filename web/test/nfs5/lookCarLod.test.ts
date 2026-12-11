import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { carLodIndex, carScreenSize } from '@nfs5/render/carLod';

describe('NFS5: рівні деталізації машини за розміром на екрані (0x439f90)', () => {
  it('CarDetail 2, N = 7: S > 59 → 2, 39…59 → 3, 26…39 → 4, 3…26 → 5, ≤ 3 — не малюється', () => {
    expect([100, 50, 30, 10, 4].map((s) => carLodIndex(s, 2, 7))).toEqual([2, 3, 4, 5, 5]);
    expect(carLodIndex(3, 2, 7)).toBeNull();
  });
  it('CarDetail 0/1: від 3 до 6; трафік (N = 4): від 0, без квадрата', () => {
    expect([100, 30, 15, 5].map((s) => carLodIndex(s, 0, 7))).toEqual([3, 4, 5, 6]);
    expect([100, 40, 10].map((s) => carLodIndex(s, 2, 4))).toEqual([0, 1, 2]);
  });
  it('S: зблизька велике, здалеку мале, камера позаду точок — Infinity', () => {
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 1000);
    const box = new THREE.Box3(new THREE.Vector3(-0.9, 0, -2.1), new THREE.Vector3(0.9, 1.3, 2.1));
    const at = (z: number) => {
      cam.position.set(0, 1, z);
      cam.lookAt(0, 0.6, 0);
      cam.updateMatrixWorld();
      return carScreenSize(cam, new THREE.Matrix4(), box);
    };
    expect(at(-8)).toBeGreaterThan(at(-30));
    expect(at(-300)).toBeLessThan(3);
    expect(at(-1)).toBe(Infinity);
  });
});
