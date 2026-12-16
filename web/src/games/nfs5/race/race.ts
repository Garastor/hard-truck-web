/**
 * Перегони (етап 3): решітка старту, відлік, суперники-водії, кола чи фініш, місця, зіткнення машин між собою.
 * Власна реалізація правил швидких перегонів NFS5 (ГІПОТЕЗИ, позначені нижче); рух кожної машини — physics/car.ts.
 *
 * Прогрес машини — відстань уздовж маршруту (race/route.ts → Path) плюс пройдені кола; місце — за прогресом,
 * фінішовані — за часом фінішу.
 */
import type { Ground, Walls } from '../physics/ground';
import { Car, STEP } from '../physics/car';
import { SliceDriver, type Path } from './driver';

/**
 * Старт заїзду, с від початку: тік 448 базового лічильника 64 Гц (`0x49b090`, `0x49dd20`, `0x40bfe0` — рух з тіку 449).
 * До того — стартовий проліт (≈4 с) і відлік 3-2-1 з 4-ї секунди (race/countdown.ts).
 */
export const COUNTDOWN = 448 / 64;

export interface Racer {
  car: Car;
  name: string;
  player: boolean;
  /** Водій (суперники; гравцю — лише на автопілоті чи після фінішу). */
  driver: SliceDriver;
  /** Індекс точки шляху, кола, прогрес, м. */
  at: number;
  lap: number;
  progress: number;
  /** Час фінішу, с від старту (null — ще їде). */
  finish: number | null;
  /** Час кола, с: найкраще й початок поточного. */
  best: number | null;
  lapStart: number;
  /** Найбільше повних кіл (для часу кола). */
  lapsDone: number;
  /** Машина іншого гравця мережевої гри (net/netRace.ts): без водія й кроку фізики — стан ставить мережа. */
  remote?: boolean;
  /** Без зіткнень з іншими машинами (мережа: «зіткнення — вимк.», гравець вийшов). */
  ghost?: boolean;
}

export interface RaceOptions {
  /** Кіл (для кільцевих трас); на трасах з точки в точку — 1. */
  laps: number;
  /** Індекс точки шляху на лінії старту (з точки в точку: перед ним — розгін для решітки). */
  start?: number;
  /** Складність 0…2 — для «гумової стрічки» лідерів (`RUBBER_LEAD`, `RUBBER_SCALE`). */
  difficulty?: number;
}

/**
 * «Гумова стрічка» (кінець `0x40b650`): суперник попереду гравця більше ніж на RUBBER_LEAD[складність] (ГІПОТЕЗА:
 * частка кола) за умови, що гравець їде (середня швидкість > RUBBER_PLAYER_SPEED — ГІПОТЕЗА: поріг 35 оригіналу в
 * невідомих одиницях), — ціль × RUBBER_SCALE[складність]. Лише гальмує лідерів, відсталих не підганяє.
 */
export const RUBBER_LEAD = [1.0, 0.07, 0.03];
export const RUBBER_SCALE = [1.0, 0.98, 0.95];
export const RUBBER_PLAYER_SPEED = 10;

export class Race {
  readonly racers: Racer[] = [];
  /** Час від початку відліку, с (гонка — після COUNTDOWN). */
  time = 0;
  readonly laps: number;
  readonly length: number;
  /** Відстань від початку шляху до лінії старту, м. */
  private readonly s0: number;

  /** Нове коло машини (суперникам — новий вибір гілок розвилок). */
  onLap?: (r: Racer) => void;

  constructor(readonly path: Path, private readonly opts: RaceOptions, private readonly random: () => number = Math.random) {
    this.laps = path.loop ? Math.max(1, opts.laps) : 1;
    this.s0 = path.loop ? 0 : path.dist[opts.start ?? 0];
    this.length = path.length - this.s0;
  }

  /** Множник цілі суперника r за «гумовою стрічкою» (1 — без змін). */
  rubber(r: Racer): number {
    const d = Math.max(0, Math.min(2, Math.round(this.opts.difficulty ?? 1)));
    const me = this.racers.find((x) => x.player);
    if (!me || me.finish !== null || this.raceTime <= 1) return 1;
    if (me.progress / this.raceTime <= RUBBER_PLAYER_SPEED) return 1;
    return r.progress - me.progress > RUBBER_LEAD[d] * this.length ? RUBBER_SCALE[d] : 1;
  }

  get started(): boolean {
    return this.time >= COUNTDOWN;
  }

  /** Час гонки, с (0 під час відліку). */
  get raceTime(): number {
    return Math.max(0, this.time - COUNTDOWN);
  }

  add(car: Car, name: string, player: boolean, driver: SliceDriver): Racer {
    const r: Racer = { car, name, player, driver, at: -1, lap: 0, progress: 0, finish: null, best: null, lapStart: 0, lapsDone: 0 };
    this.racers.push(r);
    this.track(r, true);
    return r;
  }

  /**
   * Решітка: по двоє в ряд, ряди через 8 м назад від точки старту (індекс шляху start), зсув ±2,2 м від осі
   * (ГІПОТЕЗА: розстановка оригіналу ще не розібрана). Повертає місця (x, y, z, напрямок) для n машин.
   */
  grid(start: number, n: number, back = 6): { x: number; y: number; z: number; dx: number; dz: number }[] {
    const out = [];
    const p = this.path;
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / 2);
      const side = i % 2 === 0 ? -1 : 1;
      // Точка шляху на відстані back + 8·ряд позаду старту; на початку маршруту (з точки в точку) — продовження назад.
      let left = back + row * 8;
      let k = start;
      // Відрізок, яким відступаємо назад: від попередньої точки до k (на повороті — уздовж дороги позаду k, а не
      // продовження відрізка вперед); на початку маршруту — продовження першого відрізка назад.
      let from = k;
      for (let guard = 0; left > 0 && guard < p.pts.length; guard++) {
        const prev = p.ahead(k, -1);
        if (prev === k) break;
        const a = p.pts[prev], b = p.pts[k];
        const seg = Math.hypot(b.x - a.x, b.z - a.z);
        from = prev;
        if (seg >= left) break;
        left -= seg;
        k = prev;
        from = k;
      }
      const a = p.pts[k], b = from !== k ? a : p.pts[p.ahead(k, 1)];
      let dx = from !== k ? a.x - p.pts[from].x : b.x - a.x, dz = from !== k ? a.z - p.pts[from].z : b.z - a.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const lat = side * Math.min(2.2, a.half * 0.45);
      out.push({ x: a.x - dx * left + a.sx * lat, y: a.y, z: a.z - dz * left + a.sz * lat, dx, dz });
    }
    return out;
  }

  /** Прогрес машини вздовж маршруту з колами. */
  private track(r: Racer, first = false): void {
    const c = r.car;
    const p = this.path;
    const prev = r.at;
    r.at = p.nearest(c.pos[0], c.pos[1], c.pos[2], first ? -1 : r.at, 30);
    if (first && p.loop) {
      // На решітці (позаду лінії старту) — ще «нульове» коло.
      const s = p.dist[r.at];
      if (s > p.length / 2) r.lap = -1;
    }
    if (p.loop && prev >= 0) {
      const n = p.pts.length;
      if (prev > n * 0.8 && r.at < n * 0.2) {
        r.lap++;
        this.onLap?.(r);
      }
      else if (prev < n * 0.2 && r.at > n * 0.8) r.lap--;
    }
    const { s } = p.project(r.at, c.pos[0], c.pos[2]);
    r.progress = r.lap * this.length + s - this.s0;
  }

  /** Крок гонки: керування суперників, фізика всіх, зіткнення, прогрес, фініш. `player` — керування гравця вже в car.controls. */
  step(ground: Ground, walls: Walls | null, autopilot: boolean): void {
    const wasGo = this.started;
    this.time += STEP;
    const go = this.started;
    // Старт: суперники вмикають першу передачу з від'єднаним двигуном на випадкові 4…11 тіків оригіналу (`0x40bfe0`;
    // тік 1/64 с — ГІПОТЕЗА, тут кроки 1/32 с — 2…6) — невелика випадкова затримка рушання.
    if (go && !wasGo) for (const r of this.racers) if (!r.player) r.car.launch((4 + Math.floor(this.random() * 8)) / 2);
    for (const r of this.racers) {
      const c = r.car;
      if (r.remote) continue;
      if (!r.player) r.driver.rubber = this.rubber(r);
      // Гравець після фінішу не кермує й водія не має: машина гальмує з застиглим кермом (`Car.finished`).
      if (!r.player || (autopilot && r.finish === null)) r.driver.drive(c, c.controls);
      if (!go && r.player && !autopilot) {
        // Відлік: гравець стоїть на нейтралі — газ крутить оберти, кермо повертає колеса (`Car.held`).
        c.held = true;
        c.step(ground, walls);
        continue;
      }
      c.held = false;
      if (!go) {
        // Відлік: суперники стоять на решітці (в оригіналі гальмо притиснуте; тут без кроку фізики — інакше автомат
        // вмикає задню від гальма на місці).
        c.prevPos.splice(0, 3, ...c.pos);
        c.prevQ = c.q;
        continue;
      }
      if (r.finish !== null && !r.player) {
        // Суперник після фінішу: кермо водія, газу немає — котиться по інерції на гальмах (ГІПОТЕЗА v/30).
        c.controls.throttle = 0;
        c.controls.brake = Math.min(1, c.forwardSpeed / 30);
        c.controls.handbrake = false;
      }
      c.step(ground, walls);
    }
    this.collide();
    for (const r of this.racers) {
      this.track(r);
      if (!go || r.finish !== null) continue;
      // Коло: номер зріс — час кола.
      const lapNo = Math.floor(r.progress / this.length);
      if (this.path.loop && lapNo > r.lapsDone && lapNo >= 1) {
        const t = this.raceTime - r.lapStart;
        r.best = r.best === null ? t : Math.min(r.best, t);
        r.lapStart = this.raceTime;
      }
      if (lapNo > r.lapsDone) r.lapsDone = lapNo;
      if (r.progress >= this.laps * this.length - (this.path.loop ? 0 : 5)) {
        r.finish = this.raceTime;
        if (r.player) r.car.finished = true;
      }
    }
  }

  /** Машини між собою: кола радіусом пів ширини (три вздовж кузова), пружне розштовхування (ГІПОТЕЗА). */
  private collide(): void {
    const rs = this.racers;
    for (let i = 0; i < rs.length; i++)
      for (let j = i + 1; j < rs.length; j++) {
        if (rs[i].ghost || rs[j].ghost) continue;
        const a = rs[i].car, b = rs[j].car;
        const dx0 = b.pos[0] - a.pos[0], dz0 = b.pos[2] - a.pos[2];
        if (dx0 * dx0 + dz0 * dz0 > 64 || Math.abs(b.pos[1] - a.pos[1]) > 3) continue;
        const ra = a.p.geo.size[0] / 2, rb = b.p.geo.size[0] / 2;
        const ha = a.p.geo.size[2] / 2 - ra, hb = b.p.geo.size[2] / 2 - rb;
        const fa = [Math.sin(a.yaw), Math.cos(a.yaw)], fb = [Math.sin(b.yaw), Math.cos(b.yaw)];
        for (const oa of [ha, 0, -ha])
          for (const ob of [hb, 0, -hb]) {
            const ax = a.pos[0] + fa[0] * oa, az = a.pos[2] + fa[1] * oa;
            const bx = b.pos[0] + fb[0] * ob, bz = b.pos[2] + fb[1] * ob;
            let nx = bx - ax, nz = bz - az;
            const d = Math.hypot(nx, nz);
            const min = ra + rb;
            if (d >= min || d < 1e-4) continue;
            nx /= d;
            nz /= d;
            const pen = (min - d) / 2;
            a.pos[0] -= nx * pen;
            a.pos[2] -= nz * pen;
            b.pos[0] += nx * pen;
            b.pos[2] += nz * pen;
            const vn = (b.vel[0] - a.vel[0]) * nx + (b.vel[2] - a.vel[2]) * nz;
            if (vn >= 0) continue;
            // Рівні маси (ГІПОТЕЗА: маси з .sim близькі), відскок 0,3.
            // Пошкодження: сила 3·|Δv·n| (ГІПОТЕЗА; в оригіналі — від мас, 0x496860); нормаль — від перешкоди до машини.
            a.damage?.hit(-nx, -nz, a.yaw, -3 * vn);
            b.damage?.hit(nx, nz, b.yaw, -3 * vn);
            const j2 = (-1.3 * vn) / 2;
            a.vel[0] -= nx * j2;
            a.vel[2] -= nz * j2;
            b.vel[0] += nx * j2;
            b.vel[2] += nz * j2;
            // Удар збоку крутить машину.
            a.yawRate += ((fa[0] * oa * -nz - fa[1] * oa * -nx) * j2) * 0.15;
            b.yawRate += ((fb[0] * ob * nz - fb[1] * ob * nx) * j2) * 0.15;
            a.impact = Math.max(a.impact, j2);
            b.impact = Math.max(b.impact, j2);
          }
      }
  }

  /** Місця: фінішовані за часом, решта — за прогресом. */
  standings(): Racer[] {
    return [...this.racers].sort((a, b) => {
      if (a.finish !== null || b.finish !== null) {
        if (a.finish === null) return 1;
        if (b.finish === null) return -1;
        return a.finish - b.finish;
      }
      return b.progress - a.progress;
    });
  }

  /** Номер кола для показу (з 1) машини r. */
  lapOf(r: Racer): number {
    return Math.min(this.laps, Math.max(1, Math.floor(r.progress / this.length) + 1));
  }

  get done(): boolean {
    return this.racers.every((r) => r.finish !== null);
  }
}
