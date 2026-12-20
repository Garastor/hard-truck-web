/** Камера переслідування (render/chaseCamera.ts) і пошук перешкод (render/cameraBlockers.ts) на синтетичній геометрії. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraBlockers, trackBlockers } from '@nfs5/render/cameraBlockers';
import { ChaseCamera, type CameraGround, type ChaseInput } from '@nfs5/render/chaseCamera';

type Box = [number, number, number, number, number, number];
/** 12 граней коробки (x0, y0, z0, x1, y1, z1). */
const box = ([x0, y0, z0, x1, y1, z1]: Box): number[] => {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).toNonIndexed();
  return [...(g.getAttribute('position').array as Float32Array)];
};
const flat: CameraGround = {
  height: (_x, _z, top, out) => {
    if (top < 0) return null;
    out.y = 0; out.nx = 0; out.ny = 1; out.nz = 0;
    return out;
  },
};
const scene = (...b: Box[]) => new CameraBlockers(b.flatMap(box));
const DT = 1 / 60, NEAR = 0.27;
const car = (o: Partial<ChaseInput> & { e?: THREE.Euler } = {}): ChaseInput => {
  const q = new THREE.Quaternion().setFromEuler(o.e ?? new THREE.Euler());
  return { x: 0, y: 0.6, z: 0, vx: 0, vz: 0, speed: 0, back: 5.4, up: 1.15, far: false, near: NEAR, q, ...o };
};
const settle = (cam: ChaseCamera, c: ChaseInput, s = 3) => {
  for (let t = 0; t < s; t += DT) cam.update(DT, c);
};
const clear = (B: CameraBlockers, cam: ChaseCamera, c: ChaseInput) => {
  const p = cam.pos;
  const n = B.gather(Math.min(c.x, p.x) - 1, -5, Math.min(c.z, p.z) - 1, Math.max(c.x, p.x) + 1, 20, Math.max(c.z, p.z) + 1);
  expect(B.sweep(n, c.x, c.y + 0.3, c.z, p.x, p.y, p.z, 0.01, { t: 1, tri: -1 }).tri).toBe(-1);
  expect(B.touches(n, p.x, p.y, p.z, NEAR - 0.02)).toBe(false);
};

describe('NFS5: перешкоди камери', () => {
  it('куля до стіни, ребра й повз', () => {
    const B = scene([-2, 0, 10, 2, 4, 11]);
    const n = B.gather(-5, 0, -1, 5, 5, 20);
    expect(n).toBeGreaterThan(0);
    const out = { t: 1, tri: -1 };
    expect(B.sweep(n, 0, 1, 0, 0, 1, 20, 0.5, out).t).toBeCloseTo(9.5 / 20, 5);
    // Повз край на 0,3 м: куля 0,5 чіпляє ребро, 0,2 — ні.
    expect(B.sweep(n, 2.3, 1, 0, 2.3, 1, 20, 0.5, out).t).toBeCloseTo((10 - 0.4) / 20, 5);
    expect(B.sweep(n, 2.3, 1, 0, 2.3, 1, 20, 0.2, out).tri).toBe(-1);
    expect(B.clearance(n, 0, 1, 9, 3)).toBeCloseTo(1, 5);
  });
  it('випадкові шляхи: швидкий пошук збігається з перебором (великі грані в сітці не губляться)', () => {
    let seed = 1;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const tris: number[] = [];
    for (let i = 0; i < 300; i++) {
      const x = rnd() * 80 - 40, y = rnd() * 8, z = rnd() * 80 - 40, s = i % 10 ? 4 : 40;
      for (let k = 0; k < 3; k++) tris.push(x + (rnd() - 0.5) * s, y + (rnd() - 0.5) * 4, z + (rnd() - 0.5) * s);
    }
    const B = new CameraBlockers(tris);
    const a = { t: 1, tri: -1 }, b = { t: 1, tri: -1 };
    for (let i = 0; i < 500; i++) {
      const p = [rnd() * 60 - 30, rnd() * 6, rnd() * 60 - 30], d = [p[0] + rnd() * 12 - 6, p[1] + rnd() * 2 - 1, p[2] + rnd() * 12 - 6];
      const lo = p.map((v, k) => Math.min(v, d[k]) - 0.5), hi = p.map((v, k) => Math.max(v, d[k]) + 0.5);
      const n = B.gather(lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]);
      B.sweep(n, p[0], p[1], p[2], d[0], d[1], d[2], 0.4, a);
      const all = B.gather(-99, -99, -99, 99, 99, 99);
      expect(all).toBe(B.count);
      B.sweep(all, p[0], p[1], p[2], d[0], d[1], d[2], 0.4, b);
      expect(a.t).toBeCloseTo(b.t, 9);
    }
  });
  it('зі сцени — лише непрозоре й лише біля дороги', () => {
    const g = new THREE.Group();
    const add = (m: THREE.MeshBasicMaterialParameters, x: number) => g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(x, 0, 0), new THREE.MeshBasicMaterial(m)));
    add({}, 0);
    add({ alphaTest: 0.5 }, 2);
    add({ transparent: true }, 4);
    add({}, 500);
    expect(trackBlockers(g).count).toBe(24);
    expect(trackBlockers(g, [{ x: 0, z: 0 }]).count).toBe(12);
  });
});

describe('NFS5: камера переслідування', () => {
  it('вільна дорога — місце оригіналу: 5,4 м позаду, 1,15 м над машиною', () => {
    const cam = new ChaseCamera(flat, scene([50, 0, 50, 51, 1, 51]));
    settle(cam, car());
    expect(cam.pos.z).toBeCloseTo(-5.4, 2);
    expect(cam.pos.y).toBeCloseTo(1.75, 2);
    expect(cam.reach).toBeCloseTo(1, 3);
  });
  it('на даху, на боці, в оберті — над машиною і над дорогою, курс не стрибає', () => {
    const cam = new ChaseCamera(flat, null);
    settle(cam, car());
    let z = cam.pos.z, x = cam.pos.x;
    for (let a = 0; a < 4 * Math.PI; a += 0.15) {
      const c = car({ e: new THREE.Euler(a * 0.5, 0, a) });
      cam.update(DT, c);
      expect(cam.pos.y).toBeGreaterThan(1);
      expect(cam.pos.y - c.y).toBeGreaterThan(0.3);
      expect(Math.hypot(cam.pos.x - x, cam.pos.z - z)).toBeLessThan(0.3);
      x = cam.pos.x;
      z = cam.pos.z;
    }
    for (const r of [Math.PI, Math.PI / 2]) {
      const c = car({ e: new THREE.Euler(0, 0, r) });
      settle(cam, c);
      expect(cam.pos.y - c.y).toBeGreaterThan(0.75);
      expect(Math.hypot(cam.pos.x, cam.pos.z)).toBeGreaterThan(4.5);
    }
  });
  it('стіна позаду машини: камера перед стіною, наближається плавно, вище — ближче', () => {
    const B = scene([-20, 0, -4, 20, 8, -3.5]);
    const cam = new ChaseCamera(flat, B);
    const c = car();
    settle(cam, c);
    clear(B, cam, c);
    expect(cam.pos.z).toBeGreaterThan(-3.3);
  });
  it('низький навіс: камера під ним, не на ньому; виїхали — плавно назад', () => {
    const B = scene([-6, 2.2, -10, 6, 2.5, 4]);
    // Дах навісу — теж «пологий» для Ground: стара камера ставала на нього.
    const roof: CameraGround = {
      height: (x, z, top, out) => {
        const y = Math.abs(x) < 6 && z > -10 && z < 4 && top >= 2.5 ? 2.5 : 0;
        if (top < 0) return null;
        out.y = y; out.nx = 0; out.ny = 1; out.nz = 0;
        return out;
      },
    };
    const cam = new ChaseCamera(roof, B);
    let last = NaN;
    for (let z = -30; z < 30; z += 20 * DT) {
      const c = car({ z, vz: 20, speed: 20, up: 1.45, back: 6.7 });
      cam.update(DT, c);
      clear(B, cam, c);
      if (z > -2 && z < 3) expect(cam.pos.y).toBeLessThan(2.2);
      const d = cam.pos.z - z;
      if (!Number.isNaN(last)) expect(Math.abs(d - last)).toBeLessThan(0.35);
      last = d;
    }
    expect(last).toBeLessThan(-6);
  });
  it('упритул до довгої стіни: не за стіною й не на машині; тонкі стовпи не заважають', () => {
    const wall = scene([1, 0, -50, 2, 6, 50]);
    const cam = new ChaseCamera(flat, wall);
    const c = car({ e: new THREE.Euler(0, -0.3, 0) });
    settle(cam, c);
    clear(wall, cam, c);
    expect(Math.hypot(cam.pos.x, cam.pos.z)).toBeGreaterThan(3);
    const post = scene([-0.1, 0, -3, 0.1, 6, -2.8]);
    const free = new ChaseCamera(flat, post);
    let min = 1;
    for (let x = -3; x < 3; x += 2 * DT) {
      free.update(DT, car({ x }));
      min = Math.min(min, free.reach);
    }
    expect(min).toBeGreaterThan(0.8);
  });
  it('перешкода зникла посеред наближення: камера стоїть на місці, не пролітає повз машину', () => {
    const B = scene([-20, 0, -4, 20, 8, -3.5]);
    for (const frames of [2, 4, 8, 16]) {
      const cam = new ChaseCamera(flat, B);
      settle(cam, car({ z: 40 }), 1);
      // Стіна раптом за машиною, далі її знову немає.
      for (let i = 0; i < frames; i++) cam.update(DT, car());
      const r = cam.reach;
      for (let i = 0; i < 20; i++) {
        cam.update(DT, car({ z: 40 }));
        expect(cam.reach).toBeGreaterThanOrEqual(r - 1e-9);
      }
      settle(cam, car({ z: 40 }), 6);
      expect(cam.reach).toBeGreaterThan(0.98);
      expect(cam.reach).toBeLessThanOrEqual(1);
    }
  });
  it('машина треться об стіну: ближня площина не ріже її', () => {
    const B = scene([0.3, 0, -50, 1, 6, 50]);
    const cam = new ChaseCamera(flat, B);
    for (let z = -20; z < 20; z += 15 * DT) {
      const c = car({ z, vz: 15, speed: 15 });
      cam.update(DT, c);
      clear(B, cam, c);
    }
  });
  it('торець стіни за машиною: камера не зависає над дахом, за 0,6 с виходить убік', () => {
    // Машина об'їхала торець: стіна — просто позаду, ліворуч вільно.
    const B = scene([-0.6, 0, -30, 6, 6, -1.6]);
    const cam = new ChaseCamera(flat, B);
    for (let t = 0; t < 1; t += DT) cam.update(DT, car({ x: -2.5 }));
    settle(cam, car(), 0.6);
    clear(B, cam, car());
    expect(Math.hypot(cam.pos.x, cam.pos.z)).toBeGreaterThan(2);
  });
  it('гребінь: дорога не ховає машину', () => {
    const hill: CameraGround = {
      height: (_x, z, top, out) => {
        const y = Math.max(0, 1.5 - Math.abs(z + 3));
        if (top < y) return null;
        out.y = y; out.nx = 0; out.ny = 0.8; out.nz = 0.6;
        return out;
      },
    };
    const cam = new ChaseCamera(hill, null);
    settle(cam, car({ y: 1.2 }));
    const f = 3 / Math.abs(cam.pos.z);
    expect(1.8 + (cam.pos.y - 1.8) * f).toBeGreaterThan(1.5);
  });
});
