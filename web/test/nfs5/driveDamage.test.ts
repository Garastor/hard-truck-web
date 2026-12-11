import { describe, expect, it } from 'vitest';
import { Damage } from '@nfs5/physics/damage';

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
