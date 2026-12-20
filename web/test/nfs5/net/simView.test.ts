/**
 * Чужа машина, порахована тією самою фізикою до теперішнього часу (net/simView.ts): місце проти справжнього в ту саму
 * мить, тертя, удари. Справжні машина й траси — без файлів гри ці частини пропускаються.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Car, STEP, emptyMotion } from '@nfs5/physics/car';
import { Damage } from '@nfs5/physics/damage';
import { NetHits, type HitMessage } from '@nfs5/net/netHits';
import { SimView } from '@nfs5/net/simView';
import { emptyState, fillState, FLAG_PLACED, packFleet, unpackFleet } from '@nfs5/net/state';
import { compare, jumps, lap, NETS, spec } from './predictSim';
import { GAME } from './remoteSim';
import { crashes, flatRoad, rub, scenes } from './rubSim';

describe('мережева гра NFS5: керування й стан фізики в пакеті', () => {
  it('доходять без помітних втрат; невідомі дорога й годинник — теж', () => {
    const s = emptyState();
    const m = Object.assign(emptyMotion(), {
      controls: { steer: -0.5, throttle: 1, brake: 0.4, handbrake: true }, steerUnits: -63, gear: -1, shiftTicks: 7, shiftUp: false, cut: 3,
      rates: [0.31, -0.12], lastLat: -8.5, lastLong: 4.25, dc4: 0.01, dc8: -0.02, gravityK: 1.1, clearance: 0.4, road: -0.35,
      load: [3, 4.5, 2, 0], wheelAir: [false, true, false, true], free: true, traction: false, rearAir: true,
    });
    s.motion = m;
    s.throttle = 1;
    s.shift = -123.4567;
    const b = unpackFleet(packFleet([{ id: 3, s }]))![0].s, r = b.motion;
    for (const k of ['steerUnits', 'lastLat', 'lastLong', 'dc4', 'dc8', 'gravityK', 'clearance', 'road'] as const) expect(r[k], k).toBeCloseTo(m[k]!, 2);
    for (const k of ['steer', 'throttle', 'brake'] as const) expect(r.controls[k], k).toBeCloseTo(m.controls[k], 2);
    for (const k of ['gear', 'shiftTicks', 'shiftUp', 'cut', 'free', 'traction', 'rearAir', 'abs', 'automatic', 'held', 'onGround'] as const) expect(r[k], k).toBe(m[k]);
    expect(r.controls.handbrake).toBe(true);
    expect(r.wheelAir).toEqual(m.wheelAir);
    r.load.forEach((x, i) => expect(x).toBeCloseTo(m.load[i], 1));
    expect(b.shift).toBeCloseTo(-123.4567, 3);
    s.motion.road = null;
    s.shift = null;
    const n = unpackFleet(packFleet([{ id: 3, s }]))![0].s;
    expect(n.motion.road).toBeNull();
    expect(n.shift).toBeNull();
  });
});

describe('мережева гра NFS5: удари, коли обидва бачать їх водночас', () => {
  const car = () => Object.assign(Object.create(Car.prototype) as Car, { vel: [0, 0, 30], yaw: 0, yawRate: 0, free: false, omega: [0, 0, 0], impact: 0 } as unknown as Partial<Car>);
  const msg = (dv: number): HitMessage => ({ t: 'hit', from: 1, to: 0, dv: [dv, 0], dw: 0, n: [1, 0], force: 1 });

  it('слабкий отриманий дотик не рахується, сильний удар, якого тут не видно, — так', () => {
    const c = car(), n = new NetHits(() => undefined, true);
    expect(n.receive(1, msg(0.5), c)).toBe(false);
    expect(c.vel[0]).toBe(0);
    expect(n.receive(1, msg(6), c)).toBe(true);
    expect(c.vel[0]).toBe(6);
  });
});

describe.skipIf(!existsSync(join(GAME, 'Track/alps.crp')))('мережева гра NFS5: машина друга тією самою фізикою', () => {
  const ride = () => lap('кнопки', 'alps', 40, true);

  it('їзда кнопками: там, де вона є зараз, — сантиметри; старий показ відстає на метри', () => {
    const s = ride();
    for (const [name, max] of [['Wi-Fi 10±5', 0.15], ['50±10', 0.3], ['100±80', 0.6], ['50, втрати 5 %', 0.4]] as const) {
      const r = compare(s, 'sim', NETS[name]), at = `${name}: ${r.err} зайве ${r.extra}`;
      expect(r.err.p(0.95), at).toBeLessThan(max / 2);
      expect(r.err.max, at).toBeLessThan(max);
      expect(r.extra.max, at).toBeLessThan(0.15);
    }
    expect(compare(s, 'view', NETS['50±10']).err.mean).toBeGreaterThan(2);
    const gap = compare(s, 'sim', NETS['50, розриви 0,7 с']);
    expect(gap.err.p(0.95), `${gap.err}`).toBeLessThan(1.5);
  });

  it('похибка заміру годинників 10 мс — лише зсув уздовж руху, без смикання', () => {
    const r = compare(ride(), 'sim', NETS['50±10'], { clockErr: 0.01 });
    expect(r.err.p(0.95)).toBeLessThan(0.6);
    expect(r.extra.p(0.95)).toBeLessThan(0.05);
  });

  it('стрибки з трамплінів: політ і приземлення — там само', () => {
    const s = jumps();
    expect(s.air, 'у повітрі, с').toBeGreaterThan(0.5);
    for (const n of ['50±10', '100±80']) {
      const r = compare(s, 'sim', NETS[n]);
      expect(r.err.p(0.95), `${n}: ${r.err}`).toBeLessThan(0.2);
      expect(r.err.max, `${n}: ${r.err}`).toBeLessThan(0.6);
    }
  });

  it('переставлена машина — одразу на новому місці, пів секунди без зіткнень', () => {
    const road = flatRoad(0), c = new Car(spec());
    c.random = () => 0.5;
    c.damage = new Damage();
    c.place(road.ground, 0, 0, 60, 0, 1);
    const v = new SimView(spec(), new Damage(), { ground: road.ground, walls: null, net: road.net, trails: [] }, false);
    for (let i = 0; i < 64; i++) {
      const now = i * STEP;
      if (i === 40) c.place(road.ground, 4, 0, 60, 0, 1);
      const s = emptyState();
      fillState(s, c, now);
      s.shift = 0;
      v.track.push(s, now);
      const r = v.step(now, STEP, 0)!;
      expect(Math.abs(r.pos.x - (i < 40 ? 0 : 4)), `${i}`).toBeLessThan(0.05);
      expect(v.snapped, `${i}`).toBe(i === 40);
      expect(v.ghost, `${i}`).toBe(i >= 40 && i < 55);
      expect(((r.flags & FLAG_PLACED) !== 0) === (c.placed % 2 === 1)).toBe(true);
      c.step(road.ground, null);
    }
  });

  for (const s of scenes().filter((q) => !q.name.endsWith(' 5 с')))
    for (const n of ['50±10', '100±80', '50, розриви 0,7 с'])
      it(`${s.name}; ${n}: машини не розходяться`, () => {
        const r = rub(s.road, s.cars, s.sec, NETS[n], 1, 11, undefined, 'sim');
        const e = r.rows.map((q) => q.live).sort((a, b) => a - b), at = `p95 ${e[Math.floor(e.length * 0.95)]} макс ${e.at(-1)} пройняті ${r.inside}`;
        expect(e[Math.floor(e.length * 0.95)], at).toBeLessThan(1.3);
        expect(e.at(-1), at).toBeLessThan(n.includes('розриви') ? 5 : 2.5);
        expect(r.inside, at).toBeLessThan(5);
      });

  it('таран і лобовий: швидкості й пошкодження — як на одному телефоні, удар один', () => {
    for (const s of crashes().slice(0, 3)) {
      const one = rub(s.road, s.cars.map((c) => ({ ...c, phone: 0 })), s.sec, null, 1, 11, s.kick);
      const r = rub(s.road, s.cars, s.sec, NETS['100±20'], 1, 11, s.kick, 'sim');
      const sum = (c: Car) => c.damage!.zones.reduce((a, b) => a + b, 0);
      for (const [id, c] of r.cars) {
        const o = one.cars.get(id)!;
        expect(Math.hypot(c.vel[0] - o.vel[0], c.vel[2] - o.vel[2]), `${s.name} ${id}`).toBeLessThan(3);
        expect(Math.abs(sum(c) - sum(o)), `${s.name} ${id} пошкодження`).toBeLessThan(5);
      }
    }
  });
});
