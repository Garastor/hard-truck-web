/**
 * Перекидання (`0x496610` → `0x495f30`, `0x49fd30`, `0x40f740`): нахилена машина, що торкається землі кузовом, —
 * тверде тіло з кутовою швидкістю й поштовхами в точках кузова; на даху глохне й через ≈2,5 с просить скидання;
 * нахилена, але на колесах — сама стає й вертається до кінематики. Звичайна їзда тверде тіло не вмикає.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { Car, OVERTURN_WAIT, STEP } from '@nfs5/physics/car';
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
const flat = {
  height: (_x: number, _z: number, _t: number, o: Hit) => {
    o.y = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.material = 0;
    return o;
  },
} as unknown as Ground;

const make = () => {
  const car = new Car(carSpec(parseSim(read('Simulation/CarData/996coupe34.sim')), GEO));
  car.random = () => 0.5;
  car.place(flat, 0, 0, 0, 0, 1);
  return car;
};
/** Кузов, повернутий на кут a навколо осі «уперед» (+z): вісь «вгору» — (−sin a, cos a, 0). */
const tilt = (car: Car, a: number, y: number) => {
  car.pos[1] = y;
  car.setBody([Math.cos(a), Math.sin(a), 0], [-Math.sin(a), Math.cos(a), 0], [0, 0, 1], [0, 0, 0]);
  if (!car.free) throw new Error('не тверде тіло');
};
const upY = (car: Car) => {
  const [x, , z] = car.q;
  return 1 - 2 * (x * x + z * z);
};

describe.skipIf(!has)('NFS5: перекидання', () => {
  it('догори колесами падає на дах, глохне, лежить і через ≈2,5 с просить скидання', () => {
    const car = make();
    car.rpm = 3000;
    tilt(car, 3, 2.5);
    let reset = -1;
    for (let i = 0; i < 5 / STEP && reset < 0; i++) {
      car.step(flat, null);
      if (car.needsReset) reset = i * STEP;
    }
    expect(upY(car)).toBeLessThan(-0.5);
    expect(car.stalled).toBe(true);
    expect(car.rpm).toBe(0);
    // Лежить на даху: не провалюється й не підстрибує.
    expect(car.pos[1]).toBeGreaterThan(0.3);
    expect(car.pos[1]).toBeLessThan(1.6);
    expect(Math.hypot(...car.vel)).toBeLessThan(0.5);
    expect(reset).toBeGreaterThan(OVERTURN_WAIT - 0.1);
    expect(reset).toBeLessThan(OVERTURN_WAIT + 1);
    // Газ на даху не везе.
    car.controls.throttle = 1;
    const x0 = car.pos[0], z0 = car.pos[2];
    for (let i = 0; i < 1 / STEP; i++) car.step(flat, null);
    expect(Math.hypot(car.pos[0] - x0, car.pos[2] - z0)).toBeLessThan(0.3);
    // Скидання (`drive.resetCar` → place): знову на колесах, двигун живий, кінематика.
    car.place(flat, 0, 0, 0, 0, 1);
    expect(car.free || car.stalled || car.needsReset).toBe(false);
    for (let i = 0; i < 2 / STEP; i++) car.step(flat, null);
    expect(car.forwardSpeed).toBeGreaterThan(5);
  });

  it('нахилена на 30° на колесах — стає сама й вертається до кінематики', () => {
    const car = make();
    // Крен 30° кінематикою: колесо одного боку на землі, up·n = 0,87 < 0,939 — `vertical` переводить у тверде тіло.
    car.roll = 0.52;
    car.pos[1] = 0.62;
    (car as unknown as { orient(): void }).orient();
    let entered = false, back = -1;
    for (let i = 0; i < 3 / STEP; i++) {
      car.step(flat, null);
      entered ||= car.free;
      if (entered && back < 0 && !car.free) back = i * STEP;
    }
    expect(entered).toBe(true);
    expect(back).toBeGreaterThanOrEqual(0);
    expect(car.stalled).toBe(false);
    expect(car.needsReset).toBe(false);
    expect(upY(car)).toBeGreaterThan(0.99);
    // Далі їде.
    car.controls.throttle = 1;
    for (let i = 0; i < 2 / STEP; i++) car.step(flat, null);
    expect(car.forwardSpeed).toBeGreaterThan(5);
  });

  it('звичайна їзда (газ, гальмо, кермо, ручник) тверде тіло не вмикає', () => {
    const car = make();
    const c = car.controls;
    for (let i = 0; i < 12 / STEP; i++) {
      const t = i * STEP;
      c.throttle = t < 6 ? 1 : 0;
      c.brake = t >= 6 && t < 8 ? 1 : 0;
      c.steer = Math.sin(t * 1.3);
      c.handbrake = t > 9 && t < 10;
      car.step(flat, null);
      expect(car.free, `t = ${t.toFixed(2)}`).toBe(false);
    }
    expect(car.stalled).toBe(false);
  });
});
