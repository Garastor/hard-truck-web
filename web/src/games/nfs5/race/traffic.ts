/**
 * Трафік NFS5 (етап 5): машини `eden1…5` / `eas1…11` (записи «Eden… Traffic», «EAS…» бази nfs5.car — без `.sim`)
 * їдуть уздовж маршруту траси своєю смугою в обох напрямках. Власна реалізація (ГІПОТЕЗИ):
 * - рух кінематичний (без фізики шин): відстань уздовж шляху, швидкість 11…19 м/с, смуга — ±0,45 половини дороги
 *   праворуч від свого напрямку; висота — з поверхні траси;
 * - гальмують, коли попереду в їхній смузі машина (гравець, суперник, інший трафік) ближче 18 м;
 * - тримаються в межах ±RANGE м від гравця: що відстали — переставляються наперед, у зону, яку камера ще не бачить;
 * - зіткнення з машинами гонки — коло-коло, трафік важчий (маса 2:1), після удару стоїть 2 с.
 * В оригіналі трафік — окремий шар з `.dtx`/`.jnc` (не розібрано).
 *
 * Міліція (моделі `cops`) — за реверсом `Porsche.exe` (re/notes/nfs5/drive.md «Міліція»): патрулює смугою, як
 * трафік (запис `.cop` з c = 1). Гравець у розшуку (0x403990), якщо від старту чи минулого розшуку минуло 10 с і:
 * |v| > 22 м/с, рух проти напрямку траси > 4 м/с або удар машини міліції. Тоді найближча вільна машина міліції (до
 * 3 одночасно, 0x405ad0) кидається навздогін (стан 4): ціль — місце в шикуванні відносно гравця (таблиця 0x5cbee8,
 * тактика 0), протримала його — атакує (їде прямо на гравця 8 с), далеко від гравця — розгін ×3 і швидкість ×2,5.
 * Відстала понад 216 м — повертається в трафік. Арешту й штрафів в оригіналі немає — міліція лише заважає.
 * Поява з точок `.cop` (0x405440; `setCopSpots` + `addCopPool`): машини міліції чекають у пулі (сховані); коли точка
 * гравця на 31 зріз попереду (крок ≤ 5 зрізів) минає запис, запис не вживали 40 с, від минулої появи минуло 7 с,
 * у пулі є машина й іншої міліції ближче 172 м від точки немає — з імовірністю min(1, 16·k/N) (N — записів у файлі,
 * k = 2 поза розшуком; складність 2 — завжди) на точці з'являється патруль (c = 1, смугою за напрямком заїзду) чи
 * засідка (c = 0, стоїть на узбіччі: півширини + 2 м праворуч). Далі 216 м від гравця — назад у пул.
 * ГІПОТЕЗИ порту: тік оригіналу = 1/64 с (640 тіків = 10 с), рух погоні кінематичний (поворот ≤ 2,5 рад/с; далі
 * 15 м від гравця — уздовж маршруту); швидкість патруля COP_PATROL; набір рівня — f20 = 16; пул — 3 машини.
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
  /** Міліція в погоні: номер місця в шикуванні (−1 — ні), скільки тримає місце й скільки ще атакує, с. */
  chase: number;
  hold: number;
  attack: number;
  /** Скільки стоїть, затиснута машиною гонки впритул, с (TRAFFIC_BLOCKED — переставляється). */
  blocked: number;
  /** Міліція з пулу `.cop` (addCopPool): `hidden` — у пулі (не малюється, не рухається), `ambush` — засідка. */
  pooled?: boolean;
  hidden?: boolean;
  ambush?: boolean;
}

/** Шикування тактики 0 (0x5cbee8): (бік, уперед) відносно гравця, м; + праворуч. */
export const COP_SLOTS: [number, number][] = [[0, 8], [-6, 8], [6, 0]];
/** Розшук: швидкість, рух проти напрямку, м/с; пауза між розшуками, с; відрив, після якого погоня кидається, м. */
export const COP_SPEED = 22;
export const COP_WRONG_WAY = 4;
export const COP_CALM = 10;
export const COP_LOSE = 216;

/**
 * Поява міліції з `.cop` (0x405440): точка — на стільки зрізів попереду гравця; найбільший крок точки, за яким ще
 * перебираються записи; пауза запису й між появами, с (2560 і 447 тіків); вільно від іншої міліції, м; f20 набору
 * рівня; машин у пулі (ГІПОТЕЗА); швидкість патруля, м/с (ГІПОТЕЗА: «швидкість AI»); засідка — за узбіччям, м.
 */
export const COP_AHEAD = 31;
export const COP_SPAWN_STEP = 5;
export const COP_SPOT_REUSE = 2560 / 64;
export const COP_SPAWN_GAP = 447 / 64;
export const COP_SPAWN_CLEAR = 172;
export const COP_F20 = 16;
export const COP_POOL = 3;
export const COP_PATROL = 20;
export const COP_AMBUSH_SIDE = 2;

/** Точка появи міліції: індекс точки шляху (= зріз маршруту), засідка (c = 0), коли вживали востаннє, с. */
export interface CopSpot {
  k: number;
  ambush: boolean;
  used: number;
}

export const TRAFFIC_RANGE = 320;
/**
 * Запобіжник порту від взаємного блокування: трафік, що стоїть із машиною гонки впритул попереду (< 7 м) довше
 * стількох секунд, переставляється наперед, як відстала (машина гонки впиралася в зустрічну, а та чекала на неї —
 * обидві стояли до кінця гонки). В оригіналі не знайдено.
 */
export const TRAFFIC_BLOCKED = 4;
/** Повторне «оглушення» трафіку — лише від удару, не слабшого за цей, м/с (інакше дотик тримав би його вічно). */
export const TRAFFIC_STUN_HIT = 1;
/** Удар (для звуку/пошкоджень): машина гонки, швидкість удару вздовж нормалі, м/с, нормаль (від машини). */
export type TrafficImpact = (car: Car, speed: number, nx: number, nz: number) => void;

export class Traffic {
  readonly cars: TrafficCar[] = [];
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
  onImpact: TrafficImpact | null = null;
  /** Моделі міліції (індекси `model`). */
  cops = new Set<number>();
  /** Напрямок заїзду відносно маршруту (−1 — проти, напр. доставка 1m06): для «руху проти напрямку». */
  direction: 1 | -1 = 1;
  /** Причина розшуку гравця: 0 — ні, 1 швидкість, 2 проти напрямку, 3 удар міліції. */
  wanted = 0;
  /** Час від старту чи кінця минулого розшуку, с. */
  private calm = 0;
  /** Удар машини міліції в цьому кроці. */
  private copHit = false;
  /** У цьому розшуку вже була погоня. */
  private pursued = false;
  /** Точки появи міліції (`.cop`), записів у файлі, складність заїзду. */
  spots: CopSpot[] = [];
  private spotRecords = 1;
  private difficulty = 1;
  /** Точка «31 зріз попереду» минулого кроку (−1 — ще ні), час від старту й від минулої появи, с. */
  private aheadK = -1;
  private clock = 0;
  private sinceSpawn = COP_SPAWN_GAP;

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
        prev: { x: 0, y: 0, z: 0, yaw: 0 }, ...sizes[model], stunned: 0, model, chase: -1, hold: 0, attack: 0, blocked: 0,
      });
    }
  }

  /** Точки появи міліції з `.cop` (k — індекс точки шляху); records — записів у файлі (для шансу). */
  setCopSpots(spots: { k: number; ambush: boolean }[], records: number, difficulty: number): void {
    this.spots = spots.map((p) => ({ ...p, used: -Infinity })).sort((a, b) => a.k - b.k);
    this.spotRecords = Math.max(1, records);
    this.difficulty = difficulty;
  }

  /** Машини міліції в пул (сховані до появи на точці `.cop`). */
  addCopPool(n: number, model: number, size: { halfLen: number; halfWid: number }): void {
    for (let i = 0; i < n; i++)
      this.cars.push({
        s: 0, dir: 1, speed: 0, cruise: COP_PATROL, x: 0, y: -1000, z: 0, yaw: 0, prev: { x: 0, y: -1000, z: 0, yaw: 0 },
        ...size, stunned: 0, model, chase: -1, hold: 0, attack: 0, blocked: 0, pooled: true, hidden: true,
      });
    this.cops.add(model);
  }

  /** Шанс появи на точці (0x405440): 100·f20/N %, поза розшуком — удвічі; складність 2 — завжди. */
  copChance(): number {
    if (this.difficulty >= 2) return 1;
    return Math.min(1, (COP_F20 * (this.wanted ? 1 : 2)) / this.spotRecords);
  }

  /** Поява міліції: точка на COP_AHEAD зрізів попереду гравця минає записи `.cop`. */
  private spawnCops(kp: number): void {
    const n = this.path.pts.length;
    const ahead = this.path.loop ? (kp + COP_AHEAD) % n : Math.min(n - 1, kp + COP_AHEAD);
    const prev = this.aheadK;
    this.aheadK = ahead;
    if (prev < 0) return;
    const step = this.path.loop ? (ahead - prev + n) % n : ahead - prev;
    if (step <= 0 || step > COP_SPAWN_STEP || this.sinceSpawn < COP_SPAWN_GAP) return;
    const free = this.cars.find((c) => c.hidden);
    if (!free) return;
    const passed = (k: number) => (this.path.loop ? ((k - prev + n) % n) - 1 < step && k !== prev : k > prev && k <= ahead);
    for (const sp of this.spots) {
      if (!passed(sp.k) || this.clock - sp.used < COP_SPOT_REUSE) continue;
      const p = this.at(this.path.dist[sp.k]);
      if (this.cars.some((c) => !c.hidden && this.cops.has(c.model) && Math.hypot(c.x - p.x, c.z - p.z) < COP_SPAWN_CLEAR)) continue;
      sp.used = this.clock;
      if (this.random() >= this.copChance()) continue;
      free.hidden = false;
      free.ambush = sp.ambush;
      free.s = this.path.dist[sp.k];
      free.dir = 1;
      free.chase = -1;
      free.stunned = 0;
      free.blocked = 0;
      free.speed = sp.ambush ? 0 : COP_PATROL;
      free.cruise = sp.ambush ? 0 : COP_PATROL;
      this.place(free);
      free.prev = { x: free.x, y: free.y, z: free.z, yaw: free.yaw };
      this.sinceSpawn = 0;
      return;
    }
  }

  /** Назад у пул (сховати). */
  private toPool(c: TrafficCar): void {
    c.hidden = true;
    c.ambush = false;
    c.chase = -1;
    c.y = -1000;
    c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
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
    // Засідка — за узбіччям праворуч від напрямку заїзду; решта — своєю смугою.
    const lane = c.ambush ? p.half + COP_AMBUSH_SIDE : 0.45 * p.half * c.dir;
    c.x = p.x + p.sx * lane;
    c.z = p.z + p.sz * lane;
    const h = this.ground.height(c.x, c.z, p.y + 5, this.hit);
    c.y = h ? h.y : p.y;
    c.yaw = Math.atan2(p.fx * c.dir, p.fz * c.dir);
  }

  /** Крок dt: рух, гальмування перед перешкодами, перестановка, зіткнення з машинами гонки. */
  private player: Car | null = null;

  step(dt: number, player: Car, others: Car[]): void {
    this.player = player;
    const L = this.path.length;
    const kp = this.path.nearest(player.pos[0], player.pos[1], player.pos[2]);
    const ps = this.path.dist[kp];
    const all = [player, ...others];
    this.clock += dt;
    this.sinceSpawn += dt;
    if (this.spots.length) this.spawnCops(kp);
    this.stepWanted(dt, player, ps);
    for (const c of this.cars) {
      c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
      if (c.hidden) continue;
      if (c.chase >= 0) {
        this.pursue(c, dt, player);
        continue;
      }
      // Міліція з пулу далі 216 м від гравця — назад у пул; засідка стоїть.
      if (c.pooled && Math.hypot(c.x - player.pos[0], c.z - player.pos[2]) > COP_LOSE) {
        this.toPool(c);
        continue;
      }
      if (c.ambush) continue;
      // Що попереду в смузі: машини гонки й трафік у межах 18 м по курсу, ±2,2 м убік.
      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
      let gap = Infinity;
      let raceGap = Infinity;
      const look = (x: number, z: number, race: boolean) => {
        const dx = x - c.x, dz = z - c.z;
        const along = dx * fx + dz * fz;
        const side = Math.abs(dx * fz - dz * fx);
        if (along > 0 && along < 18 && side < 2.2) {
          gap = Math.min(gap, along);
          if (race) raceGap = Math.min(raceGap, along);
        }
      };
      for (const a of all) look(a.pos[0], a.pos[2], true);
      for (const o of this.cars) if (o !== c && !o.hidden) look(o.x, o.z, false);
      c.blocked = c.speed < 0.5 && raceGap < 7 ? c.blocked + dt : 0;
      const want = c.stunned > 0 ? 0 : gap < 18 ? c.cruise * Math.max(0, (gap - 7) / 11) : c.cruise;
      c.stunned = Math.max(0, c.stunned - dt);
      c.speed += Math.max(-8 * dt, Math.min(2.5 * dt, want - c.speed));
      c.s += c.dir * c.speed * dt;
      // Відстала далі RANGE — наперед гравця (у межах шляху; на колі — по колу).
      let rel = c.s - ps;
      if (this.path.loop) rel = ((rel + L * 1.5) % L) - L / 2;
      const outside = Math.abs(rel) > TRAFFIC_RANGE || (!this.path.loop && (c.s <= 0 || c.s >= L));
      if (c.pooled && (outside || c.blocked > TRAFFIC_BLOCKED)) {
        this.toPool(c);
        continue;
      }
      if (outside || c.blocked > TRAFFIC_BLOCKED) {
        if (!outside) rel = -1;
        c.blocked = 0;
        c.stunned = 0;
        c.s = this.wrap(ps + (rel < 0 ? 1 : -1) * (TRAFFIC_RANGE - 20) * (this.random() * 0.3 + 0.7));
        c.speed = c.cruise;
        this.place(c);
        c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
        continue;
      }
      this.place(c);
    }
    for (const a of all) for (const c of this.cars) if (!c.hidden) this.collide(a, c);
  }

  /** Розшук гравця й початок/кінець погонь. */
  private stepWanted(dt: number, player: Car, ps: number): void {
    if (!this.cops.size) return;
    this.calm += dt;
    const chasing = this.cars.filter((c) => c.chase >= 0);
    if (!this.wanted && this.calm >= COP_CALM) {
      const p = this.at(ps);
      const along = (player.vel[0] * p.fx + player.vel[2] * p.fz) * this.direction;
      const v = Math.hypot(player.vel[0], player.vel[2]);
      this.wanted = this.copHit ? 3 : v > COP_SPEED ? 1 : along < -COP_WRONG_WAY ? 2 : 0;
    }
    this.copHit = false;
    if (!this.wanted) return;
    // Вільна машина міліції, найближча до гравця (у межах відриву), — у погоню, поки місць < 3.
    if (chasing.length < COP_SLOTS.length) {
      let best: TrafficCar | null = null;
      let bd = COP_LOSE;
      for (const c of this.cars) {
        if (c.chase >= 0 || c.hidden || !this.cops.has(c.model)) continue;
        const d = Math.hypot(c.x - player.pos[0], c.z - player.pos[2]);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (best) {
        const used = new Set(chasing.map((c) => c.chase));
        best.chase = COP_SLOTS.findIndex((_, i) => !used.has(i));
        best.hold = 0;
        best.attack = 0;
        best.ambush = false;
      }
    }
    if (chasing.length) this.pursued = true;
    else if (this.pursued) {
      // Усі відстали — розшук скінчено, наступний — не раніше ніж за 10 с.
      this.wanted = 0;
      this.calm = 0;
      this.pursued = false;
    }
  }

  /** Погоня: кінематичний рух до місця в шикуванні чи на гравця (атака). */
  private pursue(c: TrafficCar, dt: number, player: Car): void {
    const pf = [Math.sin(player.yaw), Math.cos(player.yaw)];
    const pr = [-pf[1], pf[0]];
    const d = Math.hypot(c.x - player.pos[0], c.z - player.pos[2]);
    if (d > COP_LOSE) {
      // Відстала — назад у трафік (міліція з `.cop` — у пул), на найближчу точку маршруту, у бік руху.
      if (c.pooled) return this.toPool(c);
      c.chase = -1;
      const i = this.path.nearest(c.x, c.y, c.z);
      c.s = this.path.dist[i];
      const p = this.at(c.s);
      c.dir = Math.sin(c.yaw) * p.fx + Math.cos(c.yaw) * p.fz >= 0 ? 1 : -1;
      c.speed = Math.min(c.speed, c.cruise);
      this.place(c);
      c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
      return;
    }
    const [side, ahead] = COP_SLOTS[c.chase];
    let tx = player.pos[0] + pf[0] * ahead + pr[0] * side;
    let tz = player.pos[2] + pf[1] * ahead + pr[1] * side;
    const gap = Math.hypot(tx - c.x, tz - c.z);
    // Тримає місце (ближче 10 м) понад 10 тіків — атака на 512 тіків (≈ 8 с при 64 Гц, ГІПОТЕЗА).
    c.hold = gap < 10 ? c.hold + dt : 0;
    if (c.attack <= 0 && c.hold > 10 / 64) c.attack = 8;
    // Атака — лише коли гравець попереду міліції (не розвертатися назустріч), ціль — трохи попереду гравця.
    const ahead2 = (player.pos[0] - c.x) * Math.sin(c.yaw) + (player.pos[2] - c.z) * Math.cos(c.yaw) > 0;
    const attacking = c.attack > 0 && ahead2;
    if (c.attack > 0) c.attack -= dt;
    if (attacking) {
      tx = player.pos[0] + pf[0] * 2;
      tz = player.pos[2] + pf[1] * 2;
    }
    const pv = Math.hypot(player.vel[0], player.vel[2]);
    // Далеко від гравця (> 20 м) — наздоганяння: швидкість до ×2,5 круїзу (не менше швидкості гравця + 10), розгін ×3.
    const far = d > 20;
    const vmax = far ? Math.max(c.cruise * 2.5, pv + 10) : attacking ? pv + 3 : pv + 6;
    const want = c.stunned > 0 ? 0 : Math.min(vmax, pv + Math.hypot(tx - c.x, tz - c.z) * 0.8);
    const acc = far ? 2.5 * 3 : 2.5;
    c.stunned = Math.max(0, c.stunned - dt);
    c.speed += Math.max(-8 * dt, Math.min(acc * dt, want - c.speed));
    if (d > 15) {
      // Здалеку — уздовж маршруту (щоб не різати крізь будинки): ціль — точка шляху на 12 м ближче до гравця,
      // зі зсувом місця в шикуванні. Зблизька — прямо на ціль.
      const i = this.path.nearest(c.x, c.y, c.z);
      const sc = this.path.dist[i];
      const sp = this.path.dist[this.path.nearest(player.pos[0], player.pos[1], player.pos[2], i, 120)];
      let ds = sp - sc;
      if (this.path.loop) {
        const L = this.path.length;
        ds = ((ds + L * 1.5) % L) - L / 2;
      }
      const p = this.at(this.wrap(sc + Math.sign(ds) * Math.min(12, Math.abs(ds))));
      tx = p.x + p.sx * side * 0.5;
      tz = p.z + p.sz * side * 0.5;
    }
    // Їде назустріч гравцю — спершу розворот (як стан 9 оригіналу): повільно, ціль — 25 м за гравцем.
    const opposing = Math.sin(c.yaw) * pf[0] + Math.cos(c.yaw) * pf[1] < 0;
    if (opposing) {
      tx = player.pos[0] - pf[0] * 25 + pr[0] * 4;
      tz = player.pos[2] - pf[1] * 25 + pr[1] * 4;
      c.speed = Math.min(c.speed, Math.max(6, c.speed - 12 * dt));
    }
    let dy = Math.atan2(tx - c.x, tz - c.z) - c.yaw;
    dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
    c.yaw += Math.max(-2.5 * dt, Math.min(2.5 * dt, dy));
    c.x += Math.sin(c.yaw) * c.speed * dt;
    c.z += Math.cos(c.yaw) * c.speed * dt;
    const h = this.ground.height(c.x, c.z, c.y + 3, this.hit);
    if (h) c.y = h.y;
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
        if (c.chase < 0) c.speed *= 0.3;
        if (c.chase >= 0) c.stunned = 0;
        else if (-vn >= TRAFFIC_STUN_HIT) c.stunned = 2;
        if (this.cops.has(c.model) && a === this.player) this.copHit = true;
        this.onImpact?.(a, -vn, nx, nz);
        return;
      }
  }
}
