/**
 * Старт заїзду (`0x49dd20`, `0x49e440`, `0x4a1dc0`): до тіку 448 машина стоїть на нейтралі — газ крутить оберти, кермо
 * повертає колеса; на старті автомат вмикає першу, і оберти старту переходять у рушання через зчеплення, що ковзає.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { Car, STEP } from '@nfs5/physics/car';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { COUNTDOWN } from '@nfs5/race/race';
import type { Ground } from '@nfs5/physics/ground';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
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

const make = (name: string) => {
  const car = new Car(carSpec(parseSim(new Uint8Array(readFileSync(join(GAME, `Simulation/CarData/${name}.sim`)))), GEO));
  car.random = () => 0.5;
  car.place(flat, 0, 0, 0, 0, 1);
  return car;
};

/** Відлік із газом `thr` до старту, далі повний газ; час до 100 км/год, с. */
const launch = (name: string, thr: number) => {
  const car = make(name);
  car.controls.throttle = thr;
  car.held = true;
  for (let t = 0; t < COUNTDOWN; t += STEP) car.step(flat, null);
  const rpm = car.rpm;
  car.held = false;
  car.controls.throttle = 1;
  for (let i = 1; i < 20 / STEP; i++) {
    car.step(flat, null);
    if (car.forwardSpeed * 3.6 >= 100) return { rpm, t100: i * STEP };
  }
  return { rpm, t100: Infinity };
};

describe.skipIf(!has)('NFS5: старт заїзду', () => {
  it('до кінця відліку стоїть: газ крутить оберти, кермо повертає колеса', () => {
    const car = make('996coupe34');
    const x0 = car.pos[0], z0 = car.pos[2];
    car.controls.throttle = 1;
    car.controls.steer = 1;
    car.held = true;
    let maxRpm = 0;
    for (let t = 0; t < COUNTDOWN; t += STEP) {
      car.step(flat, null);
      maxRpm = Math.max(maxRpm, car.rpm);
      expect(Math.hypot(car.pos[0] - x0, car.pos[2] - z0)).toBeLessThan(1e-6);
      expect(car.gear).toBe(0);
    }
    expect(maxRpm).toBeGreaterThan(6000);
    expect(Math.abs(car.steerAngle)).toBeGreaterThan(0.1);
    // Без газу оберти спадають, машина так само стоїть.
    car.controls.throttle = 0;
    for (let i = 0; i < 64; i++) car.step(flat, null);
    expect(car.rpm).toBeLessThan(500);
    // Старт: автомат вмикає першу й рушає.
    car.held = false;
    car.controls.throttle = 1;
    car.controls.steer = 0;
    for (let i = 0; i < 64; i++) car.step(flat, null);
    expect(car.gear).toBeGreaterThanOrEqual(1);
    expect(car.forwardSpeed).toBeGreaterThan(3);
  });

  it('розгін 0–100 залежить від обертів старту: без газу — повільніше', () => {
    for (const name of ['996coupe34', '930Tcoupe33']) {
      const none = launch(name, 0), half = launch(name, 0.6), full = launch(name, 1);
      expect(none.rpm).toBeLessThan(100);
      expect(half.rpm).toBeGreaterThan(3500);
      expect(full.rpm).toBeGreaterThan(half.rpm);
      // Старт з низів програє ≈0,2–1,2 с; перегазування не швидше за середні оберти (буксування, обмежувач).
      expect(none.t100).toBeGreaterThan(half.t100 + 0.15);
      expect(full.t100).toBeGreaterThanOrEqual(half.t100 - 0.05);
    }
  });
});
