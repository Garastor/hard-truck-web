/**
 * Довге тертя машин двох телефонів: показана чужа машина лишається біля справжнього місця (Docs/nfs5/multiplayer.md §3
 * «Зіткнення»). Показ і облік ударів — без файлів гри; проїзди справжньою фізикою (rubSim.ts) — лише з ними.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Car, STEP } from '@nfs5/physics/car';
import { Damage } from '@nfs5/physics/damage';
import { NetHits, type HitMessage } from '@nfs5/net/netHits';
import { RemoteView } from '@nfs5/net/remoteView';
import { emptyState } from '@nfs5/net/state';
import { GAME } from './remoteSim';
import { flatRoad, rub, rubber, scenes } from './rubSim';

/** Чужа машина їде прямо, 30 м/с; hit — удар показу на кроці i; sideAt — коли пакети несуть бічну швидкість. */
function shown(sec: number, hit: (i: number, v: RemoteView) => void, sideAt = Infinity, side = 0) {
  const v = new RemoteView();
  const rows: { t: number; x: number; pushed: number }[] = [];
  let x = 0;
  for (let i = 0; i < sec / STEP; i++) {
    const t = i * STEP, vx = t >= sideAt ? side : 0;
    x += vx * STEP;
    const s = emptyState();
    s.time = t;
    s.pos.set(x, 0, 30 * t);
    s.vel.set(vx, 0, 30);
    v.track.push(s, t);
    const r = v.step(t, STEP);
    if (!r) continue;
    rows.push({ t, x: r.pos.x, pushed: v.pushed });
    hit(i, v);
  }
  return rows;
}

describe('мережева гра NFS5: відліт показаної машини', () => {
  it('30 с дотиків щокроку: відхід обмежений і після останнього зникає', () => {
    const rows = shown(34, (i, v) => i >= 32 && i < 31 * 32 && v.impulse(0.08, 0, 0.002, 0));
    expect(Math.max(...rows.map((r) => Math.abs(r.x)))).toBeLessThan(0.6);
    expect(Math.abs(rows[rows.length - 1].x)).toBeLessThan(0.01);
  });

  it('сильний удар видно з наступного кадру, і до пакетів показ не йде назад', () => {
    const hitAt = 64;
    const rows = shown(6, (i, v) => i === hitAt && v.impulse(6, 0, 0, 0), hitAt * STEP + 0.15, 6);
    const i = rows.findIndex((r) => r.t > hitAt * STEP);
    expect(rows[i].x).toBeGreaterThan(0.15);
    for (let k = i; k < rows.length; k++) expect(rows[k].x - rows[k - 1].x, `${rows[k].t}`).toBeGreaterThan(-0.02);
    expect(rows[rows.length - 1].pushed).toBeLessThan(0.01);
  });

  it('сильний удар серед тертя не губиться: свій строк у кожного', () => {
    const rub = (i: number, v: RemoteView) => i >= 32 && i < 128 && v.impulse(0.08, 0, 0, 0);
    const a = shown(6, rub), b = shown(6, (i, v) => (rub(i, v), i === 100 && v.impulse(6, 0, 0, 0)));
    const k = a.findIndex((r) => r.t >= 110 * STEP);
    expect(b[k].x - a[k].x).toBeGreaterThan(1.5);
  });
});

/** Машина без доріг і двигуна. */
const body = (x: number, vx: number): Car =>
  Object.assign(Object.create(Car.prototype) as Car, {
    q: [0, 0, 0, 1], free: false, bodyMotion: false, pitchRate: 0, rollRate: 0, omega: [0, 0, 0], clearance: 1, random: () => 0.5,
    pos: [x, 0, 0], vel: [vx, 0, 30], yaw: 0, yawRate: 0, impact: 0, damage: new Damage(),
    p: { mass: 1300, geo: { size: [1.8, 1.2, 4.4], wheels: [], wheelRadius: 0.3 } },
  } as unknown as Partial<Car>);

describe('мережева гра NFS5: удари під час тертя', () => {
  const touch = (dv: number): HitMessage => ({ t: 'hit', from: 1, to: 0, dv: [dv, 0], dw: 0, n: [1, 0], force: 1 });
  const setup = (myVx = 0) => {
    const sent: HitMessage[] = [], me = body(0, myVx), other = body(-1.7, 0), moves: number[][] = [];
    const n = new NetHits((m) => sent.push(m));
    const remote = { id: 1, car: other, view: { impulse: (...a: number[]) => void moves.push(a) }, ghost: false };
    return { n, me, other, sent, moves, step: (now: number) => n.step(now, [{ id: 0, car: me }], [remote]) };
  };

  it('після отриманого дотику своєї машини не чіпає, а показ чужої відсуває', () => {
    const s = setup();
    expect(s.n.receive(1, touch(0.1), s.me)).toBe(true);
    const x = s.me.pos[0], v = s.me.vel[0];
    s.step(1.03);
    expect(s.n.stats.own).toBe(0);
    expect([s.me.pos[0], s.me.vel[0]]).toEqual([x, v]);
    expect(s.moves).toHaveLength(1);
    expect(s.moves[0][0]).toBe(0);
    expect(s.moves[0][2]).toBeLessThan(0);
  });

  it('свій таран одразу після отриманих дотиків рахується', () => {
    const s = setup(-8);
    s.n.receive(1, touch(0.1), s.me);
    s.step(1.03);
    expect(s.n.stats.own).toBe(1);
    expect(Math.abs(s.me.vel[0])).toBeLessThan(7);
  });

  it('отриманий таран після своїх дотиків рахується, хоч би скільки їх було, а такий самий дотик — ні', () => {
    const s = setup();
    for (let i = 0; i < 160; i++) {
      s.me.pos[0] = 0;
      s.other.pos[0] = -1.795;
      s.me.vel[0] = -0.1;
      s.other.vel[0] = 0.1;
      s.step(i * STEP);
    }
    expect(s.n.stats.own).toBeGreaterThan(100);
    expect(s.n.receive(160 * STEP, touch(0.1), s.me)).toBe(false);
    expect(s.n.receive(160 * STEP, touch(7), s.me)).toBe(true);
  });
});

const BAD = { delay: 0.1, jitter: 0.08, drop: 0.1, every: 1e9, gap: 0 };
const NETS = { 'без затримки': null, '100±80 мс, 10 %': BAD, 'ще й розриви 0,7 с': { ...BAD, every: 5, gap: 0.7 } };

describe.skipIf(!existsSync(join(GAME, 'Simulation/CarData/996coupe34.sim')))('мережева гра NFS5: довге тертя справжньою фізикою', () => {
  for (const s of scenes().filter((q) => !q.name.endsWith(' 5 с')))
    for (const [name, net] of Object.entries(NETS))
      it(`${s.name}; ${name}`, () => {
        const r = rub(s.road, s.cars, s.sec, net);
        const e = r.rows.map((q) => q.err).sort((a, b) => a - b);
        const at = `сер ${r.err.mean} макс ${r.err.max} стрибок ${r.jump.max} пройняті ${r.inside}`;
        expect(e.length).toBeGreaterThan(1000);
        expect(e[Math.floor(e.length * 0.95)], at).toBeLessThan(1.5);
        // Під час розриву виштовхана з дороги машина їде навмання — там межа лише для відльоту.
        expect(Math.max(...r.rows.filter((q) => q.ahead < 0.3 && q.smooth < 1).map((q) => q.err)), at).toBeLessThan(2.5);
        expect(Math.max(...r.rows.map((q) => q.off)), at).toBeLessThan(2.5);
        expect(r.inside, at).toBeLessThan(5);
      });

  it('таран після 8 с тертя: обидві машини отримують його й пошкодження', () => {
    const road = flatRoad(0);
    for (const who of [0, 1]) {
      const cars = [
        rubber(road, { id: 0, phone: 0, other: 1, s: 60, lat: -1.3, push: 1.5, lead: true, sec: 10 }),
        rubber(road, { id: 1, phone: 1, other: 0, s: 60, lat: 1.3, push: 1.5, lead: false, sec: 10 })];
      const r = rub(road, cars, 12, null, 1, 11, (t, c, seen) => {
        if (Math.abs(t - 10) > 0.01) return;
        const a = c.get(who)!, o = seen(who, 1 - who), d = Math.sign(o.pos[0] - a.pos[0]) || 1;
        a.place(road.ground, o.pos[0] - d * 2.3, 0, o.pos[2] + 0.3, 0, 1);
        a.placed--;
        a.vel[0] = d * 14;
        a.vel[2] = o.vel[2];
      });
      for (const c of r.cars.values()) expect(Math.max(...c.damage!.zones), `таранить ${who}`).toBeGreaterThan(10);
    }
  });
});
