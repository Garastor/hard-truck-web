/**
 * Трафік NFS5 (етап 5): машини `eden1…5` / `eas1…11` (записи «Eden… Traffic», «EAS…» бази nfs5.car — без `.sim`)
 * їдуть уздовж маршруту траси своєю смугою в обох напрямках. Власна реалізація (ГІПОТЕЗИ):
 * - рух кінематичний (без фізики шин): відстань уздовж шляху, швидкість 11…19 м/с, смуга — ±0,45 половини дороги
 *   праворуч від свого напрямку; висота — з поверхні траси;
 * - гальмують, коли попереду в їхній смузі машина (гравець, суперник, інший трафік) ближче 18 м;
 * - тримаються в межах ±RANGE м від гравця: що відстали — переставляються наперед, у зону, яку камера ще не бачить;
 * - зіткнення з машинами гонки — коло-коло, трафік важчий (маса 2:1), після удару стоїть 2 с.
 * В оригіналі трафік — окремий шар з `.dtx`/`.jnc` (не розібрано).
 */
import type { Car } from '../physics/car';
import type { Ground, GroundHit } from '../physics/ground';
import type { Path } from './driver';

export interface TrafficCar {
  /** Відстань уздовж шляху, м. */
  s: number;
  /** +1 — у напрямку гонки, −1 — назустріч. */
  dir: 1 | -1;
  speed: number;
  cruise: number;
  /** Поточна позиція й курс (рад; 0 — уздовж +z). */
  x: number;
  y: number;
  z: number;
  yaw: number;
  prev: { x: number; y: number; z: number; yaw: number };
  /** Пів довжини й пів ширини кузова, м. */
  halfLen: number;
  halfWid: number;
  /** Скільки ще стояти після удару, с. */
  stunned: number;
  /** Модель (індекс у списку моделей drive.ts). */
  model: number;
}

export const TRAFFIC_RANGE = 320;
/** Удар (для звуку/пошкоджень): машина гонки, швидкість удару вздовж нормалі, м/с, нормаль (від машини). */
export type TrafficImpact = (car: Car, speed: number, nx: number, nz: number) => void;

export class Traffic {
  readonly cars: TrafficCar[] = [];
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
  onImpact: TrafficImpact | null = null;

  constructor(
    private readonly path: Path,
    private readonly ground: Ground,
    count: number,
    sizes: { halfLen: number; halfWid: number }[],
    private readonly random: () => number = Math.random,
  ) {
    for (let i = 0; i < count; i++) {
      const model = i % sizes.length;
      const cruise = 11 + this.random() * 8;
      this.cars.push({
        s: 0, dir: i % 2 ? -1 : 1, speed: cruise, cruise, x: 0, y: 0, z: 0, yaw: 0,
        prev: { x: 0, y: 0, z: 0, yaw: 0 }, ...sizes[model], stunned: 0, model,
      });
    }
  }

  /** Розставити навколо точки шляху s0 (старт): рівномірно в ±RANGE, не ближче 60 м. */
  spread(s0: number): void {
    const n = this.cars.length;
    this.cars.forEach((c, i) => {
      const k = (i + 0.5) / n;
      let off = (k * 2 - 1) * TRAFFIC_RANGE;
      if (Math.abs(off) < 60) off = Math.sign(off || 1) * 60;
      c.s = this.wrap(s0 + off);
      this.place(c);
      c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
    });
  }

  private wrap(s: number): number {
    const L = this.path.length;
    if (this.path.loop) return ((s % L) + L) % L;
    return Math.max(0, Math.min(L, s));
  }

  /** Точка шляху на відстані s: позиція, напрям, бік, половина дороги. */
  private at(s: number) {
    const { pts, dist } = this.path;
    const n = pts.length;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (dist[m] <= s) lo = m;
      else hi = m;
    }
    const a = pts[lo];
    const b = s > dist[n - 1] && this.path.loop ? pts[0] : pts[Math.min(n - 1, lo + 1)];
    const seg = (s > dist[n - 1] ? this.path.length : dist[Math.min(n - 1, lo + 1)]) - dist[lo];
    const t = seg > 1e-6 ? Math.max(0, Math.min(1, (s - dist[lo]) / seg)) : 0;
    const dx = b.x - a.x, dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    return {
      x: a.x + dx * t, y: a.y + (b.y - a.y) * t, z: a.z + dz * t,
      fx: dx / l, fz: dz / l, sx: a.sx, sz: a.sz, half: a.half,
    };
  }

  private place(c: TrafficCar): void {
    const p = this.at(c.s);
    const lane = 0.45 * p.half * c.dir;
    c.x = p.x + p.sx * lane;
    c.z = p.z + p.sz * lane;
    const h = this.ground.height(c.x, c.z, p.y + 5, this.hit);
    c.y = h ? h.y : p.y;
    c.yaw = Math.atan2(p.fx * c.dir, p.fz * c.dir);
  }

  /** Крок dt: рух, гальмування перед перешкодами, перестановка, зіткнення з машинами гонки. */
  step(dt: number, player: Car, others: Car[]): void {
    const L = this.path.length;
    const ps = this.path.dist[this.path.nearest(player.pos[0], player.pos[1], player.pos[2])];
    const all = [player, ...others];
    for (const c of this.cars) {
      c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
      // Що попереду в смузі: машини гонки й трафік у межах 18 м по курсу, ±2,2 м убік.
      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
      let gap = Infinity;
      const look = (x: number, z: number) => {
        const dx = x - c.x, dz = z - c.z;
        const along = dx * fx + dz * fz;
        const side = Math.abs(dx * fz - dz * fx);
        if (along > 0 && along < 18 && side < 2.2) gap = Math.min(gap, along);
      };
      for (const a of all) look(a.pos[0], a.pos[2]);
      for (const o of this.cars) if (o !== c) look(o.x, o.z);
      const want = c.stunned > 0 ? 0 : gap < 18 ? c.cruise * Math.max(0, (gap - 7) / 11) : c.cruise;
      c.stunned = Math.max(0, c.stunned - dt);
      c.speed += Math.max(-8 * dt, Math.min(2.5 * dt, want - c.speed));
      c.s += c.dir * c.speed * dt;
      // Відстала далі RANGE — наперед гравця (у межах шляху; на колі — по колу).
      let rel = c.s - ps;
      if (this.path.loop) rel = ((rel + L * 1.5) % L) - L / 2;
      const outside = Math.abs(rel) > TRAFFIC_RANGE || (!this.path.loop && (c.s <= 0 || c.s >= L));
      if (outside) {
        c.s = this.wrap(ps + (rel < 0 ? 1 : -1) * (TRAFFIC_RANGE - 20) * (this.random() * 0.3 + 0.7));
        c.speed = c.cruise;
        this.place(c);
        c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
        continue;
      }
      this.place(c);
    }
    for (const a of all) for (const c of this.cars) this.collide(a, c);
  }

  /** Машина гонки об трафік: кола вздовж кузовів (по 3), трафік важчий удвічі. */
  private collide(a: Car, c: TrafficCar): void {
    const dx0 = c.x - a.pos[0], dz0 = c.z - a.pos[2];
    if (dx0 * dx0 + dz0 * dz0 > 100 || Math.abs(c.y - a.pos[1]) > 3) return;
    const ra = a.p.geo.size[0] / 2, ha = a.p.geo.size[2] / 2 - ra;
    const rc = c.halfWid, hc = Math.max(0, c.halfLen - rc);
    const fa = [Math.sin(a.yaw), Math.cos(a.yaw)], fc = [Math.sin(c.yaw), Math.cos(c.yaw)];
    // Швидкість трафіку — уздовж його курсу (курс уже враховує напрямок).
    const cvx = fc[0] * c.speed, cvz = fc[1] * c.speed;
    for (const oa of [ha, 0, -ha])
      for (const oc of [hc, 0, -hc]) {
        const ax = a.pos[0] + fa[0] * oa, az = a.pos[2] + fa[1] * oa;
        const bx = c.x + fc[0] * oc, bz = c.z + fc[1] * oc;
        let nx = bx - ax, nz = bz - az;
        const d = Math.hypot(nx, nz);
        const min = ra + rc;
        if (d >= min || d < 1e-4) continue;
        nx /= d;
        nz /= d;
        // Розштовхування: 2/3 — машина гонки, 1/3 — трафік (уздовж шляху не зсуваємо — лише стоїть).
        const pen = min - d;
        a.pos[0] -= nx * pen * (2 / 3);
        a.pos[2] -= nz * pen * (2 / 3);
        const vn = (cvx - a.vel[0]) * nx + (cvz - a.vel[2]) * nz;
        if (vn >= 0) continue;
        // Маси 1 : 2, відскок 0,3: імпульс на машину гонки (2/3)·1,3·vn.
        const j = (1.3 * vn * 2) / 3;
        a.vel[0] += nx * j;
        a.vel[2] += nz * j;
        a.impact = Math.max(a.impact, -vn);
        a.damage?.hit(-nx, -nz, a.yaw, -3 * vn);
        c.speed *= 0.3;
        c.stunned = 2;
        this.onImpact?.(a, -vn, nx, nz);
        return;
      }
  }
}
