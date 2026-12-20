/**
 * Проїзд траси автопілотом без браузера й підрахунок поганих кадрів камери переслідування (не тест — спільне для
 * `chaseCameraTracks.test.ts`). Стара камера (до 2026-12-20) — `OldCamera`, для порівняння «до й після».
 */
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { parseEdges, parseScn, parseSlices, parseStart } from '@nfs5/formats/trackData';
import { parseSim } from '@nfs5/formats/sim';
import { Ground, Walls } from '@nfs5/physics/ground';
import { Car, STEP } from '@nfs5/physics/car';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { SliceDriver } from '@nfs5/race/driver';
import { buildRoute, routePath, withRunUp } from '@nfs5/race/route';
import { startDirection } from '@nfs5/race/startDir';
import { parseAnimDefs } from '@nfs5/formats/animdefs';
import { PropColliders, collectProps } from '@nfs5/physics/propColliders';
import { animPropSites, personSites } from '@nfs5/render/propAnims';
import { articleTransform } from '@nfs5/formats/crp';
import { articleTypeCode, buildTrack, isTemplate, sceneObjects } from '@nfs5/render/crpScene';
import { trackBlockers, type CameraBlockers } from '@nfs5/render/cameraBlockers';
import { ChaseCamera, type ChaseInput } from '@nfs5/render/chaseCamera';
import { NFS5_DIR } from '../gameDirs';

export const GAME = join(NFS5_DIR, 'GameData');
export const hasGame = existsSync(GAME);
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
const GEO: CarGeometry = {
  wheels: [[0.69, 0.31, 1.19], [-0.69, 0.31, 1.19], [0.72, 0.31, -1.09], [-0.72, 0.31, -1.09]],
  wheelRadius: 0.31,
  size: [1.74, 1.3, 4.25],
};
export const LIFT = 0.25;
/** Види: телефон «ззаду» (типовий), ПК «ззаду», ПК «ззаду далеко». */
export const VIEWS = {
  phone: { back: 3.3 + 2.125 + 1.3, up: 1.45, far: false },
  chase: { back: 3.3 + 2.125, up: 1.15, far: false },
  far: { back: 4.5 + 2.125, up: 1.6, far: true },
};
export type View = keyof typeof VIEWS;
/** Від ока до кута ближньої площини 0,2 м (75° по горизонталі, 50° по вертикалі). */
export const NEAR = 0.27;

export interface Track {
  ground: Ground;
  walls: Walls | null;
  blockers: CameraBlockers;
  path: ReturnType<typeof routePath>;
  buildMs: number;
  props: PropColliders;
}
const crps = new Map<string, { crp: ReturnType<typeof parseCrp>; ground: Ground; blockers: CameraBlockers; buildMs: number; props: PropColliders }>();
export function loadTrack(name: string, reverse: boolean): Track {
  let c = crps.get(name);
  if (!c) {
    const crp = parseCrp(read(`Track/${name}.crp`));
    const scn = `Track/${name}_fstart.scn`;
    const objects = existsSync(join(GAME, scn)) ? sceneObjects(parseScn(new TextDecoder('latin1').decode(read(scn)))) : [];
    const fsh = ['.fsh', '0.fsh'].map((e) => `Track/${name}${e}`).find((p) => existsSync(join(GAME, p)));
    // Як у `drive.ts`: збивані й анімовані предмети та люди — не в злитій трасі.
    const defs = parseAnimDefs(new TextDecoder('latin1').decode(read('Track/animdefs.txt')));
    const moving = new Set([...animPropSites(crp, defs), ...personSites(crp, defs)].map((o) => o.article));
    let smack = 0;
    for (const a of crp.articles) {
      const code = articleTypeCode(crp, a), tr = articleTransform(crp, a, 0);
      if (!code || defs.get(code)?.collide !== 'smackable' || !tr || isTemplate(crp, a, new THREE.Matrix4().fromArray(tr))) continue;
      if (smack++ < 125) moving.add(a);
    }
    const fixed = { ...crp, articles: crp.articles.filter((a) => !moving.has(a)) };
    const scene = buildTrack(fixed, parseFsh(read(fsh!)), objects, { layers: true });
    const road = parseSlices(crp).slices.map((s) => ({ x: s.pos.x, z: -s.pos.z }));
    const t0 = performance.now();
    const blockers = trackBlockers(scene.group, road);
    c = { crp, ground: new Ground(fixed), blockers, buildMs: performance.now() - t0, props: new PropColliders(collectProps(crp, defs)) };
    crps.clear();
    crps.set(name, c);
  }
  const { slices, branches } = parseSlices(c.crp);
  const sp = join(GAME, `Track/${name}_${reverse ? 'b' : 'f'}start.scn`);
  const start = existsSync(sp) ? parseStart(new TextDecoder('latin1').decode(readFileSync(sp))) : { start: null, finish: null };
  const dir = startDirection(start.start, slices, reverse)!;
  const route = withRunUp(buildRoute(slices, branches, start.start?.pos ?? slices[0].pos, dir, start.finish?.pos ?? null), slices, branches);
  const edg = join(GAME, `Track/${name}.edg`);
  return { props: c.props, ground: c.ground, blockers: c.blockers, buildMs: c.buildMs, walls: existsSync(edg) ? new Walls(parseEdges(read(`Track/${name}.edg`))) : null, path: routePath(slices, route.slices, route.loop) };
}

/** Камера, якою вона була в `drive.ts` до цієї роботи. */
export class OldCamera {
  readonly pos = new THREE.Vector3();
  private readonly off = new THREE.Vector3();
  private settle = 0;
  private init = false;
  constructor(private readonly ground: Ground) {}
  reset() {
    this.init = false;
  }
  update(dt: number, c: ChaseInput) {
    const want = new THREE.Vector3(0, c.up, -c.back).applyQuaternion(new THREE.Quaternion(c.q.x, c.q.y, c.q.z, c.q.w));
    if (!this.init) {
      this.off.copy(want);
      this.settle = 0;
      this.init = true;
    }
    const n = dt * 64;
    const kxz = 1 - (1 - (c.far && this.settle >= 50 ? Math.min(0.1, Math.max(0.02, c.speed / 900)) : 0.1)) ** n;
    const ky = 1 - (1 - (this.settle < 50 ? 0.1 : 0.05)) ** n;
    this.settle += n;
    this.off.x += (want.x - this.off.x) * kxz;
    this.off.z += (want.z - this.off.z) * kxz;
    this.off.y += (want.y - this.off.y) * ky;
    const l = this.off.length();
    if (this.settle >= 50 && l > 1e-3 && l < 4.94) this.off.multiplyScalar(4.94 / l);
    this.pos.set(c.x, c.y, c.z).add(this.off);
    const g = this.ground.height(this.pos.x, this.pos.z, this.pos.y + 2, { y: 0, nx: 0, ny: 1, nz: 0, material: 0 });
    if (g && this.pos.y < g.y + 1) this.pos.y = g.y + 1;
  }
}

export interface Tally {
  frames: number;
  /** Між машиною й камерою: стіна; дорога (камера під нею); стеля, навіс чи міст. */
  wall: number;
  road: number;
  roof: number;
  /** Ближня площина ріже непрозору грань. */
  near: number;
  /** Камера ближче 2 м до центру машини в плані й нижче даху. */
  inCar: number;
  /** Найбільша зміна зсуву камери за кадр 1/64 с, м, і кадрів, де вона > 0,25 м. */
  jump: number;
  jumps: number;
  /** Середня відстань до машини, м. */
  dist: number;
  ms: number;
  msMax: number;
  bad: { i: number; kind: string; x: number; y: number; z: number; cx: number; cy: number; cz: number }[];
}
export const tally = (): Tally => ({ frames: 0, wall: 0, road: 0, roof: 0, near: 0, inCar: 0, jump: 0, jumps: 0, dist: 0, ms: 0, msMax: 0, bad: [] });

const hit = { t: 1, tri: -1 };
/** Що між машиною й камерою: null — нічого; тонке (видно з обох боків на 0,9 м) не рахуємо. */
export function between(B: CameraBlockers, ax: number, ay: number, az: number, p: { x: number; y: number; z: number }): 'wall' | 'road' | 'roof' | null {
  const n = B.gather(Math.min(ax, p.x) - 2, Math.min(ay, p.y) - 1, Math.min(az, p.z) - 2, Math.max(ax, p.x) + 2, Math.max(ay, p.y) + 1, Math.max(az, p.z) + 2);
  if (B.sweep(n, ax, ay, az, p.x, p.y, p.z, 0.01, hit).tri < 0) return null;
  const e = hit.tri, ny = B.normal[e * 3 + 1];
  const s = B.normal[e * 3] * (ax - B.pos[e * 9]) + ny * (ay - B.pos[e * 9 + 1]) + B.normal[e * 3 + 2] * (az - B.pos[e * 9 + 2]);
  if (Math.abs(ny) > 0.6) return s * ny > 0 ? 'road' : 'roof';
  const dx = p.x - ax, dz = p.z - az, l = Math.hypot(dx, dz) || 1;
  for (const k of [0.9, -0.9]) if (B.sweep(n, ax, ay, az, p.x - (dz / l) * k, p.y, p.z + (dx / l) * k, 0.01, hit).tri >= 0) return 'wall';
  return null;
}

type AnyCamera = { pos: { x: number; y: number; z: number }; update(dt: number, c: ChaseInput): void; reset(): void };
export function judge(t: Tally, B: CameraBlockers, cam: AnyCamera, c: ChaseInput, last: { x: number; y: number; z: number } | null, i: number) {
  const p = cam.pos;
  t.frames++;
  const n0 = B.gather(c.x - 1, c.y - 1, c.z - 1, c.x + 1, c.y + 1, c.z + 1);
  const ay = c.y + 0.6 * Math.max(0, B.sweep(n0, c.x, c.y, c.z, c.x, c.y + 0.6, c.z, 0.02, hit).t - 0.02);
  const kind = between(B, c.x, ay, c.z, p);
  if (kind) t[kind]++;
  const n = B.gather(p.x - 1, p.y - 1, p.z - 1, p.x + 1, p.y + 1, p.z + 1);
  const cut = B.touches(n, p.x, p.y, p.z, NEAR);
  if (cut) t.near++;
  const d = Math.hypot(p.x - c.x, p.z - c.z);
  if (d < 2 && p.y < c.y + 1) t.inCar++;
  t.dist += Math.hypot(d, p.y - c.y);
  if (last) {
    const j = Math.hypot(p.x - c.x - last.x, p.y - c.y - last.y, p.z - c.z - last.z);
    t.jump = Math.max(t.jump, j);
    if (j > 0.25) t.jumps++;
  }
  if ((kind || cut) && t.bad.length < 400) t.bad.push({ i, kind: `${kind ?? ''}${cut ? ' near' : ''}`, x: c.x, y: c.y, z: c.z, cx: p.x, cy: p.y, cz: p.z });
}

/** Проїзд: автопілот на смузі lane, камери old/new на тому самому русі; вертає підрахунки. */
export function ride(tr: Track, view: View, lane: number, seconds: number): { old: Tally; now: Tally } {
  const car = new Car(carSpec(parseSim(read('Simulation/CarData/996coupe34.sim')), GEO));
  car.random = () => 0.5;
  const { path, ground, walls, blockers } = tr;
  const place = (i: number) => {
    const p = path.pts[i], q = path.pts[path.ahead(i, 1)];
    car.place(ground, p.x, p.y, p.z, q.x - p.x, q.z - p.z);
  };
  place(0);
  const driver = new SliceDriver(path, { lane, latAcc: 7, pace: 1 });
  const oldCam = new OldCamera(ground), newCam = new ChaseCamera(ground, blockers);
  const old = tally(), now = tally();
  const lastO = { x: 0, y: 0, z: 0 }, lastN = { x: 0, y: 0, z: 0 };
  let fresh = true;
  let stuck = 0;
  const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), up = new THREE.Vector3();
  for (let k = 0; k < seconds / STEP; k++) {
    if (!path.loop && driver.at >= path.pts.length - 12) break;
    driver.drive(car, car.controls);
    car.step(ground, walls);
    tr.props.collide(car);
    stuck = Math.abs(car.forwardSpeed) < 1 && k * STEP > 5 ? stuck + STEP : 0;
    if (car.airTime > 2.5 || car.needsReset || stuck > 4) {
      place(path.ahead(Math.max(0, driver.at), stuck > 4 ? 3 : 0));
      oldCam.reset();
      newCam.reset();
      fresh = true;
      stuck = 0;
    }
    for (const a of [0.5, 1]) {
      q0.fromArray(car.prevQ);
      q1.fromArray(car.q);
      q0.slerp(q1, a);
      up.set(0, LIFT, 0).applyQuaternion(q0);
      const at = (i: number) => (fresh ? car.pos[i] : car.prevPos[i] + (car.pos[i] - car.prevPos[i]) * a);
      const vf = Math.abs(car.forwardSpeed), vl = Math.sqrt(Math.abs(car.speed ** 2 - vf ** 2));
      const c: ChaseInput = { x: at(0) + up.x, y: at(1) + up.y, z: at(2) + up.z, q: q0, vx: car.vel[0], vz: car.vel[2], speed: Math.max(vf, vl) + 0.25 * Math.min(vf, vl), ...VIEWS[view], near: NEAR };
      const one = (t: Tally, cam: AnyCamera, last: typeof lastO) => {
        const t0 = performance.now();
        cam.update(1 / 64, c);
        const ms = performance.now() - t0;
        t.ms += ms;
        t.msMax = Math.max(t.msMax, ms);
        judge(t, blockers, cam, c, fresh ? null : last, driver.at);
        last.x = cam.pos.x - c.x;
        last.y = cam.pos.y - c.y;
        last.z = cam.pos.z - c.z;
      };
      one(old, oldCam, lastO);
      one(now, newCam, lastN);
      fresh = false;
    }
  }
  return { old, now };
}
