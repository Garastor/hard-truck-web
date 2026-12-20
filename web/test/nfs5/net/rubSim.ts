/**
 * Стенд тертя машин різних телефонів (Docs/nfs5/multiplayer.md §3 «Зіткнення») без браузера: кожен «телефон» рахує свої
 * машини справжньою фізикою (physics/car.ts) і ударами (net/netHits.ts), чужі бачить крізь мережу тим самим показом
 * (net/remoteView.ts), у тому самому порядку, що їзда: показ → пакет → крок → удари. Полотно рівне, пряме чи по колу.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import type { TrackEdge } from '@nfs5/formats/trackData';
import { collideCarPair, contact, hitBody, newHitBody } from '@nfs5/physics/carHit';
import { Car, STEP } from '@nfs5/physics/car';
import { Damage } from '@nfs5/physics/damage';
import { Walls, type Ground, type GroundHit } from '@nfs5/physics/ground';
import { carSpec } from '@nfs5/physics/params';
import { SliceDriver, type Path } from '@nfs5/race/driver';
import type { RoadNet } from '@nfs5/race/roadTracker';
import { NetHits, type HitMessage } from '@nfs5/net/netHits';
import { RemoteView } from '@nfs5/net/remoteView';
import { SimView, Trail } from '@nfs5/net/simView';
import { emptyState, fillState, type CarState } from '@nfs5/net/state';
import { GAME, GEO, lineNet, rng, Stat, type Net } from './remoteSim';

const HALF = 8;

export interface Road { net: RoadNet; path: Path; ground: Ground; walls: Walls | null }

/** Рівна дорога: пряма (R = 0) або коло радіусом R; walled — стіни по краях. */
export function flatRoad(R: number, walled = false): Road {
  const n = R ? Math.round((2 * Math.PI * R) / 6) : 400;
  const pts = Array.from({ length: n }, (_, i) =>
    R ? { x: R * Math.cos((i / n) * 2 * Math.PI), y: 0, z: R * Math.sin((i / n) * 2 * Math.PI) } : { x: 0, y: 0, z: i * 6 });
  const net = lineNet(pts, R > 0, HALF);
  const on = (x: number, z: number) => Math.abs(R ? Math.hypot(x, z) - R : x) <= HALF;
  const fill = (out: GroundHit) => Object.assign(out, { y: 0, nx: 0, ny: 1, nz: 0, material: 0, surface: 1 });
  const ground = {
    height: (x: number, z: number, top: number, out: GroundHit) => (top >= 0 && on(x, z) ? fill(out) : null),
    wheel: (x: number, z: number, _y: number, out: GroundHit) => (on(x, z) ? fill(out) : null),
    ceiling: () => false,
  } as unknown as Ground;
  const edges: TrackEdge[] = [];
  if (walled)
    for (const s of [1, -1])
      for (let i = 0; i + 1 < n; i++) {
        const a = { x: s * HALF, y: 0, z: -i * 6 }, b = { x: s * HALF, y: 0, z: -(i + 1) * 6 };
        // Нормаль стіни — до дороги.
        edges.push(s > 0 ? { a: b, b: a, tag: 0 } : { a, b, tag: 0 });
      }
  return { net, path: net.path, ground, walls: walled ? new Walls(edges) : null };
}

class SeenDamage extends Damage {
  override hit(): number {
    return -1;
  }
}

export interface RubCar {
  id: number;
  /** Телефон, що її рахує. */
  phone: number;
  /** Початок: м уздовж і вправо від осі. */
  s: number;
  lat: number;
  v: number;
  /** Котиться без водія. */
  coast?: boolean;
  /** Повернута назустріч. */
  back?: boolean;
  /** Куди цілити вбік (м від осі) і яку швидкість тримати; seen — машини, як їх бачить цей телефон. */
  aim(me: Place, seen: Map<number, Place>, t: number): { lat: number; v: number };
}

export interface Place { s: number; lat: number; v: number }

export interface Shown {
  t: number;
  /** Телефон, що показує, і машина. */
  phone: number;
  id: number;
  /** Похибка показу проти місця власника того самого часу: усього, вздовж, убік, м. */
  err: number;
  along: number;
  side: number;
  /** Показ зсунувся за крок більше, ніж каже його швидкість, м. */
  jump: number;
  /** Показана й своя машини пройняті глибше DEEP. */
  inside: boolean;
  /** Складові: відліт від удару, швидкість відльоту, згладжування, секунд без пакетів, посадка (зсув у плані). */
  off: number;
  vel: number;
  smooth: number;
  ahead: number;
  ghost: boolean;
  own: number;
  got: number;
  same: number;
  x: number; z: number; tx: number; tz: number;
  /** Похибка проти справжнього місця В ЦЮ МИТЬ, м, і курсу, °; зайвий рух показу за крок, м. */
  live: number; turn: number; extra: number;
}

const DEEP = 0.15;

export interface RubResult {
  rows: Shown[];
  cars: Map<number, Car>;
  hits: NetHits[];
  err: Stat;
  jump: Stat;
  inside: number;
}

interface Phone {
  i: number;
  own: RubCar[];
  hits: NetHits;
  view: Map<number, RemoteView | SimView>;
  trails: Trail[];
  seen: Map<number, Car>;
}

function makeCar(road: Road, c: { s: number; lat: number; v: number; back?: boolean }): Car {
  const car = new Car(carSpec(parseSim(new Uint8Array(readFileSync(join(GAME, 'Simulation/CarData/996coupe34.sim')))), GEO, false));
  car.random = rng(5);
  car.damage = new Damage();
  const n = road.path.pts.length;
  const i = ((Math.round(c.s / 6) % n) + n) % n;
  const p = road.path.pts[i], q = road.path.pts[(i + 1) % n];
  const to = c.back ? -1 : 1;
  const dx = (q.x - p.x) * to, dz = (q.z - p.z) * to, l = Math.hypot(dx, dz);
  car.place(road.ground, p.x + p.sx * c.lat, 0, p.z + p.sz * c.lat, dx, dz);
  car.vel[0] = (dx / l) * c.v;
  car.vel[2] = (dz / l) * c.v;
  return car;
}

/** Проїзд sec секунд; from — з якого часу міряти. */
export function rub(road: Road, cars: RubCar[], sec: number, net: Net | null, from = 1, seed = 11,
  kick?: (t: number, cars: Map<number, Car>, seen: (who: number, other: number) => Car) => void, mode: 'view' | 'sim' = 'view',
  each?: (t: number, cars: Map<number, Car>) => void): RubResult {
  const rand = rng(seed);
  let now = 0;
  let mail: { at: number; run: () => void }[] = [];
  const real = new Map(cars.map((c) => [c.id, makeCar(road, c)]));
  const drivers = new Map(cars.map((c) => [c.id, new SliceDriver(road.path, { lane: 0, latAcc: 9, pace: 1, vmax: 60 })]));
  const history = new Map(cars.map((c) => [c.id, [] as CarState[]]));
  const phones: Phone[] = [...new Set(cars.map((c) => c.phone))].map((i) => ({
    i, own: cars.filter((c) => c.phone === i), view: new Map(), seen: new Map(),
    trails: cars.filter((c) => c.phone === i).map((c) => new Trail(c.id)),
    hits: new NetHits((m) => {
      const copy = JSON.parse(JSON.stringify(m)) as HitMessage;
      const to = phones.find((p) => p.own.some((c) => c.id === m.to))!;
      mail.push({ at: now + (net?.delay ?? 0.004), run: () => void to.hits.receive(now, copy, real.get(m.to)!) });
    }, mode === 'sim'),
  }));
  for (const p of phones)
    for (const c of cars)
      if (c.phone !== p.i) {
        const car = makeCar(road, c);
        car.damage = new SeenDamage();
        p.view.set(c.id, mode === 'view' ? new RemoteView(road.net, road.ground, car.p.geo)
          : new SimView(car.p, new SeenDamage(), { ground: road.ground, walls: road.walls, net: road.net, trails: p.trails }, false));
        p.seen.set(c.id, car);
      }
  const place = (c: Car): Place => {
    const at = road.path.nearest(c.pos[0], c.pos[1], c.pos[2]);
    return { ...road.path.project(at, c.pos[0], c.pos[2]), v: c.forwardSpeed };
  };
  const rows: Shown[] = [];
  const last = new Map<string, number[]>();
  const A = newHitBody(), B = newHitBody();
  const out: RubResult = { rows, cars: real, hits: phones.map((p) => p.hits), err: new Stat(), jump: new Stat(), inside: 0 };
  for (let k = 0; k < sec / STEP; k++) {
    now = k * STEP;
    const due = mail.filter((m) => m.at <= now).sort((x, y) => x.at - y.at);
    mail = mail.filter((m) => m.at > now);
    for (const m of due) m.run();
    for (const p of phones) {
      for (const [id, v] of p.view) {
        const s = v instanceof SimView ? v.step(now, STEP, 0) : v.step(now, STEP), c = p.seen.get(id)!;
        if (!s) continue;
        c.pos[0] = s.pos.x; c.pos[1] = s.pos.y; c.pos[2] = s.pos.z;
        c.q = [s.quat.x, s.quat.y, s.quat.z, s.quat.w];
        c.vel[0] = s.vel.x; c.vel[1] = s.vel.y; c.vel[2] = s.vel.z;
        const [x, y, z, w] = c.q;
        c.yaw = Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
        c.yawRate = s.yawRate;
      }
      const lost = net && (now % net.every < net.gap && now > 1);
      const pack = p.own.map((c) => ({ id: c.id, s: state(real.get(c.id)!, now, road) }));
      for (const { id, s } of pack) history.get(id)!.push(s);
      for (const q of phones) {
        if (q === p || lost || (net && rand() < net.drop)) continue;
        const at = now + (net ? Math.max(0, net.delay + (rand() * 2 - 1) * net.jitter) : 0.004);
        mail.push({ at, run: () => { for (const { id, s } of pack) q.view.get(id)!.track.push(s, at); } });
      }
    }
    // Як машину other бачить телефон машини who.
    kick?.(now, real, (who, other) => phones.find((p) => p.own.some((c) => c.id === who))!.seen.get(other) ?? real.get(other)!);
    for (const p of phones) {
      const seen = new Map<number, Place>([...p.seen].map(([id, c]) => [id, place(c)]));
      for (const c of p.own) seen.set(c.id, place(real.get(c.id)!));
      for (const c of p.own) {
        const car = real.get(c.id)!, d = drivers.get(c.id)!, me = seen.get(c.id)!;
        if (c.coast) {
          car.controls.steer = car.controls.throttle = car.controls.brake = 0;
          car.step(road.ground, road.walls);
          continue;
        }
        const want = c.aim(me, seen, now);
        d.style.lane = want.lat / (HALF * 0.6);
        d.drive(car, car.controls);
        const e = want.v - me.v;
        car.controls.throttle = Math.max(0, Math.min(1, 0.25 + e * 0.4));
        car.controls.brake = e < -1.5 ? Math.min(1, -e * 0.15) : 0;
        car.controls.handbrake = false;
        car.step(road.ground, road.walls);
      }
      // Машини одного телефона — як у гонці (еталон: усі машини на одному).
      for (let i = 0; i < p.own.length; i++) for (let j = i + 1; j < p.own.length; j++) collideCarPair(real.get(p.own[i].id)!, real.get(p.own[j].id)!, road.ground, road.walls);
      for (const t of p.trails) t.push(now + STEP, real.get(t.id)!);
      p.hits.step(now, p.own.map((c) => ({ id: c.id, car: real.get(c.id)! })),
        [...p.view].filter(([id]) => p.view.get(id)!.track.latest && id >= 0).map(([id, view]) => ({ id, car: p.seen.get(id)!, view, ghost: view instanceof SimView ? view.ghost : view.smooth.ghost })));
    }
    each?.(now, real);
    if (now < from) continue;
    for (const p of phones)
      for (const [id, v] of p.view) {
        const c = p.seen.get(id)!, h = history.get(id)!;
        const f = v.raw.time / STEP, i = Math.max(0, Math.floor(f + 1e-6)), a = h[i] ?? (v instanceof SimView ? state(real.get(id)!, now + STEP, road) : undefined), b = h[i + 1] ?? a;
        if (!a) continue;
        const u = Math.min(1, Math.max(0, f - i));
        const tx = a.pos.x + (b.pos.x - a.pos.x) * u, tz = a.pos.z + (b.pos.z - a.pos.z) * u;
        const ex = c.pos[0] - tx, ez = c.pos[2] - tz;
        const sp = Math.hypot(a.vel.x, a.vel.z) || 1, fx = a.vel.x / sp, fz = a.vel.z / sp;
        const key = `${p.i}:${id}`, was = last.get(key);
        const jump = was ? Math.hypot(c.pos[0] - was[0] - ((c.vel[0] + was[2]) / 2) * STEP, c.pos[2] - was[1] - ((c.vel[2] + was[3]) / 2) * STEP) : 0;
        last.set(key, [c.pos[0], c.pos[2], c.vel[0], c.vel[2]]);
        const inside = p.own.some((o) => {
          const x = hitBody(real.get(o.id)!, A), y = hitBody(c, B);
          for (const q of [x, y]) q.half = [q.half[0] - DEEP / 2, q.half[1], q.half[2] - DEEP / 2];
          return !!contact(x, y);
        });
        const live = real.get(id)!, key2 = `${key}:live`, w = last.get(key2);
        // Старий показ порівнюємо з рухом, який він показує (у минулому), новий — з рухом зараз.
        const mx = v instanceof SimView ? live.pos[0] : tx, mz = v instanceof SimView ? live.pos[2] : tz;
        const extra = w ? Math.hypot(c.pos[0] - w[0] - (mx - w[2]), c.pos[2] - w[1] - (mz - w[3])) : 0;
        last.set(key2, [c.pos[0], c.pos[2], mx, mz]);
        const row: Shown = { live: Math.hypot(c.pos[0] - live.pos[0], c.pos[2] - live.pos[2]), extra,
          turn: (Math.abs(Math.atan2(Math.sin(c.yaw - live.yaw), Math.cos(c.yaw - live.yaw))) * 180) / Math.PI,
          t: now, phone: p.i, id, err: Math.hypot(ex, ez), along: ex * fx + ez * fz, side: ex * -fz + ez * fx, jump, inside,
          off: v instanceof SimView ? 0 : v.pushed, vel: Math.hypot(c.vel[0] - v.raw.vel.x, c.vel[2] - v.raw.vel.z), smooth: v instanceof SimView ? v.error : v.smooth.error, ahead: v instanceof SimView ? v.age : v.track.ahead, ghost: v instanceof SimView ? v.ghost : v.smooth.ghost,
          ...p.hits.stats, x: c.pos[0], z: c.pos[2], tx, tz };
        rows.push(row);
        out.err.add(row.err);
        out.jump.add(jump);
        if (inside) out.inside++;
      }
  }
  return out;
}

function state(c: Car, time: number, road: Road): CarState {
  const s = emptyState();
  fillState(s, c, time);
  s.shift = 0;
  s.road = road.path.nearest(c.pos[0], c.pos[1], c.pos[2]);
  return s;
}

const SPEED = 35;
const gap = (a: Place, b: Place, len: number, loop: boolean) => {
  const d = b.s - a.s;
  return loop ? d - Math.round(d / len) * len : d;
};

/** Машина притискається бортом до other на push м; лідер тримає швидкість, друга — поруч. Тертя — з 2 с до 2 + sec. */
export function rubber(road: Road, o: { id: number; phone: number; other: number; s: number; lat: number; push: number; lead: boolean; sec: number; away?: number }): RubCar {
  return {
    id: o.id, phone: o.phone, s: o.s, lat: o.lat, v: SPEED,
    aim: (me, seen, t) => {
      const b = seen.get(o.other)!;
      const on = t >= 2 && t < 2 + o.sec;
      const ds = gap(me, b, road.path.length, road.path.loop);
      const side = Math.sign(b.lat - me.lat) || 1;
      return { lat: on ? me.lat + side * o.push : t >= 2 ? (o.away ?? o.lat * 2) : o.lat, v: o.lead ? SPEED : SPEED + (t < 2 + o.sec ? Math.max(-6, Math.min(6, ds * 1.5)) : 0) };
    },
  };
}

/** Сценарії завдання: назва → машини й тривалість. */
export function scenes(): { name: string; road: Road; cars: RubCar[]; sec: number }[] {
  const line = flatRoad(0), turn = flatRoad(150), wall = flatRoad(0, true);
  const pair = (road: Road, sec: number, host = false): RubCar[] => [
    rubber(road, { id: host ? 16 : 0, phone: 0, other: 1, s: 60, lat: -1.3, push: 1.5, lead: true, sec }),
    rubber(road, { id: 1, phone: 1, other: host ? 16 : 0, s: 60, lat: 1.3, push: 1.5, lead: false, sec }),
    ...(host ? [{ id: 0, phone: 0, s: 20, lat: -4, v: SPEED, aim: () => ({ lat: -4, v: SPEED }) }] : []),
  ];
  const out = [];
  for (const sec of [5, 15, 30]) out.push({ name: `борт, пряма, ${sec} с`, road: line, cars: pair(line, sec), sec: sec + 5 });
  for (const sec of [5, 15, 30]) out.push({ name: `борт, поворот, ${sec} с`, road: turn, cars: pair(turn, sec), sec: sec + 5 });
  out.push({ name: 'до стіни, 15 с', road: wall, sec: 20, cars: [
    rubber(wall, { id: 0, phone: 0, other: 1, s: 60, lat: 3, push: 2.5, lead: true, sec: 15, away: -3 }),
    rubber(wall, { id: 1, phone: 1, other: 0, s: 60, lat: 6, push: 0.3, lead: false, sec: 15 })] });
  out.push({ name: 'ззаду, 15 с', road: line, sec: 20, cars: [
    { id: 0, phone: 0, s: 60, lat: 0, v: 30, aim: (_m: Place, _s: Map<number, Place>, t: number) => ({ lat: 0, v: t < 17 ? 40 : 25 }) },
    { id: 1, phone: 1, s: 72, lat: 0.2, v: 30, aim: () => ({ lat: 0.2, v: 30 }) }] });
  out.push({ name: 'троє в ряд, 15 с', road: line, sec: 20, cars: [
    rubber(line, { id: 0, phone: 0, other: 1, s: 60, lat: -2.6, push: 1.5, lead: false, sec: 15 }),
    { id: 1, phone: 1, s: 60, lat: 0, v: SPEED, aim: () => ({ lat: 0, v: SPEED }) },
    rubber(line, { id: 2, phone: 2, other: 1, s: 60, lat: 2.6, push: 1.5, lead: false, sec: 15 })] });
  out.push({ name: 'бот господаря, 15 с', road: line, cars: pair(line, 15, true), sec: 20 });
  return out;
}

export interface Crash { name: string; road: Road; cars: RubCar[]; sec: number; kick?: Parameters<typeof rub>[6] }

/** Удари й натовп (порівняння показів, net/simView.ts). */
export function crashes(): Crash[] {
  const line = flatRoad(0), turn = flatRoad(150);
  const free = (id: number, s: number, lat: number, v: number, o: Partial<RubCar> = {}): RubCar => ({ id, phone: id, s, lat, v, coast: true, aim: () => ({ lat, v }), ...o });
  return [
    { name: 'таран у борт 12 м/с', road: line, sec: 6, cars: [free(0, 60, -3, 30), free(1, 60, 2, 30)],
      kick: (t, c) => { if (Math.abs(t - 2) < 0.01) c.get(0)!.vel[0] += 12; } },
    { name: 'таран ззаду 15 м/с', road: line, sec: 6, cars: [free(0, 30, 0, 45), free(1, 72, 0.3, 30)] },
    { name: 'лобовий 2×25 м/с', road: line, sec: 6, cars: [free(0, 30, 0, 25), free(1, 192, 0.4, 25, { back: true })] },
    { name: 'натовп, 8 машин', road: turn, sec: 30, cars: Array.from({ length: 8 }, (_, id) => ({
      id, phone: id, s: 60 + 6 * Math.floor(id / 2), lat: id % 2 ? 1.2 : -1.2, v: 30,
      // Кожен тісниться до середини дороги, швидкості міняються — удари звідусіль.
      aim: (_me: Place, _seen: Map<number, Place>, t: number) => ({ lat: 2.5 * Math.sin(t * 0.7 + id * 2.1), v: 30 + 5 * Math.sin(t * 0.9 + id * 1.7) }),
    })) },
  ];
}
