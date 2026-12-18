/**
 * Машина друга на полотні (net/roadSeat.ts): ухил, поперечний нахил, розрив пакетів на підйомі, стрибок, міст; і
 * проїзд справжньою трасою Alps крізь погану мережу (без файлів гри — пропускається, читання — лише в тілі тесту).
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { STEP } from '@nfs5/physics/car';
import { Path, type PathPoint } from '@nfs5/race/driver';
import type { RoadUnder } from '@nfs5/net/roadSeat';
import { RemoteView } from '@nfs5/net/remoteView';
import { emptyState, type CarState } from '@nfs5/net/state';
import { GAME, GEO, play, ride, Stat, wheelGaps } from './remoteSim';

const R = GEO.wheelRadius;

/** Дорога з шарів y = f(x, z) (міст — другий шар). */
function road(...layers: ((x: number, z: number) => number)[]): RoadUnder {
  return {
    height(x, z, top, out) {
      const y = Math.max(...layers.map((f) => f(x, z)).filter((h) => h <= top));
      if (!Number.isFinite(y)) return null;
      out.y = y;
      out.surface = 1;
      return out;
    },
  };
}

/** Вісь траси вздовж +z з висотою axis(z) — навмисно не така, як полотно. */
function axis(y: (z: number) => number, n = 200): Path {
  const pts: PathPoint[] = [];
  for (let i = 0; i < n; i++) pts.push({ x: 0, y: y(i * 10), z: i * 10, sx: -1, sz: 0, half: 6 });
  return new Path(pts, false);
}

/** Машина на полотні f у (x, z), курс +z, 25 м/с. */
function on(f: (x: number, z: number) => number, t: number, x: number, v = 25): CarState {
  const s = emptyState();
  const z = 20 + v * t, e = 0.5;
  const gx = (f(x + e, z) - f(x - e, z)) / (2 * e), gz = (f(x, z + e) - f(x, z - e)) / (2 * e);
  const up = new THREE.Vector3(-gx, 1, -gz).normalize();
  const fwd = new THREE.Vector3(0, 0, 1).addScaledVector(up, -up.z).normalize();
  s.time = t;
  s.pos.set(x, f(x, z) + R, z);
  s.quat.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, fwd), up, fwd));
  s.vel.set(0, gz * v, v);
  return s;
}

/** Найбільше відхилення коліс від полотна f. */
function off(f: (x: number, z: number) => number, s: CarState): number {
  let m = 0;
  for (const [wx, , wz] of GEO.wheels) {
    const p = new THREE.Vector3(wx, -R, wz - 0.075).applyQuaternion(s.quat).add(s.pos);
    m = Math.max(m, Math.abs(p.y - f(p.x, p.z)));
  }
  return m;
}

/** Прогін: пакети щокроку, крім gap [від, до); each — показане. */
function run(view: RemoteView, sec: number, state: (t: number) => CarState, gap: [number, number], each: (s: CarState, t: number) => void): void {
  for (let i = 0; i < sec / STEP; i++) {
    const t = i * STEP;
    if (t < gap[0] || t >= gap[1]) view.track.push(state(t), t);
    const s = view.step(t, STEP);
    if (s) each(s, t);
  }
}

describe('мережева гра NFS5: машина друга на полотні', () => {
  it('розрив пакетів на підйомі, що міняє ухил, і повернення зі зміною швидкості: колеса на дорозі', () => {
    const f = (_x: number, z: number) => 8 * Math.sin(z / 40);
    // Вісь траси — на 0,4 м нижче за полотно й грубша (точка кожні 10 м).
    const view = new RemoteView(axis((z) => f(0, z) - 0.4), road(f), GEO);
    let max = 0;
    let err = 0;
    // Після розриву машина насправді на 4 м позаду (гальмувала).
    run(view, 6, (t) => on(f, t - (t > 2 ? 0.16 : 0), 1), [2, 3], (s) => {
      max = Math.max(max, off(f, s));
      err = Math.max(err, view.smooth.error);
    });
    expect(err).toBeGreaterThan(2);
    expect(max).toBeLessThan(0.06);
  });

  it('поперечний нахил: машина лежить на ньому і під час розриву', () => {
    const f = (x: number, z: number) => 0.15 * x + 0.06 * z;
    const view = new RemoteView(axis((z) => f(0, z)), road(f), GEO);
    let max = 0;
    run(view, 4, (t) => on(f, t, 3), [1.5, 2.5], (s) => (max = Math.max(max, off(f, s))));
    expect(max).toBeLessThan(0.02);
  });

  it('без розривів показане дорівнює пакету — посадка кузова з пакета не губиться', () => {
    const f = (_x: number, z: number) => 0.1 * z;
    const view = new RemoteView(axis((z) => f(0, z)), road(f), GEO);
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.03);
    run(view, 2, (t) => {
      const s = on(f, t, 1);
      s.pos.y -= 0.04;
      s.quat.multiply(tilt);
      return s;
    }, [9, 9], (s, t) => {
      // Похибка старту (перші 0,1 с показ стоїть) має згаснути.
      if (t < 1.4) return;
      expect(s.pos.y).toBeCloseTo(view.raw.pos.y, 3);
      expect(s.quat.angleTo(view.raw.quat)).toBeLessThan(0.002);
    });
  });

  it('підвіска й крен: запізнілі пакети їх не гасять, а за довгого розриву колеса плавно стають рівно', () => {
    const f = () => 0;
    const body = (t: number) => {
      const s = on(f, t, 1);
      s.comp.set([0.06, 0.04, -0.03, -0.05]);
      s.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.05));
      return s;
    };
    // Після першого пакета всі йдуть на 0,2 с довше — новіших за показ немає ніколи.
    const late = new RemoteView(axis(() => 0), road(f), GEO);
    late.track.push(body(0), 0);
    for (let i = 8; i < 60; i++) {
      const t = i * STEP;
      late.track.push(body(t - 0.2), t);
      const s = late.step(t, STEP)!;
      expect(late.track.ahead).toBeGreaterThan(0);
      if (i < 20) continue;
      expect(s.comp[0]).toBeCloseTo(0.06, 3);
      expect(s.quat.z).toBeCloseTo(Math.sin(0.025), 2);
    }
    const lost = new RemoteView(axis(() => 0), road(f), GEO);
    let prev = 0.06, step = 0;
    run(lost, 5, body, [2, 4], (s, t) => {
      if (t > 1) step = Math.max(step, Math.abs(s.comp[0] - prev));
      prev = s.comp[0];
      if (t > 3.6 && t < 4) expect(Math.abs(s.comp[0])).toBeLessThan(0.005);
      if (t > 4.9) expect(s.comp[0]).toBeCloseTo(0.06, 3);
    });
    expect(step).toBeLessThan(0.02);
  });

  it('стрибок: висота з пакета, не притиснута до дороги; без пакетів — падає й сідає, не зависає', () => {
    const f = () => 0;
    /** Політ з 1 с: 5 м/с угору. */
    const jump = (t: number) => {
      const s = on(f, t, 1);
      const a = t - 1;
      if (a > 0) {
        s.pos.y = Math.max(R, R + 5 * a - 4.9 * a * a);
        s.vel.y = s.pos.y > R ? 5 - 9.8 * a : 0;
      }
      return s;
    };
    const full = new RemoteView(axis(() => 0), road(f), GEO);
    let top = 0, flew = false;
    run(full, 3, jump, [9, 9], (s, t) => {
      top = Math.max(top, s.pos.y - R);
      flew ||= full.air;
      const a = t - 0.1 - 1;
      if (a > 0.3 && a < 0.9) expect(Math.abs(s.pos.y - (R + 5 * a - 4.9 * a * a))).toBeLessThan(0.1);
    });
    expect(flew).toBe(true);
    expect(top).toBeGreaterThan(1.1);
    expect(full.air).toBe(false);

    const lost = new RemoteView(axis(() => 0), road(f), GEO);
    let prev = NaN, step = 0;
    run(lost, 2.9, jump, [1.4, 9], (s, t) => {
      if (Number.isFinite(prev)) step = Math.max(step, Math.abs(s.pos.y - prev));
      prev = s.pos.y;
      expect(s.pos.y).toBeGreaterThan(R - 0.03);
      if (t > 2.4) expect(s.pos.y - R).toBeLessThan(0.02);
    });
    // Без ривків: не швидше за падіння (≈ 5 м/с) з запасом.
    expect(step).toBeLessThan(0.3);
  });

  it('під мостом — дорога під машиною, не міст; на мосту — міст', () => {
    const low = (_x: number, z: number) => 0.05 * z;
    const high = (_x: number, z: number) => 0.05 * z + 5;
    for (const f of [low, high]) {
      const view = new RemoteView(axis((z) => f(0, z)), road(low, high), GEO);
      let max = 0;
      run(view, 4, (t) => on(f, t, 1), [1.5, 2.5], (s) => (max = Math.max(max, off(f, s))));
      expect(max).toBeLessThan(0.02);
    }
  });
});

describe.skipIf(!existsSync(join(GAME, 'Track/alps.crp')))('мережева гра NFS5: Alps крізь погану мережу', () => {
  it('колеса чужої машини — на полотні не гірше, ніж у власника', () => {
    const r = ride('alps', 120);
    const own = new Stat();
    r.states.forEach((s, i) => {
      if (!r.air[i]) wheelGaps(r.ground, s).forEach((d) => own.add(d));
    });
    const view = new RemoteView(r.path, r.ground, GEO);
    const st = new Stat();
    let falseAir = 0;
    play(r, { delay: 0.08, jitter: 0.06, drop: 0.1, every: 4, gap: 0.8 }, (s, now) => view.track.push(s, now), (now) => view.step(now, STEP), (s, i) => {
      // Стрибок власника (із запізненням показу до 0,3 с і ведінням без пакетів) — не рахуємо.
      if (r.air.slice(Math.max(0, i - 32), i + 1).some(Boolean)) return;
      if (view.air) falseAir++;
      wheelGaps(r.ground, s).forEach((d) => st.add(d));
    });
    expect(st.n).toBeGreaterThan(8000);
    expect(st.mean).toBeLessThan(own.mean * 1.3);
    expect(st.max).toBeLessThan(0.35);
    expect(falseAir).toBe(0);
  }, 60_000);
});
