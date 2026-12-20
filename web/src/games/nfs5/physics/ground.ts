/**
 * Земля й межі траси для фізики (сесія «Їзда»). Усе — у координатах сцени Three.js (z траси дзеркалено, як у
 * `render/crpScene.ts`): y угору.
 *
 * Земля — усі трикутники геометрії траси LOD 0 (ділянки `RD…`, шматки світу `CNK…`, розставлені об'єкти), окрім
 * дерев і будівель (`ST`/`BU`) і шаблонів у нулі. Трикутники розкладено в сітку XZ; висота під точкою — найвищий
 * пологий трикутник не вище за точку початку променя. Круті (|ny| < STEEP) у землю не йдуть — це стіни, від них
 * машину тримають межі `*.edg` (Walls).
 */
import type { Crp, CrpArticle } from '../formats/crp';
import { articleMeshes, articleTransform } from '../formats/crp';
import type { TrackEdge } from '../formats/trackData';

/** Розмір клітинки сітки, м. */
const CELL = 8;
/** Найкрутіший схил, що ще є землею (косинус кута з вертикаллю). */
const STEEP = 0.45;

export interface GroundHit {
  /** Висота поверхні, м. */
  y: number;
  /** Нормаль поверхні (угору). */
  nx: number;
  ny: number;
  nz: number;
  /** Номер матеріалу CRP (для зчеплення: асфальт, трава…). */
  material: number;
  /**
   * Тип поверхні — молодші 4 біти першого u32 запису `mt` (`0x44a770` → `0x4750b0`): 1 асфальт, 2 гравій, 3 трава,
   * 4 бруківка, 5 ґрунтовка, 7 настил, 8 лід, 9 сніг (назви — за текстурами, ГІПОТЕЗА); 0 — не земля для коліс.
   */
  surface?: number;
}

/** Прапорці матеріалів траси: перше u32 кожного запису `mt` (re/notes/nfs5/drive.md, раунд 28). */
export function materialFlags(crp: Crp): Uint32Array {
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const mt = crp.misc.filter((m) => m.tag === 'mt').sort((a, b) => a.index - b.index);
  return Uint32Array.from(mt, (m) => v.getUint32(m.offset, true));
}

/**
 * Чи опуклий чотирикутник у плані XZ. Увігнутий не можна тримати цілим: належність точки перевіряється знаками за
 * ребрами (`contains`), і клин біля увігнутого кута випадав би — діра у фізиці на намальованій землі. Оригінал
 * (`0x4750b0`) цілими бере лише грані, що є чотирикутниками в даних; порт зшиває й пари трикутників.
 */
export function convexXZ(q: readonly (readonly number[])[]): boolean {
  let pos = false, neg = false;
  for (let c = 0; c < 4; c++) {
    const a = q[c], b = q[(c + 1) % 4], d = q[(c + 2) % 4];
    const cr = (b[0] - a[0]) * (d[2] - b[2]) - (b[2] - a[2]) * (d[0] - b[0]);
    if (cr > 1e-7) pos = true;
    else if (cr < -1e-7) neg = true;
  }
  return !(pos && neg);
}

const trackCode = (a: CrpArticle) => (a.base && a.base.geometry ? String.fromCharCode(a.base.geometry, a.base.type) : '');

/** Сітка з ключем клітинки (ix, iz) → номери елементів. */
class Grid {
  private readonly cells = new Map<number, number[]>();
  constructor(private readonly cell: number) {}
  private key(ix: number, iz: number) {
    return (ix + 32768) * 65536 + (iz + 32768);
  }
  add(id: number, x0: number, z0: number, x1: number, z1: number) {
    const c = this.cell;
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++)
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const k = this.key(ix, iz);
        let l = this.cells.get(k);
        if (!l) this.cells.set(k, (l = []));
        l.push(id);
      }
  }
  at(x: number, z: number): number[] | undefined {
    return this.cells.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
  }
}

/** Кеш елемента на колесо (трекер `car+0x7bc + i·0xc4`): номер елемента, −1 — ще немає. */
export interface SurfaceCache {
  elem: number;
}

/** Найбільше вертикальне відхилення четвертої вершини, за якого чотирикутник лишається цілим (`0x5b2418`). */
const QUAD_FLAT = 0.04;
/** Грань не нижче цього над точкою — «стеля» (`0x5b38ec`). */
const CEIL_MIN = 3.5;

export class Ground {
  /**
   * Елементи поверхні, як колізійне дерево оригіналу (`0x488090`, `0x4750b0`): пласкі чотирикутники цілими
   * (`WTreeElem_Quad`), решта — трикутники. 12 чисел на елемент (4 вершини, у трикутника четверта = перша), z дзеркалено.
   */
  private readonly vert: Float32Array;
  private readonly corners: Uint8Array;
  private readonly normal: Float32Array;
  private readonly centerY: Float32Array;
  private readonly material: Uint16Array;
  private readonly surfaceType: Uint8Array;
  /** Чи має матеріал грані бодай один із молодших 16 прапорців (`0x473330` повертає саме їх). */
  private readonly flagged: Uint8Array;
  private readonly grid = new Grid(CELL);
  readonly count: number;

  constructor(crp: Crp) {
    const flags = materialFlags(crp);
    const verts: number[] = [];
    const nCorners: number[] = [];
    const mats: number[] = [];
    const flat = (a: number[], b: number[], c: number[], d: number[]) => {
      // Площина через v0, v1, v2 (`0x489f90`); відхилення v3 по вертикалі (`0x48a0a0`).
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (Math.abs(ny) < 1e-9) return false;
      const y = a[1] - (nx * (d[0] - a[0]) + nz * (d[2] - a[2])) / ny;
      return Math.abs(d[1] - y) <= QUAD_FLAT;
    };
    const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    for (const a of crp.articles) {
      const code = trackCode(a);
      const tr = articleTransform(crp, a, 0);
      const placed = !!tr && Math.hypot(tr[12], tr[13], tr[14]) > 1;
      if (code && !placed) continue;
      if (code === 'ST' || code === 'BU') continue;
      for (const m of articleMeshes(crp, a, 0)) {
        const p = m.positions;
        const at = (k: number) => {
          let x = p[k * 3], y = p[k * 3 + 1], z = p[k * 3 + 2];
          if (tr) {
            const nx = x * tr[0] + y * tr[4] + z * tr[8] + tr[12];
            const ny = x * tr[1] + y * tr[5] + z * tr[9] + tr[13];
            const nz = x * tr[2] + y * tr[6] + z * tr[10] + tr[14];
            x = nx;
            y = ny;
            z = nz;
          }
          return [x, y, -z];
        };
        const nTri = Math.floor(p.length / 9);
        for (let t = 0; t < nTri; t++) {
          const v0 = at(t * 3), v1 = at(t * 3 + 1), v2 = at(t * 3 + 2);
          // Чотирикутник CRP порт розрізає на (0,1,2) + (0,2,3) — збираємо назад.
          if (t + 1 < nTri) {
            const w0 = at(t * 3 + 3), w1 = at(t * 3 + 4), v3 = at(t * 3 + 5);
            if (same(w0, v0) && same(w1, v2) && flat(v0, v1, v2, v3) && convexXZ([v0, v1, v2, v3])) {
              verts.push(...v0, ...v1, ...v2, ...v3);
              nCorners.push(4);
              mats.push(m.material);
              t++;
              continue;
            }
          }
          verts.push(...v0, ...v1, ...v2, ...v0);
          nCorners.push(3);
          mats.push(m.material);
        }
      }
    }
    const n = mats.length;
    this.vert = new Float32Array(verts);
    this.corners = new Uint8Array(nCorners);
    this.normal = new Float32Array(n * 3);
    this.centerY = new Float32Array(n);
    this.material = new Uint16Array(mats);
    this.surfaceType = Uint8Array.from(mats, (m) => (flags[m] ?? 0) & 0xf);
    this.flagged = Uint8Array.from(mats, (m) => ((flags[m] ?? 0) & 0xffff ? 1 : 0));
    const V = this.vert;
    let kept = 0;
    for (let e = 0; e < n; e++) {
      const o = e * 12;
      let nx: number, ny: number, nz: number;
      if (this.corners[e] === 4) {
        // Нормаль чотирикутника (`0x485b50`): a = ½[(v2 − v3) + (v1 − v0)], b = ½[(v0 − v3) + (v1 − v2)], n = a × b.
        const ax = (V[o + 6] - V[o + 9] + V[o + 3] - V[o]) / 2, ay = (V[o + 7] - V[o + 10] + V[o + 4] - V[o + 1]) / 2, az = (V[o + 8] - V[o + 11] + V[o + 5] - V[o + 2]) / 2;
        const bx = (V[o] - V[o + 9] + V[o + 3] - V[o + 6]) / 2, by = (V[o + 1] - V[o + 10] + V[o + 4] - V[o + 7]) / 2, bz = (V[o + 2] - V[o + 11] + V[o + 5] - V[o + 8]) / 2;
        nx = ay * bz - az * by;
        ny = az * bx - ax * bz;
        nz = ax * by - ay * bx;
      } else {
        const ux = V[o + 3] - V[o], uy = V[o + 4] - V[o + 1], uz = V[o + 5] - V[o + 2];
        const vx = V[o + 6] - V[o], vy = V[o + 7] - V[o + 1], vz = V[o + 8] - V[o + 2];
        nx = uy * vz - uz * vy;
        ny = uz * vx - ux * vz;
        nz = ux * vy - uy * vx;
      }
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) continue;
      // Нормаль — завжди вгору (порядок кутів у даних різний); n_y не більше 0,9999 без перенормування (`0x5b3e0c`).
      const s = ny < 0 ? -1 / l : 1 / l;
      nx *= s;
      ny = Math.min(ny * s, 0.9999);
      nz *= s;
      this.normal.set([nx, ny, nz], e * 3);
      const k = this.corners[e];
      let cy = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let c = 0; c < k; c++) {
        cy += V[o + c * 3 + 1] / k;
        x0 = Math.min(x0, V[o + c * 3]);
        x1 = Math.max(x1, V[o + c * 3]);
        z0 = Math.min(z0, V[o + c * 3 + 2]);
        z1 = Math.max(z1, V[o + c * 3 + 2]);
      }
      this.centerY[e] = cy;
      if (ny < STEEP) continue;
      this.grid.add(e, x0, z0, x1, z1);
      kept++;
    }
    this.count = kept;
  }

  /** Точка в елементі за XZ (знаки векторних добутків по ребрах, межа — всередині; `0x485780`/`0x486090`). */
  private contains(e: number, x: number, z: number): boolean {
    const V = this.vert, o = e * 12, k = this.corners[e];
    let pos = false, neg = false;
    for (let c = 0; c < k; c++) {
      const a = o + c * 3, b = o + ((c + 1) % k) * 3;
      const cr = (V[b] - V[a]) * (z - V[a + 2]) - (V[b + 2] - V[a + 2]) * (x - V[a]);
      if (cr > 1e-7) pos = true;
      else if (cr < -1e-7) neg = true;
      if (pos && neg) return false;
    }
    return true;
  }

  /** Висота площини елемента в (x, z): площина через вершину 0 з нормаллю елемента. */
  private planeY(e: number, x: number, z: number): number {
    const V = this.vert, o = e * 12, N = this.normal, i = e * 3;
    return V[o + 1] - (N[i] * (x - V[o]) + N[i + 2] * (z - V[o + 2])) / N[i + 1];
  }

  private fill(e: number, x: number, z: number, out: GroundHit): GroundHit {
    out.y = this.planeY(e, x, z);
    out.nx = this.normal[e * 3];
    out.ny = this.normal[e * 3 + 1];
    out.nz = this.normal[e * 3 + 2];
    out.material = this.material[e];
    out.surface = this.surfaceType[e];
    return out;
  }

  /**
   * Поверхня під точкою (x, z): найвищий пологий елемент з висотою ≤ top (промінь униз від top). null — порожньо.
   */
  height(x: number, z: number, top: number, out: GroundHit): GroundHit | null {
    const list = this.grid.at(x, z);
    if (!list) return null;
    let best = -Infinity;
    let bestE = -1;
    for (const e of list) {
      if (!this.contains(e, x, z)) continue;
      const y = this.planeY(e, x, z);
      if (y <= top && y > best) {
        best = y;
        bestE = e;
      }
    }
    return bestE < 0 ? null : this.fill(bestE, x, z, out);
  }

  /**
   * Поверхня під колесом, як `0x474060` оригіналу: поки точка лишається в поточному елементі, він не змінюється;
   * інакше серед елементів клітинки з точкою береться той, чий центр найближчий за висотою до точки колеса y.
   */
  wheel(x: number, z: number, y: number, out: GroundHit, cache: SurfaceCache): GroundHit | null {
    if (cache.elem >= 0 && this.contains(cache.elem, x, z)) return this.fill(cache.elem, x, z, out);
    const list = this.grid.at(x, z);
    let bestE = -1, best = Infinity;
    if (list)
      for (const e of list) {
        // Земля для коліс — лише грані з типом поверхні (flags & 0xf ≠ 0).
        if (this.surfaceType[e] === 0 || !this.contains(e, x, z)) continue;
        const d = Math.abs(this.centerY[e] - y);
        if (d < best) {
          best = d;
          bestE = e;
        }
      }
    cache.elem = bestE;
    return bestE < 0 ? null : this.fill(bestE, x, z, out);
  }

  /** Чи є над точкою грань — міст, стеля тунелю (`0x473330`: найближча за висотою центру, вище ніж на `CEIL_MIN`). */
  ceiling(x: number, z: number, y: number): boolean {
    let bestE = -1, best = Infinity;
    for (const e of this.grid.at(x, z) ?? []) {
      const d = this.centerY[e] - y;
      if (d > CEIL_MIN && d < best && this.contains(e, x, z)) {
        best = d;
        bestE = e;
      }
    }
    return bestE >= 0 && this.flagged[bestE] === 1;
  }
}

/** Межі траси (`*.edg`) — вертикальні стіни-відрізки в площині XZ, z дзеркалено. */
/** Чисел на відрізок у `Walls.seg`. */
export const WALL_STRIDE = 6;

export class Walls {
  /** x0, z0, x1, z1, y0, y1 на відрізок (`WALL_STRIDE`). */
  readonly seg: Float32Array;
  private readonly grid = new Grid(16);
  readonly count: number;

  constructor(edges: TrackEdge[]) {
    this.count = edges.length;
    this.seg = new Float32Array(edges.length * WALL_STRIDE);
    edges.forEach((e, i) => {
      const x0 = e.a.x, z0 = -e.a.z, x1 = e.b.x, z1 = -e.b.z;
      this.seg.set([x0, z0, x1, z1, e.a.y, e.b.y], i * WALL_STRIDE);
      this.grid.add(i, Math.min(x0, x1) - 2, Math.min(z0, z1) - 2, Math.max(x0, x1) + 2, Math.max(z0, z1) + 2);
    });
  }

  /** Відрізки біля точки. */
  near(x: number, z: number): number[] {
    return this.grid.at(x, z) ?? [];
  }
}
