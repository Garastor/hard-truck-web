/**
 * Задній хід: на R машина рушає назад з місця — на рівній, на спуску й угору (регресія: ліхтарі заднього ходу горіли,
 * а машина стояла). Схил `0x49f0c0` бере справжній байт гальма (клавіша «назад»), а не переставлену на R педаль.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { Car, STEP } from '@nfs5/physics/car';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import type { Ground } from '@nfs5/physics/ground';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
const GEO: CarGeometry = {
  wheels: [[0.69, 0.31, 1.19], [-0.69, 0.31, 1.19], [0.72, 0.31, -1.09], [-0.72, 0.31, -1.09]],
  wheelRadius: 0.31,
  size: [1.74, 1.3, 4.25],
};

type Hit = { y: number; nx: number; ny: number; nz: number; material: number };
/** Площина y = k·z: машина дивиться на +z, k < 0 — носом униз (назад — угору). */
const slope = (k: number) =>
  ({
    height: (_x: number, z: number, _t: number, o: Hit) => {
      const l = Math.hypot(k, 1);
      o.y = k * z; o.nx = 0; o.ny = 1 / l; o.nz = -k / l; o.material = 0;
      return o;
    },
  }) as unknown as Ground;

describe.skipIf(!has)('NFS5: задній хід', () => {
  it.each([
    ['автомат, рівна', true, 0],
    ['автомат, назад угору 2 %', true, -0.02],
    ['автомат, назад угору 6,5 %', true, -0.065],
    ['ручна, назад угору 6,5 %', false, -0.065],
    ['автомат, назад униз 8 %', true, 0.08],
  ] as const)('%s: R і «назад» — рушає назад', (_name, auto, k) => {
    const g = slope(k);
    const car = new Car(carSpec(parseSim(read('Simulation/CarData/996coupe34.sim')), GEO));
    car.random = () => 0.5;
    car.automatic = auto;
    car.place(g, 0, 0, 0, 0, 1);
    // Автомат вмикає R сам (стоїть і тиснуть гальмо), ручна — передачею R; «назад» — педаль гальма.
    if (!auto) car.shift(-1);
    car.controls.brake = 1;
    for (let i = 0; i < 2 / STEP; i++) car.step(g, null);
    expect(car.gear).toBe(-1);
    expect(car.forwardSpeed).toBeLessThan(-3);
    expect(car.rpm).toBeGreaterThan(1000);
  });
});
