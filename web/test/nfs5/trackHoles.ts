/**
 * Дірки в землі траси: заливка від осі дороги (усі гілки) по землі для коліс до стін `.edg` — за правилом оригіналу
 * стіна зупиняє лише точку, під якою немає землі. Рахує три випадки (без фізики; без картинки; без обох) і дірки, які
 * робить відсікання оклюдерами `Vis `: ділянку видно з камери, а її стаття схована.
 */
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { parseEdges, parseSlices } from '@nfs5/formats/trackData';
import { Ground, Walls, WALL_STRIDE, type GroundHit } from '@nfs5/physics/ground';
import { buildTrack } from '@nfs5/render/crpScene';

export interface Spot {
  x: number;
  y: number;
  z: number;
  /** Найближчий зріз дороги. */
  slice: number;
  count: number;
}
export interface TrackHoles {
  /** Досяжних клітинок землі (сторона — `cell`). */
  cells: number;
  /** Землю видно, фізики немає (і стіни перед нею немає). */
  noPhysics: Spot[];
  /** Земля для коліс є, а не намальована. */
  notDrawn: Spot[];
  /** Немає ні землі, ні картинки, ні стіни. */
  nothing: Spot[];
  /** Перевірених місць камери й ті, звідки видно діру від оклюдерів. */
  cameras: number;
  occluded: Spot[];
}

/** Найбільша сходинка між сусідніми клітинками, м на метр клітинки. */
const STEP = 1.2;
/** Земля під сусідньою клітинкою в цих межах — схил або уступ, а не діра, м. */
const SLOPE = 8;
/** Стіна може стояти трохи до чи після краю землі, м. */
const WALL_PAD = 2;
/** Висота проїзду під стелею тунелю, м: від і до. */
const CEILING = [2, 12];
const TRI_CELL = 8;
/** Дальність пошуку дірок від камери, м. */
const REACH = 40;

interface Tri {
  p: number[];
  art: number;
  up: boolean;
  two: boolean;
  solid: boolean;
}

/** `cell` — сторона клітинки заливки, м; `eye` — крок місць камери, м (кратний `cell`). */
export function measureHoles(dir: string, track: string, cell = 1, eye = 4): TrackHoles {
  const bytes = (ext: string) => new Uint8Array(readFileSync(join(dir, `${track}.${ext}`)));
  const crp = parseCrp(bytes('crp'));
  const ground = new Ground(crp);
  const walls = existsSync(join(dir, `${track}.edg`)) ? new Walls(parseEdges(bytes('edg'))) : null;
  const { slices } = parseSlices(crp);
  const scene = buildTrack(crp, parseFsh(bytes('fsh')), [], { layers: true });
  scene.group.updateMatrixWorld(true);

  // Намальовані трикутники (світ порту) у сітці плану.
  const grid = new Map<number, Tri[]>();
  const key = (ix: number, iz: number) => (ix + 32768) * 65536 + iz + 32768;
  const v = new THREE.Vector3();
  scene.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const art = m.geometry.getAttribute('trackArt');
    if (!art) return;
    const pos = m.geometry.getAttribute('position');
    const index = m.geometry.index;
    const mat = m.material as THREE.Material;
    const at = (k: number) => (index ? index.getX(k) : k);
    for (let t = 0; t < (index ? index.count : pos.count); t += 3) {
      const p: number[] = [];
      for (let e = 0; e < 3; e++) p.push(...v.fromBufferAttribute(pos, at(t + e)).applyMatrix4(m.matrixWorld).toArray());
      // Дзеркало групи (z) міняє обхід: лицьовий бік догори — додатний векторний добуток у світі порту.
      const ny = (p[5] - p[2]) * (p[6] - p[0]) - (p[3] - p[0]) * (p[8] - p[2]);
      const tri = { p, art: art.getX(at(t)), up: ny > 0, two: mat.side === THREE.DoubleSide, solid: !mat.transparent && mat.alphaTest === 0 };
      const bin = (a: number) => Math.floor(a / TRI_CELL);
      for (let ix = bin(Math.min(p[0], p[3], p[6])); ix <= bin(Math.max(p[0], p[3], p[6])); ix++)
        for (let iz = bin(Math.min(p[2], p[5], p[8])); iz <= bin(Math.max(p[2], p[5], p[8])); iz++) {
          const k = key(ix, iz);
          const list = grid.get(k);
          if (list) list.push(tri);
          else grid.set(k, [tri]);
        }
    }
  });
  const trisAt = (x: number, z: number) => grid.get(key(Math.floor(x / TRI_CELL), Math.floor(z / TRI_CELL))) ?? [];
  /** Статті, чий лицьовий бік видно згори (`down` — знизу) на висоті y ± tol. */
  const drawnAt = (x: number, z: number, y: number, tol: number, down = false): number[] => {
    const out: number[] = [];
    for (const { p: q, art, up, two } of trisAt(x, z)) {
      if (up === down && !two) continue;
      const d = (q[5] - q[8]) * (q[0] - q[6]) + (q[6] - q[3]) * (q[2] - q[8]);
      if (Math.abs(d) < 1e-9) continue;
      const a = ((q[5] - q[8]) * (x - q[6]) + (q[6] - q[3]) * (z - q[8])) / d;
      const b = ((q[8] - q[2]) * (x - q[6]) + (q[0] - q[6]) * (z - q[8])) / d;
      if (a < -1e-3 || b < -1e-3 || a + b > 1.001) continue;
      if (Math.abs(a * q[1] + b * q[4] + (1 - a - b) * q[7] - y) <= tol) out.push(art);
    }
    return out;
  };
  /** Стіна між клітинками; вікна висоти немає, як у `0x495020` (стіни іншого рівня відпадають, бо там є земля). */
  const walled = (x0: number, z0: number, x1: number, z1: number): boolean => {
    if (!walls) return false;
    const S = walls.seg, dx = x1 - x0, dz = z1 - z0;
    for (const e of [...walls.near(x0, z0), ...walls.near(x1, z1)]) {
      const o = e * WALL_STRIDE, ex = S[o + 2] - S[o], ez = S[o + 3] - S[o + 1];
      const den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const ax = S[o] - x0, az = S[o + 1] - z0;
      const t = (ax * ez - az * ex) / den, u = (ax * dz - az * dx) / den;
      const pad = 0.1 / Math.hypot(ex, ez); // промінь точно крізь кут двох відрізків
      if (t >= -WALL_PAD / cell && t <= 1 + WALL_PAD / cell && u >= -pad && u <= 1 + pad) return true;
    }
    return false;
  };

  // Заливка.
  const hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
  const surface = (x: number, z: number, y: number) => {
    const h = ground.wheel(x, z, y, hit, { elem: -1 });
    if (!h || Math.abs(h.y - y) > STEP * cell) return null;
    // Стеля тунелю: земля для коліс обох боків не розрізняє, але дорога — під нею, туди заливка прийде сама.
    const mid = (CEILING[0] + CEILING[1]) / 2, half = (CEILING[1] - CEILING[0]) / 2;
    if (!drawnAt(x, z, h.y, 0.3).length && drawnAt(x, z, h.y, 0.3, true).length && drawnAt(x, z, h.y - mid, half).length) return null;
    return h.y;
  };
  const cells = new Map<string, { x: number; y: number; z: number; slice: number }>();
  const id = (x: number, y: number, z: number) => `${x},${z},${Math.round(y / 4)}`;
  const queue: { x: number; y: number; z: number; slice: number }[] = [];
  const push = (x: number, y: number, z: number, slice: number) => {
    const k = id(x, y, z);
    if (cells.has(k)) return;
    const c = { x, y, z, slice };
    cells.set(k, c);
    queue.push(c);
  };
  slices.forEach((s, i) => {
    const x = (Math.floor(s.pos.x / cell) + 0.5) * cell, z = (Math.floor(-s.pos.z / cell) + 0.5) * cell;
    const y = surface(x, z, s.pos.y);
    if (y !== null) push(x, y, z, i);
  });
  const spots = () => new Map<number, Spot>();
  const noPhysics = spots(), notDrawn = spots(), nothing = spots(), occluded = spots();
  const add = (m: Map<number, Spot>, c: { x: number; y: number; z: number; slice: number }) => {
    // Місце — група клітинок біля одного десятка зрізів.
    const g = Math.floor(c.slice / 10);
    const s = m.get(g);
    if (s) s.count++;
    else m.set(g, { ...c, count: 1 });
  };
  const leaks = new Set<string>();
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q];
    if (!drawnAt(c.x, c.z, c.y, 0.3).length) add(notDrawn, c);
    for (const [dx, dz] of [[cell, 0], [-cell, 0], [0, cell], [0, -cell]]) {
      const x = c.x + dx, z = c.z + dz;
      const y = surface(x, z, c.y);
      if (y !== null) {
        push(x, y, z, c.slice);
        continue;
      }
      const g = ground.wheel(x, z, c.y, hit, { elem: -1 });
      if (g && Math.abs(g.y - c.y) <= SLOPE) continue;
      const k = id(x, c.y, z);
      if (leaks.has(k) || walled(c.x, c.z, x, z)) continue;
      leaks.add(k);
      add(drawnAt(x, z, c.y, 1.5).length ? noPhysics : nothing, { x, y: c.y, z, slice: c.slice });
    }
  }

  // Оклюдери: місця камери — досяжні клітинки через 4 м; діра — земля в полі зору, усі статті якої сховано.
  let cameras = 0;
  if (scene.occlusion) {
    const targets = new Map<number, { x: number; y: number; z: number; arts: number[] }[]>();
    for (const c of cells.values()) {
      if ((Math.floor(c.x / cell) + Math.floor(c.z / cell)) % (cell < 2 ? 3 : 2) !== 0) continue;
      const arts = drawnAt(c.x, c.z, c.y, 0.3);
      if (!arts.length) continue;
      const k = key(Math.floor(c.x / REACH), Math.floor(c.z / REACH));
      const t = { x: c.x, y: c.y, z: c.z, arts };
      const list = targets.get(k);
      if (list) list.push(t);
      else targets.set(k, [t]);
    }
    const visible = scene.occlusion.visible;
    const ray = new THREE.Ray(), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), r = new THREE.Vector3();
    const blocked = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
      ray.origin.set(x0, y0, z0);
      ray.direction.set(x1 - x0, y1 - y0, z1 - z0);
      const len = ray.direction.length();
      ray.direction.divideScalar(len);
      const seen = new Set<Tri>();
      for (let s = 0; s <= len + 1; s += 2)
        for (const t of trisAt(x0 + ray.direction.x * s, z0 + ray.direction.z * s)) {
          if (seen.has(t)) continue;
          seen.add(t);
          if (!t.solid || visible[t.art] === 0) continue;
          const h = ray.intersectTriangle(a.fromArray(t.p, 0), b.fromArray(t.p, 3), d.fromArray(t.p, 6), false, r);
          if (h && h.distanceTo(ray.origin) < len - 0.5) return true;
        }
      return false;
    };
    for (const c of cells.values()) {
      if (Math.floor(c.x / cell) % (eye / cell) !== 0 || Math.floor(c.z / cell) % (eye / cell) !== 0) continue;
      cameras++;
      scene.occlusion.update(c.x, c.z);
      const ix = Math.floor(c.x / REACH), iz = Math.floor(c.z / REACH);
      search: for (let gx = ix - 1; gx <= ix + 1; gx++)
        for (let gz = iz - 1; gz <= iz + 1; gz++)
          for (const t of targets.get(key(gx, gz)) ?? []) {
            if (t.arts.some((n) => visible[n] !== 0) || Math.hypot(t.x - c.x, t.z - c.z) > REACH) continue;
            if (blocked(c.x, c.y + 1.8, c.z, t.x, t.y + 0.05, t.z)) continue;
            add(occluded, c);
            break search;
          }
    }
  }
  const sorted = (m: Map<number, Spot>) => [...m.values()].sort((p, q) => q.count - p.count);
  return { cells: cells.size, noPhysics: sorted(noPhysics), notDrawn: sorted(notDrawn), nothing: sorted(nothing), cameras, occluded: sorted(occluded) };
}

export const total = (s: Spot[]) => s.reduce((n, p) => n + p.count, 0);
