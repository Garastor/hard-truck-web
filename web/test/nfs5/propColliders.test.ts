/**
 * Тверді предмети траси (physics/propColliders.ts): які статті трас — нерухомі перешкоди (`animdefs` kCylinder/kBox,
 * без `drivethrough`), і що машина не проходить крізь колону, камінь чи дерево — упирається, втрачає швидкість у
 * перешкоду, отримує удар для пошкоджень і звуку.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseAnimDefs } from '@nfs5/formats/animdefs';
import { boxHit, PropColliders, collectProps, minRect, type Prop, type PropCar } from '@nfs5/physics/propColliders';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
const TRACKS = ['alps', 'autobahn', 'canyon', 'castle', 'coastal', 'farmland', 'foothills', 'forest', 'industrial', 'monaco1', 'monaco2', 'monaco3', 'monaco4', 'monaco5', 'skidpad'];

/** Машина-прямокутник 1,8 × 4,4 м (як 911), що їде з кроком 1/32 с. */
function testCar(x: number, z: number, yaw: number, speed: number): PropCar {
  return {
    pos: [x, 0.33, z],
    vel: [Math.sin(yaw) * speed, 0, Math.cos(yaw) * speed],
    yaw,
    yawRate: 0,
    impact: 0,
    p: { geo: { size: [1.8, 1.3, 4.4], wheelRadius: 0.33 } },
    damage: null,
  };
}

/** Проїхати t с; повертає найменшу відстань центру машини до перешкоди й удари. */
function drive(props: PropColliders, car: PropCar, t: number, target: Prop) {
  let minD = Infinity;
  const hits: number[] = [];
  for (let k = 0; k < t * 32; k++) {
    for (let i = 0; i < 3; i += 2) car.pos[i] += car.vel[i] / 32;
    car.yaw += car.yawRate / 32;
    for (const h of props.collide(car)) hits.push(h.force);
    minD = Math.min(minD, Math.hypot(car.pos[0] - target.x, car.pos[2] - target.z));
  }
  return { minD, hits };
}

describe('NFS5: тверді предмети — геометрія', () => {
  it('minRect: повернутий прямокутник 4 × 2 м', () => {
    const a = 0.5, c = Math.cos(a), s = Math.sin(a);
    const pts: number[] = [];
    for (const [u, v] of [[-2, -1], [2, -1], [2, 1], [-2, 1], [0, 0], [1, 0.5]]) pts.push(10 + u * c - v * s, 5 + u * s + v * c);
    const r = minRect(pts);
    expect(r.x).toBeCloseTo(10, 5);
    expect(r.z).toBeCloseTo(5, 5);
    expect([r.hx, r.hz].sort()).toEqual([expect.closeTo(1, 5), expect.closeTo(2, 5)]);
  });

  it('машина впирається в колону й коробку й не проходить крізь них (25 і 60 м/с, прямо й навскіс)', () => {
    const col: Prop = { tag: 'PILR', audio: 0, x: 0, z: 0, y0: 0, y1: 5, r: 0.4, ax: 1, az: 0, hx: 0, hz: 0 };
    const box: Prop = { tag: 'SBOX', audio: 0, x: 0, z: 0, y0: 0, y1: 1, r: 0, ax: Math.cos(0.3), az: Math.sin(0.3), hx: 1, hz: 0.6 };
    for (const prop of [col, box])
      for (const speed of [25, 60])
        for (const yaw of [0, 0.4]) {
          const props = new PropColliders([prop]);
          const car = testCar(-Math.sin(yaw) * 12, -Math.cos(yaw) * 12, yaw, speed);
          const { minD, hits } = drive(props, car, 1.5, prop);
          // Не крізь: центр машини не підходить ближче за половину довжини кузова; машина лишилась перед перешкодою
          // чи (блок, удар на швидкості) зісковзнула по грані вбік — не позаду на лінії руху.
          expect(minD).toBeGreaterThan(prop.r > 0 ? 1.5 : 1.2);
          const ahead = car.pos[0] * Math.sin(yaw) + car.pos[2] * Math.cos(yaw);
          const side = Math.abs(car.pos[0] * Math.cos(yaw) - car.pos[2] * Math.sin(yaw));
          if (prop.r > 0) expect(ahead).toBeLessThan(0);
          else expect(ahead < 0 || side > 1.8).toBe(true);
          expect(hits.length).toBeGreaterThan(0);
          expect(Math.max(...hits)).toBeGreaterThan(10);
        }
  });

  it('блок за 0x498690: удар гасить 30–70 % швидкості в перешкоду (частина — у рискання), кут машини глибше за межу — проходить', () => {
    const box: Prop = { tag: 'SBOX', audio: 0, x: 0, z: 0, y0: 0, y1: 1, r: 0, ax: 1, az: 0, hx: 3, hz: 1 };
    // Передок машини (½д = 2,2) на 0,05 м за гранню z = −1, швидкість 20 м/с у блок.
    const car = testCar(0.3, -3.15, 0, 20);
    const h = boxHit(car, box, 0.9, 2.2)!;
    expect(h.nz).toBeCloseTo(-1, 5);
    expect(car.vel[2]).toBeGreaterThan(20 * 0.3);
    expect(car.vel[2]).toBeLessThan(20 * 0.7);
    expect(h.force).toBeCloseTo(80, 0);
    // Зміщений удар крутить машину.
    expect(car.yawRate).not.toBe(0);
    // Та сама глибина 1 м на 5 м/с: межа max(0,1, 5·0,125) = 0,625 — удару немає.
    const deep = testCar(0.3, -2.2, 0, 5);
    expect(boxHit(deep, box, 0.9, 2.2)).toBeNull();
    expect(deep.vel[2]).toBe(5);
    // А на 20 м/с (межа 2,5 м) — є.
    expect(boxHit(testCar(0.3, -2.2, 0, 20), box, 0.9, 2.2)).not.toBeNull();
  });

  it('циліндр за 0x498380: без відскоку, сила 3·|v·n|, швидкість не росте', () => {
    const tree: Prop = { tag: 'XTRE', audio: 0, x: 0, z: 0, y0: 0, y1: 5, r: 0.25, ax: 1, az: 0, hx: 0, hz: 0 };
    const props = new PropColliders([tree]);
    // Передок (½д = 2,2) на 0,05 м у стовбурі, 20 м/с лоб у лоб.
    const car = testCar(0, -2.4, 0, 20);
    const [h] = props.collide(car);
    expect(h.force).toBeCloseTo(60, 5);
    expect(h.nz).toBeCloseTo(-1, 5);
    expect(car.pos[2]).toBeCloseTo(-2.45, 5);
    // v += зсув·32: 20 − 0,05·32 = 18,4 (×0,998) — швидкість гаситься поступово, назад не відкидає.
    expect(car.vel[2]).toBeCloseTo(18.4 * 0.998, 4);
    const { hits } = drive(props, car, 1, tree);
    expect(hits.length).toBeGreaterThan(0);
    expect(car.vel[2]).toBeGreaterThan(-1);
    expect(car.pos[2]).toBeLessThan(0);
  });

  it('вище за перешкоду (стрибок) — без удару; з боку повз — без удару', () => {
    const box: Prop = { tag: 'SBOX', audio: 0, x: 0, z: 0, y0: 0, y1: 0.8, r: 0, ax: 1, az: 0, hx: 1, hz: 1 };
    const props = new PropColliders([box]);
    const air = testCar(0, -8, 0, 20);
    air.pos[1] = 2;
    expect(drive(props, air, 1, box).hits).toHaveLength(0);
    const side = testCar(2.5, -8, 0, 20);
    expect(drive(props, side, 1, box).hits).toHaveLength(0);
  });
});

describe.skipIf(!has)('NFS5: тверді предмети трас', () => {
  const defs = has ? parseAnimDefs(readFileSync(join(GAME, 'Track/animdefs.txt'), 'latin1')) : new Map();

  it('траса → тверді перешкоди (кущі — проїзні, шаблони бібліотеки — ні)', () => {
    const table: Record<string, Record<string, number>> = {};
    for (const t of TRACKS) {
      const crp = parseCrp(new Uint8Array(readFileSync(join(GAME, 'Track', `${t}.crp`))));
      const row: Record<string, number> = {};
      for (const p of collectProps(crp, defs)) {
        row[p.tag] = (row[p.tag] ?? 0) + 1;
        // Циліндр — завжди 0,25 м (`0x4750b0`), коробка — ненульова.
        if (p.r > 0) expect(p.r).toBe(0.25);
        else expect(Math.min(p.hx, p.hz)).toBeGreaterThan(0);
      }
      table[t] = row;
    }
    expect(table.castle).toMatchObject({ PILR: 108, XTRE: 113, SBOX: 93 });
    expect(table.castle.BUSH).toBeUndefined();
    expect(table.alps).toEqual({ STRE: 68 });
    expect(table.foothills).toEqual({});
    expect(table.monaco1).toEqual({ PILR: 30, SBOX: 5 });
    expect(table.industrial).toEqual({ SBOX: 64, PILR: 32 });
    for (const row of Object.values(table)) expect(row.ENDW ?? 0).toBe(0);
  });

  it('Castle: машина на справжню колону й камінь — удар', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(GAME, 'Track/castle.crp'))));
    const all = collectProps(crp, defs);
    for (const tag of ['PILR', 'SBOX', 'XTRE']) {
      const prop = all.find((p) => p.tag === tag)!;
      const props = new PropColliders([prop]);
      const car = testCar(prop.x, prop.z - 15, 0, 30);
      car.pos[1] = prop.y0 + 0.33;
      const { hits } = drive(props, car, 1.5, prop);
      expect(hits.length, tag).toBeGreaterThan(0);
      expect(car.pos[2], tag).toBeLessThan(prop.z);
    }
  });
});
