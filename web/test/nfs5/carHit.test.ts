import { describe, expect, it } from 'vitest';
import { collideCars, contact, YAW_LIMIT, type HitBody } from '@nfs5/physics/carHit';

/** Коробка машини курсом yaw (у порту +x — ліво машини, що дивиться в +z). */
const body = (x: number, z: number, yaw: number, vz: number, mass: number, vx = 0): HitBody => ({
  pos: [x, 0, z], vel: [vx, 0, vz], left: [Math.cos(yaw), 0, -Math.sin(yaw)], up: [0, 1, 0], fwd: [Math.sin(yaw), 0, Math.cos(yaw)],
  omega: [0, 0, 0], half: [0.975, 0.638, 2.189], mass, dynamic: true,
});

describe('удар машини об машину (0x496860, запис 20261217-004716)', () => {
  it('ззаду по прямій: майже непружний, швидкість ділиться за масами', () => {
    // Гравець 1234 кг наздоганяє суперника 1620 кг.
    const a = body(0, 0, 0, 50, 1234), b = body(0, 4.3, 0, 36, 1620);
    const h = collideCars(a, b)!;
    expect(h).not.toBeNull();
    expect(h.nz).toBeCloseTo(1);
    // Сила < 80 — без ×1,25: швидкості зрівнюються.
    expect(h.forceA).toBeLessThan(80);
    expect(b.vel[2] - a.vel[2]).toBeCloseTo(0, 5);
    // Сила — за повною відносною швидкістю: min((m₁+m₂)·|Δvₙ|/m, 4·|v₁ − v₂|).
    expect(h.forceA).toBeCloseTo(Math.min((2854 * 14) / 1234, 4 * 14), 3);
    expect(h.forceB).toBeCloseTo(Math.min((2854 * 14) / 1620, 4 * 14), 3);
    // Частка зміни швидкості гравця — m₂/(m₁+m₂) = 0,57 (запис 0,56…0,59).
    const dA = 50 - a.vel[2], dB = b.vel[2] - 36;
    expect(dA / (dA + dB)).toBeCloseTo(1620 / (1234 + 1620), 2);
    expect(Math.abs(a.omega[1])).toBeLessThan(1e-6);
  });

  it('сильний лобовий: сила від 80 додає ×1,25', () => {
    const a = body(0, 0, 0, 63, 1234), b = body(0, 4.3, 0, 36, 1620);
    const h = collideCars(a, b)!;
    expect(Math.min(h.forceA, h.forceB)).toBeLessThan(80);
    const c = body(0, 0, 0, 20, 1400), d = body(0, 4.3, Math.PI, -20, 1400);
    const g = collideCars(c, d)!;
    expect(g.forceA).toBeCloseTo(80, 5);
    expect(c.vel[2]).toBeCloseTo(-5, 5);
    expect(d.vel[2]).toBeCloseTo(5, 5);
  });

  it('легкий дотик — без відскоку', () => {
    const a = body(0, 0, 0, 20, 1234), b = body(0, 4.3, 0, 18, 1620);
    collideCars(a, b);
    expect(b.vel[2] - a.vel[2]).toBeCloseTo(0, 5);
  });

  it('розводить за масами й не чіпає роз\'їзних', () => {
    const a = body(0, 0, 0, 10, 1000), b = body(0, 4, 0, 30, 3000);
    expect(collideCars(a, b)).toBeNull();
    expect(a.vel[2]).toBe(10);
    expect(b.vel[2]).toBe(30);
    expect(contact(a, b)).toBeNull();
    // Кроками по 1/32 м: зайвого — не більше за крок.
    expect(b.pos[2] - a.pos[2] - 4.378).toBeLessThan(1 / 32 + 1e-9);
    expect(-a.pos[2] / (b.pos[2] - 4)).toBeCloseTo(3, 5);
    expect(contact(body(0, 0, 0, 0, 1), body(3, 0, 0, 0, 1))).toBeNull();
  });

  it('удар у бік за центром розвертає машину носом до удару', () => {
    // b стоїть курсом +z; a б'є її з правого боку (−x у порту) у задню половину, рухаючись у +x.
    const b = body(0, 0, 0, 0, 1400);
    const a: HitBody = { ...body(-3.1, -1.4, Math.PI / 2, 0, 1400), vel: [12, 0, 0] };
    expect(collideCars(a, b)).not.toBeNull();
    // Зад іде вліво (+x), отже ніс — управо: курс b зменшується.
    expect(b.omega[1]).toBeLessThan(-0.1);
    expect(Math.abs(b.omega[1])).toBeLessThanOrEqual(YAW_LIMIT);
    expect(b.vel[0]).toBeGreaterThan(0);
  });

  it('кінематичний трафік не рухається, але його маса гальмує машину', () => {
    const a = body(0, 0, 0, 30, 1200), t: HitBody = { ...body(0, 4.3, 0, 10, 2400), dynamic: false };
    collideCars(a, t);
    expect(t.vel[2]).toBe(10);
    expect(t.pos[2]).toBe(4.3);
    expect(a.vel[2]).toBeLessThan(30 - 20 * (2 / 3) + 1);
  });
});
