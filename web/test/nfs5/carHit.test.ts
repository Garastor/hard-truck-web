import { describe, expect, it } from 'vitest';
import { collideCars, overlap, YAW_LIMIT, type HitBody } from '@nfs5/physics/carHit';

const body = (x: number, z: number, yaw: number, vz: number, mass: number, vx = 0): HitBody => ({
  pos: [x, 0, z], vel: [vx, 0, vz], yaw, yawRate: 0, half: [0.975, 2.189], mass, dynamic: true,
});

describe('удар машини об машину (0x496860, запис 20261217-004716)', () => {
  it('ззаду по прямій: майже непружний, швидкість ділиться за масами', () => {
    // Гравець 1234 кг наздоганяє суперника 1620 кг із різницею 97 км/год (запис, 91,7 с: −97 → −9 км/год).
    const a = body(0, 0, 0, 63, 1234), b = body(0, 4.3, 0, 36, 1620);
    const h = collideCars(a, b)!;
    expect(h).not.toBeNull();
    expect(h.nz).toBeCloseTo(1);
    const after = b.vel[2] - a.vel[2];
    // Сила < 80 (4·|Δv| ≈ 61) — без ×1,25: швидкості зрівнюються.
    expect(after).toBeCloseTo(0, 5);
    expect(h.forceA).toBeCloseTo(4 * (63 - a.vel[2]), 3);
    // Частка зміни швидкості гравця — m₂/(m₁+m₂) = 0,57 (запис 0,56…0,59).
    const dA = 63 - a.vel[2], dB = b.vel[2] - 36;
    expect(dA / (dA + dB)).toBeCloseTo(1620 / (1234 + 1620), 2);
  });

  it('легкий дотик — без відскоку', () => {
    const a = body(0, 0, 0, 20, 1234), b = body(0, 4.3, 0, 18, 1620);
    collideCars(a, b);
    expect(b.vel[2] - a.vel[2]).toBeCloseTo(0, 5);
  });

  it('розводить за масами й не чіпає роз\'їзних', () => {
    const a = body(0, 0, 0, 10, 1000), b = body(0, 4, 0, 30, 3000);
    expect(collideCars(a, b)).toBeNull();
    const pen = 4.378 - (b.pos[2] - a.pos[2]);
    expect(pen).toBeLessThan(1e-9);
    expect(a.pos[2]).toBeCloseTo(-0.378 * 0.75, 6);
    expect(overlap(body(0, 0, 0, 0, 1), body(3, 0, 0, 0, 1))).toBeNull();
  });

  it('удар у бік за центром розвертає машину носом від удару', () => {
    // b стоїть курсом +z; a б'є її з правого боку (−x у порту) у задню половину, рухаючись у +x.
    const b = body(0, 0, 0, 0, 1400);
    const a: HitBody = { ...body(-2.9, -1.4, Math.PI / 2, 0, 1400), vel: [15, 0, 0] };
    collideCars(a, b);
    // Зад іде вліво (+x), отже ніс — управо: курс b зменшується.
    expect(b.yawRate).toBeLessThan(0);
    expect(Math.abs(b.yawRate)).toBeLessThanOrEqual(YAW_LIMIT);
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
