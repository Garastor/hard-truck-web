/**
 * Стенд показу чужої машини без браузера: справжня машина (physics/car.ts) з водієм гонки їде трасою гри, її стани
 * йдуть крізь погану мережу (`Net`), показ — той самий конвеєр, що в NetRace. Міряє висоту низу коліс над полотном.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { parseCrp } from '@nfs5/formats/crp';
import { parseEdges, parseSlices, parseStart, type TrackSlice } from '@nfs5/formats/trackData';
import { parseSim } from '@nfs5/formats/sim';
import { Ground, Walls, type GroundHit } from '@nfs5/physics/ground';
import { Car, STEP } from '@nfs5/physics/car';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { buildRoute, routePath, withRunUp } from '@nfs5/race/route';
import { Path, SliceDriver } from '@nfs5/race/driver';
import { branchRoute, buildJunctions } from '@nfs5/race/junctions';
import { startDirection } from '@nfs5/race/startDir';
import { RoadNet, Roads } from '@nfs5/race/roadTracker';
import { parseJnc } from '@nfs5/formats/jnc';
import { emptyState, FLAG_PLACED, type CarState } from '@nfs5/net/state';
import { NFS5_DIR } from '../../gameDirs';

export const GAME = join(NFS5_DIR, 'GameData');
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
export const GEO: CarGeometry = {
  wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]],
  wheelRadius: 0.32,
  size: [1.77, 1.2, 4.4],
};

export interface Net { delay: number; jitter: number; drop: number; every: number; gap: number }

export function rng(seed: number): () => number {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/** Проїзд: стан машини щокроку. */
export interface Ride { ground: Ground; path: Path; net: RoadNet; states: CarState[]; air: boolean[]; car: Car }

export function ride(track: string, sec: number, lane = 0.3): Ride {
  const crp = parseCrp(read(`Track/${track}.crp`));
  const ground = new Ground(crp);
  const walls = new Walls(parseEdges(read(`Track/${track}.edg`)));
  const { slices, branches } = parseSlices(crp);
  const txt = (p: string) => new TextDecoder('latin1').decode(read(p));
  const { start, finish } = parseStart(txt(`Track/${track}_fstart.scn`));
  const route = withRunUp(buildRoute(slices, branches, start!.pos, start!.forward, finish?.pos ?? null), slices, branches);
  const path = routePath(slices, route.slices, route.loop);
  const net = new RoadNet(slices, buildJunctions(slices, branches), route.slices, path, false);
  const roads = new Roads(net, ground, walls);
  const car = new Car(carSpec(parseSim(read('Simulation/CarData/996coupe34.sim')), GEO, false));
  car.random = rng(5);
  const p = path.pts[route.start ?? 0], q = path.pts[(route.start ?? 0) + 1];
  car.place(ground, p.x, p.y, p.z, q.x - p.x, q.z - p.z);
  const d = new SliceDriver(path, { lane, latAcc: 9, pace: 1, vmax: 60 });
  const states: CarState[] = [], air: boolean[] = [];
  for (let i = 0; i < sec / STEP; i++) {
    d.drive(car, car.controls);
    car.step(ground, walls);
    roads.track(car);
    const s = emptyState();
    s.road = roads.of(car).at;
    s.time = i * STEP;
    s.pos.set(car.pos[0], car.pos[1], car.pos[2]);
    s.quat.set(car.q[0], car.q[1], car.q[2], car.q[3]);
    s.vel.set(car.vel[0], car.vel[1], car.vel[2]);
    states.push(s);
    air.push(!car.onGround || car.clearance > 0.05);
  }
  return { ground, path, net, states, air, car };
}

export interface Track {
  ground: Ground;
  walls: Walls;
  path: Path;
  net: RoadNet;
  route: number[];
  /** Проїзди бічними гілками: маршрут і межі гілки в ньому. */
  sides: { way: number[]; from: number; to: number }[];
}

/** Траса з мережею доріг і всіма бічними гілками (кожна — шматок маршруту від lead м перед нею до tail м після). */
export function loadTrack(track: string, reverse = false, lead = 150, tail = 120): Track {
  const crp = parseCrp(read(`Track/${track}.crp`));
  const { slices, branches } = parseSlices(crp);
  const st = parseStart(new TextDecoder('latin1').decode(read(`Track/${track}_${reverse ? 'b' : 'f'}start.scn`)));
  const r = withRunUp(buildRoute(slices, branches, st.start!.pos, startDirection(st.start, slices, reverse)!, st.finish?.pos ?? null), slices, branches);
  const path = routePath(slices, r.slices, r.loop);
  const J = buildJunctions(slices, branches, parseJnc(read(`Track/${track}.jnc`)));
  const net = new RoadNet(slices, J, r.slices, path, reverse);
  const main = new Set(r.slices.map((i) => J.segOf[i]));
  const seen = new Set(main);
  const sides: Track['sides'] = [];
  const rnd = rng(7);
  for (let k = 0; k < 150; k++) {
    const w = branchRoute(r.slices, J, 2, rnd);
    for (let a = 0; a < w.length; a++) {
      if (main.has(J.segOf[w[a]])) continue;
      let b = a, fresh = false;
      for (; b < w.length && !main.has(J.segOf[w[b]]); b++) {
        if (!seen.has(J.segOf[w[b]])) fresh = true;
        seen.add(J.segOf[w[b]]);
      }
      if (fresh) {
        const gap = (i: number, j: number) => Math.hypot(net.x[w[i]] - net.x[w[j]], net.z[w[i]] - net.z[w[j]]);
        let i = a, j = b - 1;
        for (let d = 0; i > 0 && d < lead; i--) d += gap(i, i - 1);
        for (let d = 0; j < w.length - 1 && d < tail; j++) d += gap(j, j + 1);
        sides.push({ way: w.slice(i, j + 1), from: a - i, to: b - i });
      }
      a = b;
    }
  }
  return { ground: new Ground(crp), walls: new Walls(parseEdges(read(`Track/${track}.edg`))), path, net, route: r.slices, sides };
}

/** Проїзд маршрутом way (зрізи) до його кінця; resetAt — на цих частках маршруту машина 2,5 с їде вбік, тоді її повертають. */
export function rideWay(t: Track, way: number[], resetAt: number[] = [], vmax = 45): Ride & { placed: number[] } {
  const { net, ground, walls } = t;
  const pts = way.map((i) => ({ x: net.x[i], y: net.y[i], z: net.z[i], sx: -net.dz[i], sz: net.dx[i], half: net.half[i] }));
  const path = new Path(pts, false);
  const car = new Car(carSpec(parseSim(read('Simulation/CarData/996coupe34.sim')), GEO, false));
  car.random = rng(5);
  car.place(ground, pts[0].x, pts[0].y, pts[0].z, pts[1].x - pts[0].x, pts[1].z - pts[0].z);
  const roads = new Roads(net, ground, walls);
  const d = new SliceDriver(path, { lane: 0.3, latAcc: 9, pace: 1, vmax });
  const states: CarState[] = [], air: boolean[] = [], placed: number[] = [];
  const todo = [...resetAt];
  let wreck = 0;
  for (let i = 0; i < 180 / STEP && d.at < pts.length - 3; i++) {
    d.drive(car, car.controls);
    if (!wreck && todo.length && d.at > todo[0] * pts.length) {
      todo.shift();
      wreck = Math.round(2.5 / STEP);
    }
    if (wreck) {
      car.controls.steer = todo.length % 2 ? 1 : -1;
      car.controls.throttle = 0.7;
      car.controls.brake = 0;
    }
    car.step(ground, walls);
    roads.track(car);
    if (wreck && !--wreck) {
      roads.reset(car, []);
      placed.push(i);
    }
    const s = emptyState();
    s.road = roads.of(car).at;
    s.flags = car.placed & 1 ? FLAG_PLACED : 0;
    s.time = i * STEP;
    s.pos.set(car.pos[0], car.pos[1], car.pos[2]);
    s.quat.set(car.q[0], car.q[1], car.q[2], car.q[3]);
    s.vel.set(car.vel[0], car.vel[1], car.vel[2]);
    states.push(s);
    air.push(!car.onGround || car.clearance > 0.05);
  }
  return { ground, path, net, states, air, car, placed };
}

/** Мережа з однієї дороги за точками осі сцени. */
export function lineNet(pts: { x: number; y: number; z: number }[], loop = false, half = 6): RoadNet {
  const n = pts.length;
  const slices = pts.map((p, i) => {
    const a = pts[loop ? (i + n - 1) % n : Math.max(0, i - 1)], b = pts[loop ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    const fx = (b.x - a.x) / l, fz = -(b.z - a.z) / l;
    return {
      pos: { x: p.x, y: p.y, z: -p.z }, up: { x: 0, y: 1, z: 0 }, forward: { x: fx, y: 0, z: fz }, side: { x: fz, y: 0, z: -fx },
      flags: 0, a: 1, b: 1, widths: [half, half, half, half],
    } as TrackSlice;
  });
  const route = pts.map((_, i) => i);
  return new RoadNet(slices, buildJunctions(slices, [n]), route, routePath(slices, route, loop), false);
}

const hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
const v = new THREE.Vector3();

/** Відстань низу кожного колеса від найближчої за висотою поверхні, м (+ — над дорогою). */
export function wheelGaps(g: Ground, s: CarState, geo: CarGeometry = GEO): number[] {
  const w = geo.wheels;
  const cx = w.reduce((a, b) => a + b[0], 0) / 4, cz = w.reduce((a, b) => a + b[2], 0) / 4;
  const out: number[] = [];
  for (const o of w) {
    v.set(o[0] - cx, -geo.wheelRadius, o[2] - cz).applyQuaternion(s.quat).add(s.pos);
    let best = Infinity;
    for (let top = v.y + 4, k = 0; k < 8; k++) {
      const h = g.height(v.x, v.z, top, hit);
      if (!h) break;
      if (h.surface !== 0 && Math.abs(v.y - h.y) < Math.abs(best)) best = v.y - h.y;
      if (h.y < v.y) break;
      top = h.y - 0.01;
    }
    if (Number.isFinite(best)) out.push(best);
  }
  return out;
}

/** Показ проїзду крізь мережу net: push — пакет прийшов, show — показати на місцевий час; each — щокроку. */
export function play(r: Ride, net: Net | null, push: (s: CarState, now: number) => void, show: (now: number) => CarState | null, each: (s: CarState, i: number) => void): void {
  const rand = rng(11);
  const queue: { at: number; s: CarState }[] = [];
  for (let i = 0; i < r.states.length; i++) {
    const now = i * STEP;
    const lost = net && ((now % net.every) < net.gap || rand() < net.drop);
    if (!lost) queue.push({ at: now + (net ? Math.max(0, net.delay + (rand() * 2 - 1) * net.jitter) : 0.002), s: r.states[i] });
    queue.sort((a, b) => a.at - b.at);
    while (queue.length && queue[0].at <= now) push(queue[0].s, queue.shift()!.at);
    const s = show(now);
    if (s) each(s, i);
  }
}

export class Stat {
  private readonly a: number[] = [];
  add(x: number): void { this.a.push(Math.abs(x)); }
  get max(): number { return this.a.reduce((m, x) => Math.max(m, x), 0); }
  get mean(): number { return this.a.reduce((m, x) => m + x, 0) / Math.max(1, this.a.length); }
  get n(): number { return this.a.length; }
  p(q: number): number { const s = [...this.a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) * q)] ?? 0; }
  toString(): string { return `сер ${this.mean.toFixed(3)} p95 ${this.p(0.95).toFixed(3)} макс ${this.max.toFixed(3)}`; }
}
