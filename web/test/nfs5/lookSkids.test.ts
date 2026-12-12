import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { parseFsh } from '@nfs5/formats/fsh';
import { buildSkidMarks, skidColor, skidIntensity, SKID_TICK } from '@nfs5/render/skidMarks';
import { NFS5_DIR } from '../gameDirs';

const COMMON = `${NFS5_DIR}/GameData/Render/common.fsh`;

describe('NFS5: сліди шин (SKDP)', () => {
  it('інтенсивність: передні з ковзання 0,1, задні з 0,5; вода й сніг — 0,7 завжди', () => {
    expect(skidIntensity(0.1, true, 1)).toBe(0);
    expect(skidIntensity(0.55, true, 1)).toBeCloseTo(0.5);
    expect(skidIntensity(0.5, false, 1)).toBe(0);
    expect(skidIntensity(0.75, false, 1)).toBeCloseTo(0.5);
    expect(skidIntensity(0, false, 6)).toBe(0.7);
    expect(skidIntensity(0, true, 9)).toBe(0.7);
  });

  it('колір за поверхнею (таблиця 0x5d00a8)', () => {
    expect(skidColor(1)).toEqual([0, 0, 0, 255]);
    expect(skidColor(3)).toEqual([0x78, 0x5c, 0x27, 255]);
    expect(skidColor(6)).toEqual([0x59, 0x59, 0x59, 0xb6]);
    expect(skidColor(9)).toEqual([0xb3, 0xb3, 0xb3, 0x96]);
    expect(skidColor(12)).toBeNull();
  });

  it.skipIf(!existsSync(COMMON))('SKDP 32×32 білий, альфа лише поперек; смуга шириною 1,5 × шина, пара раз на 8 тіків', () => {
    const f = parseFsh(new Uint8Array(readFileSync(COMMON)));
    const im = f.images.find((i) => i.name.trim() === 'SKDP')!;
    expect([im.width, im.height]).toEqual([32, 32]);
    const a = (x: number, y: number) => im.rgba[(y * 32 + x) * 4 + 3];
    expect(a(0, 5)).toBeLessThan(30);
    expect(a(16, 5)).toBeGreaterThan(a(0, 5));
    for (let y = 0; y < 32; y++) expect(a(16, y)).toBe(a(16, 0));

    const skids = buildSkidMarks(f)!;
    const car = skids.car(225);
    const dir = new THREE.Vector3(0, 0, 1);
    const pos = new THREE.Vector3();
    const wheels = [0, 1, 2, 3].map((i) => ({ pos: new THREE.Vector3(), slip: i >= 2 ? 1 : 0, surface: 1, front: i < 2 }));
    // 1 с прямо зі швидкістю 10 м/с, задні колеса буксують.
    for (let t = 0; t < 64; t++) {
      pos.set(0, 0, t * SKID_TICK * 10);
      wheels.forEach((w, i) => w.pos.set(i % 2 ? 0.8 : -0.8, 0, pos.z));
      car.update(wheels, dir, SKID_TICK);
    }
    const meshes = skids.object.children as THREE.Mesh[];
    expect(meshes.length).toBe(2); // лише задні колеса
    const g = meshes[0].geometry;
    const p = g.getAttribute('position');
    const width = Math.hypot(p.getX(1) - p.getX(0), p.getZ(1) - p.getZ(0));
    expect(width).toBeCloseTo(0.3375, 4);
    const c = g.getAttribute('color');
    expect(c.getW(0)).toBe(0); // перша пара — прозора
    expect(c.getW(2)).toBeCloseTo(1);
    // 64 тіки: 2 пари на старті + по одній на кожні 8 тіків.
    expect(g.drawRange.count / 6 + 1).toBeGreaterThanOrEqual(9);
    expect(g.drawRange.count / 6 + 1).toBeLessThanOrEqual(11);
  });
});
