import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Path, type PathPoint } from '../../../src/games/nfs5/race/driver';
import { PathGuide } from '../../../src/games/nfs5/net/deadReckon';
import { CORRECT_TIME, Smoother, SNAP_DIST } from '../../../src/games/nfs5/net/smooth';
import { emptyState, RemoteTrack, type CarState } from '../../../src/games/nfs5/net/state';
import { LAG_DEFAULT, LagSim, parseLag } from '../../../src/games/nfs5/net/lagSim';

const STEP = 1 / 32;

/** Пряма вздовж +z, точка кожні 5 м. */
function straight(n = 100): Path {
  const pts: PathPoint[] = [];
  for (let i = 0; i < n; i++) pts.push({ x: 0, y: 0, z: i * 5, sx: -1, sz: 0, half: 6 });
  return new Path(pts, false);
}

/** Коло радіуса R навколо початку, проти годинникової (у площині XZ), замкнене. */
function circle(R: number, n = 180): Path {
  const pts: PathPoint[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: R * Math.cos(a), y: 0, z: R * Math.sin(a), sx: Math.cos(a), sz: Math.sin(a), half: 6 });
  }
  return new Path(pts, true);
}

function car(t: number, x: number, z: number, vx: number, vz: number, yaw = Math.atan2(vx, vz)): CarState {
  const s = emptyState();
  s.time = t;
  s.pos.set(x, 0.5, z);
  s.vel.set(vx, 0, vz);
  s.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  return s;
}

const yawOf = (q: THREE.Quaternion) => {
  const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  return Math.atan2(f.x, f.z);
};

describe('мережева гра NFS5: машина без пакетів і згладжування', () => {
  it('без пакетів машина їде далі вздовж траси — з тим самим зсувом убік, курс вирівнюється', () => {
    const g = new PathGuide(straight());
    const out = emptyState();
    // 20 м/с уздовж траси, 1,5 м убік, курс скошений на 0,3 рад.
    expect(g.follow(car(0, 1.5, 50, 0, 20, 0.3), 1, out)).toBe(true);
    expect(out.pos.z).toBeCloseTo(70, 1);
    expect(out.pos.x).toBeCloseTo(1.5, 3);
    expect(out.pos.y).toBeCloseTo(0.5, 3);
    expect(Math.abs(yawOf(out.quat))).toBeLessThan(0.3 * 0.25);
  });

  it('у повороті машина повертає разом із трасою', () => {
    const R = 100;
    const g = new PathGuide(circle(R));
    const out = emptyState();
    // На колі в точці кута 0 рух проти годинникової — напрямок +z; 25 м/с, 2 с → дуга 50 м.
    expect(g.follow(car(0, R, 0, 0, 25), 2, out)).toBe(true);
    expect(Math.hypot(out.pos.x, out.pos.z)).toBeCloseTo(R, 0);
    const a = Math.atan2(out.pos.z, out.pos.x);
    expect(a).toBeCloseTo(50 / R, 1);
    // Курс — уздовж дотичної.
    const tangent = Math.atan2(-Math.sin(a), Math.cos(a));
    expect(Math.abs(Math.atan2(Math.sin(yawOf(out.quat) - tangent), Math.cos(yawOf(out.quat) - tangent)))).toBeLessThan(0.05);
  });

  it('стоїть, далеко від траси чи розвертається — траса не веде', () => {
    const g = new PathGuide(straight());
    const out = emptyState();
    expect(g.follow(car(0, 0, 50, 0, 0.5), 1, out)).toBe(false);
    expect(g.follow(car(0, 40, 50, 0, 20), 1, out)).toBe(false);
    expect(g.follow(car(0, 0, 50, 0, -20), 1, out)).toBe(false);
  });

  it('пакети зникли — машина не завмирає через 0,3 с, а їде далі (до 2 с)', () => {
    const tr = new RemoteTrack();
    const g = new PathGuide(straight());
    const out = emptyState();
    for (let i = 0; i <= 32; i++) tr.push(car(i / 32, 0, 10 + i * (20 / 32), 0, 20), 100 + i / 32);
    // Останній пакет: z = 30 на 1 с; місцевий годинник на 100 с попереду, показ запізнюється на 0,1 с →
    // місцевий 103,1 — це 2 с після пакета.
    const s = tr.sample(103.1, out, g)!;
    expect(s.pos.z).toBeCloseTo(30 + 20 * 2, 0);
    // Без траси — як і раніше, лише 0,3 с.
    expect(tr.sample(103.1, out)!.pos.z).toBeCloseTo(30 + 20 * 0.3, 1);
  });

  it('стрибок стану розтягується на 0,4 с; машина тим часом — привид', () => {
    const sm = new Smoother();
    const out = emptyState();
    let x = 0;
    for (let i = 0; i < 10; i++) {
      x += 20 * STEP;
      sm.step(car(i * STEP, x, 0, 20, 0), STEP, out);
      expect(out.pos.x).toBeCloseTo(x, 4);
    }
    expect(sm.ghost).toBe(false);
    // Пакет після розриву: машина насправді на 5 м далі.
    x += 20 * STEP + 5;
    expect(sm.step(car(0, x, 0, 20, 0), STEP, out)).toBe(false);
    // Перший кадр — майже там, де очікували (без стрибка): зсунулась лише на крок згасання.
    expect(x - out.pos.x).toBeGreaterThan(3.5);
    expect(sm.ghost).toBe(true);
    const steps = Math.round(CORRECT_TIME / STEP);
    for (let i = 0; i < steps; i++) {
      x += 20 * STEP;
      sm.step(car(0, x, 0, 20, 0), STEP, out);
    }
    expect(Math.abs(x - out.pos.x)).toBeLessThan(0.3);
    expect(sm.ghost).toBe(false);
  });

  it('стрибок понад SNAP_DIST — телепорт одразу, і ще пів секунди без зіткнень', () => {
    const sm = new Smoother();
    const out = emptyState();
    for (let i = 0; i < 5; i++) sm.step(car(0, i, 0, 32, 0), STEP, out);
    expect(sm.step(car(0, 5 + SNAP_DIST + 5, 0, 32, 0), STEP, out)).toBe(true);
    expect(out.pos.x).toBeCloseTo(5 + SNAP_DIST + 5, 4);
    expect(sm.ghost).toBe(true);
    for (let i = 0; i < 20; i++) sm.step(car(0, 28 + i, 0, 32, 0), STEP, out);
    expect(sm.ghost).toBe(false);
  });

  it('одиничний викид стану (на крок) не дає ривка ні туди, ні назад', () => {
    const sm = new Smoother();
    const out = emptyState();
    let prev = 0;
    let maxStep = 0;
    for (let i = 0; i < 40; i++) {
      const x = i;
      // На 20-му кроці стан на 4 м убік, далі — знову на місці.
      sm.step(car(0, x, i === 20 ? 4 : 0, 32, 0), STEP, out);
      if (i > 0) maxStep = Math.max(maxStep, Math.hypot(out.pos.x - prev, out.pos.z));
      prev = out.pos.x;
    }
    // Машина йде 1 м за крок; убік — не більше як на частку викиду.
    expect(maxStep).toBeLessThan(1.9);
  });

  it('поворот теж згладжується: курс після стрибка доходить до справжнього', () => {
    const sm = new Smoother();
    const out = emptyState();
    for (let i = 0; i < 5; i++) sm.step(car(0, 0, i, 0, 32, 0), STEP, out);
    sm.step(car(0, 0, 5, 0, 32, 0.5), STEP, out);
    expect(Math.abs(yawOf(out.quat))).toBeLessThan(0.15);
    for (let i = 0; i < 16; i++) sm.step(car(0, 0, 6 + i, 0, 32, 0.5), STEP, out);
    expect(yawOf(out.quat)).toBeCloseTo(0.5, 1);
  });

  it('?netlag: числа й типові значення; розриви й втрати', () => {
    expect(parseLag(null)).toBeNull();
    expect(parseLag('')).toEqual(LAG_DEFAULT);
    expect(parseLag('50,20,0,3,1000')).toEqual({ delay: 50, jitter: 20, drop: 0, every: 3, gap: 1000 });
    expect(parseLag('200')).toEqual({ ...LAG_DEFAULT, delay: 200 });
    const got: ArrayBuffer[] = [];
    const sim = new LagSim({ delay: 0, jitter: 0, drop: 100, every: 0, gap: 0 }, (d) => got.push(d));
    sim.push(new ArrayBuffer(4));
    expect(got.length).toBe(0);
    const gaps = new LagSim({ ...LAG_DEFAULT }, () => {});
    expect(gaps.inGap(100)).toBe(true);
    expect(gaps.inGap(1000)).toBe(false);
    expect(gaps.inGap(5200)).toBe(true);
  });
});
