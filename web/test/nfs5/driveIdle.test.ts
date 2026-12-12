/**
 * Машина без входів (газ, гальмо, ручник — 0) на 1-й передачі: оригінал (`0x49e440`) має мертву зону |ціль − |W|| < 125
 * об/хв — тяги немає, а коли колеса крутяться проти передачі (оберти від'ємні) — зупинка −v·32. Тож на схилі машина
 * не розганяється сама (раніше гальмування двигуном штовхало назад і розганяло до −97 км/год на 15°), а накат
 * закінчується повзанням уперед на межі зони ≈0,3 м/с — як у записах оригіналу (225753, 125045, 130044: 0,27…0,31 м/с).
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
const GEO: CarGeometry = {
  wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]],
  wheelRadius: 0.32,
  size: [1.77, 1.2, 4.4],
};
/** Площина y = tg(кут)·z (угору до +z). */
const slope = (deg: number) => {
  const t = Math.tan((deg * Math.PI) / 180);
  const l = Math.hypot(1, t);
  return { height: (_x: number, z: number, _t: number, o: { y: number; nx: number; ny: number; nz: number; material: number }) => {
    o.y = t * z; o.nx = 0; o.ny = 1 / l; o.nz = -t / l; o.material = 0;
    return o;
  } } as unknown as Ground;
};

describe.skipIf(!has)('NFS5: без входів', () => {
  const sim = has ? parseSim(read('Simulation/CarData/996cabrio34.sim')) : null;

  it('на схилі до 8° машина не розганяється сама (30 с, автомат і ручна)', () => {
    for (const deg of [0, 3, 8])
      for (const dir of [1, -1])
        for (const auto of [true, false]) {
          const car = new Car(carSpec(sim!, GEO));
          car.automatic = auto;
          const g = slope(deg);
          car.place(g, 0, 0.32, 0, 0, dir);
          car.shift(1);
          let max = 0;
          for (let i = 0; i < 30 / STEP; i++) {
            car.step(g, null);
            if (i > 32) max = Math.max(max, Math.abs(car.forwardSpeed));
          }
          expect(max, `${deg}° ${dir} ${auto}`).toBeLessThan(0.36);
        }
  });

  it('схил (0x49f0c0): на нейтралі котиться з g/2·sin; на 15° униз на 1-й гальмування двигуном тримає швидкість', () => {
    // Нейтраль на 5,7°: прискорення ≈ 4,9·sin(5,7°) = 0,49 м/с² мінус згасання нейтралі (·0,998/тік).
    {
      const car = new Car(carSpec(sim!, GEO));
      const g = slope(5.7);
      car.place(g, 0, 0.32, 0, 0, 1);
      car.shift(0);
      for (let i = 0; i < 32; i++) car.step(g, null);
      const v0 = car.forwardSpeed;
      for (let i = 0; i < 32; i++) car.step(g, null);
      const a = car.forwardSpeed - v0;
      expect(a).toBeLessThan(-0.35);
      expect(a).toBeGreaterThan(-0.55);
    }
    // 15° униз на 1-й без входів: котиться, але гальмування двигуном урівноважує схил — швидкість сходиться до
    // ≈10 м/с (≈4000 об/хв, 996), а не росте без меж.
    const car = new Car(carSpec(sim!, GEO));
    const g = slope(15);
    car.place(g, 0, 0.32, 0, 0, -1);
    car.shift(1);
    for (let i = 0; i < 50 / STEP; i++) car.step(g, null);
    const v50 = car.forwardSpeed;
    for (let i = 0; i < 10 / STEP; i++) car.step(g, null);
    expect(v50).toBeGreaterThan(5);
    expect(car.forwardSpeed).toBeLessThan(12);
    expect(Math.abs(car.forwardSpeed - v50)).toBeLessThan(0.6);
  });

  it('розгін, гальмо до нуля, відпустити все: стоїть 30 с (1-ша й задня, автомат і ручна)', () => {
    for (const auto of [true, false])
      for (const rev of [false, true]) {
        const car = new Car(carSpec(sim!, GEO));
        car.automatic = auto;
        car.random = () => 0.5;
        const g = slope(0);
        car.place(g, 0, 0.32, 0, 0, 1);
        const c = car.controls;
        if (rev) {
          // Задня: автомат — гальмо на місці, ручна — передача −1. У задній педалі міняються місцями (`0x49dd20`).
          if (auto) {
            c.brake = 1;
            for (let i = 0; i < 8; i++) car.step(g, null);
          } else car.shift(-1);
          c.brake = 0;
        } else car.shift(1);
        // Розгін 3 с: у задній — педаль гальма, інакше газ.
        if (rev) c.brake = 1;
        else c.throttle = 1;
        for (let i = 0; i < 3 / STEP; i++) car.step(g, null);
        expect(car.forwardSpeed * (rev ? -1 : 1), 'розігналась').toBeGreaterThan(3);
        c.throttle = 0;
        // Зупинка: у задній гальмо — педаль газу.
        if (rev) (c.brake = 0), (c.throttle = 1);
        else c.brake = 1;
        // До зупинки (у задній автомата газ на місці перемикає на 1-шу й везе вперед — до переходу через нуль).
        for (let i = 0; i < 6 / STEP && car.forwardSpeed * (rev ? -1 : 1) > 0.01; i++) car.step(g, null);
        // Ще 4 тіки з педаллю — лише ручна: автомат на місці з педаллю законно перемикає (`0x49dd20`): газ у задній —
        // на 1-шу, гальмо на 1-шій — на задню, і рушає (схил `0x49f0c0` бере справжню педаль гальма, тож задня тягне).
        if (!auto) for (let i = 0; i < 4; i++) car.step(g, null);
        c.throttle = c.brake = 0;
        const gear = car.gear;
        let max = 0;
        for (let i = 0; i < 30 / STEP; i++) {
          car.step(g, null);
          max = Math.max(max, Math.abs(car.forwardSpeed));
        }
        expect(gear !== 0, `${auto} ${rev}: передача ${gear}`).toBe(true);
        // Задня автомата: газ на місці перемкнув на 1-шу, після переходу через нуль лишається повзання в мертвій зоні
        // (як накат оригіналу, ≤0,3 м/с) — не розгін.
        expect(max, `${auto ? 'автомат' : 'ручна'} ${rev ? 'задня' : '1-ша'}`).toBeLessThan(rev && auto ? 0.36 : 0.05);
      }
  });

  it('накат з 30 км/год на рівному: без розвороту назад, повзання на межі мертвої зони, як в оригіналі', () => {
    const car = new Car(carSpec(sim!, GEO));
    const g = slope(0);
    car.place(g, 0, 0.32, 0, 0, 1);
    car.shift(1);
    car.vel[2] = 8.3;
    let min = Infinity;
    for (let i = 0; i < 30 / STEP; i++) {
      car.step(g, null);
      min = Math.min(min, car.forwardSpeed);
    }
    expect(min).toBeGreaterThan(0);
    expect(car.forwardSpeed).toBeGreaterThan(0.25);
    expect(car.forwardSpeed).toBeLessThan(0.36);
  });
});
