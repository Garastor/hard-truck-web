import { describe, expect, it } from 'vitest';
import { CAR_BYTES, emptyState, FLAG_BRAKE, FLAG_REVERSE, FleetMixer, packFleet, readFleet, RemoteTrack, unpackFleet, type CarState } from '../../../src/games/nfs5/net/state';

function state(t: number, x: number, vx = 0): CarState {
  const s = emptyState();
  s.time = t;
  s.pos.set(x, 1, 2);
  s.vel.set(vx, 0, 0);
  s.quat.set(0, Math.sin(0.25), 0, Math.cos(0.25));
  s.steer = 0.2;
  s.rpm = 4500;
  s.slip.set([0, 0.2, 0.4, 1]);
  s.comp.set([0.05, -0.12, 0.031, 0]);
  s.omega.set([80, 80.5, -3, 0]);
  s.damage.set([100, 55, 0, 0, 0, 0, 0, 12, 0, 0]);
  s.yawRate = -1.25;
  s.throttle = 0.8;
  s.flags = FLAG_BRAKE | FLAG_REVERSE;
  return s;
}

describe('пакети машин мережевої гри NFS5', () => {
  it('пакет кількох машин розбирається без втрат (128 байтів на машину, 8 машин — в одному пакеті мережі)', () => {
    const cars = [{ id: 0, s: state(10.5, 3, 20) }, { id: 5, s: state(10.6, -7, -1) }];
    const buf = packFleet(cars);
    expect(buf.byteLength).toBe(2 + CAR_BYTES * 2);
    expect(CAR_BYTES).toBe(128);
    expect(2 + CAR_BYTES * 8).toBeLessThan(1200);
    const back = unpackFleet(buf)!;
    expect(back.map((c) => c.id)).toEqual([0, 5]);
    expect(back[1].s.pos.x).toBeCloseTo(-7, 4);
    expect(back[0].s.vel.x).toBeCloseTo(20, 4);
    expect(back[0].s.rpm).toBeCloseTo(4500, 0);
    const near = (a: Float32Array, b: number[], eps: number) => b.forEach((x, i) => expect(Math.abs(a[i] - x)).toBeLessThan(eps));
    near(back[0].s.slip, [0, 0.2, 0.4, 1], 0.003);
    near(back[0].s.comp, [0.05, -0.12, 0.031, 0], 0.0014);
    near(back[0].s.omega, [80, 80.5, -3, 0], 0.011);
    near(back[0].s.damage, [100, 55, 0, 0, 0, 0, 0, 12, 0, 0], 0.01);
    expect(back[0].s.yawRate).toBeCloseTo(-1.25, 3);
    expect(back[0].s.throttle).toBeCloseTo(0.8, 2);
    expect(back[0].s.flags).toBe(FLAG_BRAKE | FLAG_REVERSE);
    expect(back[0].s.quat.y).toBeCloseTo(Math.sin(0.25), 4);
    expect(readFleet(new ArrayBuffer(3), () => undefined)).toBe(false);
  });

  it('змішувач шле кожному лише чужі оновлені машини', () => {
    const mix = new FleetMixer();
    mix.add(packFleet([{ id: 1, s: state(1, 1) }]));
    mix.add(packFleet([{ id: 0, s: state(1, 0) }]));
    const got = new Map<number, number[]>();
    mix.flush([1, 2], (to, d) => got.set(to, unpackFleet(d)!.map((c) => c.id)));
    expect(got.get(1)).toEqual([0]);
    expect(got.get(2)).toEqual([1, 0]);
    // Нічого нового — нічого не шле; запізнілий пакет відкинуто.
    got.clear();
    mix.add(packFleet([{ id: 1, s: state(0.5, 9) }]));
    mix.flush([1, 2], (to, d) => got.set(to, unpackFleet(d)!.map((c) => c.id)));
    expect(got.size).toBe(0);
  });

  it('показ чужої машини: інтерполяція між пакетами із запізненням і обмежене передбачення', () => {
    const tr = new RemoteTrack();
    const out = emptyState();
    // Відправник: 10 м/с, пакети кожні 1/32 с; місцевий годинник на 100 с попереду.
    for (let i = 0; i <= 32; i++) tr.push(state(i / 32, i * (10 / 32), 10), 100 + i / 32);
    // Запізнення показу 0,1 с: на місцевий 100,5 — позиція відправника на 0,4 с.
    const s = tr.sample(100.5, out)!;
    expect(s.pos.x).toBeCloseTo(4, 2);
    // Пакети скінчились: уперед за швидкістю не далі за 0,3 с.
    const far = tr.sample(105, out)!;
    expect(far.pos.x).toBeCloseTo(10 + 10 * 0.3, 2);
  });
});
