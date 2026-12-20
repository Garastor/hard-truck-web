/**
 * Видима непрозора геометрія траси для камери переслідування (render/chaseCamera.ts): стіни, будівлі, навіси, труби,
 * мости, тунелі. Фізичних меж `.edg` для цього мало — вони не мають ні висоти, ні стелі.
 *
 * Беруться трикутники зібраної сцени (`buildTrack`: світові координати, разом з об'єктами сцени), лише непрозорих
 * матеріалів: дерева, паркани й скло (альфа) камеру не зупиняють. У сітку CELL м ідуть тільки клітинки біля дороги
 * (NEAR м від зрізів) — гори й далекі будівлі не потрібні. Запит — трикутники клітинок у коробці, далі точні перевірки.
 */
import type * as THREE from 'three';

const CELL = 8;
/** Найдалі від зрізів дороги, м. */
const NEAR = 40;

export interface CastHit {
  /** Частка шляху 0…1 до дотику. */
  t: number;
  /** Трикутник (−1 — вільно). */
  tri: number;
}

export class CameraBlockers {
  /** 9 чисел на трикутник. */
  readonly pos: Float32Array;
  readonly normal: Float32Array;
  readonly count: number;
  /** Щільна сітка w × h від клітинки (gx, gz): номер + 1 клітинки біля дороги або 0; її трикутники — CSR start/items. */
  private readonly gx: number;
  private readonly gz: number;
  private readonly w: number;
  private readonly h: number;
  private readonly cell: Int32Array;
  private readonly start: Int32Array;
  private readonly items: Int32Array;
  private readonly stamp: Uint32Array;
  private stampNo = 0;
  private found = new Int32Array(256);

  constructor(tris: ArrayLike<number>, road?: readonly { x: number; z: number }[]) {
    const total = Math.floor(tris.length / 9);
    const n = road?.length ? Math.ceil(NEAR / CELL) : 0;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const grow = (x: number, z: number) => {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    };
    if (road?.length) for (const p of road) grow(p.x, p.z);
    else for (let o = 0; o < total * 9; o += 3) grow(tris[o], tris[o + 2]);
    if (x0 > x1) x0 = x1 = z0 = z1 = 0;
    const gx = (this.gx = Math.floor(x0 / CELL) - n), gz = (this.gz = Math.floor(z0 / CELL) - n);
    const w = (this.w = Math.floor(x1 / CELL) + n - gx + 1), h = (this.h = Math.floor(z1 / CELL) + n - gz + 1);
    const cell = (this.cell = new Int32Array(w * h));
    let cells = 0;
    if (road?.length) {
      let last = -1;
      for (const p of road) {
        const cx = Math.floor(p.x / CELL) - gx, cz = Math.floor(p.z / CELL) - gz;
        if (cz * w + cx === last) continue;
        last = cz * w + cx;
        for (let j = cz - n; j <= cz + n; j++)
          for (let i = cx - n; i <= cx + n; i++) if (!cell[j * w + i]) cell[j * w + i] = ++cells;
      }
    } else for (let i = 0; i < w * h; i++) cell[i] = ++cells;

    // Два проходи: пари «клітинка — трикутник», потім розкладання за клітинками.
    let pairs = new Int32Array(total * 4 + 16);
    let np = 0;
    const start = (this.start = new Int32Array(cells + 1));
    const pos = new Float32Array(total * 9), normal = new Float32Array(total * 3);
    let count = 0;
    for (let t = 0; t < total; t++) {
      const o = t * 9;
      const ax = tris[o], az = tris[o + 2], bx = tris[o + 3], bz = tris[o + 5], cx = tris[o + 6], cz = tris[o + 8];
      const ix0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) / CELL) - gx), ix1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx) / CELL) - gx);
      const iz0 = Math.max(0, Math.floor(Math.min(az, bz, cz) / CELL) - gz), iz1 = Math.min(h - 1, Math.floor(Math.max(az, bz, cz) / CELL) - gz);
      const was = np, wide = ix1 > ix0 || iz1 > iz0;
      for (let iz = iz0; iz <= iz1; iz++)
        for (let ix = ix0; ix <= ix1; ix++) {
          const c = cell[iz * w + ix];
          // Великий трикутник — лише клітинки, яких він торкається в плані.
          if (!c || (wide && !cellTouches(ax, az, bx, bz, cx, cz, (ix + gx) * CELL, (iz + gz) * CELL))) continue;
          if (np + 2 > pairs.length) {
            const g = new Int32Array(pairs.length * 2);
            g.set(pairs);
            pairs = g;
          }
          pairs[np++] = c - 1;
          pairs[np++] = count;
        }
      if (np === was) continue;
      const ay = tris[o + 1], by = tris[o + 4], cy = tris[o + 7];
      const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (!(l > 1e-6)) {
        np = was;
        continue;
      }
      normal[count * 3] = nx / l;
      normal[count * 3 + 1] = ny / l;
      normal[count * 3 + 2] = nz / l;
      for (let k = 0; k < 9; k++) pos[count * 9 + k] = tris[o + k];
      count++;
    }
    for (let i = 0; i < np; i += 2) start[pairs[i] + 1]++;
    for (let i = 0; i < cells; i++) start[i + 1] += start[i];
    const fill = start.slice();
    this.items = new Int32Array(np / 2);
    for (let i = 0; i < np; i += 2) this.items[fill[pairs[i]]++] = pairs[i + 1];
    this.pos = pos.slice(0, count * 9);
    this.normal = normal.slice(0, count * 3);
    this.count = count;
    this.stamp = new Uint32Array(count);
  }

  /** Трикутники, чиї коробки перетинають задану; вертає кількість, номери — у `list`. */
  gather(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
    const P = this.pos, no = ++this.stampNo;
    let n = 0;
    const { w, gx, gz, items } = this;
    const i0 = Math.max(0, Math.floor(x0 / CELL) - gx), i1 = Math.min(w - 1, Math.floor(x1 / CELL) - gx);
    const j0 = Math.max(0, Math.floor(z0 / CELL) - gz), j1 = Math.min(this.h - 1, Math.floor(z1 / CELL) - gz);
    for (let iz = j0; iz <= j1; iz++)
      for (let ix = i0; ix <= i1; ix++) {
        const c = this.cell[iz * w + ix];
        if (!c) continue;
        for (let i = this.start[c - 1]; i < this.start[c]; i++) {
          const e = items[i];
          if (this.stamp[e] === no) continue;
          this.stamp[e] = no;
          const o = e * 9;
          if (Math.max(P[o + 1], P[o + 4], P[o + 7]) < y0 || Math.min(P[o + 1], P[o + 4], P[o + 7]) > y1) continue;
          if (Math.max(P[o], P[o + 3], P[o + 6]) < x0 || Math.min(P[o], P[o + 3], P[o + 6]) > x1) continue;
          if (Math.max(P[o + 2], P[o + 5], P[o + 8]) < z0 || Math.min(P[o + 2], P[o + 5], P[o + 8]) > z1) continue;
          if (n === this.found.length) {
            const g = new Int32Array(n * 2);
            g.set(this.found);
            this.found = g;
          }
          this.found[n++] = e;
        }
      }
    return n;
  }

  get list(): Int32Array {
    return this.found;
  }

  /**
   * Куля радіуса r іде з (ax…) у (bx…): найближчий дотик серед n зібраних трикутників. Грані обабіч. Підлогу (пологий
   * трикутник, площина якого нижча за обидва кінці) пропускаємо — висоту над нею тримає камера сама.
   */
  sweep(n: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, out: CastHit): CastHit {
    const P = this.pos, N = this.normal, L = this.found;
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const dd = dx * dx + dy * dy + dz * dz;
    let best = 1;
    let tri = -1;
    for (let i = 0; i < n; i++) {
      const e = L[i], o = e * 9;
      let nx = N[e * 3], ny = N[e * 3 + 1], nz = N[e * 3 + 2];
      let s0 = nx * (ax - P[o]) + ny * (ay - P[o + 1]) + nz * (az - P[o + 2]);
      let dn = nx * dx + ny * dy + nz * dz;
      const s1 = s0 + dn;
      if ((ny > 0.7 && s0 > 0 && s1 > 0) || (ny < -0.7 && s0 < 0 && s1 < 0)) continue;
      if (s0 < 0) {
        nx = -nx; ny = -ny; nz = -nz;
        s0 = -s0;
        dn = -dn;
      }
      if (s0 > r && s0 + best * dn > r) continue;
      if (s0 <= r) {
        // Куля вже торкається площини: перевірити, чи торкається трикутника й чи рухається до нього.
        const d2 = this.closest(e, ax, ay, az);
        if (d2 < r * r) {
          if ((this.cx - ax) * dx + (this.cy - ay) * dy + (this.cz - az) * dz > 1e-9) {
            best = 0;
            tri = e;
            break;
          }
          continue;
        }
      } else {
        const t = (r - s0) / dn;
        const qx = ax + dx * t - nx * r, qy = ay + dy * t - ny * r, qz = az + dz * t - nz * r;
        if (this.inside(e, qx, qy, qz)) {
          if (t < best) {
            best = t;
            tri = e;
          }
          continue;
        }
      }
      // Ребра (циліндри) й вершини (кулі).
      for (let c = 0; c < 3; c++) {
        const a = o + c * 3, b = o + ((c + 1) % 3) * 3;
        const mx = ax - P[a], my = ay - P[a + 1], mz = az - P[a + 2];
        const vb = mx * dx + my * dy + mz * dz, vc = mx * mx + my * my + mz * mz - r * r;
        const vq = vb * vb - dd * vc;
        if (vq >= 0 && dd > 0) {
          const t = (-vb - Math.sqrt(vq)) / dd;
          if (t >= 0 && t < best) {
            best = t;
            tri = e;
          }
        }
        const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2];
        const ee = ex * ex + ey * ey + ez * ez;
        const ed = ex * dx + ey * dy + ez * dz, em = ex * mx + ey * my + ez * mz;
        const A = ee * dd - ed * ed;
        if (A < 1e-9) continue;
        const B = ee * vb - ed * em, C = ee * vc - em * em;
        const q = B * B - A * C;
        if (q < 0) continue;
        const t = (-B - Math.sqrt(q)) / A;
        if (t < 0 || t >= best) continue;
        const f = em + ed * t;
        if (f >= 0 && f <= ee) {
          best = t;
          tri = e;
        }
      }
    }
    out.t = best;
    out.tri = tri;
    return out;
  }

  /** Чи є серед n зібраних трикутник ближче за r до точки. */
  touches(n: number, x: number, y: number, z: number, r: number): boolean {
    for (let i = 0; i < n; i++) if (this.closest(this.found[i], x, y, z) < r * r) return true;
    return false;
  }

  /** Найближча точка останнього `clearance`, меншого за max. */
  readonly near = { x: 0, y: 0, z: 0 };
  /** Відстань від точки до найближчого з n зібраних трикутників, не більша за max. */
  clearance(n: number, x: number, y: number, z: number, max: number): number {
    let best = max * max;
    for (let i = 0; i < n; i++) {
      const d = this.closest(this.found[i], x, y, z);
      if (d >= best) continue;
      best = d;
      this.near.x = this.cx;
      this.near.y = this.cy;
      this.near.z = this.cz;
    }
    return Math.sqrt(best);
  }

  /** Проєкція точки (на площині) в трикутнику. */
  private inside(e: number, x: number, y: number, z: number): boolean {
    const P = this.pos, N = this.normal, o = e * 9;
    const nx = N[e * 3], ny = N[e * 3 + 1], nz = N[e * 3 + 2];
    for (let c = 0; c < 3; c++) {
      const a = o + c * 3, b = o + ((c + 1) % 3) * 3;
      const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2];
      const px = x - P[a], py = y - P[a + 1], pz = z - P[a + 2];
      if (nx * (ey * pz - ez * py) + ny * (ez * px - ex * pz) + nz * (ex * py - ey * px) < 0) return false;
    }
    return true;
  }

  private cx = 0;
  private cy = 0;
  private cz = 0;
  /** Квадрат відстані до трикутника; найближча точка — у cx, cy, cz. */
  private closest(e: number, x: number, y: number, z: number): number {
    const P = this.pos, N = this.normal, o = e * 9, i = e * 3;
    const s = N[i] * (x - P[o]) + N[i + 1] * (y - P[o + 1]) + N[i + 2] * (z - P[o + 2]);
    const qx = x - N[i] * s, qy = y - N[i + 1] * s, qz = z - N[i + 2] * s;
    if (this.inside(e, qx, qy, qz)) {
      this.cx = qx; this.cy = qy; this.cz = qz;
      return s * s;
    }
    let best = Infinity;
    for (let c = 0; c < 3; c++) {
      const a = o + c * 3, b = o + ((c + 1) % 3) * 3;
      const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2];
      const ee = ex * ex + ey * ey + ez * ez;
      const f = ee > 0 ? Math.max(0, Math.min(1, ((x - P[a]) * ex + (y - P[a + 1]) * ey + (z - P[a + 2]) * ez) / ee)) : 0;
      const px = P[a] + ex * f, py = P[a + 1] + ey * f, pz = P[a + 2] + ez * f;
      const d = (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2;
      if (d < best) {
        best = d;
        this.cx = px; this.cy = py; this.cz = pz;
      }
    }
    return best;
  }
}

/** Чи торкається проєкція трикутника клітинки (x, z)…(x + CELL, z + CELL): роздільні осі — нормалі ребер у плані. */
function cellTouches(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, x: number, z: number): boolean {
  const h = CELL / 2, mx = x + h, mz = z + h;
  const axis = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) => {
    const nx = qz - pz, nz = px - qx;
    const R = h * (Math.abs(nx) + Math.abs(nz));
    const a = nx * (px - mx) + nz * (pz - mz), b = nx * (rx - mx) + nz * (rz - mz);
    return Math.min(a, b) <= R + 1e-6 && Math.max(a, b) >= -R - 1e-6;
  };
  return axis(ax, az, bx, bz, cx, cz) && axis(bx, bz, cx, cz, ax, az) && axis(cx, cz, ax, az, bx, bz);
}

/** Трикутники непрозорих сіток групи траси (`buildTrack().group`; вершини вже у світових координатах). */
export function trackBlockers(group: THREE.Object3D, road?: readonly { x: number; z: number }[]): CameraBlockers {
  const parts: ArrayLike<number>[] = [];
  let n = 0;
  for (const o of group.children) {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || m.material.transparent || m.material.alphaTest > 0) continue;
    const g = m.geometry;
    const p = g.getAttribute('position');
    if (!p) continue;
    const src = p.array as Float32Array;
    if (!g.index) parts.push(src);
    else {
      const ix = g.index.array, a = new Float32Array(ix.length * 3);
      for (let i = 0; i < ix.length; i++) for (let k = 0; k < 3; k++) a[i * 3 + k] = src[ix[i] * 3 + k];
      parts.push(a);
    }
    n += parts[parts.length - 1].length;
  }
  const all = new Float32Array(n);
  let o = 0;
  for (const a of parts) {
    all.set(a, o);
    o += a.length;
  }
  return new CameraBlockers(all, road);
}
