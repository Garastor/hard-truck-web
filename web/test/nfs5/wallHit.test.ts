import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { carSpec } from '@nfs5/physics/params';
import { Car, STEP } from '@nfs5/physics/car';
import { Damage } from '@nfs5/physics/damage';
import type { Ground, GroundHit, Walls } from '@nfs5/physics/ground';
import { NFS5_DIR } from '../gameDirs';

const SIM = join(NFS5_DIR, 'GameData/Simulation/CarData/996coupe34.sim');
const has = existsSync(SIM);
/** Без файлів гри (CI) тіло набору не виконувати: `describe.skipIf` його все одно запускає. */
const suite = has ? describe : (name: string, _body: () => void) => describe.skip(name, () => it('потрібні файли гри', () => undefined));
const sim = has ? parseSim(new Uint8Array(readFileSync(SIM))) : (null as never);
const geo = { wheels: [[0.76, 0.32, 1.17], [-0.76, 0.32, 1.17], [0.74, 0.32, -1.21], [-0.74, 0.32, -1.21]], wheelRadius: 0.32, size: [1.95, 1.276, 4.378] } as never;

/** Рівна дорога при x < edge. */
const road = (edge: number): Ground => ({
  wheel: (x: number, _z: number, _y: number, out: GroundHit) => (x < edge ? Object.assign(out, { y: 0, nx: 0, ny: 1, nz: 0, material: 1 }) : null),
}) as never;
/** Стіна x = 0 уздовж z; dir −1 — нормаль до дороги (−x), 1 — від неї. */
const wall = (dir: number): Walls => ({ seg: [0, -100 * dir, 0, 100 * dir, 0, 1], near: () => [0] }) as never;

/** Машина курсом yaw, лівий передній кут на `depth` за стіною, швидкість v уздовж курсу. */
function atWall(yaw: number, v: number, depth = 0.05): Car {
  const c = new Car(carSpec(sim, geo));
  c.damage = new Damage(0);
  c.yaw = yaw;
  c.advance(0);
  c.pos[0] = depth - 2.189 * Math.sin(yaw) - 0.975 * Math.cos(yaw);
  c.pos[1] = 0.32;
  c.vel[0] = v * Math.sin(yaw);
  c.vel[2] = v * Math.cos(yaw);
  return c;
}

suite('удар об стіну (0x495020 → 0x494000 → 0x493f10, записи 003253 і 003424)', () => {
  it('дотичний на 40 м/с: нормальна швидкість — відскок 0,1, уздовж стіни втрата 0,2 %', () => {
    const yaw = (4 * Math.PI) / 180, c = atWall(yaw, 40), vn = c.vel[0], vt = c.vel[2];
    c.collideWalls(road(0), wall(-1));
    expect(c.vel[0]).toBeCloseTo(-0.1 * vn * 0.998, 6);
    expect(c.vel[2]).toBeCloseTo(vt * 0.998, 6);
    // Рискання задається: ±0,25·min(|n·f|, |n·r|) об/с, ніс — від стіни.
    expect(c.yawRate).toBeCloseTo(-2 * Math.PI * 0.25 * Math.sin(yaw), 5);
    // Слабкий удар (3·c < 20) — без пошкоджень і поштовху кузова.
    expect([...c.damage!.zones].every((z) => z === 0)).toBe(true);
  });

  it('виштовхує за лінію стіни лише на дорогу', () => {
    const corner = (c: Car) => c.pos[0] + 2.189 * Math.sin(c.yaw) + 0.975 * Math.cos(c.yaw);
    const c = atWall(0.07, 40);
    c.collideWalls(road(0), wall(-1));
    expect(corner(c)).toBeCloseTo(0.05 - 0.05 * 1.01 * 1.05, 4);
    // Дорога починається далі, ніж лягає точка: швидкість гаситься, зсуву немає.
    const d = atWall(0.07, 40);
    d.collideWalls(road(-0.01), wall(-1));
    expect(corner(d)).toBeCloseTo(0.05, 6);
    expect(d.vel[0]).toBeLessThan(0);
  });

  it('іскри: точка кута до виштовхування, сила — найбільша; наступний крок без контакту — null', () => {
    const c = atWall(0.07, 40), vn = c.vel[0], z = c.pos[2];
    c.collideWalls(road(0), wall(-1));
    expect(c.spark).toMatchObject({ kind: 'wall' });
    expect(c.spark!.x).toBeCloseTo(0.05, 6);
    expect(c.spark!.y).toBeCloseTo(0, 6);
    expect(c.spark!.z).toBeCloseTo(z + 2.189 * Math.cos(0.07) - 0.975 * Math.sin(0.07), 6);
    expect(c.spark!.force).toBeCloseTo((3 * (Math.max(vn, 40 * Math.cos(0.07)) + 0.25 * Math.min(vn, 40 * Math.cos(0.07)))) / 12, 1);
    // Відходить від стіни — удару немає, іскор теж.
    const d = atWall(0.07, -40);
    d.collideWalls(road(0), wall(-1));
    expect(d.spark).toBeNull();
    c.held = true;
    c.step({ wheel: () => null, height: () => null } as never, null);
    expect(c.spark).toBeNull();
  });

  it('точка над дорогою стіни не зачіпає; стіна однобічна', () => {
    for (const [g, w] of [[road(1), wall(-1)], [road(0), wall(1)]] as const) {
      const c = atWall(0.07, 40), v = [...c.vel];
      c.collideWalls(g, w);
      expect(c.vel).toEqual(v);
    }
  });

  it('сильний косий удар хитає кузов і псує кут', () => {
    const c = atWall(0.45, 40);
    c.collideWalls(road(0), wall(-1));
    const b = c as never as { pitchRate: number; rollRate: number };
    expect(Math.abs(b.pitchRate)).toBeGreaterThan(0.05);
    expect(Math.abs(b.rollRate)).toBeGreaterThan(0.05);
    expect([...c.damage!.zones].some((z) => z > 0)).toBe(true);
  });

  it('прямий удар: машина зупиняється з малим відскоком', () => {
    const c = atWall(Math.PI / 2, 15, 0.05);
    c.pos[0] = 0.05 - 2.189;
    c.collideWalls(road(0), wall(-1));
    expect(c.vel[0]).toBeLessThan(0);
    expect(c.vel[0]).toBeGreaterThan(-1.6);
    // Рискання — лише від поштовху кузова (½·0,33 об/с; записи 3799, 5221, 10695: 0,11…0,25 об/с).
    expect(Math.abs(c.yawRate)).toBeCloseTo(0.165 * 2 * Math.PI, 2);
  });

  it('зіткнення — до руху: за крок машина встигає відійти від стіни', () => {
    const c = atWall(0.07, 40);
    const x = c.pos[0];
    (c as never as { integrate(dt: number, g: Ground, w: Walls): void }).integrate(STEP, road(0), wall(-1));
    // Зсув ×1,0605, рух із новою швидкістю й поворот носа від стіни.
    expect(c.pos[0] - x).toBeCloseTo(-0.05 * 1.0605 + c.vel[0] * STEP, 4);
    expect(c.yaw).toBeLessThan(0.07);
  });
});

suite('зліт після удару об стіну (0x494500, 0x499a70 → 0x494480, запис 004228)', () => {
  /** Дорога y = slope·x до стіни x = 0, за нею — лише парапет на метр вище (грань без типу поверхні). */
  const parapet = (slope: number): Ground => {
    const l = Math.hypot(slope, 1);
    const at = (x: number, out: GroundHit) => Object.assign(out, { y: slope * x, nx: -slope / l, ny: 1 / l, nz: 0, material: 1, surface: 1 });
    return {
      wheel: (x: number, _z: number, _y: number, out: GroundHit) => (x < 0 ? at(x, out) : null),
      height: (x: number, _z: number, _top: number, out: GroundHit) => (x < 0 ? at(x, out) : Object.assign(at(x, out), { y: 1, nx: 0, ny: 1, surface: 0 })),
    } as never;
  };
  /** Розгін у стіну: найбільша vy, висота над дорогою й число поштовхів за 4 с. */
  const fly = (kmh: number, deg: number, slope = 0) => {
    const c = new Car(carSpec(sim, geo)), g = parapet(slope), yaw = (deg * Math.PI) / 180, v = kmh / 3.6;
    c.damage = new Damage(0);
    c.random = () => 0.5;
    c.place(g, -8, -8 * slope, 0, Math.sin(yaw), Math.cos(yaw));
    c.vel[0] = v * Math.sin(yaw);
    c.vel[2] = v * Math.cos(yaw);
    c.vel[1] = slope * c.vel[0];
    const kick = c.kick.bind(c);
    let n = 0, F = 0, vy = 0, h = 0;
    c.kick = (z, f, car) => (n++, (F = Math.max(F, f)), kick(z, f, car));
    for (let k = 0; k < 128; k++) {
      c.step(g, wall(-1));
      vy = Math.max(vy, c.vel[1]);
      h = Math.max(h, c.pos[1] - 0.32 - slope * c.pos[0]);
    }
    return { n, F, vy, h };
  };

  it('100–300 км/год, 30–90°: vy — лише поштовх F/24, висота — його балістика', () => {
    for (const kmh of [100, 150, 200, 250, 300])
      for (const deg of [30, 45, 60, 75, 90]) {
        const r = fly(kmh, deg), up = r.F > 80 ? r.F / 24 : 0, at = `${kmh} км/год, ${deg}°: ${JSON.stringify(r)}`;
        expect(r.F, at).toBeGreaterThan(0);
        expect(r.vy, at).toBeLessThan(up + 0.5);
        expect(r.h, at).toBeLessThan((up * up) / 19.6 + 0.7);
      }
  });

  it('на підйомі 15 % додається лише набрана вгору швидкість', () => {
    for (const kmh of [150, 300]) {
      const r = fly(kmh, 90, 0.15), v = kmh / 3.6;
      expect(r.vy, JSON.stringify(r)).toBeLessThan(0.15 * v + r.F / 24 + 1);
    }
  });

  it('дорога за тік змінила ярус (понад 4 м) — машину не підкидає', () => {
    let y = 0;
    const g = { wheel: (_x: number, _z: number, _y: number, out: GroundHit) => Object.assign(out, { y, nx: 0, ny: 1, nz: 0, material: 1, surface: 1 }) } as never as Ground;
    const c = new Car(carSpec(sim, geo));
    c.place(g, 0, 0, 0, 0, 1);
    for (let k = 0; k < 4; k++) c.step(g, null);
    y = 7.4;
    c.step(g, null);
    expect(Math.abs(c.vel[1])).toBeLessThan(1);
  });

  it('під мостом вище 8 м над дорогою vy змінює знак', () => {
    const g = { ...(parapet(0) as object), ceiling: () => true } as never as Ground;
    const c = new Car(carSpec(sim, geo));
    c.place(g, -50, 0, 0, 0, 1);
    c.pos[1] = 9;
    c.vel[1] = 10;
    c.step(g, null);
    expect(c.vel[1]).toBeLessThan(-9);
  });
});
