/**
 * Збивані предмети траси («смекабли»: знаки, конуси, столи, бочки, ящики, припарковані машини) — за оригіналом
 * (`Porsche.exe`, re/notes/nfs5/drive.md «Збивані предмети (раунд 32)»). Гра робить із кожного інстансу статті, чий тег
 * у `Track/animdefs.txt` має `collideType=kSmackable` (formats/animdefs.ts), «машину» з прапорцем `0x80` (`0x4a17f0`,
 * не більше 125 на трасу): тверде тіло з повним 3D-обертанням, маса з `animdefs` (×1/128, як `.sim`), момент інерції
 * 6·m, піврозміри — половина коробки точок (`0x4a1280`).
 *
 * Тік оригіналу 1/64 с (порт рахує два на крок 1/32):
 * - **сон** (`0x4a1030`): на старті спить і стоїть, де поставили дані; прокидається, коли машина гонки ближче 10 м за
 *   мірою max(|dx|, |dz|) + 0,25·min (`0x4a0f80`); засинає, коли |v|₁ < 0,1, |ω|₁ < 0,05 об/с, низ на землі й поруч
 *   нікого. Незачеплений (ще не вдарений) у порту не рухається взагалі (ГІПОТЕЗА: дані ставлять предмети на землю, а
 *   ноги знаків заглиблені — оригінал їх не виштовхує, поки не вдарено);
 * - **рух** (`0x49b7a0`, `0x49b8e0`): p += v/64, обертання на ω (об/с);
 * - **земля** (`0x4998c0` → `0x49a900` → `0x496610`/`0x495f30`): одна площина під центром; гравітація 0,30625 м/с за
 *   тік (≈ 19,6 м/с²), поки середнє трьох найнижчих точок вище 0,005; точки глибше 0,01 — один усереднений контакт:
 *   нормальний імпульс із відскоком 0,4 (ГІПОТЕЗА: множник 0,7 від j0 = −vₙ/(I⁻¹|r×n|² + m⁻¹/4) — так 0,4 стає
 *   коефіцієнтом відновлення), тертя μ = 0,5 (таблиця поверхонь `0x5d0b94` — 0,1…0,6; ГІПОТЕЗА: поверхня не
 *   розрізняється), виштовхування на глибину; спокій — ω ×0,75, v ×0,95;
 * - **згасання**: на землі v ×0,925, ωx/ωz ×0,995, ωy ×0,98; у повітрі — лише компоненти |ω| > 4 об/с ×0,995;
 * - **межа ω** (`0x4964d0`): 6,75 об/с для легших за 96 кг, інакше 0,75.
 *
 * Удар машини (`0x498ff0` → `0x4980d0` → `0x496860`): імпульс j = −vₙ/(m₁⁻¹ + m₂⁻¹ + I₂⁻¹|r₂×n|²) порівну обом тілам
 * (машина гравця втрачає частку m₂/(m₁+m₂) швидкості зближення), ×1,25 при силі ≥ 80. Сила на машину — 9 для
 * предметів до 83 кг (пошкоджень немає: вони — понад 10), інакше min(|vₙ|·m₂/m₁·(m₁+m₂)/m₁, k·|Δv|), k = 4 (4 − m₂ для
 * легших за 384 кг). ГІПОТЕЗА: коробки — спрощено (кути предмета в коробці машини й кути машини в коробці предмета,
 * не повний SAT `0x497b10`); обертання машини від удару не рахуємо; предмети не б'ються один об одного й об стіни
 * `.edg` (оригінал — після першого удару).
 *
 * Скидання: предмети вертаються на місце лише на старті й рестарті гонки (`0x4110a0`) — між колами лежать, де впали.
 */
import * as THREE from 'three';
import type { Ground, GroundHit } from './ground';

const TICK = 1 / 64;
const GRAVITY_TICK = 0.30625;
const WAKE = 10;
const MU = 0.5;
const BOUNCE = 0.7;
// ГІПОТЕЗА: ω += (r×J)·I⁻¹ (як у знаменнику j0); оригінал множить на 2 від неподіленого J.
const TAU = 2 * Math.PI;
/** Кліренс коробки кузова для ударів, м (ГІПОТЕЗА: коробка оригіналу — з точок кузова; лежачий знак — під днищем). */
export const SMACK_CLEARANCE = 0.15;

/** Тіло, що б'є предмети (машина гонки чи трафіку): позиція — середина між колесами, кузов — коробка size. */
export interface SmackHitter {
  pos: ArrayLike<number> & { [i: number]: number };
  vel: ArrayLike<number> & { [i: number]: number };
  yaw: number;
  /** Піврозміри кузова: ширина, висота, довжина; низ — pos.y − bottom. */
  half: [number, number, number];
  bottom: number;
  /** Маса, кг. */
  mass: number;
  /** false — кінематичне (трафік): віддачі не отримує. */
  dynamic: boolean;
}

export interface SmackHit {
  /** Предмет (номер у `SmackWorld.items`). */
  item: number;
  /** Чи це машина гравця (`hitters[0]`). */
  player: boolean;
  /** Номер машини в `hitters`. */
  hitter: number;
  /** Сила удару на машину (`car+0x430`): ≤ 10 — без пошкоджень. */
  force: number;
  /** Нормаль від предмета до машини (XZ). */
  nx: number;
  nz: number;
}

export interface SmackItem {
  tag: string;
  /** Клас звуку (formats/animdefs.ts AUDIO_TYPES). */
  audio: number;
  /** Маса, кг. */
  mass: number;
  /** Центр коробки й орієнтація (світ порту). */
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  readonly pos0: THREE.Vector3;
  readonly quat0: THREE.Quaternion;
  vel: THREE.Vector3;
  /** Кутова швидкість, рад/с (світ). */
  omega: THREE.Vector3;
  half: THREE.Vector3;
  /** Заглиблення найнижчої точки на старті, м (ноги знаків у землі): площину для предмета опускаємо на нього. */
  sink: number;
  sleeping: boolean;
  /** Зачеплений: уже вдарений (оригінал `+0x7c`). */
  hooked: boolean;
}

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const rr = new THREE.Vector3();
const nn = new THREE.Vector3();
const dq = new THREE.Quaternion();
const hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };

interface Plane {
  x0: number;
  z0: number;
  y: number;
  nx: number;
  ny: number;
  nz: number;
}

export class SmackWorld {
  readonly items: SmackItem[] = [];

  constructor(private readonly ground: Ground) {}

  add(tag: string, audio: number, mass: number, pos: THREE.Vector3, quat: THREE.Quaternion, half: THREE.Vector3): SmackItem {
    const it: SmackItem = {
      tag, audio, mass, pos: pos.clone(), quat: quat.clone(), pos0: pos.clone(), quat0: quat.clone(),
      vel: new THREE.Vector3(), omega: new THREE.Vector3(), half: half.clone(), sink: 0, sleeping: true, hooked: false,
    };
    const plane = this.plane(it);
    if (plane) {
      let low = Infinity;
      for (let i = 0; i < 8; i++) low = Math.min(low, this.heightAbove(this.corner(it, i, v1), plane));
      it.sink = Math.max(0, -low);
    }
    this.items.push(it);
    return it;
  }

  /** Усі предмети — на місце, сплять (рестарт). */
  reset(): void {
    for (const it of this.items) {
      it.pos.copy(it.pos0);
      it.quat.copy(it.quat0);
      it.vel.set(0, 0, 0);
      it.omega.set(0, 0, 0);
      it.sleeping = true;
      it.hooked = false;
    }
  }

  /** Крок порту (dt = 1/32): удари машин і два тіки оригіналу. hitters[0] — гравець. */
  step(dt: number, hitters: SmackHitter[]): SmackHit[] {
    const out: SmackHit[] = [];
    const ticks = Math.max(1, Math.round(dt / TICK));
    for (let k = 0; k < ticks; k++) {
      this.items.forEach((it, i) => {
        const near = hitters.some((h) => wakeDist(h.pos[0] - it.pos.x, h.pos[2] - it.pos.z) < WAKE + Math.max(h.half[2], 0));
        if (near) {
          hitters.forEach((h, hi) => {
            const r = this.collide(it, h);
            if (r) out.push({ item: i, player: hi === 0, hitter: hi, ...r });
          });
        }
        if (!it.hooked) return;
        if (it.sleeping) {
          if (!near) {
            it.vel.set(0, 0, 0);
            it.omega.set(0, 0, 0);
            return;
          }
          it.sleeping = false;
        }
        this.tick(it, near);
      });
    }
    return out;
  }

  private tick(it: SmackItem, near: boolean): void {
    const plane = this.plane(it);
    // Рух.
    it.pos.addScaledVector(it.vel, TICK);
    const w = it.omega.length();
    if (w > 1e-6) {
      dq.setFromAxisAngle(v1.copy(it.omega).divideScalar(w), w * TICK);
      it.quat.premultiply(dq).normalize();
    }
    if (!plane) {
      it.vel.y -= GRAVITY_TICK;
      return;
    }
    // Висоти точок над площиною: найнижча й середнє трьох найнижчих.
    const hs: number[] = [];
    for (let i = 0; i < 8; i++) hs.push(this.heightAbove(this.corner(it, i, v1), plane));
    const sorted = [...hs].sort((a, b) => a - b);
    const low3 = (sorted[0] + sorted[1] + sorted[2]) / 3;
    if (low3 > 0.005) it.vel.y -= GRAVITY_TICK;
    // Контакт: точки глибше 0,01 — усереднена точка й глибина.
    nn.set(plane.nx, plane.ny, plane.nz);
    rr.set(0, 0, 0);
    let n = 0;
    let depth = 0;
    for (let i = 0; i < 8; i++) {
      if (hs[i] >= -0.01) continue;
      rr.add(this.corner(it, i, v1).sub(it.pos));
      depth += -hs[i];
      n++;
    }
    const inv = 128 / it.mass;
    const invI = inv / 6;
    if (n) {
      rr.divideScalar(n);
      depth /= n;
      // Швидкість точки: v + ω×r.
      const vp = v2.copy(it.omega).cross(rr).add(it.vel);
      const vn = vp.dot(nn);
      if (vn < 0) {
        const rn = v3.copy(rr).cross(nn);
        const j0 = -vn / (invI * rn.lengthSq() + inv / 4);
        // Прикладений імпульс оригіналу — половина (0,5·J/m): 0,35·j0 дає точці в центрі відскок рівно 0,4.
        const jn = (BOUNCE * j0) / 2;
        // Тертя: проти ковзання, не більше μ·jn і не більше зупинки.
        const vt = vp.addScaledVector(nn, -vn);
        const st = vt.length();
        const J = v1.copy(nn).multiplyScalar(jn);
        if (st > 1e-6) {
          const jt = Math.min(MU * jn, st / inv);
          J.addScaledVector(vt, -jt / st);
        }
        it.vel.addScaledVector(J, inv);
        it.omega.add(v3.copy(rr).cross(J).multiplyScalar(invI));
        if (low3 < 0.005 && Math.abs(it.omega.x) < TAU && Math.abs(it.omega.y) < TAU && Math.abs(it.omega.z) < TAU) {
          it.omega.multiplyScalar(0.75);
          it.vel.multiplyScalar(0.95);
        }
      }
      it.pos.addScaledVector(nn, depth);
    }
    // Згасання.
    if (sorted[0] < 0.005) {
      it.vel.multiplyScalar(0.925);
      it.omega.x *= 0.995;
      it.omega.y *= 0.98;
      it.omega.z *= 0.995;
    } else {
      for (const k of ['x', 'y', 'z'] as const) if (Math.abs(it.omega[k]) > 4 * TAU) it.omega[k] *= 0.995;
    }
    const lim = (it.mass < 96 ? 6.75 : 0.75) * TAU;
    for (const k of ['x', 'y', 'z'] as const) it.omega[k] = Math.max(-lim, Math.min(lim, it.omega[k]));
    // Сон.
    const vs = Math.abs(it.vel.x) + Math.abs(it.vel.y) + Math.abs(it.vel.z);
    const ws = (Math.abs(it.omega.x) + Math.abs(it.omega.y) + Math.abs(it.omega.z)) / TAU;
    if (!near && vs < 0.1 && ws < 0.05 && low3 < 0.01) {
      it.sleeping = true;
      it.vel.set(0, 0, 0);
      it.omega.set(0, 0, 0);
    }
  }

  /**
   * Удар машини h об предмет: розділювальні осі — грані обох коробок (3D; кузов — без тангажу й крену; ГІПОТЕЗА:
   * осі-добутки ребер `0x497b10` не перебираємо), нормаль — вісь найменшого проникнення (може бути й вертикальна: знак,
   * що падає на машину, злітає через дах). Точка удару — найглибша опорна точка предмета, висота — у межах кузова.
   */
  private collide(it: SmackItem, h: SmackHitter): Omit<SmackHit, 'item' | 'player' | 'hitter'> | null {
    const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
    const lx = fz, lz = -fx; // уліво (+x локально)
    const [W, H, L] = h.half;
    const yb = h.pos[1] - h.bottom;
    const yt = yb + 2 * H;
    const R = Math.hypot(W, L) + it.half.length();
    if (Math.abs(it.pos.x - h.pos[0]) > R || Math.abs(it.pos.z - h.pos[2]) > R) return null;
    const cy = yb + H;
    const dx = it.pos.x - h.pos[0], dy = it.pos.y - cy, dz = it.pos.z - h.pos[2];
    const e = [0, 1, 2].map((k) => new THREE.Vector3(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0).applyQuaternion(it.quat));
    const hk = [it.half.x, it.half.y, it.half.z];
    const axes: THREE.Vector3[] = [new THREE.Vector3(fx, 0, fz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(lx, 0, lz), ...e];
    let best = Infinity, bx = 0, by = 0, bz = 0;
    for (const a of axes) {
      const rc = L * Math.abs(fx * a.x + fz * a.z) + H * Math.abs(a.y) + W * Math.abs(lx * a.x + lz * a.z);
      const ro = hk[0] * Math.abs(e[0].dot(a)) + hk[1] * Math.abs(e[1].dot(a)) + hk[2] * Math.abs(e[2].dot(a));
      const d = dx * a.x + dy * a.y + dz * a.z;
      const o = rc + ro - Math.abs(d);
      if (o <= 0) return null;
      if (o < best) {
        best = o;
        const sgn = d >= 0 ? 1 : -1;
        bx = a.x * sgn, by = a.y * sgn, bz = a.z * sgn;
      }
    }
    // Опорна точка предмета в бік машини; висота — у межах перекриття з кузовом.
    const p = v1.copy(it.pos);
    for (let k = 0; k < 3; k++) {
      const s = e[k].x * bx + e[k].y * by + e[k].z * bz;
      if (Math.abs(s) > 1e-3) p.addScaledVector(e[k], -Math.sign(s) * hk[k]);
    }
    let ylo = Infinity, yhi = -Infinity;
    for (let i = 0; i < 8; i++) {
      const y = this.corner(it, i, v2).y;
      ylo = Math.min(ylo, y);
      yhi = Math.max(yhi, y);
    }
    const px = p.x, pz = p.z;
    const py = Math.max(Math.max(yb, ylo), Math.min(Math.min(yt, yhi), p.y));
    if (best <= 0) return null;
    // Швидкість зближення в точці (обертання машини не враховуємо).
    rr.set(px, py, pz).sub(it.pos);
    nn.set(bx, by, bz);
    const vp = v2.copy(it.omega).cross(rr).add(it.vel);
    const vn = vp.dot(nn) - (h.vel[0] * bx + h.vel[1] * by + h.vel[2] * bz);
    const m1 = h.mass / 128, m2 = it.mass / 128;
    // Розведення за часткою мас (кінематична машина — усе на предмет).
    const share = h.dynamic ? m1 / (m1 + m2) : 1;
    it.pos.x += bx * best * share;
    it.pos.y += by * best * share;
    it.pos.z += bz * best * share;
    if (h.dynamic) {
      h.pos[0] -= bx * best * (1 - share);
      h.pos[2] -= bz * best * (1 - share);
    }
    if (vn >= 0) return null;
    const rn = v3.copy(rr).cross(nn);
    const invI2 = 1 / (6 * m2);
    let j = -vn / (1 / m1 + 1 / m2 + invI2 * rn.lengthSq());
    const dvCar = j / m1;
    const kLight = m2 < 3 ? 4 - m2 : 4;
    const force = m2 <= 0.65 ? 9 : Math.min(Math.abs(vn) * (m2 / m1) * ((m1 + m2) / m1), kLight * Math.abs(dvCar));
    if (force >= 80) j *= 1.25;
    it.vel.addScaledVector(nn, j / m2);
    // Обертання (`0x496860`): ω += (r×J)·s/I від неподіленого J (= 2j), s = 1,5/m для легших за 96 кг, інакше 3 при
    // силі > 80 чи 1,5 — легкі предмети перекидаються й злітають через капот.
    const s = m2 < 0.75 ? 1.5 / m2 : force > 80 ? 3 : 1.5;
    it.omega.add(rn.multiplyScalar(2 * j * invI2 * s));
    if (h.dynamic) {
      // Вертикальну складову машині не передаємо (вертикаль машини — кінематична).
      h.vel[0] -= (bx * j) / m1;
      h.vel[2] -= (bz * j) / m1;
    }
    const first = !it.hooked;
    it.hooked = true;
    it.sleeping = false;
    const hl = Math.hypot(bx, bz) || 1;
    return first || -vn > 0.5 ? { force, nx: -bx / hl, nz: -bz / hl } : null;
  }

  /** Площина під центром предмета (`0x4998c0`), опущена на заглиблення ніг. */
  private plane(it: SmackItem): Plane | null {
    const g = this.ground.height(it.pos.x, it.pos.z, it.pos.y + 2, hit);
    if (!g || g.ny < 0.1) return null;
    return { x0: it.pos.x, z0: it.pos.z, y: g.y - it.sink, nx: g.nx, ny: g.ny, nz: g.nz };
  }

  /** Висота точки над площиною. */
  private heightAbove(p: THREE.Vector3, pl: Plane): number {
    return p.y - (pl.y - ((p.x - pl.x0) * pl.nx + (p.z - pl.z0) * pl.nz) / pl.ny);
  }

  /** Кут i (0…7) коробки предмета у світі. */
  private corner(it: SmackItem, i: number, out: THREE.Vector3): THREE.Vector3 {
    return out
      .set(i & 1 ? it.half.x : -it.half.x, i & 2 ? it.half.y : -it.half.y, i & 4 ? it.half.z : -it.half.z)
      .applyQuaternion(it.quat)
      .add(it.pos);
  }
}

/**
 * Коробка предмета зі статті: центр коробки вершин (світ порту, z дзеркально), орієнтація статті `tr` у системі порту
 * (F·R·F, без масштабу) і піврозміри з масштабом осей (`0x4a1280`: половина коробки точок; ГІПОТЕЗА: точки колізії
 * `0x476b30`/`0x476ed0` — не розібрані, беремо коробку сітки LOD 0).
 */
export function smackBody(meshes: { positions: Float32Array }[], tr: ArrayLike<number>): { center: THREE.Vector3; quat: THREE.Quaternion; half: THREE.Vector3 } | null {
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate();
  const v = new THREE.Vector3();
  for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) (v.fromArray(m.positions, i), lo.min(v), hi.max(v));
  if (!Number.isFinite(lo.x)) return null;
  const M = new THREE.Matrix4().fromArray(Array.from(tr));
  const F = new THREE.Matrix4().makeScale(1, 1, -1);
  const W = F.clone().multiply(M).multiply(F);
  const scale = new THREE.Vector3(
    new THREE.Vector3().setFromMatrixColumn(W, 0).length(),
    new THREE.Vector3().setFromMatrixColumn(W, 1).length(),
    new THREE.Vector3().setFromMatrixColumn(W, 2).length(),
  );
  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(W));
  const half = hi.clone().sub(lo).multiplyScalar(0.5).multiply(scale).max(new THREE.Vector3(0.05, 0.05, 0.05));
  const center = lo.clone().add(hi).multiplyScalar(0.5).applyMatrix4(M);
  center.z = -center.z;
  return { center, quat, half };
}

/** Міра близькості оригіналу (`0x4a0f80`): max(|dx|, |dz|) + 0,25·min. */
export function wakeDist(dx: number, dz: number): number {
  const a = Math.abs(dx), b = Math.abs(dz);
  return Math.max(a, b) + 0.25 * Math.min(a, b);
}
