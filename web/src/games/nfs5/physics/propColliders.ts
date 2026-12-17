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
 *   перебором кутів). Удар (`0x498690`, `boxHit`): кожне з 4 ребер основи кузова перетинають із гранями коробки
 *   (`0x486d70`). Ребро перетнуло дві грані (кут коробки вліз у бік машини) — удар одразу, нормаль — від ребра машини;
 *   одну — кут машини в грані: глибина — найглибший кут кузова за гранню, і вона має бути меншою за
 *   max(0,1, швидкість·0,125), інакше удару **немає** (машина проходить крізь — так в оригіналі; запис Castle 003954:
 *   78 → 73 км/год при зонах +84); з кількох ребер — найменша глибина. Відгук — контакт твердого тіла `0x496610`
 *   (тертя 0,1): j₀ = −vₙ/(I⁻¹(r×n)² + m⁻¹/4), машина гравця — 0,3·j₀, тертя μ·j проти дотичної (не більше за її
 *   скасування), v += J/2m, ω += 2(r×J)/I (I = 6m — ГІПОТЕЗА, як у предметів), виштовхування на глибину; за тік —
 *   ≈ 60 % нормальної швидкості (запис: лобом 66 → 9 км/год за кілька тіків). Сила 4|vₙ| (> 10 — пошкодження);
 * - **висота**: оригінал її не перевіряє (y обнулено); порт пропускає перешкоду, якщо кузов цілком вище чи нижче за
 *   статтю (ГІПОТЕЗА-відступ: щоб опори під мостами не ставали стіною для машини на мосту);
 * - **відгук циліндра** (`0x498380`, `cylinderResponse`): без відскоку — зсув на глибину, v += зсув·32, модуль не
 *   росте; центр машини за стовбуром (> 5 м/с, < 0,75 м) — назад; рискання як від стіни, сила 3·|v·n|;
 * - **лише поблизу машин**: перешкоди в сітці 16 м (розширені на свій розмір і 6 м); машина перевіряє лише клітинку
 *   свого центру — 0,2–0,3 мкс на машину за крок.
 */
import type { Crp, CrpArticle } from '../formats/crp';
import { articleMeshes, articleTransform } from '../formats/crp';
import type { AnimDef } from '../formats/animdefs';
import { YAW_LIMIT } from './carHit';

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
  p: { mass?: number; geo: { size: readonly number[] | number[]; wheelRadius: number } };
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

/**
 * Чи стаття — тверда перешкода (`kCylinder`/`kBox` без `drivethrough`). Предмет з анімацією (ящик BBOX, люди) не
 * твердий: `0x487290` для нього лише запускає анімацію (вид 1 — звук), а після запуску — 0, жодного удару.
 */
export function isSolidDef(def: AnimDef | undefined): def is AnimDef {
  if (!def || (def.collide !== 'cylinder' && def.collide !== 'box') || def.pieces.length) return false;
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
        // Циліндр (`0x498aa0`): радіус машини вздовж n — до краю прямокутника кузова (|n·вісь| ≤ 0,1 — 10 м).
        const d = Math.hypot(dx, dz);
        if (d < 0.01) continue;
        nx = dx / d;
        nz = dz / d;
        const cf = Math.abs(nx * fx + nz * fz), cr = Math.abs(nx * rx + nz * rz);
        const reach = Math.min(cf > 0.1 ? L / cf : 10, cr > 0.1 ? W / cr : 10);
        if (d >= reach + p.r) continue;
        depth = reach + p.r - d;
        // Центр машини вже минув стовбур (швидкість > 5, рух уздовж n, ближче за 0,75 м) — назад, не крізь.
        const v = Math.hypot(car.vel[0], car.vel[2]);
        if (v > 5 && (car.vel[0] * nx + car.vel[2] * nz) / v > 0.5 && d < 0.75) {
          nx = -nx;
          nz = -nz;
          depth = reach + p.r + d;
        }
        out.push(cylinderResponse(car, p, nx, nz, depth, v));
        continue;
      } else {
        // Оригінал перевіряє 64 рази на секунду, порт рухає машину кроком 1/32 с: дві перевірки — посередині кроку й
        // у кінці (інакше на 60 м/с машина за крок проскакує блок товщиною 1,2 м, а відгук гасить удвічі менше).
        for (let k = 0; k < 3; k += 2) car.pos[k] -= car.vel[k] / 64;
        const h1 = boxHit(car, p, W, L);
        for (let k = 0; k < 3; k += 2) car.pos[k] += car.vel[k] / 64;
        const h2 = boxHit(car, p, W, L);
        if (h1 || h2) out.push(h1 && h2 ? (h1.force >= h2.force ? h1 : h2) : (h1 ?? h2)!);
        continue;
      }
    }
    return out;
  }
}

/** Тертя контакту з коробкою (`0x498690` передає 0,1 у `0x496610`). */
const BOX_MU = 0.1;
/** Частка імпульсу, що гасить нормальну швидкість, для машини гравця (`0x5b25f0`). */
const BOX_J = 0.3;

/** Перетин відрізків P0–P1 і Q0–Q1 у площині; точка — у out. */
function segCross(p0x: number, p0z: number, p1x: number, p1z: number, q0x: number, q0z: number, q1x: number, q1z: number, out: number[]): boolean {
  const ex = p1x - p0x, ez = p1z - p0z, gx = q1x - q0x, gz = q1z - q0z;
  const den = ex * gz - ez * gx;
  if (Math.abs(den) < 1e-12) return false;
  const t = ((q0x - p0x) * gz - (q0z - p0z) * gx) / den;
  const u = ((q0x - p0x) * ez - (q0z - p0z) * ex) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return false;
  out[0] = p0x + ex * t;
  out[1] = p0z + ez * t;
  return true;
}

const bc: number[] = new Array(8).fill(0), cc: number[] = new Array(8).fill(0), xp = [0, 0];
/** Ребра основи кузова — пари кутів (`0x5d0b6c`): кути 0 — перед ліво, 1 — перед право, 2 — зад ліво, 3 — зад право. */
const CAR_EDGES = [[2, 0], [0, 1], [1, 3], [3, 2]];

/** Удар машини об коробку (`0x498690` → `0x486d70`, відгук `0x496610`); null — удару немає. */
export function boxHit(car: PropCar, p: Prop, W: number, L: number): PropHit | null {
  const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
  const rx = -fz, rz = fx;
  const cx = car.pos[0], cz = car.pos[2];
  // Кути кузова: 0 FL, 1 FR, 2 RL, 3 RR (вліво — −вправо).
  [[L, -W], [L, W], [-L, -W], [-L, W]].forEach(([f, r], i) => {
    cc[2 * i] = cx + fx * f + rx * r;
    cc[2 * i + 1] = cz + fz * f + rz * r;
  });
  // Кути коробки по колу.
  const bx = -p.az, bz = p.ax;
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([a, b], i) => {
    bc[2 * i] = p.x + p.ax * p.hx * a + bx * p.hz * b;
    bc[2 * i + 1] = p.z + p.az * p.hx * a + bz * p.hz * b;
  });
  const speed = Math.hypot(car.vel[0], car.vel[2]);
  const limit = Math.max(0.1, speed * 0.125);
  let best = Infinity, nx = 0, nz = 0, px = 0, pz = 0, found = false;
  for (const [ia, ib] of CAR_EDGES) {
    const ax = cc[2 * ia], az = cc[2 * ia + 1], ex = cc[2 * ib], ez = cc[2 * ib + 1];
    let count = 0, fnx = 0, fnz = 0, qx = 0, qz = 0;
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) & 3;
      const sx = bc[2 * k], sz = bc[2 * k + 1], tx = bc[2 * k2], tz = bc[2 * k2 + 1];
      if (!segCross(ax, az, ex, ez, sx, sz, tx, tz, xp)) continue;
      count++;
      qx = xp[0];
      qz = xp[1];
      if (count === 1) {
        // Нормаль грані коробки назовні.
        const gl = Math.hypot(tx - sx, tz - sz) || 1;
        fnx = (tz - sz) / gl;
        fnz = -(tx - sx) / gl;
        if (fnx * (sx - p.x) + fnz * (sz - p.z) < 0) (fnx = -fnx), (fnz = -fnz);
      }
    }
    if (count >= 2) {
      // Кут коробки в боці машини: нормаль — від ребра машини, у бік її центру.
      const el = Math.hypot(ex - ax, ez - az) || 1;
      let mx = (ez - az) / el, mz = -(ex - ax) / el;
      if (mx * (cx - ax) + mz * (cz - az) < 0) (mx = -mx), (mz = -mz);
      nx = mx, nz = mz, px = qx, pz = qz;
      best = 0;
      for (let k = 0; k < 4; k++) best = Math.max(best, (bc[2 * k] - qx) * nx + (bc[2 * k + 1] - qz) * nz);
      found = true;
      break;
    }
    if (count === 1) {
      // Кут машини за гранню: найглибший кут кузова.
      let pen = -Infinity;
      for (let k = 0; k < 4; k++) {
        const d = -((cc[2 * k] - qx) * fnx + (cc[2 * k + 1] - qz) * fnz);
        if (d > -0.01 && d > pen) pen = d;
      }
      if (pen > -0.01 && pen < best && pen < limit) {
        best = pen, nx = fnx, nz = fnz, px = qx, pz = qz;
        found = true;
      }
    }
  }
  if (!found) return null;
  return boxResponse(car, p, nx, nz, px, pz, Math.max(0, best));
}

/** Контакт твердого тіла в площині (`0x496610`): імпульс у точці з тертям, виштовхування. */
function boxResponse(car: PropCar, prop: Prop, nx: number, nz: number, px: number, pz: number, pen: number): PropHit | null {
  car.pos[0] += nx * pen;
  car.pos[2] += nz * pen;
  const rx = px - car.pos[0], rz = pz - car.pos[2];
  const w = car.yawRate;
  const vx = car.vel[0] + w * rz, vz = car.vel[2] - w * rx;
  const vn = vx * nx + vz * nz;
  if (vn >= 0) return null;
  const m = (car.p.mass ?? 1400) / 128, I = 6 * m;
  const c = rz * nx - rx * nz;
  const j = BOX_J * (-vn / ((c * c) / I + 1 / (4 * m)));
  // Тертя проти дотичної, не більше за її скасування.
  const tx = -nz, tz = nx;
  const vt = vx * tx + vz * tz;
  const ct = rz * tx - rx * tz;
  const jtMax = Math.abs(vt) / ((ct * ct) / I + 1 / (4 * m));
  const jt = -Math.sign(vt) * Math.min(BOX_MU * j, jtMax);
  const Jx = nx * j + tx * jt, Jz = nz * j + tz * jt;
  car.vel[0] += Jx / (2 * m);
  car.vel[2] += Jz / (2 * m);
  car.yawRate += (2 * (rz * Jx - rx * Jz)) / I;
  car.yawRate = Math.max(-YAW_LIMIT, Math.min(YAW_LIMIT, car.yawRate));
  const force = 4 * -vn;
  car.impact = Math.max(car.impact, -vn);
  car.damage?.hit(nx, nz, car.yaw, force);
  return { prop, force, nx, nz };
}

/**
 * Відгук циліндра (`0x498380`): без відскоку — зсув на глибину вздовж n і v += зсув·32; модуль швидкості (оцінка
 * max + ¼·min за осями) не більший за попередній; сила 3·|v·n|; рискання — як від стіни (`0x493f10`), v ×0,998.
 */
function cylinderResponse(car: PropCar, prop: Prop, nx: number, nz: number, depth: number, speed: number): PropHit {
  car.pos[0] += nx * depth;
  car.pos[2] += nz * depth;
  const vn = car.vel[0] * nx + car.vel[2] * nz;
  let force = 3 * Math.abs(vn);
  car.vel[0] += nx * depth * 32;
  car.vel[2] += nz * depth * 32;
  const ax = Math.abs(car.vel[0]), az = Math.abs(car.vel[2]);
  const est = ax > az ? ax + 0.25 * az : az + 0.25 * ax;
  const f = est > 0 ? speed / est : 1;
  if (f < 1) {
    car.vel[0] *= f;
    car.vel[2] *= f;
    force *= f;
  }
  const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
  const rx = -fz, rz = fx;
  const c = -vn;
  if (c < 15 || car.vel[0] * fx + car.vel[2] * fz < 20) {
    const a = nx * fx + nz * fz, b = nx * rx + nz * rz;
    let m = Math.min(Math.abs(a), Math.abs(b)) * 0.25;
    if (a >= 0) m = (b > 0 ? -m : m) * 0.5;
    else if (b < 0) m = -m;
    car.yawRate = -2 * Math.PI * m;
  }
  car.vel[0] *= 0.998;
  car.vel[2] *= 0.998;
  car.impact = Math.max(car.impact, Math.abs(vn));
  if (force > 10) car.damage?.hit(nx, nz, car.yaw, force);
  return { prop, force, nx, nz };
}
