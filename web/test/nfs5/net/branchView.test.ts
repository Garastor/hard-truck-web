/**
 * Машина друга на бічних гілках (Docs/nfs5/multiplayer.md §3): без пакетів її ведуть гілкою, якою вона їде, а не
 * основним маршрутом; повернення на дорогу — стрибок, без проміжних місць; місце й коло — як у власника.
 * Справжні траси й машина (без файлів гри — пропускається).
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { STEP } from '@nfs5/physics/car';
import { RoadGuide } from '@nfs5/net/deadReckon';
import { RemoteView } from '@nfs5/net/remoteView';
import { emptyState, FLAG_PLACED, RemoteTrack, type CarState } from '@nfs5/net/state';
import { GAME, GEO, lineNet, loadTrack, play, rideWay, Stat, wheelGaps, type Net } from './remoteSim';

const LAG: Net = { delay: 0.1, jitter: 0.08, drop: 0.1, every: 3, gap: 0.7 };
const plan = (a: CarState, b: CarState) => Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);

describe('мережева гра NFS5: дорога й коло машини друга', () => {
  const at = (t: number, x: number, z: number, vz: number, road: number, flags = 0): CarState =>
    Object.assign(emptyState(), { time: t, road, flags }, { pos: emptyState().pos.set(x, 0.3, z), vel: emptyState().vel.set(0, 0, vz) });

  it('без пакетів через лінію старту — наступне коло', () => {
    const R = 100, n = 100;
    const net = lineNet(Array.from({ length: n }, (_, i) => ({ x: R * Math.cos((i / n) * 2 * Math.PI), y: 0, z: R * Math.sin((i / n) * 2 * Math.PI) })), true);
    const g = new RoadGuide(net);
    const out = emptyState();
    const s = emptyState();
    const a = (97 / n) * 2 * Math.PI;
    s.pos.set(R * Math.cos(a), 0.3, R * Math.sin(a));
    s.vel.set(-30 * Math.sin(a), 0, 30 * Math.cos(a));
    s.quat.setFromAxisAngle(emptyState().pos.set(0, 1, 0), Math.atan2(s.vel.x, s.vel.z));
    s.road = 97;
    s.lap = 1;
    const progress = (c: CarState) => c.lap * net.path.length + net.along(c.road, c.pos.x, c.pos.z)!.s;
    expect(g.follow(s, 0.2, out)).toBe(true);
    expect(out.lap).toBe(1);
    for (const dt of [0.5, 0.7, 1, 1.5, 2]) {
      expect(g.follow(s, dt, out)).toBe(true);
      expect(progress(out) - progress(s)).toBeCloseTo(30 * dt, 0);
    }
    expect(out.lap).toBe(2);
  });

  it('переставлена машина до нового місця не ковзає — і коли пакети між ними зникли', () => {
    for (const gap of [1, 20]) {
      const tr = new RemoteTrack();
      const out = emptyState();
      for (let i = 0; i < 10; i++) tr.push(at(i * STEP, 10, 50, 0, 10), i * STEP);
      // Недалеко (8 м) — видно лише з прапорця.
      for (let i = 0; i < 10; i++) tr.push(at((9 + gap + i) * STEP, 2, 50, 0, 10, FLAG_PLACED), (9 + gap + i) * STEP);
      for (let t = 0.15; t < (19 + gap) * STEP + 0.1; t += 0.004) {
        tr.sample(t, out);
        expect([2, 10]).toContain(Math.round(out.pos.x * 1e6) / 1e6);
      }
      expect(out.pos.x).toBe(2);
    }
  });
});

describe.skipIf(!existsSync(join(GAME, 'Track/canyon.crp')))('мережева гра NFS5: бічні гілки трас крізь погану мережу', () => {
  for (const t of ['canyon', 'castle', 'autobahn', 'industrial'])
    it(t, () => {
      const side = new Stat(), wheels = new Stat(), prog = new Stat();
      let resets = 0, between = 0, far = 0, snaps = 0;
      for (const reverse of [false, true]) {
        const T = loadTrack(t, reverse);
        const main = new Set(T.route);
        for (const s of T.sides) {
          const mid = (s.from + s.to) / 2 / s.way.length;
          const r = rideWay(T, s.way, [mid - 0.1, mid + 0.1]);
          for (const p of r.placed) {
            resets++;
            // Власник повернувся на свою гілку, а не на дорогу поруч.
            const near = s.way.some((k) => Math.hypot(T.net.x[k] - r.states[p].pos.x, T.net.z[k] - r.states[p].pos.z) < 3 && Math.abs(T.net.y[k] - r.states[p].pos.y) < 3.5);
            expect(near && !main.has(r.states[p].road), `${t} ${reverse} повернення на зрізі ${r.states[p].road}`).toBe(true);
          }
          for (const lag of [null, LAG]) {
            const view = new RemoteView(T.net, T.ground, GEO);
            play(r, lag, (c, now) => view.track.push(c, now), (now) => view.step(now, STEP), (c) => {
              const k = view.raw.time / STEP, i = Math.floor(k);
              const a = r.states[i], b = r.states[i + 1];
              if (!a || !b || i < 32) return;
              if (view.snapped) snaps++;
              // Біля перестановки: щойно показ дізнався про неї — одразу на новому місці.
              const p = r.placed.find((q) => i >= q - 2 && i < q + 48);
              if (p !== undefined) {
                const known = (view.raw.flags & FLAG_PLACED) === (r.states[p].flags & FLAG_PLACED);
                if (known && Math.min(...r.states.slice(p, p + 64).map((q) => plan(c, q))) > 2) between++;
                return;
              }
              const tr = emptyState();
              tr.pos.lerpVectors(a.pos, b.pos, k - i);
              const e = plan(c, tr), vl = Math.hypot(a.vel.x, a.vel.z);
              if (view.track.ahead > 0.05 && vl > 3) side.add(((c.pos.x - tr.pos.x) * a.vel.z - (c.pos.z - tr.pos.z) * a.vel.x) / vl);
              if (e > 20) far++;
              if (!r.air.slice(Math.max(0, i - 32), i + 1).some(Boolean)) wheelGaps(T.ground, c).forEach((d) => wheels.add(d));
              const own = T.net.along(a.road, tr.pos.x, tr.pos.z), seen = T.net.along(view.raw.road, c.pos.x, c.pos.z);
              if (view.track.ahead === 0 && own && seen) {
                const d = own.s - seen.s;
                prog.add(T.path.loop ? d - Math.round(d / T.path.length) * T.path.length : d);
              }
            });
          }
        }
      }
      const info = `${t}: повернень ${resets}, стрибків ${snaps}, між місцями ${between}, убік ${side}, колеса ${wheels}, місце на трасі ${prog}`;
      expect(resets, info).toBeGreaterThan(0);
      expect(between, info).toBe(0);
      expect(far, info).toBe(0);
      expect(side.mean, info).toBeLessThan(0.7);
      expect(wheels.mean, info).toBeLessThan(0.05);
      expect(prog.p(0.95), info).toBeLessThan(3);
    }, 60_000);
});
