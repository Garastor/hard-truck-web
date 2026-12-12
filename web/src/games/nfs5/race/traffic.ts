/**
 * Трафік NFS5 (етап 5): машини `eden1…5` / `eas1…11` (записи «Eden… Traffic», «EAS…» бази nfs5.car — без `.sim`)
 * їдуть уздовж маршруту траси своєю смугою в обох напрямках. Правила — за реверсом `Porsche.exe`
 * (re/notes/nfs5/drive.md «Трафік»): усі машини створено на старті й лежать у пулі (`hidden`); перші 960 тіків
 * (15 с від початку відліку) трафіку немає; далі контролер (`0x40de10`/`0x40e060`) кожні ⌊r·T[N]⌋ + 1 тіків
 * випускає машину, поки на дорозі < 5; поява (`0x407290`) — за 60…65 зрізів (≈ 360…390 м) від гравця, попереду
 * чи позаду 50/50 (швидкий гравець > 30 м/с — завжди попереду), напрямок ±1 50/50; зникнення (`0x407030`) — далі
 * 400 від усіх учасників (max + 0,25·min) чи ближче 6 зрізів до кінців некільцевої траси. Рух кінематичний,
 * орієнтація — рамка дороги (`0x408360`: нахил за схилом шляху, крен — за дорогою впоперек), без розгойдування.
 * Швидкість (`0x40af70`): попутні 16,5 м/с × {1; 0,9; 0,8; 0,7}, зустрічні — за швидкістю гравця. Гальмування
 * (`0x401f20`): стеля = v перешкоди + k·(d − 2), k = 1,25 (ближче 15 м — 0,167), огляд 90 м.
 * ГІПОТЕЗИ порту: тік = 1/64 с; смуга — ±0,45 половини дороги; N для T — кількість машин трафіку (≤ 7);
 * зіткнення з машинами гонки — коло-коло, трафік важчий (маса 2:1), після удару стоїть 2 с.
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
  /** Нахил кузова за дорогою, рад: тангаж (+ — ніс униз, обертання навколо X) і крен (+ — лівий бік вище, навколо Z). */
  pitch: number;
  roll: number;
}

/** Перші стільки секунд від початку відліку трафіку немає (960 тіків, `0x40e140`). */
export const TRAFFIC_START = 960 / 64;
/** Найбільше машин трафіку на дорозі одночасно (`0x5cc480`). */
export const TRAFFIC_ACTIVE = 5;
/** Затримка між появами: ⌊r·T[N]⌋ + 1 тіків, N — машин трафіку (`0x5cc4a0`). */
export const TRAFFIC_DELAY = [25, 50, 75, 100, 200, 400, 500, 800];
/** Поява за стільки метрів уздовж шляху від гравця (60…65 зрізів × ≈ 6 м). */
export const TRAFFIC_SPAWN = [360, 390] as const;
/** Зникає далі цього від усіх учасників (max(|dx|,|dz|) + 0,25·min), м; на некільцевій — ближче цього до кінців. */
export const TRAFFIC_LOSE = 400;
export const TRAFFIC_END_GAP = 36;
/** Попутні: 16,5 м/с × множник; зустрічні — за швидкістю гравця (< 13,3 — як попутні; < 26,7 — 13,33 ×; далі 8,89). */
export const TRAFFIC_SPEED = 16.5;
export const TRAFFIC_SPEED_K = [1, 0.9, 0.8, 0.7];
/** Огляд перед собою, м; коефіцієнти стелі швидкості (далі й ближче 15 м). */
export const TRAFFIC_LOOK = 90;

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

/** `spread` (тести): розставити в межах ±стількох метрів. */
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
  /** До наступної появи трафіку, с; N для таблиці затримок. */
  private trafficWait = 0;
  private readonly density: number;
  /** Машин трафіку (без міліції з пулу): одночасно на дорозі — не більше min(5, N). */
  private readonly total: number;

  constructor(
    private readonly path: Path,
    private readonly ground: Ground,
    count: number,
    sizes: { halfLen: number; halfWid: number }[],
    private readonly random: () => number = Math.random,
  ) {
    // Усі машини — у пулі (сховані) до появи.
    for (let i = 0; i < count; i++) {
      const model = i % sizes.length;
      this.cars.push({
        s: 0, dir: 1, speed: 0, cruise: TRAFFIC_SPEED, x: 0, y: -1000, z: 0, yaw: 0, prev: { x: 0, y: -1000, z: 0, yaw: 0 },
        ...sizes[model], stunned: 0, model, chase: -1, hold: 0, attack: 0, blocked: 0, hidden: true, pitch: 0, roll: 0,
      });
    }
    this.density = Math.min(TRAFFIC_DELAY.length - 1, count);
    this.total = count;
  }

  /** Точки появи міліції з `.cop` (k — індекс точки шляху); records — записів у файлі (для шансу). */
  setCopSpots(spots: { k: number; ambush: boolean }[], records: number, difficulty: number): void {
    this.spots = spots.map((p) => ({ ...p, used: -Infinity })).sort((a, b) => a.k - b.k);
    this.spotRecords = Math.max(1, records);
    this.difficulty = difficulty;
  }

  /**
   * Машини міліції в пул (сховані до появи на точці `.cop`). Кілька моделей — i-та машина бере [i mod кількість], як
   * оригінал бере моделі траси `nfs5.trk +0x8A`[i mod 5] (0x4ecf00).
   */
  addCopPool(
    n: number,
    model: number | { model: number; size: { halfLen: number; halfWid: number } }[],
    size?: { halfLen: number; halfWid: number },
  ): void {
    const kinds = typeof model === 'number' ? [{ model, size: size! }] : model;
    if (!kinds.length) return;
    for (let i = 0; i < n; i++) {
      const k = kinds[i % kinds.length];
      this.cars.push({
        s: 0, dir: 1, speed: 0, cruise: COP_PATROL, x: 0, y: -1000, z: 0, yaw: 0, prev: { x: 0, y: -1000, z: 0, yaw: 0 },
        ...k.size, stunned: 0, model: k.model, chase: -1, hold: 0, attack: 0, blocked: 0, pooled: true, hidden: true, pitch: 0, roll: 0,
      });
    }
    for (const k of kinds) this.cops.add(k.model);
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
    const free = this.cars.find((c) => c.hidden && c.pooled);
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

  /**
   * Для тестів: одразу випустити весь трафік навколо точки шляху s0 — рівномірно в ±RANGE, не ближче 60 м, напрямки
   * по черзі; час — як після затримки старту.
   */
  spread(s0: number): void {
    const traffic = this.cars.filter((c) => !c.pooled);
    const n = traffic.length;
    traffic.forEach((c, i) => {
      const k = (i + 0.5) / n;
      let off = (k * 2 - 1) * TRAFFIC_RANGE;
      if (Math.abs(off) < 60) off = Math.sign(off || 1) * 60;
      c.hidden = false;
      c.dir = i % 2 ? -1 : 1;
      c.cruise = c.speed = TRAFFIC_SPEED * TRAFFIC_SPEED_K[i % TRAFFIC_SPEED_K.length];
      c.s = this.wrap(s0 + off);
      this.place(c);
      c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
    });
    this.clock = Math.max(this.clock, TRAFFIC_START);
  }

  /**
   * Поява машини трафіку з пулу (`0x407290`): за 360…390 м від гравця уздовж шляху, попереду чи позаду (швидкий
   * гравець — попереду), напрямок ±1; швидкість — за напрямком відносно руху гравця (`0x40af70`).
   */
  private spawnTraffic(ps: number, along: number): void {
    const free = this.cars.find((c) => c.hidden && !c.pooled);
    if (!free) return;
    const travel = Math.abs(along) > 1 ? (Math.sign(along) as 1 | -1) : this.direction;
    const L = this.path.length;
    const d = TRAFFIC_SPAWN[0] + this.random() * (TRAFFIC_SPAWN[1] - TRAFFIC_SPAWN[0]);
    const first = Math.abs(along) > 30 || this.random() < 0.5 ? travel : -travel;
    let s = NaN;
    for (const side of [first, -first]) {
      const t = ps + side * d;
      if (this.path.loop) s = ((t % L) + L) % L;
      else if (t > TRAFFIC_END_GAP && t < L - TRAFFIC_END_GAP) s = t;
      if (!Number.isNaN(s)) break;
    }
    if (Number.isNaN(s)) return;
    free.hidden = false;
    free.s = s;
    free.dir = this.random() < 0.5 ? 1 : -1;
    const k = TRAFFIC_SPEED_K[Math.floor(this.random() * TRAFFIC_SPEED_K.length)];
    const v = Math.abs(along);
    // Зустрічні до гравця: швидкий гравець — повільніші зустрічні.
    const base = free.dir === travel || v < 13.33 ? TRAFFIC_SPEED * k : v < 26.67 ? 13.33 * k : 8.889;
    free.cruise = free.speed = Math.max(8.889, base);
    free.stunned = 0;
    free.blocked = 0;
    this.place(free);
    free.prev = { x: free.x, y: free.y, z: free.z, yaw: free.yaw };
  }

  /** Назад у пул: машина трафіку зникла. */
  private hideTraffic(c: TrafficCar): void {
    c.hidden = true;
    c.y = -1000;
    c.prev = { x: c.x, y: c.y, z: c.z, yaw: c.yaw };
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
    // Напрям і бік — плавно між точками шляху (центральні різниці в точках, лінійно вздовж відрізка): з напрямом
    // відрізка й боком його початку курс і бічний зсув смуги стрибали на кожному зрізі. Оригінал ставить кузов за
    // рамкою зрізу (`0x408840`), тож теж ступінчасто, але зрізи там щільні (≈6 м, ГІПОТЕЗА) — згладження — рішення порту.
    const at = (i: number) => pts[this.path.loop ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i))];
    const dirAt = (i: number) => {
      const p0 = at(i - 1), p1 = at(i + 1);
      const ex = p1.x - p0.x, ez = p1.z - p0.z;
      const el = Math.hypot(ex, ez) || 1;
      return [ex / el, ez / el];
    };
    const da = dirAt(lo), db = dirAt(lo + 1);
    let fx = da[0] + (db[0] - da[0]) * t, fz = da[1] + (db[1] - da[1]) * t;
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl;
    fz /= fl;
    let sx = a.sx + (b.sx - a.sx) * t, sz = a.sz + (b.sz - a.sz) * t;
    const sl = Math.hypot(sx, sz) || 1;
    sx /= sl;
    sz /= sl;
    return {
      x: a.x + dx * t, y: a.y + (b.y - a.y) * t, z: a.z + dz * t,
      fx, fz, sx, sz, half: a.half + (b.half - a.half) * t,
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
    // Рамка дороги (як `0x408360`): тангаж — за схилом шляху на ±2,5 м, крен — за поверхнею впоперек (±1,2 м).
    const a = this.at(this.wrap(c.s - 2.5)), b = this.at(this.wrap(c.s + 2.5));
    const run = Math.hypot(b.x - a.x, b.z - a.z);
    c.pitch = run > 0.5 ? -Math.atan2((b.y - a.y) * c.dir, run) : 0;
    // Лівий бік машини — проти вектора «праворуч» шляху з урахуванням напрямку.
    const lx = -p.sx * c.dir * 1.2, lz = -p.sz * c.dir * 1.2;
    const top = c.y + 3;
    const hl = this.ground.height(c.x + lx, c.z + lz, top, this.hit)?.y;
    const hr = this.ground.height(c.x - lx, c.z - lz, top, this.hit)?.y;
    c.roll = hl !== undefined && hr !== undefined && Math.abs(hl - hr) < 1.5 ? Math.atan2(hl - hr, 2.4) : 0;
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
    // Трафік — після затримки старту, по одній машині з паузами, не більше TRAFFIC_ACTIVE на дорозі.
    if (this.clock >= TRAFFIC_START) {
      this.trafficWait -= dt;
      if (this.trafficWait <= 0) {
        this.trafficWait = (Math.floor(this.random() * TRAFFIC_DELAY[this.density]) + 1) / 64;
        const active = this.cars.filter((c) => !c.hidden && !c.pooled).length;
        if (active < Math.min(TRAFFIC_ACTIVE, this.total)) {
          const p = this.at(ps);
          this.spawnTraffic(ps, player.vel[0] * p.fx + player.vel[2] * p.fz);
        }
      }
    }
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
      // Перешкода в смузі (`0x401f20`): машини гонки й трафік до 90 м по курсу, ±2,2 м убік; стеля швидкості —
      // v перешкоди вздовж курсу + k·(d − 2), k = 1,25, ближче 15 м — 0,167.
      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
      let cap = c.cruise;
      let raceGap = Infinity;
      const look = (x: number, z: number, vx: number, vz: number, race: boolean) => {
        const dx = x - c.x, dz = z - c.z;
        const along = dx * fx + dz * fz;
        const side = Math.abs(dx * fz - dz * fx);
        if (along <= 0 || along >= TRAFFIC_LOOK || side >= 2.2) return;
        const gap = along - c.halfLen - 2.2;
        const k = gap < 15 ? 0.167 : 1.25;
        cap = Math.min(cap, Math.max(0, vx * fx + vz * fz) + k * Math.max(0, gap - 2));
        if (race) raceGap = Math.min(raceGap, along);
      };
      for (const a of all) look(a.pos[0], a.pos[2], a.vel[0], a.vel[2], true);
      for (const o of this.cars)
        if (o !== c && !o.hidden) look(o.x, o.z, Math.sin(o.yaw) * o.speed, Math.cos(o.yaw) * o.speed, false);
      c.blocked = c.speed < 0.5 && raceGap < 7 ? c.blocked + dt : 0;
      const want = c.stunned > 0 ? 0 : cap;
      c.stunned = Math.max(0, c.stunned - dt);
      c.speed += Math.max(-8 * dt, Math.min(2.5 * dt, want - c.speed));
      c.s += c.dir * c.speed * dt;
      // Зникнення (`0x407030`): далі 400 від усіх учасників (max + 0,25·min) чи біля кінців некільцевої траси;
      // запобіжник порту — затиснута машиною гонки довше TRAFFIC_BLOCKED.
      // Список «учасників» оригіналу (0x5e8b10) — гравці; суперники в ньому лише з міліцією (`COPS`).
      const watchers = this.cops.size ? all : [player];
      const far = watchers.every((a) => {
        const dx = Math.abs(c.x - a.pos[0]), dz = Math.abs(c.z - a.pos[2]);
        return Math.max(dx, dz) + 0.25 * Math.min(dx, dz) > (c.pooled ? COP_LOSE : TRAFFIC_LOSE);
      });
      const ends = !this.path.loop && (c.s < TRAFFIC_END_GAP || c.s > L - TRAFFIC_END_GAP);
      if (far || ends || c.blocked > TRAFFIC_BLOCKED) {
        if (c.pooled) this.toPool(c);
        else this.hideTraffic(c);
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
