/**
 * Дорога під машиною (`race/roadTracker.ts`): «Невірний шлях», повернення на дорогу, прогрес на бічній гілці.
 * Спершу — вигадана мережа (гілка, дорога поруч, міст, шпилька), далі — усі траси гри (без гри — пропускаються).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseJnc } from '@nfs5/formats/jnc';
import { parseSlices, parseStart, type TrackSlice } from '@nfs5/formats/trackData';
import { branchRoute, buildJunctions } from '@nfs5/race/junctions';
import { buildRoute, routePath, withRunUp } from '@nfs5/race/route';
import { startDirection } from '@nfs5/race/startDir';
import { RoadNet, RoadTracker, WRONG_DELAY } from '@nfs5/race/roadTracker';
import { NFS5_TRACKS } from '@nfs5/files';
import { NFS5_DIR } from '../gameDirs';

const DT = 1 / 32;
type P = [number, number, number];

/** Ламана (x, y, z сцени) → зрізи через ≈6 м. */
function road(points: P[], half = 6): TrackSlice[] {
  const pts: P[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 6));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) pts.push([0, 1, 2].map((c) => a[c] + ((b[c] - a[c]) * k) / n) as P);
  }
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const fx = (b[0] - a[0]) / l, fz = -(b[2] - a[2]) / l;
    return {
      pos: { x: p[0], y: p[1], z: -p[2] }, up: { x: 0, y: 1, z: 0 }, forward: { x: fx, y: 0, z: fz }, side: { x: fz, y: 0, z: -fx },
      flags: 0, a: 1, b: 1, widths: [half, half, half, half],
    } as TrackSlice;
  });
}

/**
 * Головна дорога вздовж +x (0 → 1200); з x = 300 гілка: повертає геть (аж назад, до x = 200), обходить і повертається
 * на x = 900. Поруч з головною (z = −40) — чужа дорога без вузлів; над нею на x = 600 — міст чужої дороги.
 */
function net(reverse = false) {
  const roads = [
    road([[0, 0, 0], [300, 0, 0]]),
    road([[306, 0, 0], [894, 0, 0]]),
    road([[900, 0, 0], [1200, 0, 0]]),
    road([[304, 0, 4], [340, 0, 60], [320, 0, 120], [200, 0, 150], [200, 0, 260], [860, 0, 260], [880, 0, 60], [896, 0, 4]]),
    road([[0, 0, -40], [1200, 0, -40]]),
    road([[600, 10, -200], [600, 10, 200]]),
  ];
  const slices = roads.flat();
  const J = buildJunctions(slices, roads.map((r) => r.length));
  const n = [0, 1, 2].reduce((s, k) => s + roads[k].length, 0);
  const route = Array.from({ length: n }, (_, i) => i);
  if (reverse) route.reverse();
  const path = routePath(slices, route, false);
  const start = (k: number) => roads.slice(0, k).reduce((s, r) => s + r.length, 0);
  const seg = (k: number) => Array.from({ length: roads[k].length }, (_, i) => start(k) + i);
  return { slices, J, route, path, seg, net: new RoadNet(slices, J, route, path, reverse) };
}

/** Проїхати зрізами route зі швидкістю v м/с; cb — щотіку. */
function ride(n: RoadNet, t: RoadTracker, route: number[], v = 25, cb?: (i: number, x: number, z: number) => void): void {
  for (let k = 1; k < route.length; k++) {
    const a = route[k - 1], b = route[k];
    const l = Math.hypot(n.x[b] - n.x[a], n.z[b] - n.z[a]);
    if (l < 1e-6) continue;
    const dx = (n.x[b] - n.x[a]) / l, dz = (n.z[b] - n.z[a]) / l;
    for (let d = 0; d < l; d += v * DT) {
      const x = n.x[a] + dx * d, z = n.z[a] + dz * d;
      t.update([x, n.y[a] + ((n.y[b] - n.y[a]) * d) / l, z], true, dx, dz, dx * v, dz * v, DT);
      cb?.(d < l / 2 ? a : b, x, z);
    }
  }
}

describe('NFS5: дорога під машиною — вигадана мережа', () => {
  for (const reverse of [false, true]) {
    const name = reverse ? 'зворотна траса' : 'пряма траса';
    it(`${name}: гілка, що веде геть від фінішу, — правильний напрямок; прогрес росте без стрибків`, () => {
      const w = net(reverse);
      const all = [...w.seg(0), ...w.seg(3), ...w.seg(2)];
      if (reverse) all.reverse();
      const t = new RoadTracker(w.net);
      const own = new Set(w.seg(3));
      let prev = -Infinity;
      ride(w.net, t, all, 25, (i, x, z) => {
        expect(t.wrong).toBe(0);
        if (own.has(i) && own.has(i - 3) && own.has(i + 3)) expect(own.has(t.at), `зріз ${i} → ${t.at}`).toBe(true);
        const a = w.net.along(t.at, x, z)!;
        expect(a.s).toBeGreaterThan(prev - 12);
        if (prev > 0) expect(a.s - prev).toBeLessThan(15);
        prev = Math.max(prev, a.s);
      });
      expect(prev).toBeGreaterThan(w.path.length - 10);
    });

    it(`${name}: їде назад — напис через ${WRONG_DELAY} с, розвернулась — зникає одразу; задній хід носом до фінішу — без напису`, () => {
      const w = net(reverse);
      const t = new RoadTracker(w.net);
      const i = w.seg(3)[60];
      const pos = [w.net.x[i], w.net.y[i], w.net.z[i]];
      const dx = w.net.dx[i], dz = w.net.dz[i];
      for (let k = 0; k < 24; k++) t.update(pos, true, -dx, -dz, -dx * 10, -dz * 10, DT);
      expect(t.wrongWay).toBe(false);
      for (let k = 0; k < 12; k++) t.update(pos, true, -dx, -dz, -dx * 10, -dz * 10, DT);
      expect(t.wrongWay).toBe(true);
      t.update(pos, true, dx, dz, -dx * 5, -dz * 5, DT);
      expect(t.wrongWay).toBe(false);
      for (let k = 0; k < 64; k++) t.update(pos, true, dx, dz, -dx * 5, -dz * 5, DT);
      expect(t.wrongWay).toBe(false);
    });
  }

  it('вилетіла на дорогу поруч, під міст чи на другу половину шпильки — повертається на свою', () => {
    const w = net();
    const n = w.net;
    const cases: [string, number[], P][] = [
      ['дорога поруч', w.seg(1).slice(0, 40), [550, 0, -40]],
      ['упала з мосту', w.seg(5).slice(0, 34), [600, 0, 0]],
      ['інша половина гілки', w.seg(3).slice(0, 25), [300, 0, 262]],
    ];
    for (const [name, way, to] of cases) {
      const t = new RoadTracker(n);
      ride(n, t, way);
      const own = t.at;
      const from = [n.x[own], n.y[own], n.z[own]];
      // Політ 1 с, далі стоїть там на колесах 10 с.
      for (let k = 1; k <= 32; k++) t.update([0, 1, 2].map((c) => from[c] + ((to[c] - from[c]) * k) / 32), false, 1, 0, 0, 0, DT);
      for (let k = 0; k < 320; k++) t.update(to, true, 1, 0, 0, 0, DT);
      const p = t.place([], () => true)!;
      expect(w.J.segOf[p.slice], name).toBe(w.J.segOf[own]);
      expect(Math.hypot(p.x - from[0], p.z - from[2]), name).toBeLessThan(75);
    }
  });

  it('на іншу дорогу запис переходить, коли машина нею справді їде', () => {
    const w = net();
    const t = new RoadTracker(w.net);
    ride(w.net, t, w.seg(1).slice(0, 20));
    // З'їхала вбік через поле (40 м) — і далі дорогою поруч.
    const x0 = w.net.x[t.at];
    for (let k = 1; k <= 64; k++) t.update([x0 + k * 0.4, 0, -40 * (k / 64)], true, 0.5, -0.85, 12, -20, DT);
    const other = w.seg(4).filter((i) => w.net.x[i] > x0 + 26);
    ride(w.net, t, other.slice(0, 6));
    expect(w.J.segOf[t.at]).toBe(w.J.segOf[w.seg(1)[0]]);
    ride(w.net, t, other.slice(6, 30));
    expect(w.J.segOf[t.at]).toBe(w.J.segOf[other[0]]);
  });

  it('повернення: зайняте місце, стіна чи яма — далі своєю гілкою, курс до фінішу', () => {
    for (const reverse of [false, true]) {
      const w = net(reverse);
      const n = w.net;
      const t = new RoadTracker(n);
      const way = w.seg(3).slice(20, 60);
      ride(n, t, reverse ? way.reverse() : way);
      const at = t.last;
      expect(t.place([], () => true)!.slice).toBe(at);
      const busy = t.place([[n.x[at], n.y[at], n.z[at]]], () => true)!;
      expect((busy.slice - at) * n.sign).toBeGreaterThan(0);
      expect(Math.hypot(busy.x - n.x[at], busy.z - n.z[at])).toBeGreaterThan(7);
      expect(w.J.segOf[busy.slice]).toBe(w.J.segOf[at]);
      // Машина на мосту над цим місцем не заважає.
      expect(t.place([[n.x[at], n.y[at] + 10, n.z[at]]], () => true)!.slice).toBe(at);
      const hole = t.place([], (x, _y, z) => Math.hypot(x - n.x[at], z - n.z[at]) > 20)!;
      expect(Math.hypot(hole.x - n.x[at], hole.z - n.z[at])).toBeGreaterThan(20);
      expect(busy.dx).toBeCloseTo(n.dx[busy.slice]);
      const ahead = n.next(busy.slice, 1)[0];
      expect((n.x[ahead] - busy.x) * busy.dx + (n.z[ahead] - busy.z) * busy.dz).toBeGreaterThan(0);
    }
  });
});

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);

describe('NFS5: дорога під машиною — усі траси, гілки, обидва напрямки', () => {
  if (!has) {
    it.skip('без файлів гри', () => {});
    return;
  }
  const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
  for (const t of NFS5_TRACKS)
    it(t, () => {
      const { slices, branches } = parseSlices(parseCrp(read(`Track/${t}.crp`)));
      const J = buildJunctions(slices, branches, parseJnc(read(`Track/${t}.jnc`)));
      for (const reverse of [false, true]) {
        const f = join(GAME, 'Track', `${t}_${reverse ? 'b' : 'f'}start.scn`);
        const st = existsSync(f) ? parseStart(readFileSync(f, 'latin1')) : { start: null, finish: null };
        const route = withRunUp(buildRoute(slices, branches, st.start?.pos ?? slices[0].pos, startDirection(st.start, slices, reverse)!, st.finish?.pos ?? null), slices, branches);
        if (route.slices.length < 10) continue;
        const path = routePath(slices, route.slices, route.loop);
        const n = new RoadNet(slices, J, route.slices, path, reverse);
        // Маршрути, що разом покривають усі досяжні гілки.
        let seed = 7;
        const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        const seen = new Set(route.slices.map((i) => J.segOf[i]));
        const routes = [route.slices];
        for (let k = 0; k < 150; k++) {
          const r = branchRoute(route.slices, J, 2, rnd);
          if (!r.some((i) => !seen.has(J.segOf[i]))) continue;
          r.forEach((i) => seen.add(J.segOf[i]));
          routes.push(r);
        }
        for (const r of routes) {
          const tr = new RoadTracker(n);
          let k = 0, next = 0, way = 0;
          ride(n, tr, r, 25, (i, x, z) => {
            expect(tr.wrongWay, `${t} ${reverse} зріз ${i}`).toBe(false);
            while (r[k] !== i) k++;
            way += 25 * DT;
            if (way < next) return;
            next = way + 60;
            // Вилетіла на 15 м за край: повернення — на своїй дорозі (маршрут ±15 зрізів).
            const c = Object.assign(new RoadTracker(n), tr);
            const side = n.half[i] + 15;
            for (let q = 1; q <= 40; q++) {
              const u = Math.min(1, q / 20) * side;
              c.update([x - n.dz[i] * u, n.y[i], z + n.dx[i] * u], false, n.dx[i], n.dz[i], 0, 0, DT);
            }
            const p = c.place([], () => true)!;
            let d = Infinity;
            for (let q = k - 15; q <= k + 15; q++) {
              const j = route.loop ? r[(q + r.length) % r.length] : r[q];
              if (j !== undefined) d = Math.min(d, Math.hypot(n.x[j] - p.x, n.z[j] - p.z) - n.half[j]);
            }
            expect(d, `${t} ${reverse} зріз ${i} → ${p.slice}`).toBeLessThan(6);
          });
        }
      }
    });
});
