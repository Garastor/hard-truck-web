/**
 * Удар машини об машину — за оригіналом (`Porsche.exe` `0x498ff0` → `0x4980d0` → `0x496860`, re/notes/nfs5/drive.md
 * «Удар машини»; телеметрія `re/telemetry/nfs5/collisions/20261217-004716.csv`, Monaco1, 1 суперник):
 * - **перетин** — орієнтовані коробки кузовів у площині XZ (`0x497b10`, розділювальні осі — боки обох коробок);
 *   нормаль — вісь найменшого перекриття; точка удару — середнє кутів, що зайшли в чужу коробку;
 * - **розведення** за масами: кожна машина відходить на частку перекриття m₂/(m₁+m₂) (кінематична — не рухається);
 * - **імпульс** у точці: j = −vₙ/(m₁⁻¹ + m₂⁻¹ + I₁⁻¹(r₁×n)² + I₂⁻¹(r₂×n)²), де vₙ — швидкість зближення точок кузовів;
 *   оригінал ділить на ½(…) і бере половину — удар майже непружний (запис: швидкість зближення −47 → +3 км/год,
 *   −97 → −9 км/год). При силі ≥ 80 імпульс ×1,25. Зміна швидкостей ділиться за масами (запис: гравець 1234 кг,
 *   суперник 1620 кг — частка гравця 0,56…0,59, за формулою 0,57);
 * - **обертання**: ω += s·(r×J)/I, s = 3 при силі > 80, інакше 1,5; I = 6m (ГІПОТЕЗА, як у збиваних предметів; запис
 *   на 23,9 с: модель 0,29 об/с, оригінал 0,31); межа рискання машини ±0,75 об/с (`0x5b260c`);
 * - **сила** для пошкоджень (`car+0x430`): min(|vₙ|·m₂/m₁·(m₁+m₂)/m₁, 4·|Δv|).
 * Маси — кг/128, як у `.sim` оригіналу (на результат не впливає, лише на межі сили).
 */
import type { Car } from './car';

/** Машина для удару: позиція — центр коробки в площині, швидкості змінюються на місці. */
export interface HitBody {
  pos: { [i: number]: number };
  vel: { [i: number]: number };
  yaw: number;
  /** Рискання, рад/с (додатне — курс росте). */
  yawRate: number;
  /** Піврозміри: ширина, довжина. */
  half: [number, number];
  /** Маса, кг. */
  mass: number;
  /** false — кінематична (трафік): не зсувається й не отримує віддачі, але її маса входить в імпульс. */
  dynamic: boolean;
}

export interface CarHitResult {
  /** Нормаль від a до b (XZ). */
  nx: number;
  nz: number;
  /** Швидкість зближення до удару (> 0), м/с. */
  closing: number;
  /** Сила удару на a і на b (`car+0x430`). */
  forceA: number;
  forceB: number;
  /** Зміна швидкості a і b, м/с. */
  dvA: number;
  dvB: number;
}

/** Межа рискання машини, рад/с (0,75 об/с). */
export const YAW_LIMIT = 0.75 * 2 * Math.PI;

function corners(b: HitBody, out: number[]): number[] {
  const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
  const [w, l] = b.half;
  out.length = 0;
  for (const sl of [l, -l]) for (const sw of [w, -w]) out.push(b.pos[0] + fx * sl + fz * sw, b.pos[2] + fz * sl - fx * sw);
  return out;
}

function inside(x: number, z: number, b: HitBody): boolean {
  const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
  const dx = x - b.pos[0], dz = z - b.pos[2];
  return Math.abs(dx * fx + dz * fz) <= b.half[1] + 1e-6 && Math.abs(dx * fz - dz * fx) <= b.half[0] + 1e-6;
}

const ca: number[] = [], cb: number[] = [];

/** Перекриття коробок: вісь найменшого перекриття (від a до b) і глибина; null — не перетинаються. */
export function overlap(a: HitBody, b: HitBody): { nx: number; nz: number; depth: number } | null {
  corners(a, ca);
  corners(b, cb);
  let depth = Infinity, nx = 0, nz = 0;
  for (const y of [a.yaw, b.yaw])
    for (const [ux, uz] of [[Math.sin(y), Math.cos(y)], [Math.cos(y), -Math.sin(y)]]) {
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (let i = 0; i < 8; i += 2) {
        const pa = ca[i] * ux + ca[i + 1] * uz, pb = cb[i] * ux + cb[i + 1] * uz;
        a0 = Math.min(a0, pa), a1 = Math.max(a1, pa), b0 = Math.min(b0, pb), b1 = Math.max(b1, pb);
      }
      const o = Math.min(a1, b1) - Math.max(a0, b0);
      if (o <= 0) return null;
      if (o < depth) {
        depth = o;
        const s = (b.pos[0] - a.pos[0]) * ux + (b.pos[2] - a.pos[2]) * uz >= 0 ? 1 : -1;
        nx = ux * s, nz = uz * s;
      }
    }
  return { nx, nz, depth };
}

/** Удар a об b: розводить, міняє швидкості й рискання; null — не торкаються чи розходяться. */
export function collideCars(a: HitBody, b: HitBody): CarHitResult | null {
  const ov = overlap(a, b);
  if (!ov) return null;
  const { nx, nz, depth } = ov;
  // Точка удару — до розведення: кути, що зайшли в чужу коробку.
  let px = 0, pz = 0, n = 0;
  for (let i = 0; i < 8; i += 2) {
    if (inside(ca[i], ca[i + 1], b)) (px += ca[i]), (pz += ca[i + 1]), n++;
    if (inside(cb[i], cb[i + 1], a)) (px += cb[i]), (pz += cb[i + 1]), n++;
  }
  if (n) (px /= n), (pz /= n);
  else (px = (a.pos[0] + b.pos[0]) / 2), (pz = (a.pos[2] + b.pos[2]) / 2);
  const m1 = a.mass / 128, m2 = b.mass / 128;
  const shareA = b.dynamic ? m2 / (m1 + m2) : 1;
  a.pos[0] -= nx * depth * shareA;
  a.pos[2] -= nz * depth * shareA;
  if (b.dynamic) {
    b.pos[0] += nx * depth * (1 - shareA);
    b.pos[2] += nz * depth * (1 - shareA);
  }
  const r1x = px - a.pos[0], r1z = pz - a.pos[2], r2x = px - b.pos[0], r2z = pz - b.pos[2];
  // Швидкість точки: v + ω×r, ω = (0, w, 0): (w·rz, 0, −w·rx).
  const vax = a.vel[0] + a.yawRate * r1z, vaz = a.vel[2] - a.yawRate * r1x;
  const vbx = b.vel[0] + b.yawRate * r2z, vbz = b.vel[2] - b.yawRate * r2x;
  const vn = (vbx - vax) * nx + (vbz - vaz) * nz;
  if (vn >= 0) return null;
  // (r×n)_y = rz·nx − rx·nz.
  const c1 = r1z * nx - r1x * nz, c2 = r2z * nx - r2x * nz;
  const I1 = 6 * m1, I2 = 6 * m2;
  let j = -vn / (1 / m1 + 1 / m2 + (c1 * c1) / I1 + (c2 * c2) / I2);
  const force = (mA: number, mB: number, dv: number) => Math.min(Math.abs(vn) * (mB / mA) * ((mA + mB) / mA), 4 * Math.abs(dv));
  const forceA = force(m1, m2, j / m1), forceB = force(m2, m1, j / m2);
  if (forceA >= 80) j *= 1.25;
  const dvA = j / m1, dvB = j / m2;
  // Імпульс на b — +n·j, на a — −n·j; рискання ω += s·(r×J)_y/I.
  a.vel[0] -= nx * dvA;
  a.vel[2] -= nz * dvA;
  a.yawRate = clampYaw(a.yawRate - ((forceA > 80 ? 3 : 1.5) * c1 * j) / I1);
  if (b.dynamic) {
    b.vel[0] += nx * dvB;
    b.vel[2] += nz * dvB;
    b.yawRate = clampYaw(b.yawRate + ((forceB > 80 ? 3 : 1.5) * c2 * j) / I2);
  }
  return { nx, nz, closing: -vn, forceA, forceB, dvA, dvB };
}

function clampYaw(w: number): number {
  return Math.max(-YAW_LIMIT, Math.min(YAW_LIMIT, w));
}

/** Тіло удару з машини (у спільний об'єкт h — без виділень пам'яті за кадр); рискання потім забрати з h. */
export function hitBody(c: Car, dynamic: boolean, h: HitBody): HitBody {
  h.pos = c.pos;
  h.vel = c.vel;
  h.yaw = c.yaw;
  h.yawRate = c.yawRate;
  h.half = [c.p.geo.size[0] / 2, c.p.geo.size[2] / 2];
  h.mass = c.p.mass;
  h.dynamic = dynamic;
  return h;
}

/** Порожнє тіло для hitBody. */
export function newHitBody(): HitBody {
  return { pos: [], vel: [], yaw: 0, yawRate: 0, half: [0, 0], mass: 0, dynamic: true };
}
