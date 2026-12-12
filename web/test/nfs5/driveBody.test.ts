/**
 * Кузов NFS5 (`0x499a70`): тангаж від гальма й газу, крен у повороті, хід коліс на нерівностях — без пружин, за
 * зануренням точок коліс. Числа — з реверсу й телеметрії оригіналу (993: гальмо −10,8 м/с² → клювок ≈ 2,7°).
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
/** Рівна земля; `bump(x, z)` — додаткова висота. */
const ground = (bump: (x: number, z: number) => number = () => 0) =>
  ({
    height: (x: number, z: number, _t: number, o: Hit) => {
      o.y = bump(x, z); o.nx = 0; o.ny = 1; o.nz = 0; o.material = 0;
      return o;
    },
  }) as unknown as Ground;

const make = () => {
  const car = new Car(carSpec(parseSim(read('Simulation/CarData/993coupe36.sim')), GEO));
  car.random = () => 0.5;
  return car;
};
const deg = (x: number) => (x * 180) / Math.PI;

describe.skipIf(!has)('NFS5: кузов і підвіска', () => {
  it('гальмо — ніс униз ≈ 2,7°, передні колеса в арки; газ — ніс угору', () => {
    const g = ground();
    const car = make();
    car.place(g, 0, 0, 0, 0, 1);
    car.vel[2] = 30;
    car.controls.brake = 1;
    for (let i = 0; i < 0.5 / STEP; i++) car.step(g, null);
    expect(deg(car.pitch)).toBeGreaterThan(2);
    expect(deg(car.pitch)).toBeLessThan(3.5);
    // Кузов не прилипає: просвіт c (0x49a900) піднімає його, тож передні колеса йдуть в арки лише на 2–3 см.
    expect(car.wheels[0].compression).toBeGreaterThan(0.02);
    expect(car.wheels[2].compression).toBeLessThan(-0.03);
    // Хід — у межах: стиснення до (f57 − f56)·0,9, відбій до −1,6·f57.
    for (const w of car.wheels) expect(Math.abs(w.compression)).toBeLessThan(0.11 * 1.6);
    car.controls.brake = 0;
    car.controls.throttle = 1;
    for (let i = 0; i < 1 / STEP; i++) car.step(g, null);
    expect(deg(car.pitch)).toBeLessThan(-0.3);
  });

  it('поворот уліво — крен на правий (зовнішній) бік, і в суперника теж', () => {
    const g = ground();
    const car = make();
    car.place(g, 0, 0, 0, 0, 1);
    car.vel[2] = 20;
    car.controls.throttle = 0.35;
    car.controls.steer = -0.5;
    for (let i = 0; i < 2 / STEP; i++) car.step(g, null);
    expect(deg(car.roll)).toBeGreaterThan(1.5);
    expect(car.wheels[1].compression).toBeGreaterThan(car.wheels[0].compression);
    // Суперник — та сама модель (в оригіналі AI теж `0x499a70`): крен на зовнішній бік.
    const ai = make();
    ai.human = false;
    ai.place(g, 0, 0, 0, 0, 1);
    ai.vel[2] = 20;
    ai.controls.throttle = 0.35;
    ai.controls.steer = -0.5;
    for (let i = 0; i < 2 / STEP; i++) ai.step(g, null);
    expect(deg(ai.roll)).toBeGreaterThan(1.5);
  });

  it('уступ під лівим боком — кузов стійкий', () => {
    // Лівий бік (x > 0) на 6 см вище — колеса ходять, кути скінченні й малі.
    const g = ground((x) => (x > 0 ? 0.06 : 0));
    const car = make();
    car.place(g, 0, 0, 0, 0, 1);
    car.vel[2] = 10;
    for (let i = 0; i < 2 / STEP; i++) car.step(g, null);
    expect(Number.isFinite(car.pitch + car.roll)).toBe(true);
    expect(Math.abs(deg(car.roll))).toBeLessThan(5);
    expect(Math.abs(deg(car.pitch))).toBeLessThan(1);
  });
});
