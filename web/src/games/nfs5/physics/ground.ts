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

export class Ground {
  /** Трикутники: 9 чисел на трикутник (a, b, c), z дзеркалено. */
  private readonly tri: Float32Array;
  private readonly normal: Float32Array;
  private readonly material: Uint16Array;
  private readonly grid = new Grid(CELL);
  readonly count: number;

  constructor(crp: Crp) {
    const pos: number[] = [];
    const mats: number[] = [];
    for (const a of crp.articles) {
      const code = trackCode(a);
      const tr = articleTransform(crp, a, 0);
      const placed = !!tr && Math.hypot(tr[12], tr[13], tr[14]) > 1;
      if (code && !placed) continue;
      if (code === 'ST' || code === 'BU') continue;
      for (const m of articleMeshes(crp, a, 0)) {
        const p = m.positions;
        for (let i = 0; i + 8 < p.length; i += 9) {
          for (let k = 0; k < 3; k++) {
            let x = p[i + k * 3];
            let y = p[i + k * 3 + 1];
            let z = p[i + k * 3 + 2];
            if (tr) {
              const nx = x * tr[0] + y * tr[4] + z * tr[8] + tr[12];
              const ny = x * tr[1] + y * tr[5] + z * tr[9] + tr[13];
              const nz = x * tr[2] + y * tr[6] + z * tr[10] + tr[14];
              x = nx;
              y = ny;
              z = nz;
            }
            pos.push(x, y, -z);
          }
          mats.push(m.material);
        }
      }
    }
    const n = mats.length;
    this.tri = new Float32Array(pos);
    this.normal = new Float32Array(n * 3);
    this.material = new Uint16Array(mats);
    let kept = 0;
    for (let t = 0; t < n; t++) {
      const o = t * 9;
      const t_ = this.tri;
      const ux = t_[o + 3] - t_[o], uy = t_[o + 4] - t_[o + 1], uz = t_[o + 5] - t_[o + 2];
      const vx = t_[o + 6] - t_[o], vy = t_[o + 7] - t_[o + 1], vz = t_[o + 8] - t_[o + 2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) continue;
      // Нормаль — завжди вгору (порядок кутів у даних різний).
      const s = ny < 0 ? -1 / l : 1 / l;
      nx *= s;
      ny *= s;
      nz *= s;
      this.normal.set([nx, ny, nz], t * 3);
      if (ny < STEEP) continue;
      const x0 = Math.min(t_[o], t_[o + 3], t_[o + 6]);
      const x1 = Math.max(t_[o], t_[o + 3], t_[o + 6]);
      const z0 = Math.min(t_[o + 2], t_[o + 5], t_[o + 8]);
      const z1 = Math.max(t_[o + 2], t_[o + 5], t_[o + 8]);
      this.grid.add(t, x0, z0, x1, z1);
      kept++;
    }
    this.count = kept;
  }

  /**
   * Поверхня під точкою (x, z): найвищий пологий трикутник з висотою ≤ top (промінь униз від top). null — порожньо.
   */
  height(x: number, z: number, top: number, out: GroundHit): GroundHit | null {
    const list = this.grid.at(x, z);
    if (!list) return null;
    const t_ = this.tri;
    let best = -Infinity;
    let bestT = -1;
    for (const t of list) {
      const o = t * 9;
      const ax = t_[o], az = t_[o + 2];
      const bx = t_[o + 3], bz = t_[o + 5];
      const cx = t_[o + 6], cz = t_[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue;
      const w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-5 || w1 < -1e-5 || w2 < -1e-5) continue;
      const y = w0 * t_[o + 1] + w1 * t_[o + 4] + w2 * t_[o + 7];
      if (y <= top && y > best) {
        best = y;
        bestT = t;
      }
    }
    if (bestT < 0) return null;
    out.y = best;
    out.nx = this.normal[bestT * 3];
    out.ny = this.normal[bestT * 3 + 1];
    out.nz = this.normal[bestT * 3 + 2];
    out.material = this.material[bestT];
    return out;
  }
}

/** Межі траси (`*.edg`) — вертикальні стіни-відрізки в площині XZ, z дзеркалено. */
/** Чисел на відрізок у `Walls.seg`. */
export const WALL_STRIDE = 6;
/**
 * Стіна діє на машину, лише якщо її ребро в точці дотику не далі за висотою (ГІПОТЕЗА; як оригінал відсіює ребра
 * за висотою, не знайдено). Ширше вікно (±8 м від середини ребра) робило стіни нижньої дороги під мостом Autobahn
 * (на 5–7 м нижче) невидимою стіною поперек верхньої — суперники й автопілот там застрягали.
 */
export const WALL_HEIGHT = 3;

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
