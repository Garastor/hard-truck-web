/**
 * Розвилки маршруту суперників (як оригінал, re/notes/nfs5/drive.md «Розвилки»):
 * - сегменти (`0x480900`): кінець сегмента ближче 16 м (XZ) до зрізу посеред іншого (далі 5 зрізів від його кінців)
 *   розрізає той сегмент на цьому зрізі — хвіст стає новим сегментом у кінці списку;
 * - вузли (`0x480b40`): кінці сегментів зрізів (початок — прапорець 0, кінець — 1), що лежать ближче 16 м у площині XZ,
 *   збираються у вузол (до 8 гілок) — по порядку сегментів, перший вільний кінець відкриває вузол; типова вага гілки —
 *   1 / (кількість гілок з тим самим прапорцем), ваги з `.jnc` (`formats/jnc.ts`) її замінюють;
 * - вибір (`0x40b650`): з гілок, прапорець яких відповідає напрямку руху (уперед — початки сегментів), випадковим r за
 *   складністю: 0–1 — пороги (2 гілки: важча (≥ 0,5) з імовірністю 0,55/0,7; 3 гілки: ≥ 0,4 до 0,4/0,5,
 *   0,3…0,4 до 0,7/0,8, < 0,3 — далі), 2 — рулетка за вагами.
 * Порт: маршрут суперника — основний маршрут, у якому на кожному вузлі з вибором гілку обирає правило; інша гілка
 * веде зрізами до вузла, де повертається на основний маршрут (`branchRoute`).
 */
import type { TrackSlice } from '../formats/trackData';
import type { JncNode } from '../formats/jnc';

/** Відстань кінців сегментів, що сходяться у вузол, м (`0x5b47b8` = 256 — квадрат). */
export const JUNCTION_RADIUS = 16;

export interface JunctionEnd {
  seg: number;
  /** 0 — початок сегмента (рух уперед зрізами), 1 — кінець (рух назад). */
  flag: 0 | 1;
  /** Зріз кінця. */
  slice: number;
  weight: number;
}

export interface Junctions {
  nodes: JunctionEnd[][];
  /** Вузол кінця сегмента: ключ seg·2 + flag; −1 — без вузла. */
  nodeOf: Int32Array;
  /** Межі сегментів: перший і останній зріз. */
  lo: number[];
  hi: number[];
  segOf: Int32Array;
}

/** Сегменти після розрізання в місцях примикання (`0x480900`): межі [lo, hi] зрізів. */
export function splitSegments(slices: TrackSlice[], segments: number[]): { lo: number[]; hi: number[] } {
  const lo: number[] = [], hi: number[] = [];
  let k = 0;
  for (const n of segments) {
    lo.push(k);
    hi.push(k + n - 1);
    k += n;
  }
  const r2 = JUNCTION_RADIUS * JUNCTION_RADIUS;
  const count = lo.length;
  for (let i = 0; i < count; i++) {
    for (const f of [0, 1]) {
      const p = slices[f ? hi[i] : lo[i]].pos;
      for (let j = 0; j < lo.length; j++) {
        if (j === i) continue;
        let best = -1, bd = Infinity;
        for (let s = lo[j]; s < hi[j]; s++) {
          const q = slices[s].pos;
          const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
          if (d < bd) {
            bd = d;
            best = s;
          }
        }
        if (bd < r2 && best - lo[j] > 5 && hi[j] - best > 5) {
          lo.push(best + 1);
          hi.push(hi[j]);
          hi[j] = best;
        }
      }
    }
  }
  return { lo, hi };
}

export function buildJunctions(slices: TrackSlice[], segments: number[], jnc?: JncNode[] | null): Junctions {
  const { lo, hi } = splitSegments(slices, segments);
  const segOf = new Int32Array(slices.length);
  lo.forEach((a, s) => {
    for (let i = a; i <= hi[s]; i++) segOf[i] = s;
  });
  const nseg = lo.length;
  const nodeOf = new Int32Array(nseg * 2).fill(-1);
  const nodes: JunctionEnd[][] = [];
  const end = (s: number, f: 0 | 1): JunctionEnd => ({ seg: s, flag: f, slice: f ? hi[s] : lo[s], weight: 0 });
  const r2 = JUNCTION_RADIUS * JUNCTION_RADIUS;
  for (let s = 0; s < nseg; s++) {
    for (const f of [0, 1] as const) {
      if (nodeOf[s * 2 + f] >= 0) continue;
      const seed = end(s, f);
      const list = [seed];
      const p = slices[seed.slice].pos;
      for (let s2 = 0; s2 < nseg; s2++) {
        for (const f2 of [0, 1] as const) {
          if (nodeOf[s2 * 2 + f2] >= 0 || (s2 === s && f2 === f) || list.length >= 8) continue;
          const e = end(s2, f2);
          const q = slices[e.slice].pos;
          if ((q.x - p.x) ** 2 + (q.z - p.z) ** 2 < r2) list.push(e);
        }
      }
      const ones = list.filter((e) => e.flag === 1).length;
      for (const e of list) e.weight = 1 / (e.flag === 1 ? ones : list.length - ones);
      for (const e of list) nodeOf[e.seg * 2 + e.flag] = nodes.length;
      nodes.push(list);
    }
  }
  if (jnc && jnc.length === nodes.length) nodes.forEach((list, i) => list.forEach((e, j) => (e.weight = jnc[i].weights[j])));
  return { nodes, nodeOf, lo, hi, segOf };
}

/** Пороги складності 0–1: дві гілки (`0x5cc390`), три (`0x5cc398`). */
const T2 = [0.55, 0.7];
const T3: [number, number][] = [[0.4, 0.7], [0.5, 0.8]];

/**
 * Вибір гілки з кандидатів (порядок вузла) за складністю 0…2 і випадковим r ∈ [0, 1) (`0x40b650`).
 * Без влучання (рівні ваги) — перший кандидат.
 */
export function chooseBranch(cands: JunctionEnd[], difficulty: number, r: number): JunctionEnd {
  const n = cands.length;
  if (n <= 1) return cands[0];
  if (difficulty >= 2) {
    let sum = 0;
    for (const c of cands) if (r <= (sum += c.weight)) return c;
    return cands[n - 1];
  }
  const d = Math.max(0, Math.round(difficulty));
  if (n === 2) return cands.find((c) => c.weight >= 0.5 === r <= T2[d]) ?? cands[0];
  if (n === 3) {
    const [a, b] = T3[d];
    return cands.find((c) => (r <= a && c.weight >= 0.4) || (r > a && r <= b && c.weight < 0.4 && c.weight >= 0.3) || (r > b && c.weight < 0.3)) ?? cands[0];
  }
  return cands[0];
}

/** Кінець сегмента, яким зріз i є (зріз — перший чи останній свого сегмента), інакше −1. */
function endKey(J: Junctions, i: number, f: 0 | 1): number {
  const s = J.segOf[i];
  return (f ? J.hi[s] : J.lo[s]) === i ? s * 2 + f : -1;
}

export interface BranchChoice {
  /** Індекс у маршруті, після якого маршрут перетинає вузол. */
  at: number;
  node: number;
  /** Обрана гілка відрізняється від основної. */
  other: boolean;
}

/**
 * Маршрут суперника з гілками: основний маршрут route (індекси зрізів), на кожному вузлі з вибором — гілка за
 * правилом `chooseBranch`. Інша гілка йде своїм сегментом до наступного вузла; якщо цей вузол лежить на основному
 * маршруті далі — маршрут повертається на нього, інакше на вузлі знову обирається гілка (до 12 сегментів), а
 * тупик — лишається основний маршрут. Гілки з вагою 0 не обираються (ГІПОТЕЗА: у даних — закриті дороги).
 */
export function branchRoute(
  route: number[], J: Junctions, difficulty: number, random: () => number, choices?: BranchChoice[],
): number[] {
  // Перетини вузлів основним маршрутом: вихід кінцем сегмента й вхід кінцем іншого сегмента того самого вузла.
  const cross: { k: number; node: number; flag: 0 | 1; entry: number }[] = [];
  for (let k = 0; k + 1 < route.length; k++) {
    const a = route[k], b = route[k + 1];
    if (J.segOf[a] === J.segOf[b]) continue;
    // Вхід у сегмент b: з початку (рух уперед, прапорець 0) чи з кінця (1).
    const flag: 0 | 1 = endKey(J, b, 0) >= 0 && (route[k + 2] === undefined || route[k + 2] === b + 1 || J.lo[J.segOf[b]] === J.hi[J.segOf[b]]) ? 0 : 1;
    const entry = endKey(J, b, flag);
    if (entry < 0) continue;
    const node = J.nodeOf[entry];
    const exit = endKey(J, a, 1) >= 0 ? J.nodeOf[endKey(J, a, 1)] : endKey(J, a, 0) >= 0 ? J.nodeOf[endKey(J, a, 0)] : -1;
    if (node < 0 || exit !== node) continue;
    cross.push({ k, node, flag, entry });
  }
  const out: number[] = [];
  let i = 0;
  for (let c = 0; c < cross.length; c++) {
    const x = cross[c];
    if (x.k < i) continue;
    const cands = J.nodes[x.node].filter((e) => e.flag === x.flag);
    const live = cands.filter((e) => e.weight > 0);
    if (live.length < 2) continue;
    const pick = chooseBranch(live, difficulty, random());
    const main = pick.seg * 2 + pick.flag === x.entry;
    choices?.push({ at: x.k, node: x.node, other: !main });
    if (main) continue;
    const alt = walk(J, pick, x.flag, cross, c, difficulty, random);
    if (!alt) continue;
    for (; i <= x.k; i++) out.push(route[i]);
    out.push(...alt.slices);
    i = cross[alt.rejoin].k + 1;
  }
  for (; i < route.length; i++) out.push(route[i]);
  return out;
}

/** Зрізи від гілки e до вузла на основному маршруті після перетину c (індекс перетину, де маршрут повертається). */
function walk(
  J: Junctions, e: JunctionEnd, flag: 0 | 1, cross: { k: number; node: number }[], c: number, difficulty: number, random: () => number,
): { slices: number[]; rejoin: number } | null {
  const slices: number[] = [];
  let cur = e;
  for (let depth = 0; depth < 12; depth++) {
    const s = cur.seg;
    if (cur.flag === 0) for (let j = J.lo[s]; j <= J.hi[s]; j++) slices.push(j);
    else for (let j = J.hi[s]; j >= J.lo[s]; j--) slices.push(j);
    const other = s * 2 + (1 - cur.flag);
    const node = J.nodeOf[other];
    if (node < 0) return null;
    const m = cross.findIndex((x, k) => k > c && x.node === node);
    if (m >= 0) return { slices, rejoin: m };
    const next = J.nodes[node].filter((x) => x.flag === flag && x.weight > 0 && x.seg * 2 + x.flag !== other);
    if (!next.length) return null;
    cur = chooseBranch(next, difficulty, random());
  }
  return null;
}
