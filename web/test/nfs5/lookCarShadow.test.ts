import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { parseFsh } from '@nfs5/formats/fsh';
import { buildCarShadow, cellsForDistance } from '@nfs5/render/carShadow';
import { NFS5_DIR } from '../gameDirs';

const COMMON = `${NFS5_DIR}/GameData/Render/common.fsh`;

describe('NFS5: тінь машини (SHAD, FESH)', () => {
  it.skipIf(!existsSync(COMMON))('SHAD і FESH у common.fsh: чорні, альфа 136/187 усередині, 34 у рамці, 0 у куті', () => {
    const f = parseFsh(new Uint8Array(readFileSync(COMMON)));
    for (const [name, inner] of [['SHAD', 136], ['FESH', 187]] as const) {
      const im = f.images.find((i) => i.name.trim() === name)!;
      expect([im.width, im.height], name).toEqual([64, 64]);
      const a = (x: number, y: number) => im.rgba[(y * 64 + x) * 4 + 3];
      expect(a(32, 32), name).toBe(inner);
      expect(a(32, 0), name).toBe(34);
      expect(a(0, 0), name).toBe(0);
      expect(im.rgba[(32 * 64 + 32) * 4], name).toBe(0);
    }
  });

  it('сітка за відстанню: 6 зблизька, 1 далеко (n = 6 − round(d²·0,01), 0 → 1)', () => {
    expect(cellsForDistance(0)).toBe(6);
    expect(cellsForDistance(10)).toBe(5);
    expect(cellsForDistance(23)).toBe(1);
    expect(cellsForDistance(100)).toBe(1);
  });

  const flat = (y: number) => ({ y, nx: 0, ny: 1, nz: 0 });
  const ys = (s: ReturnType<typeof buildCarShadow>, n: number) => {
    const pos = s.object.geometry.attributes.position.array as Float32Array;
    return Array.from({ length: n }, (_, i) => pos[i * 3 + 1]);
  };

  it('прямокутник лягає на дорогу під вузлом, а де вона далі 1,5 м — на площину дороги під центром', () => {
    const s = buildCarShadow(null);
    const matrix = new THREE.Matrix4().makeTranslation(10, 2, 5);
    s.update({ matrix, halfWidth: 1, halfLength: 2, cameraDistance: 0, ground: (x) => flat(x <= 10.01 ? 1.5 : -5) });
    const pos = s.object.geometry.attributes.position.array as Float32Array;
    expect(s.object.geometry.drawRange.count).toBe(6 * 6 * 6);
    expect([pos[0], pos[2]]).toEqual([9, 3]);
    for (const y of ys(s, 49)) expect(y).toBeCloseTo(1.52); // край моста: і над прірвою — рівень дороги
    // Сфера меж — лише за записаними вузлами (не за нульовими з решти буфера).
    const bs = s.object.geometry.boundingSphere!;
    expect(bs.center.distanceTo(new THREE.Vector3(10, 1.52, 5))).toBeLessThan(0.01);
    expect(bs.radius).toBeLessThan(2.5);
    expect(s.object.frustumCulled).toBe(true);
    s.update({ matrix, halfWidth: 1, halfLength: 2, floor: -0.5 });
    expect(s.object.geometry.drawRange.count).toBe(6);
    expect(ys(s, 4)[0]).toBeCloseTo(1.52); // меню: підлога машини
  });

  it('у повітрі, на боці й на даху тінь лишається на схилі під машиною', () => {
    const slope = (x: number) => 3 + 0.2 * x;
    const n = new THREE.Vector3(-0.2, 1, 0).normalize();
    const ground = (x: number, _z: number, top: number) => (slope(x) <= top ? { y: slope(x), nx: n.x, ny: n.y, nz: n.z } : null);
    for (const height of [0.5, 3, 12])
      for (const roll of [0, 0.7, Math.PI / 2, Math.PI])
        for (const pitch of [0, 1, Math.PI])
          for (const cameraDistance of [0, 50]) {
            const s = buildCarShadow(null);
            const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, 0.4, roll)).setPosition(4, slope(4) + height, -7);
            s.update({ matrix, halfWidth: 1, halfLength: 2, floor: -0.5, cameraDistance, ground });
            const pos = s.object.geometry.attributes.position.array as Float32Array;
            const count = cameraDistance ? 4 : 49;
            let cx = 0;
            for (let i = 0; i < count; i++) {
              expect(pos[i * 3 + 1]).toBeCloseTo(slope(pos[i * 3]) + 0.02, 3);
              cx += pos[i * 3] / count;
            }
            expect(cx).toBeCloseTo(4, 3); // рівно під центром
          }
  });

  it('над провалом без землі тримається остання площина дороги, далі 10 м тіні немає', () => {
    const s = buildCarShadow(null);
    const at = (x: number) => s.update({ matrix: new THREE.Matrix4().makeTranslation(x, 1, 0), halfWidth: 1, halfLength: 2, cameraDistance: 0, ground: (gx) => (gx < 0 ? flat(0) : null) });
    at(5);
    expect(s.object.visible).toBe(false);
    at(-0.5);
    at(3);
    expect(s.object.visible).toBe(true);
    for (const y of ys(s, 49)) expect(y).toBeCloseTo(0.02);
    at(12);
    expect(s.object.visible).toBe(false);
  });
});
