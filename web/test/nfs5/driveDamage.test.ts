import { describe, expect, it } from 'vitest';
import { Damage } from '@nfs5/physics/damage';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { Car, STEP } from '@nfs5/physics/car';
import type { Ground } from '@nfs5/physics/ground';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { NFS5_DIR } from '../gameDirs';

const hasGame = existsSync(join(NFS5_DIR, 'GameData'));
const GEO: CarGeometry = {
  wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]],
  wheelRadius: 0.32,
  size: [1.77, 1.2, 4.4],
};
const FLAT = { height: (_x: number, _z: number, _t: number, o: { y: number; nx: number; ny: number; nz: number; material: number }) => {
  o.y = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.material = 0;
  return o;
} } as unknown as Ground;

describe('NFS5 пошкодження (physics/damage.ts)', () => {
  it('зона за нормаллю від перешкоди: машина дивиться вздовж +z (yaw 0), праворуч — −x', () => {
    expect(Damage.zoneOf(0, -1, 0)).toBe(1); // перешкода попереду
    expect(Damage.zoneOf(0, 1, 0)).toBe(5); // позаду
    expect(Damage.zoneOf(1, 0, 0)).toBe(3); // перешкода праворуч (−x) штовхає в +x
    expect(Damage.zoneOf(-1, 0, 0)).toBe(7); // ліворуч
    expect(Damage.zoneOf(-0.7, -0.7, 0)).toBe(0); // перед-ліво
    expect(Damage.zoneOf(0.7, -0.7, 0)).toBe(2); // перед-право
    expect(Damage.zoneOf(0, 0, 0, -1)).toBe(8); // дах
  });

  it('запис: поріг 10, d = сила/2 ≤ 100, максимум, а не сума; сусіди по кільцю 7↔0', () => {
    const d = new Damage();
    expect(d.hit(0, -1, 0, 9)).toBe(-1);
    expect(d.zones[1]).toBe(0);
    d.hit(0, -1, 0, 60);
    expect(d.zones[1]).toBe(30);
    d.hit(0, -1, 0, 40);
    expect(d.zones[1]).toBe(30);
    expect(d.zones[0]).toBe(15);
    expect(d.zones[2]).toBe(15);
    d.hit(-0.7, -0.7, 0, 500);
    expect(d.zones[0]).toBe(100);
    expect(d.zones[7]).toBeGreaterThan(0); // сусід через межу кільця
    expect(d.total).toBeGreaterThan(0);
  });

  it('вузли: двигун ззаду — задні зони; спереду (928/944) — передня', () => {
    const rear = new Damage(0);
    rear.zones[5] = 90;
    expect(rear.engine).toBeCloseTo(15); // (зона 1 + середнє 4–6) / 2
    const front = new Damage(2);
    front.zones[1] = 60;
    expect(front.engine).toBeCloseTo(60);
  });
});

describe('NFS5: знос кар\'єри на старті (Damage.wear)', () => {
  it('вузол = знос групи + зони заїзду (≤ 100); результат заїзду — без зносу', () => {
    const d = new Damage(0);
    d.wear = { engine: 40, brakes: 20, suspension: 30, shocks: 10, bodywork: 50 };
    expect(d.engine).toBe(40);
    expect(d.brakes).toBe(20);
    expect(d.suspension).toBeCloseTo(20, 5);
    expect(d.aero).toBe(50);
    expect(d.tires).toBe(0);
    expect(d.total).toBe(0);
    d.zones[1] = 80;
    expect(d.engine).toBe(80);
    d.zones.fill(100);
    expect(d.engine).toBe(100);
    d.zones.fill(0);
    d.zones[0] = 40;
    expect(d.raceNodes().brakes).toBe(10);
    expect(d.brakes).toBe(30);
  });
});

describe('NFS5: косметичний знос — лише вигляд', () => {
  it('visualZones: кільце 0…7 не менше cosmetic, zones (результат) — від 0', () => {
    const d = new Damage(0);
    d.wear = { cosmetic: 30 };
    d.zones[1] = 50;
    const v = d.visualZones();
    expect(Array.from(v.slice(0, 8))).toEqual([30, 50, 30, 30, 30, 30, 30, 30]);
    expect(v[8]).toBe(0);
    expect(d.zones[0]).toBe(0);
    expect(d.engine).toBe((50 + 0) / 2);
  });
});

describe.skipIf(!hasGame)('NFS5: тяга керма від пошкоджень (0x49f160)', () => {
  // Оригінал: кермо += (зона 2 − зона 0)·0,25, «плюс» — праворуч; зім'ятий лівий передній кут тягне вліво.
  // У порту yaw > 0 — поворот уліво (вперед = (sin yaw, cos yaw), праворуч — −x).
  const drift = (zone: number) => {
    const car = new Car(carSpec(parseSim(new Uint8Array(readFileSync(join(NFS5_DIR, 'GameData/Simulation/CarData/996cabrio34.sim')))), GEO));
    car.damage = new Damage();
    car.damage.zones[zone] = 60;
    car.place(FLAT, 0, 0.32, 0, 0, 1);
    car.shift(1);
    car.controls.throttle = 0.6;
    for (let i = 0; i < 3 / STEP; i++) car.step(FLAT, null);
    return car.yaw;
  };
  it('удар у лівий передній кут (зона 0) — тягне вліво, у правий (зона 2) — вправо', () => {
    expect(drift(0)).toBeGreaterThan(0.02);
    expect(drift(2)).toBeLessThan(-0.02);
  });
});
