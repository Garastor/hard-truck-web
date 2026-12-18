/**
 * Удар машини об машину — за оригіналом (`Porsche.exe` `0x498ff0` → `0x4980d0` → `0x497b10` / `0x496fd0` /
 * `0x496860`, re/notes/nfs5/drive.md «Удар машини»; телеметрія `re/telemetry/nfs5/collisions/20261217-004716.csv`,
 * Monaco1, 1 суперник):
 * - **дотик** (`0x496fd0`) — орієнтовані коробки в просторі: спершу центри граней b усередині a, далі граней a в b,
 *   кути b в a, кути a в b; береться перша знайдена точка. Нормаль для грані — її вісь; для кута — вісь чужої коробки:
 *   за |Δv| > 15 м/с та, вздовж якої власник кута швидший, повільніше — з найменшим заходом;
 * - **розведення** (`0x497b10`) — кроками по 1/32 м, до 32: уздовж лінії центрів, частки за масами; якщо Δv понад
 *   60 м/с і спрямована в іншу машину — кожна назад за власною швидкістю. Точка й нормаль — з останнього кроку дотику;
 * - **імпульс** (`0x496860`) без тертя: j = vₙ/(m₁⁻¹ + m₂⁻¹ + I₁⁻¹|r₁×n|² + I₂⁻¹|r₂×n|²), I = 6m (`0x49b510`) — удар
 *   майже непружний; при силі ≥ 80 зміна швидкості (не обертання) ×1,25;
 * - **обертання**: ω += s·(r×J)/I, s = 3 при силі > 80, інакше 1,5; межа ±0,75 об/с (`0x5b260c`) на кожну вісь;
 * - **сила** (`car+0x430`): min((m₁+m₂)·|vₙ|/m, 4·|v₁ − v₂|); зона пошкоджень — за лінією центрів, не за нормаллю;
 * - після кожного імпульсу — стіни для обох машин, і так до 5 разів, поки коробки перетинаються.
 */
import { STEP, type Car } from './car';
import { Damage } from './damage';
import type { Ground, Walls } from './ground';

/** Машина для удару; швидкості й положення змінюються на місці. */
export interface HitBody {
  /** Центр коробки. */
  pos: number[];
  vel: number[];
  /** Осі кузова у світі. */
  left: number[];
  up: number[];
  fwd: number[];
  /** Кутова швидкість у світі, рад/с. */
  omega: number[];
  /** Піврозміри: ширина, висота, довжина. */
  half: [number, number, number];
  /** Маса, кг. */
  mass: number;
  /** false — кінематична (трафік): не зсувається й не отримує віддачі, але її маса входить в імпульс. */
  dynamic: boolean;
}

export interface CarHitResult {
  /** Напрямок від a до b у плані (лінія центрів). */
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

/** Межа обертання машини, рад/с (0,75 об/с). */
export const YAW_LIMIT = 0.75 * 2 * Math.PI;
const STEP_BACK = 1 / 32;

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clampW = (w: number) => Math.max(-YAW_LIMIT, Math.min(YAW_LIMIT, w));

interface Contact {
  p: number[];
  /** Від b до a. */
  n: number[];
}

const loc = [0, 0, 0];

/** Точка в коробці b? Координати в її осях — у `loc`. */
function inside(x: number, y: number, z: number, b: HitBody): boolean {
  const dx = x - b.pos[0], dy = y - b.pos[1], dz = z - b.pos[2];
  const ax = [b.left, b.up, b.fwd];
  for (let i = 0; i < 3; i++) {
    loc[i] = dx * ax[i][0] + dy * ax[i][1] + dz * ax[i][2];
    if (Math.abs(loc[i]) > b.half[i]) return false;
  }
  return true;
}

/** Центр грані `o` в коробці `b`; нормаль — назовні від `o`. */
function faceIn(o: HitBody, b: HitBody): Contact | null {
  const ax = [o.left, o.up, o.fwd];
  for (let i = 0; i < 3; i++)
    for (const s of [1, -1]) {
      const d = s * o.half[i], p = [o.pos[0] + ax[i][0] * d, o.pos[1] + ax[i][1] * d, o.pos[2] + ax[i][2] * d];
      if (inside(p[0], p[1], p[2], b)) return { p, n: ax[i].map((v) => v * s) };
    }
  return null;
}

/** Кут `o` в коробці `b`; нормаль — від центру `b` до кута. */
function cornerIn(o: HitBody, b: HitBody, fast: boolean): Contact | null {
  const [w, h, l] = o.half;
  for (const sl of [l, -l])
    for (const sh of [-h, h])
      for (const sw of [w, -w]) {
        const p = [0, 1, 2].map((k) => o.pos[k] + o.left[k] * sw + o.up[k] * sh + o.fwd[k] * sl);
        if (!inside(p[0], p[1], p[2], b)) continue;
        const ax = [b.left, b.up, b.fwd];
        let best = -Infinity, e = 0;
        for (let i = 0; i < 3; i++) {
          const q = fast ? Math.abs(dot(ax[i], o.vel)) : Math.abs(loc[i]) - b.half[i];
          if (q > best) (best = q), (e = i);
        }
        const s = loc[e] < 0 ? -1 : 1;
        return { p, n: ax[e].map((v) => v * s) };
      }
  return null;
}

/** Дотик двох коробок (`0x496fd0`); нормаль — від b до a. null — не торкаються. */
export function contact(a: HitBody, b: HitBody): Contact | null {
  const neg = (c: Contact | null) => c && { p: c.p, n: c.n.map((v) => -v) };
  const fast = Math.max(...[0, 1, 2].map((k) => Math.abs(a.vel[k] - b.vel[k]))) > 15;
  return faceIn(b, a) ?? neg(faceIn(a, b)) ?? neg(cornerIn(b, a, fast)) ?? cornerIn(a, b, fast);
}

/** Розводить коробки, доки торкаються; повертає останній дотик. */
export function separate(a: HitBody, b: HitBody): Contact | null {
  let last: Contact | null = null;
  const da = [0, 0, 0], db = [0, 0, 0];
  for (let i = 0; i < 32; i++) {
    const c = contact(a, b);
    if (!c) break;
    if (!last) {
      const d = [0, 1, 2].map((k) => b.pos[k] - a.pos[k]), v = [0, 1, 2].map((k) => a.vel[k] - b.vel[k]);
      const D = Math.hypot(d[0], d[1], d[2]) || 1, V = Math.hypot(v[0], v[1], v[2]);
      const back = v[0] * v[0] + v[2] * v[2] > 3600 && (d[0] * d[0] + d[2] * d[2] < 0.05 || dot(v, d) / (D * V) > 0.85);
      const share = b.dynamic ? b.mass / (a.mass + b.mass) : 1;
      for (let k = 0; k < 3; k++) {
        da[k] = (back ? -a.vel[k] / V : (-d[k] / D) * share) * STEP_BACK;
        db[k] = !b.dynamic ? 0 : (back ? -b.vel[k] / V : (d[k] / D) * (1 - share)) * STEP_BACK;
      }
    }
    last = c;
    for (let k = 0; k < 3; k++) {
      a.pos[k] += da[k];
      b.pos[k] += db[k];
    }
  }
  return last;
}

/** Імпульс у точці дотику; null — машини вже розходяться. */
function impulse(a: HitBody, b: HitBody, c: Contact): CarHitResult | null {
  const { p, n } = c;
  const m1 = a.mass / 128, m2 = b.mass / 128, I1 = 6 * m1, I2 = 6 * m2;
  const r1 = [0, 1, 2].map((k) => p[k] - a.pos[k]), r2 = [0, 1, 2].map((k) => p[k] - b.pos[k]);
  const k1 = cross(r1, n), k2 = cross(r2, n);
  const vn = dot(b.vel, n) - dot(a.vel, n);
  const closing = vn - dot(a.omega, k1) + dot(b.omega, k2);
  if (closing < 0) return null;
  const j = closing / (1 / m1 + 1 / m2 + dot(k1, k1) / I1 + dot(k2, k2) / I2);
  const dv = Math.hypot(a.vel[0] - b.vel[0], a.vel[1] - b.vel[1], a.vel[2] - b.vel[2]);
  const force = (own: number, other: number) => (other <= 0.65 ? 9 : Math.min(((m1 + m2) * Math.abs(vn)) / own, 4 * dv));
  const forceA = force(m1, m2), forceB = force(m2, m1);
  const dvA = (j / m1) * (forceA >= 80 ? 1.25 : 1), dvB = (j / m2) * (forceB >= 80 ? 1.25 : 1);
  const wa = ((forceA > 80 ? 3 : 1.5) * j) / I1, wb = ((forceB > 80 ? 3 : 1.5) * j) / I2;
  const d = Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]) || 1;
  for (let k = 0; k < 3; k++) {
    a.vel[k] += n[k] * dvA;
    a.omega[k] = clampW(a.omega[k] + k1[k] * wa);
    if (!b.dynamic) continue;
    b.vel[k] -= n[k] * dvB;
    b.omega[k] = clampW(b.omega[k] - k2[k] * wb);
  }
  return { nx: (b.pos[0] - a.pos[0]) / d, nz: (b.pos[2] - a.pos[2]) / d, closing, forceA, forceB, dvA, dvB };
}

/**
 * Удар a об b (`0x4980d0`): розведення, імпульс, `after` (пошкодження, стіни) — до 5 разів, поки торкаються.
 * Повертає найсильніший з імпульсів; null — не торкаються або лише розведено.
 */
export function collideCars(a: HitBody, b: HitBody, after?: (h: CarHitResult) => void): CarHitResult | null {
  let best: CarHitResult | null = null;
  for (let i = 0; i < 5; i++) {
    const c = separate(a, b);
    if (!c) break;
    const h = impulse(a, b, c);
    if (!h) break;
    if (!best || h.closing > best.closing) best = h;
    after?.(h);
  }
  return best;
}

/** Порожнє тіло для hitBody. */
export function newHitBody(): HitBody {
  return { pos: [0, 0, 0], vel: [0, 0, 0], left: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1], omega: [0, 0, 0], half: [0, 0, 0], mass: 0, dynamic: true };
}

/** Стан машини → тіло удару. Швидкість — та сама, решту повертає `storeBody`. */
export function hitBody(c: Car, h: HitBody): HitBody {
  c.axes(h.left, h.up, h.fwd);
  const [w, hh, l] = c.p.geo.size, off = hh / 2 - c.p.geo.wheelRadius;
  for (let k = 0; k < 3; k++) h.pos[k] = c.pos[k] + h.up[k] * off;
  h.vel = c.vel;
  c.getOmega(h.omega);
  h.half = [w / 2, hh / 2, l / 2];
  h.mass = c.p.mass;
  h.dynamic = true;
  return h;
}

const was = [0, 0, 0];

/** Тіло удару → машина: положення й кутова швидкість (без змін — машину не чіпає). */
export function storeBody(c: Car, h: HitBody): void {
  const off = c.p.geo.size[1] / 2 - c.p.geo.wheelRadius;
  let same = true;
  for (let k = 0; k < 3; k++) {
    const p = h.pos[k] - h.up[k] * off;
    if (Math.abs(p - c.pos[k]) > 1e-9) (c.pos[k] = p), (same = false);
  }
  c.getOmega(was);
  if (same && was.every((w, k) => w === h.omega[k])) return;
  c.addOmega([h.omega[0] - was[0], h.omega[1] - was[1], h.omega[2] - was[2]]);
}

/** Наслідки імпульсу для машини: стан, пошкодження, поштовх кузова (`0x494500`, режим 2). `first` — машина a. */
export function applyHit(c: Car, h: HitBody, r: CarHitResult, first: boolean): void {
  storeBody(c, h);
  const s = first ? -1 : 1, force = first ? r.forceA : r.forceB;
  c.impact = Math.max(c.impact, first ? r.dvA : r.dvB);
  if (force > 10) {
    c.damage?.hit(s * r.nx, s * r.nz, c.yaw, force);
    c.kick(Damage.zoneOf(s * r.nx, s * r.nz, c.yaw), force, true);
  }
  hitBody(c, h);
}

const A = newHitBody(), B = newHitBody();

/**
 * Пара машин гонки після кроку. В оригіналі зіткнення — між силами й рухом (див. `Car.integrate`), тож машини
 * вертаються на крок назад, удар рахується там із новими швидкостями, і крок руху проходиться ще раз.
 */
export function collideCarPair(a: Car, b: Car, ground: Ground, walls: Walls | null): CarHitResult | null {
  a.advance(-STEP);
  b.advance(-STEP);
  let h: CarHitResult | null = null;
  if (contact(hitBody(a, A), hitBody(b, B))) {
    h = collideCars(A, B, (r) => {
      applyHit(a, A, r, true);
      applyHit(b, B, r, false);
      if (walls) {
        a.collideWalls(ground, walls);
        b.collideWalls(ground, walls);
        hitBody(a, A);
        hitBody(b, B);
      }
    });
    // Розведення без імпульсу теж зсуває машини.
    storeBody(a, A);
    storeBody(b, B);
  }
  a.advance(STEP);
  b.advance(STEP);
  return h;
}
