/**
 * Тверді предмети траси — нерухомі перешкоди за `Track/animdefs.txt` (formats/animdefs.ts): статті з тегом
 * `collideType=kCylinder` (дерева XTRE/TTRE/STRE, колони PILR) чи `kBox` (кам'яні блоки SBOX, стовпи PILB), без
 * `drivethrough=1` (кущі BUSH — проїзні). Статті цих типів записані вже у світових координатах (без `tr`) і йдуть у
 * злиту трасу; до цього модуля бічної колізії вони не мали — машина проїжджала крізь колони, камені й дерева.
 *
 * Оригінал (`Porsche.exe`, re/notes/nfs5/drive.md «Тверді перешкоди»): фабрика колізійного дерева `0x4750b0` робить зі
 * статті з kCylinder `WTreeElem_CylinderObject` (`0x486690`), з kBox — `WTreeElem_BoxObject` (`0x486c20`), решту — з
 * граней. Машина (`0x498de0`) запитує перешкоди в радіусі 5 м (`0x473870`); вид (vtable+0x20, `0x487290`) 2 — тверда:
 * циліндр `0x498aa0`, коробка `0x498690`; 3 (drivethrough) — лише звук; подія звуку `+0x20 | 0x50000`.
 * - **циліндр**: центр — середина осьової коробки статті в XZ, радіус завжди 0,25 м (`CYLINDER_RADIUS`); «радіус
 *   машини» в напрямку n — min(½ш/|n·вправо|, ½д/|n·вперед|); удар, коли відстань центрів < він + 0,25;
 * - **коробка**: прямокутник найменшої площі навколо вершин статті в XZ (`0x474cb0`; порт — через опуклу оболонку, не
 *   перебором кутів), удар — розділювальна вісь двох прямокутників (SAT, своя реалізація), виштовхування вздовж осі
 *   найменшого перекриття;
 * - **висота**: оригінал її не перевіряє (y обнулено); порт пропускає перешкоду, якщо кузов цілком вище чи нижче за
 *   статтю (ГІПОТЕЗА-відступ: щоб опори під мостами не ставали стіною для машини на мосту);
 * - **відгук** — як від стіни `.edg` (physics/car.ts `collideWalls`): нормальна швидкість обертається з відскоком 0,1,
 *   тертя вздовж немає, виштовхування на глибину, рискання від кута удару, сила для пошкоджень і звуку 3·c
 *   (ГІПОТЕЗА: відгук `0x498380` не розібрано);
 * - **лише поблизу машин**: перешкоди в сітці 16 м (розширені на свій розмір і 6 м); машина перевіряє лише клітинку
 *   свого центру — 0,2–0,3 мкс на машину за крок.
 */
import type { Crp, CrpArticle } from '../formats/crp';
import { articleMeshes, articleTransform } from '../formats/crp';
import type { AnimDef } from '../formats/animdefs';

/** Перешкода: циліндр (r > 0) чи орієнтована коробка (ax, az — одинична вісь, hx, hz — піврозміри). */
export interface Prop {
  tag: string;
  /** Номер класу звуку `animdefs` audioType (0 — kAudSign). */
  audio: number;
  x: number;
  z: number;
  /** Низ і верх статті, м. */
  y0: number;
  y1: number;
  /** Радіус циліндра; 0 — коробка. */
  r: number;
  ax: number;
  az: number;
  hx: number;
  hz: number;
}

/** Машина, яку штовхає перешкода (physics/car.ts `Car`). */
export interface PropCar {
  pos: { [i: number]: number };
  vel: { [i: number]: number };
  yaw: number;
  yawRate: number;
  impact: number;
  p: { geo: { size: readonly number[] | number[]; wheelRadius: number } };
  damage?: { hit(nx: number, nz: number, yaw: number, force: number): void } | null;
}

/** Удар за крок: перешкода, сила (`0x430`) і нормаль від перешкоди до машини. */
export interface PropHit {
  prop: Prop;
  force: number;
  nx: number;
  nz: number;
}

const CELL = 16;
/** Найбільша половина кузова з запасом, м (Porsche — до 2,4 м; вантажівки трафіку — до 6). */
const CAR_REACH = 6;
/** Кліренс: перешкоди нижчі за низ кузова (pos.y − радіус колеса + це) не зачіпають, м (ГІПОТЕЗА). */
const CLEARANCE = 0.15;
/** Найменший радіус/піврозмір перешкоди, м (тонкі стовпчики). */
const MIN_SIZE = 0.1;

const key = (ix: number, iz: number) => (ix + 32768) * 65536 + (iz + 32768);

/** Опукла оболонка точок XZ (монотонний ланцюг), точки — парами. */
function hull(xz: number[]): number[] {
  const pts: [number, number][] = [];
  for (let i = 0; i < xz.length; i += 2) pts.push([xz[i], xz[i + 1]]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts.flat();
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [], hi: [number, number][] = [];
  for (const p of pts) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
    lo.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop();
    hi.push(p);
  }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)].flat();
}

/** Прямокутник найменшої площі навколо точок XZ (сторони — уздовж ребер оболонки). */
export function minRect(xz: number[]): { x: number; z: number; ax: number; az: number; hx: number; hz: number } {
  const h = hull(xz);
  let best = { area: Infinity, x: 0, z: 0, ax: 1, az: 0, hx: 0, hz: 0 };
  const n = h.length / 2;
  for (let i = 0; i < Math.max(1, n); i++) {
    let ax = 1, az = 0;
    if (n > 1) {
      const j = (i + 1) % n;
      const dx = h[j * 2] - h[i * 2], dz = h[j * 2 + 1] - h[i * 2 + 1];
      const l = Math.hypot(dx, dz);
      if (l < 1e-6) continue;
      ax = dx / l;
      az = dz / l;
    }
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let k = 0; k < h.length; k += 2) {
      const u = h[k] * ax + h[k + 1] * az, v = -h[k] * az + h[k + 1] * ax;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      best = { area, x: cu * ax - cv * az, z: cu * az + cv * ax, ax, az, hx: (u1 - u0) / 2, hz: (v1 - v0) / 2 };
    }
  }
  return { x: best.x, z: best.z, ax: best.ax, az: best.az, hx: best.hx, hz: best.hz };
}

/** Тип статті (`Base+0x44`, як render/crpScene.ts `articleTypeCode`). */
function typeCode(crp: Crp, a: CrpArticle): string | null {
  const b = a.parts.find((p) => p.tag === 'Base');
  if (!b || b.length < 0x48) return null;
  const cc = String.fromCharCode(...crp.data.subarray(b.offset + 0x44, b.offset + 0x48)).replace(/[\0 ]+$/, '');
  return /^[A-Z0-9][A-Z0-9?]{1,3}$/.test(cc) ? cc : null;
}

/** Чи стаття — тверда перешкода (`kCylinder`/`kBox` без `drivethrough`). */
export function isSolidDef(def: AnimDef | undefined): def is AnimDef {
  if (!def || (def.collide !== 'cylinder' && def.collide !== 'box')) return false;
  const dt = def.props.get('drivethrough') ?? def.props.get('drivethru');
  return !(dt && Number(dt) !== 0);
}

/**
 * Перешкоди траси зі статей. Шаблони бібліотеки біля нуля (з `tr` ближче 20 м по горизонталі, render/crpScene.ts
 * `isTemplate`) пропускаються; вершини — у світі (з `tr`, якщо є), z дзеркально, як у порту.
 */
export function collectProps(crp: Crp, defs: Map<string, AnimDef>): Prop[] {
  const out: Prop[] = [];
  for (const a of crp.articles) {
    const code = typeCode(crp, a);
    const def = code ? defs.get(code) : undefined;
    if (!isSolidDef(def)) continue;
    const tr = articleTransform(crp, a, 0);
    if (tr && Math.hypot(tr[12], tr[14]) < 20) continue;
    const xz: number[] = [];
    let y0 = Infinity, y1 = -Infinity;
    for (const m of articleMeshes(crp, a, 0)) {
      const p = m.positions;
      for (let i = 0; i < p.length; i += 3) {
        let x = p[i], y = p[i + 1], z = p[i + 2];
        if (tr) [x, y, z] = [x * tr[0] + y * tr[4] + z * tr[8] + tr[12], x * tr[1] + y * tr[5] + z * tr[9] + tr[13], x * tr[2] + y * tr[6] + z * tr[10] + tr[14]];
        xz.push(x, -z);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
    if (!xz.length) continue;
    const base = { tag: def.tag, audio: def.audio, y0, y1 };
    if (def.collide === 'cylinder') {
      // Центр — середина осьової коробки статті в XZ (`0x486340` → vtable+4 `0x486490`).
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < xz.length; i += 2) (x0 = Math.min(x0, xz[i])), (x1 = Math.max(x1, xz[i])), (z0 = Math.min(z0, xz[i + 1])), (z1 = Math.max(z1, xz[i + 1]));
      out.push({ ...base, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: CYLINDER_RADIUS, ax: 1, az: 0, hx: 0, hz: 0 });
    } else {
      const rect = minRect(xz);
      out.push({ ...base, x: rect.x, z: rect.z, r: 0, ax: rect.ax, az: rect.az, hx: Math.max(MIN_SIZE, rect.hx), hz: Math.max(MIN_SIZE, rect.hz) });
    }
  }
  return out;
}

/**
 * Радіус циліндра, м: у оригіналі завжди 0,25 (`0x4750b0` передає в конструктор `0x486690` сталу 0,25 — `push
 * 0x3e800000` за `0x4751d8`, — а ціла частина `Radius` з `animdefs` потрапляє в клас звуку `+0x20`; закоментовані
 * `//Radius=` дерев ні на що не впливають). Розмір сітки на радіус не впливає — машина впирається в стовбур, крона й
 * товщина колони — лише вигляд.
 */
export const CYLINDER_RADIUS = 0.25;

export class PropColliders {
  private readonly cells = new Map<number, number[]>();

  constructor(readonly props: Prop[]) {
    props.forEach((p, i) => {
      const reach = (p.r > 0 ? p.r : Math.hypot(p.hx, p.hz)) + CAR_REACH;
      for (let ix = Math.floor((p.x - reach) / CELL); ix <= Math.floor((p.x + reach) / CELL); ix++)
        for (let iz = Math.floor((p.z - reach) / CELL); iz <= Math.floor((p.z + reach) / CELL); iz++) {
          const k = key(ix, iz);
          let l = this.cells.get(k);
          if (!l) this.cells.set(k, (l = []));
          l.push(i);
        }
    });
  }

  /** Перешкоди, що можуть зачепити машину з центром (x, z). */
  near(x: number, z: number): number[] {
    return this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [];
  }

  /** Удари машини за крок: виштовхнути, погасити швидкість у перешкоду, пошкодження; удари — для звуку. */
  collide(car: PropCar, out: PropHit[] = []): PropHit[] {
    const list = this.near(car.pos[0], car.pos[2]);
    if (!list.length) return out;
    const [w, h, len] = car.p.geo.size;
    const W = w / 2, L = len / 2;
    const bottom = car.pos[1] - car.p.geo.wheelRadius + CLEARANCE, top = bottom + h;
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    const rx = -fz, rz = fx;
    for (const i of list) {
      const p = this.props[i];
      if (top < p.y0 || bottom > p.y1) continue;
      const dx = car.pos[0] - p.x, dz = car.pos[2] - p.z;
      let nx = 0, nz = 0, depth = 0;
      if (p.r > 0) {
        // Циліндр (`0x498aa0`): радіус машини вздовж n — до краю прямокутника кузова.
        const d = Math.hypot(dx, dz);
        if (d < 1e-6) continue;
        nx = dx / d;
        nz = dz / d;
        const cf = Math.abs(nx * fx + nz * fz), cr = Math.abs(nx * rx + nz * rz);
        const reach = Math.min(cf > 1e-3 ? L / cf : Infinity, cr > 1e-3 ? W / cr : Infinity);
        depth = reach + p.r - d;
        if (depth <= 0) continue;
      } else {
        // Коробка: розділювальна вісь двох прямокутників; n — вісь найменшого перекриття, від перешкоди до машини.
        const bx = -p.az, bz = p.ax;
        depth = Infinity;
        for (const [ux, uz] of [[p.ax, p.az], [bx, bz], [fx, fz], [rx, rz]]) {
          const carR = L * Math.abs(fx * ux + fz * uz) + W * Math.abs(rx * ux + rz * uz);
          const boxR = p.hx * Math.abs(p.ax * ux + p.az * uz) + p.hz * Math.abs(bx * ux + bz * uz);
          const dist = dx * ux + dz * uz;
          const over = carR + boxR - Math.abs(dist);
          if (over <= 0) {
            depth = 0;
            break;
          }
          if (over < depth) {
            depth = over;
            const s = dist >= 0 ? 1 : -1;
            nx = ux * s;
            nz = uz * s;
          }
        }
        if (depth <= 0) continue;
      }
      // Відгук — як від стіни (physics/car.ts `collideWalls`).
      car.pos[0] += nx * depth * 1.01;
      car.pos[2] += nz * depth * 1.01;
      const c = -(car.vel[0] * nx + car.vel[2] * nz);
      if (c <= 0) continue;
      const v = Math.hypot(car.vel[0], car.vel[2]);
      const force = c >= 0.125 * v ? 3 * c : (3 * v) / 12;
      car.vel[0] += nx * c * 1.1;
      car.vel[2] += nz * c * 1.1;
      const vf = car.vel[0] * fx + car.vel[2] * fz;
      if (c < 15 || vf < 20) {
        const a = nx * fx + nz * fz, b = nx * rx + nz * rz;
        let m = Math.min(Math.abs(a), Math.abs(b)) * 0.25;
        if (a >= 0) m = (b > 0 ? -m : m) * 0.5;
        else if (b < 0) m = -m;
        car.yawRate = -2 * Math.PI * m;
      }
      car.impact = Math.max(car.impact, c);
      car.damage?.hit(nx, nz, car.yaw, force);
      out.push({ prop: p, force, nx, nz });
    }
    return out;
  }
}
