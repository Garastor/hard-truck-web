/**
 * Нахил трафіку за дорогою (баг: «на підйомах трафік стоїть горизонтально»): кузов `Car.carry` з `default.sim`
 * їде кінематично через перехід «рівно → підйом» і гребінь — тангаж має йти за ухилом дороги; на гребені на швидкості
 * кузов не злітає (раніше відривався, кути застигали, після приземлення ніс бив униз до 0,67 рад).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { Car, STEP } from '@nfs5/physics/car';
import type { Ground } from '@nfs5/physics/ground';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
/** Мікроавтобус: колісна база ≈ 2,9 м. */
const VAN: CarGeometry = {
  wheels: [[0.8, 0.33, 1.45], [-0.8, 0.33, 1.45], [0.8, 0.33, -1.45], [-0.8, 0.33, -1.45]],
  wheelRadius: 0.33,
  size: [1.9, 2.0, 4.8],
};
/** Профіль уздовж +z: y(z) кусково-лінійний за точками [z, y]. */
const profile = (pts: [number, number][]) => {
  const at = (z: number) => {
    if (z <= pts[0][0]) return { y: pts[0][1], k: 0 };
    for (let i = 1; i < pts.length; i++) {
      const [z0, y0] = pts[i - 1], [z1, y1] = pts[i];
      if (z <= z1) { const k = (y1 - y0) / (z1 - z0); return { y: y0 + k * (z - z0), k }; }
    }
    return { y: pts[pts.length - 1][1], k: 0 };
  };
  const ground = { height: (_x: number, z: number, _t: number, o: { y: number; nx: number; ny: number; nz: number; material: number }) => {
    const { y, k } = at(z);
    const l = Math.hypot(1, k);
    o.y = y; o.nx = 0; o.ny = 1 / l; o.nz = -k / l; o.material = 0;
    return o;
  } } as unknown as Ground;
  return { ground, at };
};

describe.skipIf(!has)('NFS5: нахил трафіку', () => {
  const sim = has ? parseSim(read('Simulation/CarData/default.sim')) : null;

  for (const [name, pts] of [
    ['підйом 12°', [[0, 0], [40, 0], [140, 21.3]]],
    ['гребінь +1° → −9°', [[0, 0], [60, 1], [160, -15]]],
    ['спуск 10°', [[0, 0], [40, 0], [140, -17.6]]],
    ['гребінь +5° → −12° на 19 м/с', [[0, 0], [60, 5.2], [160, -16]]],
  ] as [string, [number, number][]][]) {
    it(`${name}: тангаж ≈ ухил дороги (≤ 0,04 рад через 1 с після зміни ухилу)`, () => {
      const { ground, at } = profile(pts);
      const car = new Car(carSpec(sim!, VAN, false));
      const v = name.includes('19 м/с') ? 19 : 14;
      let z = 0, worst = 0, first = true;
      for (let i = 0; i < 9 / STEP; i++) {
        z += v * STEP;
        car.carry(ground, 0, at(z).y, z, 0, v, first);
        first = false;
        // Ухил між осями (база 2,9 м) — кут дороги під машиною.
        const slope = Math.atan2(at(z + 1.45).y - at(z - 1.45).y, 2.9);
        const settled = pts.every(([pz]) => Math.abs(z - pz) > v * 1);
        if (settled) worst = Math.max(worst, Math.abs(car.pitch + slope));
      }
      expect(worst).toBeLessThan(0.04);
    });
  }
});
