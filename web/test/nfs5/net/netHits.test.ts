/**
 * Удар машин двох телефонів (net/netHits.ts): два «телефони», кожен рахує свою машину, чужу бачить із пакетів із
 * запізненням. Еталон — той самий удар в одній грі (`collideCars`): обидва мають отримати свою половину один раз.
 */
import { describe, expect, it } from 'vitest';
import { Car, STEP } from '@nfs5/physics/car';
import { applyHit, collideCars, hitBody, newHitBody } from '@nfs5/physics/carHit';
import { Damage } from '@nfs5/physics/damage';
import { NetHits, type HitMessage } from '@nfs5/net/netHits';
import { RemoteView } from '@nfs5/net/remoteView';
import { emptyState, type CarState } from '@nfs5/net/state';

interface Spec { x: number; z: number; vx: number; vz: number; yaw: number; mass: number }

const turn = (yaw: number): [number, number, number, number] => [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];

/** Машина без доріг і двигуна: котиться за швидкістю. */
function body(s: Spec): Car {
  return Object.assign(Object.create(Car.prototype) as Car, {
    q: turn(s.yaw), free: false, bodyMotion: false, pitchRate: 0, rollRate: 0, omega: [0, 0, 0], clearance: 1, random: () => 0.5,
    pos: [s.x, 0, s.z], vel: [s.vx, 0, s.vz], yaw: s.yaw, yawRate: 0, impact: 0, damage: new Damage(),
    p: { mass: s.mass, geo: { size: [1.8, 1.2, 4.4], wheels: [], wheelRadius: 0.3 } },
  } as unknown as Partial<Car>);
}

const roll = (c: Car) => {
  c.pos[0] += c.vel[0] * STEP;
  c.pos[2] += c.vel[2] * STEP;
  c.yaw += c.yawRate * STEP;
  c.q = turn(c.yaw);
};

/** Той самий удар в одній грі. */
function single(a: Spec, b: Spec, sec: number): [Car, Car] {
  const x = body(a), y = body(b), ha = newHitBody(), hb = newHitBody();
  for (let i = 0; i < sec / STEP; i++) {
    roll(x);
    roll(y);
    collideCars(hitBody(x, ha), hitBody(y, hb), (h) => {
      applyHit(x, ha, h, true);
      applyHit(y, hb, h, false);
    });
  }
  return [x, y];
}

/** Те саме двома телефонами; delay — запізнення пакетів і повідомлень, jitter — розкид пакетів, с. */
function phones(a: Spec, b: Spec, sec: number, delay: number, jitter = 0) {
  let now = 0, seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  let mail: { at: number; run: () => void }[] = [];
  const phone = [a, b].map((s, i) => ({
    id: i, car: body(s), other: body(i ? a : b), view: new RemoteView(), hits: null as unknown as NetHits,
  }));
  phone.forEach((p, i) => {
    const q = phone[1 - i];
    p.hits = new NetHits((m) => {
      const copy = JSON.parse(JSON.stringify(m)) as HitMessage;
      mail.push({ at: now + delay, run: () => q.hits.receive(now, copy, q.car) });
    });
  });
  for (let i = 0; i < sec / STEP; i++) {
    now = i * STEP;
    const due = mail.filter((m) => m.at <= now).sort((x, y) => x.at - y.at);
    mail = mail.filter((m) => m.at > now);
    for (const m of due) m.run();
    for (const p of phone) {
      const q = phone[1 - p.id];
      const s: CarState = emptyState();
      s.time = now;
      s.pos.set(p.car.pos[0], 0, p.car.pos[2]);
      s.vel.set(p.car.vel[0], 0, p.car.vel[2]);
      s.quat.set(0, Math.sin(p.car.yaw / 2), 0, Math.cos(p.car.yaw / 2));
      s.yawRate = p.car.yawRate;
      mail.push({ at: now + delay + rnd() * jitter, run: () => q.view.track.push(s, now) });
    }
    for (const p of phone) {
      const s = p.view.step(now, STEP);
      roll(p.car);
      if (!s) continue;
      p.other.pos[0] = s.pos.x;
      p.other.pos[2] = s.pos.z;
      p.other.vel[0] = s.vel.x;
      p.other.vel[2] = s.vel.z;
      p.other.yaw = 2 * Math.atan2(s.quat.y, s.quat.w);
      p.other.q = turn(p.other.yaw);
      p.other.yawRate = s.yawRate;
      p.hits.step(now, [p], [{ id: 1 - p.id, car: p.other, view: p.view, ghost: p.view.smooth.ghost }]);
    }
  }
  return phone;
}

const REAR: [Spec, Spec] = [{ x: 0, z: 0, vx: 0, vz: 30, yaw: 0, mass: 1200 }, { x: 0.2, z: 30, vx: 0, vz: 20, yaw: 0, mass: 1600 }];
const HEAD: [Spec, Spec] = [{ x: 0, z: 0, vx: 0, vz: 15, yaw: 0, mass: 1300 }, { x: 0.3, z: 50, vx: 0, vz: -15, yaw: Math.PI, mass: 1300 }];
const NETS: [string, number, number][] = [['добра мережа', 0.005, 0], ['погана мережа', 0.08, 0.06]];

describe('мережева гра NFS5: удар машин двох гравців', () => {
  for (const [name, delay, jitter] of NETS) {
    it(`ззаду (${name}): той, кого вдарили, теж летить уперед — як в одній грі, один раз`, () => {
      const [a, b] = single(...REAR, 6);
      const [p, q] = phones(...REAR, 6, delay, jitter);
      expect(b.vel[2]).toBeGreaterThan(23);
      expect(Math.abs(p.car.vel[2] - a.vel[2])).toBeLessThan(1.5);
      expect(Math.abs(q.car.vel[2] - b.vel[2])).toBeLessThan(1.5);
      // Імпульс двох машин зберігся.
      const sum = 1200 * p.car.vel[2] + 1600 * q.car.vel[2];
      expect(Math.abs(sum / (1200 * 30 + 1600 * 20) - 1)).toBeLessThan(0.03);
      // Пошкоджені обидві: перед у того, хто вдарив, зад — у того, кого.
      expect(p.car.damage!.zones[1]).toBeGreaterThan(5);
      expect(q.car.damage!.zones[5]).toBeGreaterThan(5);
    });

    it(`назустріч (${name}): удар бачать обидва, але свою половину кожен бере раз`, () => {
      const [a, b] = single(...HEAD, 4);
      const [p, q] = phones(...HEAD, 4, delay, jitter);
      expect(Math.abs(p.car.vel[2] - a.vel[2])).toBeLessThan(2.5);
      expect(Math.abs(q.car.vel[2] - b.vel[2])).toBeLessThan(2.5);
      expect(p.hits.stats.got + q.hits.stats.got).toBeLessThanOrEqual(1);
    });
  }

  it('показ чужої машини після удару сходиться з її пакетами', () => {
    const [p, q] = phones(...REAR, 8, 0.08, 0.06);
    expect(Math.abs(p.other.pos[2] - q.car.pos[2])).toBeLessThan(8);
    expect(p.other.vel[2]).toBeCloseTo(q.car.vel[2], 1);
  });

  it('легкий дотик не ховає сильного удару одразу після нього, а такий самий — ховає', () => {
    const trial = (vx: number, dv: number) => {
      const me = body({ x: 0, z: 0, vx, vz: 20, yaw: 0, mass: 1300 });
      const other = body({ x: 1.79, z: 0, vx: 0, vz: 20, yaw: 0, mass: 1300 });
      const h = new NetHits(() => undefined);
      h.step(1, [{ id: 0, car: me }], [{ id: 1, car: other, view: { impulse: () => undefined }, ghost: false }]);
      expect(h.stats.own).toBe(1);
      return h.receive(1.2, { t: 'hit', from: 1, to: 0, dv: [-dv, 0], dw: 0, n: [-1, 0], force: dv * 4 }, me);
    };
    expect(trial(0.3, 6)).toBe(true);
    expect(trial(0.3, 0.5)).toBe(false);
    expect(trial(6, 3)).toBe(false);
  });

  it('зіпсоване повідомлення не ламає машину', () => {
    const c = body(REAR[0]);
    const h = new NetHits(() => undefined);
    expect(h.receive(1, { t: 'hit', from: 1, to: 0, dv: [NaN, 0], dw: 0, n: [0, 1], force: 5 }, c)).toBe(false);
    expect(h.receive(1, { t: 'hit', from: 1, to: 0 } as unknown as HitMessage, c)).toBe(false);
    expect(h.receive(1, { t: 'hit', from: 1, to: 0, dv: [1e6, 0], dw: 99, n: [1, 0], force: 1e9 }, c)).toBe(true);
    expect(Math.hypot(c.vel[0], c.vel[2] - 30)).toBeLessThan(61);
    expect(Math.abs(c.yawRate)).toBeLessThan(5);
  });
});
