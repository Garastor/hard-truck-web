/**
 * Маршрут заїзду по мережі зрізів траси (formats/trackData.ts — сегменти). Власна реконструкція (ГІПОТЕЗА щодо
 * того, як оригінал обирає шлях):
 * - з точки в точку — найкоротший шлях від старту до фінішу графом зрізів (Дейкстра): уздовж сегмента в обидва боки,
 *   переходи на інший сегмент — з кінця сегмента до JOIN м, з середини (розвилки) — до JOIN_MID м, якщо дорога
 *   дивиться в той самий бік (|cos| > 0,7);
 * - коло — від старту зрізами вперед, на кінці сегмента — на найближчий зріз іншого сегмента, до повернення на старт;
 *   розвилки посеред сегмента не беремо.
 *
 * Координати — як у файлах гри (z не дзеркалено).
 */
import { Path, type PathPoint } from './driver';
import type { TrackSlice, Vec3 } from '../formats/trackData';

/** Найбільша відстань між кінцем сегмента й зрізом, на який він переходить, м; з середини сегмента — JOIN_MID. */
const JOIN = 16;
const JOIN_MID = 6;

export interface Route {
  /** Індекси зрізів по порядку заїзду. */
  slices: number[];
  /** Маршрут замкнений (коло: після останнього — перший). */
  loop: boolean;
  /** Дійшли до фінішу (для заїзду з точки в точку). */
  finished: boolean;
  /** Скільки зрізів на початку — «позаду старту» (решітка; маршрут подовжено назад, `withRunUp`). */
  start?: number;
}

/**
 * Подовжити маршрут з точки в точку назад від старту на ~len м зрізами того самого сегмента (місце для решітки).
 * Кола не чіпаємо (решітка — на кінці кола).
 */
export function withRunUp(route: Route, slices: TrackSlice[], segments: number[], len = 70): Route {
  if (route.loop || route.slices.length < 2) return { ...route, start: 0 };
  let k = 0;
  const lo: number[] = [], hi: number[] = [];
  segments.forEach((n) => {
    lo.push(k);
    hi.push(k + n - 1);
    k += n;
  });
  const seg = (i: number) => lo.findIndex((a, s) => i >= a && i <= hi[s]);
  const a = route.slices[0], b = route.slices[1];
  const sa = seg(a);
  if (sa !== seg(b) || Math.abs(b - a) !== 1) return { ...route, start: 0 };
  const step = b - a;
  const back: number[] = [];
  let d = 0;
  for (let i = a - step; i >= lo[sa] && i <= hi[sa] && d < len; i -= step) {
    const prev = back.length ? back[back.length - 1] : a;
    d += dist(slices[i].pos, slices[prev].pos);
    back.push(i);
  }
  back.reverse();
  return { ...route, slices: [...back, ...route.slices], start: back.length };
}

const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** Найближчий до точки зріз. */
export function nearestSlice(slices: TrackSlice[], p: Vec3, dir?: Vec3): number {
  let best = 0;
  let bd = Infinity;
  slices.forEach((s, i) => {
    let d = dist(s.pos, p);
    // Перевага зрізам, що дивляться за напрямком (на перехрестях зрізи кількох доріг поруч).
    if (dir && Math.abs(dot(s.forward, dir)) < 0.5) d += 30;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

/**
 * Маршрут від точки старту з напрямком dir (вектор руху) до фінішу finish (null — до повернення на старт).
 * maxLen — запобіжник від нескінченного обходу.
 */
export function buildRoute(
  slices: TrackSlice[],
  segments: number[],
  start: Vec3,
  dir: Vec3,
  finish: Vec3 | null,
  maxLen = 20000,
): Route {
  const segOf = new Int32Array(slices.length);
  const segStart: number[] = [];
  let k = 0;
  segments.forEach((n, si) => {
    segStart.push(k);
    for (let i = 0; i < n; i++) segOf[k + i] = si;
    k += n;
  });
  const first = nearestSlice(slices, start, dir);
  if (finish) {
    const r = shortestRoute(slices, segOf, segStart, segments, first, dot(slices[first].forward, dir) >= 0 ? 1 : -1, finish);
    if (r) return { slices: r, loop: false, finished: true };
  }
  if (!finish) {
    // Коло: найкоротший шлях від зрізу трохи попереду старту назад до старту, без розвороту.
    const st = dot(slices[first].forward, dir) >= 0 ? 1 : -1;
    const sg = segOf[first];
    const lo = segStart[sg], hi = lo + segments[sg] - 1;
    const ahead = Math.max(lo, Math.min(hi, first + st * 10));
    const r = ahead !== first ? shortestRoute(slices, segOf, segStart, segments, ahead, st, slices[first].pos, false) : null;
    if (r && r.length > 20) {
      const head: number[] = [];
      for (let i = first; i !== ahead; i += st) head.push(i);
      // Останній зріз шляху — сам старт: коло замикається на ньому.
      if (r[r.length - 1] === first) r.pop();
      return { slices: [...head, ...r], loop: true, finished: false };
    }
  }
  // Напрямок за зрізами: уперед, якщо forward зрізу дивиться туди ж, що й старт.
  let step = dot(slices[first].forward, dir) >= 0 ? 1 : -1;
  const route: number[] = [first];
  const seen = new Set<number>([first]);
  let i = first;
  let finished = false;
  let loop = false;
  while (route.length < maxLen) {
    if (finish && route.length > 20 && dist(slices[i].pos, finish) < 12) {
      finished = true;
      break;
    }
    const s = segOf[i];
    const a = segStart[s];
    const b = a + segments[s] - 1;
    let next = i + step;
    if (next < a || next > b) {
      // Кінець сегмента: найближчий зріз іншого сегмента в той самий бік руху.
      const moveDir: Vec3 = step > 0 ? slices[i].forward : { x: -slices[i].forward.x, y: -slices[i].forward.y, z: -slices[i].forward.z };
      let best = -1;
      let bd = JOIN;
      for (let j = 0; j < slices.length; j++) {
        if (segOf[j] === s) continue;
        const d = dist(slices[i].pos, slices[j].pos);
        if (d >= bd) continue;
        const cosj = dot(slices[j].forward, moveDir);
        if (Math.abs(cosj) < 0.5) continue;
        // Тупик: з кінця сегмента рух одразу виходить за нього — не продовження.
        const sj = segOf[j];
        const nj = j + (cosj >= 0 ? 1 : -1);
        if (nj < segStart[sj] || nj >= segStart[sj] + segments[sj]) continue;
        bd = d;
        best = j;
      }
      if (best < 0) break;
      next = best;
      step = dot(slices[best].forward, moveDir) >= 0 ? 1 : -1;
    }
    if (next === first || (seen.has(next) && route.length > 20)) {
      loop = next === first || dist(slices[next].pos, slices[first].pos) < JOIN;
      break;
    }
    seen.add(next);
    route.push(next);
    i = next;
  }
  // Коло без явного повернення на перший зріз: кінець біля початку.
  if (!finished && !loop && !finish && dist(slices[route[route.length - 1]].pos, slices[first].pos) < JOIN) loop = true;
  return { slices: route, loop, finished };
}

/** Мінімальна купа за вартістю (для Дейкстри). */
class Heap {
  private readonly keys: number[] = [];
  private readonly vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(k: number, v: number): void {
    const ks = this.keys, vs = this.vals;
    let i = ks.length;
    ks.push(k);
    vs.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (ks[p] <= k) break;
      ks[i] = ks[p];
      vs[i] = vs[p];
      i = p;
    }
    ks[i] = k;
    vs[i] = v;
  }
  pop(): number {
    const ks = this.keys, vs = this.vals;
    const top = vs[0];
    const k = ks.pop()!;
    const v = vs.pop()!;
    if (ks.length) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= ks.length) break;
        const c = l + 1 < ks.length && ks[l + 1] < ks[l] ? l + 1 : l;
        if (ks[c] >= k) break;
        ks[i] = ks[c];
        vs[i] = vs[c];
        i = c;
      }
      ks[i] = k;
      vs[i] = v;
    }
    return top;
  }
}

/** Найкоротший шлях зрізами від first (рух step) до зрізу біля finish; null — недосяжно. */
function shortestRoute(
  slices: TrackSlice[],
  segOf: Int32Array,
  segStart: number[],
  segments: number[],
  first: number,
  step: number,
  finish: Vec3,
  allowReverse = true,
): number[] | null {
  const n = slices.length;
  // Сусіди по сітці 16 м.
  const cell = 16;
  const grid = new Map<string, number[]>();
  const key = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  slices.forEach((s, i) => {
    const k = key(s.pos.x, s.pos.z);
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  });
  const near = (i: number, r: number): number[] => {
    const p = slices[i].pos;
    const out: number[] = [];
    const cx = Math.floor(p.x / cell), cz = Math.floor(p.z / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const j of grid.get(`${cx + dx},${cz + dz}`) ?? []) if (segOf[j] !== segOf[i] && dist(p, slices[j].pos) < r) out.push(j);
    return out;
  };
  // Стан = зріз × напрямок (0: +1, 1: −1).
  const cost = new Float64Array(n * 2).fill(Infinity);
  const prev = new Int32Array(n * 2).fill(-1);
  const heap = new Heap();
  // Старт — за напрямком заїзду; зворотний бік — зі штрафом (якщо напрямок зрізу біля старту неоднозначний).
  const s0 = first * 2 + (step > 0 ? 0 : 1);
  cost[s0] = 0;
  heap.push(0, s0);
  if (allowReverse) {
    const s1 = s0 ^ 1;
    cost[s1] = 2000;
    heap.push(2000, s1);
  }
  let goal = -1;
  // Фініш може бути за кілька метрів убік від осі (Foothills — 14 м): ціль — і найближчий до нього зріз.
  const finishSlice = nearestSlice(slices, finish);
  while (heap.size) {
    const st = heap.pop();
    const i = st >> 1;
    const d = st & 1 ? -1 : 1;
    const c = cost[st];
    if ((i === finishSlice || dist(slices[i].pos, finish) < 12) && c > 50) {
      goal = st;
      break;
    }
    const relax = (j: number, dj: number, add: number) => {
      const sj = j * 2 + (dj > 0 ? 0 : 1);
      const nc = c + add;
      if (nc < cost[sj]) {
        cost[sj] = nc;
        prev[sj] = st;
        heap.push(nc, sj);
      }
    };
    const sg = segOf[i];
    const a = segStart[sg], b = a + segments[sg] - 1;
    const nx = i + d;
    const atEnd = nx < a || nx > b;
    if (!atEnd) relax(nx, d, dist(slices[i].pos, slices[nx].pos));
    const f = slices[i].forward;
    const m = { x: f.x * d, y: f.y * d, z: f.z * d };
    for (const j of near(i, atEnd ? JOIN : JOIN_MID)) {
      const cs = dot(slices[j].forward, m);
      if (Math.abs(cs) < 0.7) continue;
      relax(j, cs > 0 ? 1 : -1, dist(slices[i].pos, slices[j].pos) + 3);
    }
  }
  if (goal < 0) return null;
  const out: number[] = [];
  for (let st = goal; st >= 0; st = prev[st]) out.push(st >> 1);
  return out.reverse();
}

/**
 * Шлях для водіїв і прогресу гонки з маршруту зрізів: точки в координатах сцени (z дзеркально), «праворуч» —
 * відносно напрямку проїзду.
 */
export function routePath(slices: TrackSlice[], route: number[], loop: boolean): Path {
  const pts: PathPoint[] = route.map((i, k) => {
    const s = slices[i];
    // Напрямок проїзду через зріз: до наступного (на останньому — від попереднього); «праворуч» — відносно нього.
    const a = slices[route[Math.max(0, k - 1)]], b = slices[route[Math.min(route.length - 1, k + 1)]];
    const tx = b.pos.x - a.pos.x, tz = b.pos.z - a.pos.z;
    const sign = tx * s.forward.x + tz * s.forward.z < 0 ? -1 : 1;
    const l = Math.hypot(s.side.x, s.side.z) || 1;
    return {
      x: s.pos.x, y: s.pos.y, z: -s.pos.z,
      sx: (sign * s.side.x) / l, sz: (-sign * s.side.z) / l,
      half: Math.max(s.widths[0], s.widths[1]),
    };
  });
  return new Path(pts, loop);
}
