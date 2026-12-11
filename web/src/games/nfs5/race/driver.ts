/**
 * Водій за зрізами дороги (суперники й автопілот для перевірок). Власна реалізація (ГІПОТЕЗА щодо оригіналу: AI NFS5
 * їде зрізами `Si` з ширинами смуг; характер — `Simulation/AI/*.csv`, ще не розібрано): точка попереду на зрізах
 * на відстані від швидкості, зсув у смузі, швидкість на повороті з кривини (бічне прискорення ≤ latAcc).
 *
 * Зрізи — у координатах сцени (z дзеркально), напрямок — за порядком зрізів (reverse — назад).
 */
import type { Car, CarControls } from '../physics/car';

export interface PathPoint {
  x: number;
  y: number;
  z: number;
  /** Одиничний вектор убік (праворуч по ходу) у площині XZ. */
  sx: number;
  sz: number;
  /** Ширина дороги в бік від осі, м (половина проїжджої частини). */
  half: number;
}

/** Шлях — послідовність точок (основний шлях траси), з урахуванням напрямку. */
export class Path {
  readonly pts: PathPoint[];
  /** Відстань від початку до кожної точки, м. */
  readonly dist: Float64Array;
  readonly loop: boolean;
  constructor(pts: PathPoint[], loop: boolean) {
    this.pts = pts;
    this.loop = loop;
    this.dist = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      this.dist[i] = this.dist[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    }
  }

  get length(): number {
    const n = this.pts.length;
    if (!this.loop) return this.dist[n - 1];
    const a = this.pts[n - 1], b = this.pts[0];
    return this.dist[n - 1] + Math.hypot(b.x - a.x, b.z - a.z);
  }

  /** Найближча точка до (x, y, z); hint — пошук біля попередньої (±window). */
  nearest(x: number, y: number, z: number, hint = -1, window = 40): number {
    const n = this.pts.length;
    let best = 0;
    let bd = Infinity;
    const test = (i: number) => {
      const p = this.pts[i];
      const d = (p.x - x) ** 2 + (p.z - z) ** 2 + (p.y - y) ** 2 * 4;
      if (d < bd) {
        bd = d;
        best = i;
      }
    };
    if (hint >= 0) for (let k = -window; k <= window; k++) test(this.loop ? (hint + k + n) % n : Math.max(0, Math.min(n - 1, hint + k)));
    else for (let i = 0; i < n; i++) test(i);
    return best;
  }

  /** Індекс через k точок уперед (з обгортанням на колі). */
  ahead(i: number, k: number): number {
    const n = this.pts.length;
    return this.loop ? (((i + k) % n) + n) % n : Math.max(0, Math.min(n - 1, i + k));
  }

  /** Проєкція точки на шлях біля індексу i: відстань від початку, м, і зсув убік, м. */
  project(i: number, x: number, z: number): { s: number; lat: number } {
    const p = this.pts[i];
    const q = this.pts[this.ahead(i, 1)];
    const dx = q.x - p.x, dz = q.z - p.z;
    const l = Math.hypot(dx, dz) || 1;
    const t = ((x - p.x) * dx + (z - p.z) * dz) / l;
    return { s: this.dist[i] + t, lat: (x - p.x) * p.sx + (z - p.z) * p.sz };
  }
}

export interface DriverStyle {
  /** Зсув у смузі, частка половини дороги (−1…1, + праворуч). */
  lane: number;
  /** Найбільше бічне прискорення в поворотах, м/с² (сміливість). */
  latAcc: number;
  /** Множник найбільшої швидкості (0…1). */
  pace: number;
  /** Найбільша швидкість на прямій, м/с (суперники — перше число таблиці `.ais`); типово 90. */
  vmax?: number;
  /**
   * Особистість суперника (`nfs5.per`, formats/per.ts): множник швидкості розігрується на кожній зміні типу ділянки
   * (`0x40b650`). `norm` — ділене (середнє DEFAULT групи), щоб загальний темп лишався за `pace`.
   */
  personality?: { skill: readonly number[]; range: readonly number[]; norm: number; random?: () => number };
}

/**
 * Тип ділянки за кривиною попереду: 0 — крута («повільна»), 1 — середня, 2 — пряма («швидка»). Оригінал рахує його
 * за індексом кривизни таблиці `.ais` (k > 20 / 10…20 / ≤ 10); тут — ГІПОТЕЗА: швидкість повороту відносно найбільшої
 * < 0,45 / < 0,8 / решта.
 */
export function sectionKind(cornerSpeed: number, vmax: number): 0 | 1 | 2 {
  const r = cornerSpeed / Math.max(1, vmax);
  return r < 0.45 ? 0 : r < 0.8 ? 1 : 2;
}

export class SliceDriver {
  /** Поточний індекс точки шляху. */
  at = -1;
  /** Бажана швидкість, м/с (для налагодження). */
  target = 0;
  /** Зовнішнє обмеження швидкості, м/с (об'їзд перешкоди автопілотом). */
  speedCap = Infinity;
  /** Множник швидкості особистості (`car+0xea0`; на старті 1) і поточний тип ділянки (−1 — ще не було). */
  skillFactor = 1;
  kind = -1;
  /** Множник «гумової стрічки» від гонки (race/race.ts `rubber`). */
  rubber = 1;
  constructor(public path: Path, readonly style: DriverStyle) {}

  /** Змінити шлях (маршрут з іншими гілками розвилок, `race/junctions.ts`); точку шукати заново. */
  setPath(path: Path): void {
    this.path = path;
    this.at = -1;
  }

  /** Керування для машини car. */
  drive(car: Car, out: CarControls): void {
    const path = this.path;
    const [x, y, z] = car.pos;
    this.at = path.nearest(x, y, z, this.at);
    const v = Math.max(0, car.forwardSpeed);
    // Точка прицілу: ≈ 8 м + 0,6 с руху вперед.
    const step = 6;
    const look = Math.round((8 + v * 0.6) / step);
    const pi = path.ahead(this.at, Math.max(2, look));
    const p = path.pts[pi];
    const off = this.style.lane * p.half * 0.6;
    const tx = p.x + p.sx * off, tz = p.z + p.sz * off;
    // Кут до цілі в системі машини: уперед +z, ліво +x.
    const q = car.q;
    const fx = 2 * (q[0] * q[2] + q[3] * q[1]);
    const fz = 1 - 2 * (q[0] * q[0] + q[1] * q[1]);
    const dx = tx - x, dz = tz - z;
    // Кут між «уперед» і напрямком на ціль: від'ємний — ціль ліворуч (кермо −1 — ліво).
    const ang = Math.atan2(fx * dz - fz * dx, fx * dx + fz * dz);
    out.steer = Math.max(-1, Math.min(1, (ang * 1.8) / car.steerMax));
    // Швидкість: найменша з дозволених на відрізку попереду (кривина з напрямків).
    const vtop = (this.style.vmax ?? 90) * this.style.pace;
    let vmax = vtop;
    let near = Infinity;
    const span = Math.round((20 + v * 3) / step);
    for (let k = 1; k <= span; k += 2) {
      const a = path.pts[path.ahead(this.at, k)];
      const b = path.pts[path.ahead(this.at, k + 3)];
      const c = path.pts[path.ahead(this.at, k + 6)];
      const h1 = Math.atan2(b.x - a.x, b.z - a.z);
      const h2 = Math.atan2(c.x - b.x, c.z - b.z);
      let dh = Math.abs(h2 - h1);
      if (dh > Math.PI) dh = 2 * Math.PI - dh;
      const len = Math.hypot(c.x - a.x, c.z - a.z) / 2 || 1;
      const curv = dh / len;
      const vc = curv > 1e-4 ? Math.sqrt(this.style.latAcc / curv) : vtop;
      if (k <= 3) near = Math.min(near, vc);
      // Відстань до точки — можна ще загальмувати (≈ 7 м/с²).
      const distK = k * step;
      const allowed = Math.sqrt(vc * vc + 2 * 7 * distK);
      vmax = Math.min(vmax, allowed);
    }
    const per = this.style.personality;
    if (per) {
      const kind = sectionKind(Math.min(near, vtop), vtop);
      if (kind !== this.kind) {
        // Як `0x40b650`: на зміні типу — r ≤ SKILL типу → типовий DEFAULT ± RANGE, інакше SKILL типу ± RANGE.
        const rnd = per.random ?? Math.random;
        const i = kind === 0 ? 0 : kind === 1 ? 1 : 2;
        const [c, w] = rnd() <= per.skill[i] ? [per.skill[3], per.range[3]] : [per.skill[i], per.range[i]];
        if (this.kind >= 0) this.skillFactor = (c + (rnd() * 2 - 1) * w) / per.norm;
        this.kind = kind;
      }
      vmax *= this.skillFactor;
    }
    vmax *= this.rubber;
    vmax = Math.min(vmax, this.speedCap);
    this.target = vmax;
    const err = vmax - v;
    out.throttle = err > 0 ? Math.min(1, err / 4 + 0.3) : 0;
    out.brake = err < -2 ? Math.min(1, -err / 8) : 0;
    out.handbrake = false;
  }
}
