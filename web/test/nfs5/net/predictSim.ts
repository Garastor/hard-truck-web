/**
 * Порівняння двох показів чужої машини на однакових записаних проїздах (Docs/nfs5/multiplayer.md §3 «Передбачення»):
 * `view` — між пакетами із запізненням (net/remoteView.ts), `sim` — тією самою фізикою до теперішнього часу
 * (net/simView.ts). Місце й курс — проти справжніх У ТУ САМУ МИТЬ; «зайве» — рух показу за крок, якого справжня машина
 * не робила (видима поправка).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { parseSim } from '@nfs5/formats/sim';
import { Car, STEP } from '@nfs5/physics/car';
import { Damage } from '@nfs5/physics/damage';
import type { Ground, GroundHit, SurfaceCache, Walls } from '@nfs5/physics/ground';
import { carSpec, type CarSpec } from '@nfs5/physics/params';
import { Path, SliceDriver } from '@nfs5/race/driver';
import { Roads, type RoadNet } from '@nfs5/race/roadTracker';
import { RemoteView } from '@nfs5/net/remoteView';
import { SimView } from '@nfs5/net/simView';
import { emptyState, fillState, packFleet, readFleet, type CarState } from '@nfs5/net/state';
import { flatRoad } from './rubSim';
import { GAME, GEO, loadTrack, rng, Stat, type Net } from './remoteSim';

export type Mode = 'view' | 'sim';
export interface Scene { name: string; ground: Ground; walls: Walls | null; net: RoadNet; states: CarState[]; from: number }

export const NETS: Record<string, Net> = {
  'Wi-Fi 10±5': { delay: 0.01, jitter: 0.005, drop: 0, every: 1e9, gap: 0 },
  '50±10': { delay: 0.05, jitter: 0.01, drop: 0, every: 1e9, gap: 0 },
  '100±20': { delay: 0.1, jitter: 0.02, drop: 0, every: 1e9, gap: 0 },
  '100±80': { delay: 0.1, jitter: 0.08, drop: 0, every: 1e9, gap: 0 },
  '50, втрати 5 %': { delay: 0.05, jitter: 0.01, drop: 0.05, every: 1e9, gap: 0 },
  '50, розриви 0,7 с': { delay: 0.05, jitter: 0.01, drop: 0, every: 5, gap: 0.7 },
};

export const spec = (): CarSpec => carSpec(parseSim(new Uint8Array(readFileSync(join(GAME, 'Simulation/CarData/996coupe34.sim')))), GEO, false);

/** Кнопки замість плавного водія: кермо — вліво, прямо чи вправо, педалі — до упору; рішення — раз на hold секунд. */
export function buttons(hold = 0.12): (car: Car, i: number) => void {
  let steer = 0, throttle = 0, brake = 0;
  const n = Math.max(1, Math.round(hold / STEP));
  return (car, i) => {
    const c = car.controls;
    if (i % n === 0) {
      steer = Math.abs(c.steer) > 0.12 ? Math.sign(c.steer) * (Math.abs(c.steer) > 0.4 ? 1 : 0.5) : 0;
      throttle = c.throttle > 0.3 ? 1 : 0;
      brake = c.brake > 0.3 ? 1 : 0;
    }
    c.steer = steer;
    c.throttle = throttle;
    c.brake = brake;
  };
}

type Trick = (car: Car, t: number) => void;

/** Проїзд трасою: водій, кнопки (human) і trick — що зробити понад це. */
export function lap(name: string, track: string, sec: number, human: boolean, vmax = 60, trick?: Trick): Scene {
  const t = loadTrack(track);
  const pts = t.route.map((i) => ({ x: t.net.x[i], y: t.net.y[i], z: t.net.z[i], sx: -t.net.dz[i], sz: t.net.dx[i], half: t.net.half[i] }));
  const path = new Path(pts, t.net.path.loop);
  const car = new Car(spec());
  car.random = rng(5);
  car.damage = new Damage();
  car.place(t.ground, pts[0].x, pts[0].y, pts[0].z, pts[1].x - pts[0].x, pts[1].z - pts[0].z);
  const d = new SliceDriver(path, { lane: 0.2, latAcc: 9, pace: 1, vmax });
  const roads = new Roads(t.net, t.ground, t.walls);
  const press = buttons();
  const states: CarState[] = [];
  for (let i = 0; i < sec / STEP; i++) {
    const s = emptyState();
    fillState(s, car, i * STEP);
    s.road = roads.of(car).at;
    states.push(s);
    d.drive(car, car.controls);
    car.controls.handbrake = false;
    if (human) press(car, i);
    trick?.(car, i * STEP);
    car.step(t.ground, t.walls);
    roads.track(car);
  }
  return { name, ground: t.ground, walls: t.walls, net: t.net, states, from: 1 };
}

/** Стрибки: рівна дорога з трамплінами (15 м, підйом 1,2 м) щосто метрів, кермо — повне щодві секунди. */
export function jumps(sec = 40): Scene & { air: number } {
  const road = flatRoad(0), up = 0.08, at0 = (z: number) => ((z % 100) + 100) % 100;
  const lift = (z: number, h: GroundHit | null) => {
    const k = at0(z);
    if (h && z > 50 && k < 15) Object.assign(h, { y: k * up, ny: 1 / Math.hypot(1, up), nz: -up / Math.hypot(1, up) });
    return h;
  };
  const ground = {
    height: (x: number, z: number, top: number, out: GroundHit) => lift(z, road.ground.height(x, z, top, out)),
    wheel: (x: number, z: number, y: number, out: GroundHit, cache: SurfaceCache) => lift(z, road.ground.wheel(x, z, y, out, cache)),
    ceiling: () => false,
  } as unknown as Ground;
  const car = new Car(spec());
  car.random = rng(5);
  car.damage = new Damage();
  car.place(ground, 0, 0, 20, 0, 1);
  const d = new SliceDriver(road.path as Path, { lane: 0, latAcc: 9, pace: 1, vmax: 38 });
  const press = buttons();
  const states: CarState[] = [];
  let air = 0;
  for (let i = 0; i < sec / STEP; i++) {
    const s = emptyState();
    fillState(s, car, i * STEP);
    states.push(s);
    d.drive(car, car.controls);
    press(car, i);
    // Кермо ворушиться й у повітрі: приземлення — не рівно.
    if (i % 64 < 4) car.controls.steer = i % 128 < 64 ? 1 : -1;
    car.step(ground, null);
    if (car.wheels.every((w) => !(w.compression > 0))) air++;
  }
  return { name: 'стрибки', ground, walls: null, net: road.net, states, from: 1, air: air * STEP };
}

export interface Row {
  err: Stat; head: Stat; extra: Stat; turn: Stat;
  /** Зайвий рух понад 3 см за крок (1 м/с), разів на секунду. */
  often: number;
  /** Кроків фізики на крок показу: у середньому й найбільше. */
  steps: number; burst: number;
}

const D = (a: CarState, b: CarState, u: number, p: THREE.Vector3, q: THREE.Quaternion) => {
  p.copy(a.pos).addScaledVector(a.vel, 0).lerp(b.pos, u);
  q.slerpQuaternions(a.quat, b.quat, u);
};
const heading = (q: THREE.Quaternion) => Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Показ проїзду крізь мережу; clockErr — похибка заміру годинників, с; phase — зсув кроків телефонів. */
export function compare(sc: Scene, mode: Mode, net: Net, o: { clockErr?: number; phase?: number; seed?: number; tune?: (v: SimView) => void } = {}): Row {
  const rand = rng(o.seed ?? 11), phase = (o.phase ?? 0.4) * STEP, C = 1000;
  const queue: { at: number; data: ArrayBuffer }[] = [];
  const view = mode === 'view' ? new RemoteView(sc.net, sc.ground, GEO) : null;
  const sim = mode === 'sim' ? new SimView(spec(), new Damage(), { ground: sc.ground, walls: sc.walls, net: sc.net, trails: [] }, false) : null;
  if (sim) o.tune?.(sim);
  const track = (view ?? sim)!.track;
  const row: Row = { err: new Stat(), head: new Stat(), extra: new Stat(), turn: new Stat(), often: 0, steps: 0, burst: 0 };
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), truth = (t: number) => {
    const f = Math.max(0, Math.min(sc.states.length - 1.001, t / STEP)), i = Math.floor(f);
    D(sc.states[i], sc.states[i + 1], f - i, p, q);
  };
  const wasS = new THREE.Vector3(), wasT = new THREE.Vector3();
  let wasHS = 0, wasHT = 0, have = false, n = 0;
  for (let i = 0; i + 2 < sc.states.length; i++) {
    const now = i * STEP;
    const lost = (net.gap > 0 && now > 1 && now % net.every < net.gap) || rand() < net.drop;
    if (!lost) {
      sc.states[i].shift = 0;
      queue.push({ at: now + Math.max(0, net.delay + (rand() * 2 - 1) * net.jitter), data: packFleet([{ id: 0, s: sc.states[i] }]) });
      queue.sort((a, b) => a.at - b.at);
    }
    const at = now + phase;
    while (queue.length && queue[0].at <= at) {
      const m = queue.shift()!;
      readFleet(m.data, (_, s) => track.push(s, m.at + C));
    }
    const before = sim?.stats.steps ?? 0;
    const s = view ? view.step(at + C, STEP) : sim!.step(at + C, STEP, -C + (o.clockErr ?? 0));
    if (!s) continue;
    const k = (sim?.stats.steps ?? 0) - before;
    const motion = view ? view.raw.time : at + STEP;
    truth(motion);
    const hs = heading(s.quat), ht = heading(q);
    if (have && now > sc.from) {
      const e = Math.hypot(s.pos.x - wasS.x - (p.x - wasT.x), s.pos.y - wasS.y - (p.y - wasT.y), s.pos.z - wasS.z - (p.z - wasT.z));
      row.extra.add(e);
      row.turn.add((wrap(hs - wasHS - (ht - wasHT)) * 180) / Math.PI);
      if (e > 0.03) row.often++;
      row.steps += k;
      row.burst = Math.max(row.burst, k);
      n++;
    }
    wasS.copy(s.pos); wasT.copy(p); wasHS = hs; wasHT = ht; have = true;
    if (now <= sc.from) continue;
    truth(at + STEP);
    row.err.add(p.distanceTo(s.pos));
    row.head.add((wrap(hs - heading(q)) * 180) / Math.PI);
  }
  row.often /= n * STEP;
  row.steps /= n;
  return row;
}

const at = (t: number, from: number, sec: number) => t >= from && t < from + sec;

export function soloScenes(): Scene[] {
  const turns = (car: Car, t: number) => {
    // Різкі повороти: повне кермо то в один бік, то в інший, щопівсекунди-дві.
    const k = t % 6;
    if (at(k, 3, 0.5)) car.controls.steer = 1;
    else if (at(k, 3.5, 0.7)) car.controls.steer = -1;
    else if (at(k, 4.2, 0.4)) car.controls.steer = 1;
  };
  const skid = (car: Car, t: number) => {
    const k = t % 8;
    if (at(k, 5, 0.7)) Object.assign(car.controls, { steer: 1, handbrake: true, throttle: 0 });
    else if (at(k, 5.7, 0.5)) Object.assign(car.controls, { steer: -1, throttle: 1 });
  };
  return [
    lap('плавний водій', 'alps', 60, false),
    lap('кнопки', 'alps', 60, true),
    lap('кнопки, canyon', 'canyon', 60, true),
    lap('різкі повороти', 'autobahn', 60, true, 35, turns),
    lap('занос ручним', 'autobahn', 60, true, 30, skid),
  ];
}
