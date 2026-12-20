/**
 * Дорога, якою їде машина: сегмент і зріз графа розвилок (`race/junctions.ts`) — один запис для напису «Невірний
 * шлях», повернення на дорогу (R, автоматичне) і прогресу гонки.
 *
 * Як в оригіналі (re/notes/nfs5/drive.md «Зріз під машиною, невірний шлях, повернення»): машина несе номер свого зрізу
 * (`car+8`) і щотіку зсуває його спуском до найближчого сусіднього (`0x481400`, `0x4812c0`), а інший сегмент обирає
 * лише біля вузла (`0x481190`). Тому сусідня дорога, міст над дорогою чи друга половина шпильки зрізу не перехоплюють.
 *
 * Власне в порті (відступи): сегмент міняється й після вузла, поки дороги гілок ще торкаються (вибір уточнюється, щойно
 * машина з'їхала з одного полотна й лишилась на іншому); на геть іншу дорогу запис переходить, лише коли машина нею
 * справді їде (HOP_TIME і HOP_DISTANCE на колесах) — оригінал шукає заново, коли до зрізу понад 128 м.
 *
 * Координати — сцени (z дзеркально).
 */
import type { TrackSlice } from '../formats/trackData';
import { STEP, type Car } from '../physics/car';
import { WALL_STRIDE, type Ground, type GroundHit, type Walls } from '../physics/ground';
import type { Path } from './driver';
import type { Junctions } from './junctions';

/** Машина вище чи нижче осі дороги більше — не на ній (міст, нижня дорога), м. */
const ROAD_DY = 3.5;
/** Полотна гілок біля вузла ще «разом»: проміжок між ними менший, м, і до вузла не далі за стільки зрізів. */
const TOUCH = 3;
const FORK = 20;
/** За кінець сегмента виїжджають дорогою: не далі за стільки від її краю, м (інакше — вилетіла вбік). */
const PASS = 12;
/** Далі від краю своєї дороги — шукати, чи не їде машина вже іншою, м. */
const OFF_ROAD = 3;
/** Скільки проїхати іншою дорогою на колесах, щоб вона стала «своєю»: час, с, і відстань, м. */
const HOP_TIME = 2;
const HOP_DISTANCE = 80;
/** Місце повернення оновлюється, поки машина на колесах не далі за стільки від краю своєї дороги, м. */
const KEEP_NEAR = 25;
/** Стрибок за тік більший — машину переставили (телепорт, решітка): шукати зріз заново, м. */
const JUMP = 30;
/**
 * «Невірний шлях»: ніс проти напрямку зрізу (як `0x4a7660`) і машина справді їде туди швидше WRONG_SPEED, м/с;
 * напис — після WRONG_DELAY с (64 тіки — коли в оригіналі звучить перший сигнал; сам напис там блимає одразу).
 */
const WRONG_SPEED = 2;
export const WRONG_DELAY = 1;
/** Ближче до іншої машини не ставити, м. */
const CLEAR = 7;
/** Скільки зрізів шукати вільне місце. */
const SEARCH = 40;

/** Мережа доріг траси з напрямком заїзду; одна на заїзд. */
export class RoadNet {
  readonly n: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  /** Напрямок заїзду на зрізі (одиничний, XZ): до фінішу будь-якою гілкою. */
  readonly dx: Float64Array;
  readonly dz: Float64Array;
  readonly half: Float64Array;
  /** +1 — заїзд іде зрізами вперед, −1 — назад (`0x657430`): на всіх трасах сегменти спрямовані однаково. */
  readonly sign: 1 | -1;
  /** Точка маршруту зрізу (−1 — бічна гілка). */
  private readonly main: Int32Array;
  /** Відстань уздовж маршруту для кожного зрізу: на бічній гілці — пропорційно між вузлами; NaN — не зв'язаний. */
  readonly s: Float64Array;
  /** Метрів маршруту на метр гілки. */
  private readonly rate: Float64Array;

  constructor(slices: readonly TrackSlice[], readonly J: Junctions, route: readonly number[], readonly path: Path, reverse: boolean) {
    const n = (this.n = slices.length);
    let fwd = 0;
    for (let k = 1; k < route.length; k++)
      if (J.segOf[route[k]] === J.segOf[route[k - 1]]) fwd += Math.sign(route[k] - route[k - 1]);
    this.sign = fwd === 0 ? (reverse ? -1 : 1) : fwd > 0 ? 1 : -1;
    const arr = () => new Float64Array(n);
    this.x = arr();
    this.y = arr();
    this.z = arr();
    this.dx = arr();
    this.dz = arr();
    this.half = arr();
    slices.forEach((s, i) => {
      this.x[i] = s.pos.x;
      this.y[i] = s.pos.y;
      this.z[i] = -s.pos.z;
      const l = (Math.hypot(s.forward.x, s.forward.z) || 1) * this.sign;
      this.dx[i] = s.forward.x / l;
      this.dz[i] = -s.forward.z / l;
      this.half[i] = Math.max(s.widths[0], s.widths[1]);
    });
    this.main = new Int32Array(n).fill(-1);
    route.forEach((i, k) => {
      if (this.main[i] < 0) this.main[i] = k;
    });
    this.s = arr().fill(NaN);
    this.rate = arr().fill(1);
    this.measure();
  }

  private gap(a: number, b: number): number {
    return Math.hypot(this.x[a] - this.x[b], this.y[a] - this.y[b], this.z[a] - this.z[b]);
  }

  /** Зрізи, куди можна їхати далі (dir 1 — за напрямком заїзду, −1 — проти): сусідній або гілки вузла. */
  next(i: number, dir: 1 | -1): number[] {
    const { J } = this;
    const d = dir * this.sign;
    const s = J.segOf[i];
    if (d > 0 ? i < J.hi[s] : i > J.lo[s]) return [i + d];
    const node = J.nodeOf[s * 2 + (d > 0 ? 1 : 0)];
    if (node < 0) return [];
    // З вузла вперед — початки сегментів, назад — кінці; спершу основний маршрут, далі — важчі гілки.
    return J.nodes[node]
      .filter((e) => e.flag === (d > 0 ? 0 : 1))
      .sort((a, b) => Number(this.main[b.slice] >= 0) - Number(this.main[a.slice] >= 0) || b.weight - a.weight)
      .map((e) => e.slice);
  }

  /** Прогрес зрізів: основний маршрут — відстань шляху; гілки — між місцями, де вони відходять і повертаються. */
  private measure(): void {
    const { path } = this;
    const spread = (dir: 1 | -1) => {
      const dist = new Float64Array(this.n).fill(Infinity);
      const from = new Int32Array(this.n).fill(-1);
      const queue: number[] = [];
      for (let i = 0; i < this.n; i++)
        if (this.main[i] >= 0) {
          dist[i] = 0;
          from[i] = this.main[i];
          queue.push(i);
        }
      while (queue.length) {
        const i = queue.shift()!;
        for (const j of this.next(i, dir)) {
          const d = dist[i] + this.gap(i, j);
          if (d >= dist[j] - 1e-6) continue;
          dist[j] = d;
          from[j] = from[i];
          queue.push(j);
        }
      }
      return { dist, from };
    };
    const a = spread(1), b = spread(-1);
    for (let i = 0; i < this.n; i++) {
      if (this.main[i] >= 0) {
        this.s[i] = path.dist[this.main[i]];
        continue;
      }
      const sa = a.from[i] >= 0 ? path.dist[a.from[i]] : NaN;
      let sb = b.from[i] >= 0 ? path.dist[b.from[i]] : NaN;
      if (Number.isNaN(sa)) this.s[i] = sb - b.dist[i];
      else if (Number.isNaN(sb)) this.s[i] = sa + a.dist[i];
      else if (sb < sa && !path.loop) this.s[i] = sb - b.dist[i];
      else {
        if (sb < sa) sb += path.length;
        const whole = a.dist[i] + b.dist[i];
        this.rate[i] = whole > 0 ? (sb - sa) / whole : 1;
        this.s[i] = sa + a.dist[i] * this.rate[i];
      }
      if (path.loop) this.s[i] = ((this.s[i] % path.length) + path.length) % path.length;
    }
  }

  /** Місце на маршруті для зрізу i й точки (x, z): індекс точки шляху й відстань, м; null — дорога не зв'язана з ним. */
  along(i: number, x: number, z: number): { at: number; s: number } | null {
    const { path } = this;
    const k = this.main[i];
    if (k >= 0) return { at: k, s: path.project(k, x, z).s };
    const s0 = this.s[i];
    if (Number.isNaN(s0) || !path.pts.length) return null;
    let lo = 0, hi = path.pts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (path.dist[mid] <= s0) lo = mid;
      else hi = mid - 1;
    }
    return { at: lo, s: s0 + ((x - this.x[i]) * this.dx[i] + (z - this.z[i]) * this.dz[i]) * this.rate[i] };
  }

  /** Відстань до зрізу (квадрат, висота — вчетверо, як у `Path.nearest`). */
  private metric(i: number, x: number, y: number, z: number): number {
    return (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2 + 4 * (this.y[i] - y) ** 2;
  }

  /** Найближчий зріз спуском уздовж сегмента зрізу from (через горбик у 3 зрізи). */
  descend(from: number, x: number, y: number, z: number): number {
    const s = this.J.segOf[from];
    const lo = this.J.lo[s], hi = this.J.hi[s];
    let i = from, best = this.metric(i, x, y, z);
    for (;;) {
      let j = i;
      for (let k = Math.max(lo, i - 3); k <= Math.min(hi, i + 3); k++) {
        const d = this.metric(k, x, y, z);
        if (d < best) {
          best = d;
          j = k;
        }
      }
      if (j === i) return i;
      i = j;
    }
  }

  /** Зсув від осі, м. */
  side(i: number, x: number, z: number): number {
    return Math.abs((x - this.x[i]) * this.dz[i] - (z - this.z[i]) * this.dx[i]);
  }

  /** На скільки точка за кінцем own сегмента вздовж дороги, м (зріз i — цей кінець). */
  past(i: number, own: 0 | 1, x: number, z: number): number {
    return ((x - this.x[i]) * this.dx[i] + (z - this.z[i]) * this.dz[i]) * this.sign * (own ? 1 : -1);
  }

  /** Наскільки точка поза полотном зрізу i, м (0 — на дорозі): убік від краю, за кінець сегмента, по висоті. */
  off(i: number, x: number, y: number, z: number): number {
    const lon = Math.abs((x - this.x[i]) * this.dx[i] + (z - this.z[i]) * this.dz[i]);
    return Math.max(0, this.side(i, x, z) - this.half[i], lon - 8, (Math.abs(y - this.y[i]) - ROAD_DY) * 3);
  }

  /** Зріз під точкою по всій трасі: де точка на полотні — найближчий до осі, інакше — найближчий узагалі. */
  locate(x: number, y: number, z: number): number {
    let best = 0, bd = Infinity;
    for (let i = 0; i < this.n; i++) {
      const d = this.metric(i, x, y, z);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /**
   * Кінці інших сегментів у вузлах на кінцях сегмента зрізу i: own — кінець свого сегмента (0 — початок, 1 — кінець),
   * sibling — гілка поруч (з вузла йде туди ж), інакше — продовження дороги за вузлом.
   */
  *neighbours(i: number): Generator<{ slice: number; own: 0 | 1; sibling: boolean }> {
    const s = this.J.segOf[i];
    for (const own of [0, 1] as const) {
      const node = this.J.nodeOf[s * 2 + own];
      if (node < 0) continue;
      for (const e of this.J.nodes[node]) if (e.seg !== s || e.flag !== own) yield { slice: e.slice, own, sibling: e.flag === own };
    }
  }

  /** Полотна зрізів торкаються на плані (гілки біля вузла бувають і на різній висоті: Forest — з'їзд на 10 м нижче). */
  touching(a: number, b: number): boolean {
    return Math.hypot(this.x[a] - this.x[b], this.z[a] - this.z[b]) < this.half[a] + this.half[b] + TOUCH;
  }
}

/** Місце повернення на дорогу: вісь зрізу й напрямок заїзду. */
export interface RoadPlace {
  slice: number;
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
}

/** Запис однієї машини. */
export class RoadTracker {
  /** Зріз своєї дороги (−1 — ще не було). */
  at = -1;
  /** Останній зріз своєї дороги, біля якого машина стояла на колесах: звідси повернення. */
  last = -1;
  /** Скільки с поспіль їде проти напрямку заїзду. */
  wrong = 0;
  /** Кінець свого сегмента, через який машина в'їхала (0 — початок, 1 — кінець, −1 — невідомо). */
  private entry: -1 | 0 | 1 = -1;
  /** Минулого тіку стояла на колесах на полотні своєї дороги. */
  private onRoad = true;
  private px = 0;
  private pz = 0;
  /** Інша дорога, якою машина, можливо, вже їде: зріз, час, пройдено. */
  private hop = -1;
  private hopTime = 0;
  private hopWay = 0;

  constructor(readonly net: RoadNet) {}

  /** Машину поставлено на зріз (повернення) або кудись (без номера — знайти). */
  reset(slice = -1): void {
    if (slice < 0 || this.at < 0 || this.net.J.segOf[slice] !== this.net.J.segOf[this.at]) this.entry = -1;
    this.at = this.last = slice;
    this.hop = -1;
    this.onRoad = true;
    this.wrong = 0;
  }

  get wrongWay(): boolean {
    return this.wrong > WRONG_DELAY;
  }

  /** Тік: місце машини pos, чи стоїть на колесах, ніс (fx, fz) і швидкість (vx, vz). */
  update(pos: ArrayLike<number>, grounded: boolean, fx: number, fz: number, vx: number, vz: number, dt: number): void {
    const { net } = this;
    if (!net.n) return;
    const x = pos[0], y = pos[1], z = pos[2];
    const way = Math.hypot(x - this.px, z - this.pz);
    if (this.at < 0) this.reset(net.locate(x, y, z));
    else if (way > JUMP && Math.hypot(x - net.x[this.at], z - net.z[this.at]) > JUMP) this.reset(net.locate(x, y, z));
    this.px = x;
    this.pz = z;

    let i = net.descend(this.at, x, y, z);
    i = this.viaNode(i, x, y, z, grounded);
    this.at = i;
    const off = net.off(i, x, y, z);
    this.onRoad = grounded && off <= TOUCH;
    if (grounded && off > OFF_ROAD) this.hopTo(x, y, z, way, dt);
    else if (off <= OFF_ROAD) this.hop = -1;
    i = this.at;
    if (grounded && net.off(i, x, y, z) < KEEP_NEAR && Math.abs(y - net.y[i]) < ROAD_DY * 2) this.last = i;

    const back = fx * net.dx[i] + fz * net.dz[i] < 0 && vx * net.dx[i] + vz * net.dz[i] < -WRONG_SPEED;
    this.wrong = back ? this.wrong + dt : 0;
  }

  /**
   * Перехід через вузол: на продовження дороги — за кінцем свого сегмента; на сусідню гілку — лише біля вузла, з якого
   * машина в'їхала, поки полотна ще торкаються (яку гілку обрано, видно не одразу). Гілка, що сходиться попереду, —
   * чужа: вилетівши на неї перед злиттям, машина лишається на своїй.
   */
  private viaNode(i: number, x: number, y: number, z: number, grounded: boolean): number {
    const { net } = this;
    const { J } = net;
    const s = J.segOf[i];
    const own = net.off(i, x, y, z);
    const rank = (k: number, off: number) => off + net.side(k, x, z) / Math.max(1, net.half[k]);
    let best = i, bd = rank(i, own) - 0.35, via: -1 | 0 | 1 = -1;
    for (const e of net.neighbours(i)) {
      if (e.sibling && ((this.entry >= 0 && this.entry !== e.own) || Math.abs(i - (e.own ? J.hi[s] : J.lo[s])) > FORK)) continue;
      const j = net.descend(e.slice, x, y, z);
      if (j === i || (J.segOf[j] === s && Math.abs(i - j) < 8)) continue;
      const off = net.off(j, x, y, z);
      // На сусідню гілку з'їжджають, а не перелітають (крім з'їзду вниз: гілка від самого вузла на іншій висоті).
      if (e.sibling && !(grounded && this.onRoad) && Math.abs(net.y[i] - net.y[j]) < ROAD_DY) continue;
      const ended = !e.sibling && i === (e.own ? J.hi[s] : J.lo[s]) && net.past(i, e.own, x, z) > 0 && net.side(i, x, z) < net.half[i] + PASS;
      if (off > (ended ? Math.max(0, own - 1) : 0) || !(ended || net.touching(i, j))) continue;
      const d = rank(j, off);
      if (d < bd) {
        bd = d;
        best = j;
        // Через який кінець нового сегмента в'їхали: сусідня гілка — той самий, продовження — протилежний.
        via = e.sibling ? e.own : ((1 - e.own) as 0 | 1);
      }
    }
    if (best !== i) this.entry = via;
    return best;
  }

  /** Інша дорога (не через вузол): стає своєю, коли машина справді нею їде. */
  private hopTo(x: number, y: number, z: number, way: number, dt: number): void {
    const { net } = this;
    // Спершу — далі тією самою, інакше пошук по трасі.
    let j = this.hop >= 0 ? net.descend(this.hop, x, y, z) : -1;
    if (j < 0 || net.off(j, x, y, z) > 0) j = net.locate(x, y, z);
    if (net.off(j, x, y, z) > 0) {
      this.hop = -1;
      return;
    }
    if (this.hop < 0) this.hopTime = this.hopWay = 0;
    this.hop = j;
    this.hopTime += dt;
    this.hopWay += way;
    if (this.hopTime >= HOP_TIME && this.hopWay >= HOP_DISTANCE) this.reset(j);
  }

  /**
   * Місце повернення (`0x40f540`): останній зріз своєї дороги; зайнятий іншою машиною чи без дороги — наступний за
   * напрямком заїзду своєю гілкою (`0x4817d0`), на кінці дороги — попередні. free — чи можна ставити в точку.
   */
  place(cars: Iterable<ArrayLike<number>>, free: (x: number, y: number, z: number) => boolean): RoadPlace | null {
    const { net } = this;
    if (this.last < 0) return null;
    const others = [...cars];
    const ok = (i: number) =>
      others.every((p) => Math.hypot(p[0] - net.x[i], p[2] - net.z[i]) > CLEAR || Math.abs(p[1] - net.y[i]) > ROAD_DY) &&
      free(net.x[i], net.y[i], net.z[i]);
    let slice = this.last;
    search: for (const dir of [1, -1] as const) {
      let i = this.last;
      for (let k = 0; k < SEARCH && i >= 0; k++) {
        if (ok(i)) {
          slice = i;
          break search;
        }
        i = net.next(i, dir)[0] ?? -1;
      }
    }
    return { slice, x: net.x[slice], y: net.y[slice], z: net.z[slice], dx: net.dx[slice], dz: net.dz[slice] };
  }
}

/** Відстань від точки до найближчої стіни на цій висоті, м. */
function wallGap(walls: Walls, x: number, y: number, z: number): number {
  const s = walls.seg;
  let best = Infinity;
  for (const e of walls.near(x, z)) {
    const o = e * WALL_STRIDE;
    if (Math.abs((s[o + 4] + s[o + 5]) / 2 - y) > ROAD_DY) continue;
    const dx = s[o + 2] - s[o], dz = s[o + 3] - s[o + 1];
    const u = Math.max(0, Math.min(1, ((x - s[o]) * dx + (z - s[o + 1]) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - s[o] - dx * u, z - s[o + 1] - dz * u));
  }
  return best;
}

/** Записи всіх машин заїзду. */
export class Roads {
  private readonly cars = new Map<Car, RoadTracker>();
  private readonly hit = {} as GroundHit;
  private readonly l: number[] = [];
  private readonly u: number[] = [];
  private readonly f: number[] = [];

  constructor(readonly net: RoadNet, private readonly ground: Ground, private readonly walls: Walls | null) {}

  of(car: Car): RoadTracker {
    let t = this.cars.get(car);
    if (!t) this.cars.set(car, (t = new RoadTracker(this.net)));
    return t;
  }

  /** Тік машини: оновити запис і дати місце на маршруті. */
  track(car: Car): { at: number; s: number } | null {
    const t = this.of(car);
    car.axes(this.l, this.u, this.f);
    let wheels = 0;
    for (const w of car.wheels) if (w.contact) wheels++;
    t.update(car.pos, wheels >= 2, this.f[0], this.f[2], car.vel[0], car.vel[2], STEP);
    return t.at < 0 ? null : this.net.along(t.at, car.pos[0], car.pos[2]);
  }

  /** Повернути машину на її дорогу (R, застрягла, перекинулась, впала); others — місця решти машин. */
  reset(car: Car, others: Iterable<ArrayLike<number>>): boolean {
    const t = this.of(car);
    if (t.last < 0) this.track(car);
    const p = t.place(others, (x, y, z) => {
      const g = this.ground.height(x, z, y + 2, this.hit);
      return !!g && y - g.y < 2 && (!this.walls || wallGap(this.walls, x, y, z) > 1.5);
    });
    if (!p) return false;
    car.place(this.ground, p.x, p.y, p.z, p.dx, p.dz);
    t.reset(p.slice);
    return true;
  }
}
