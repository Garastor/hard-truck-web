/**
 * Дороги мінікарти з центрів зрізів траси (`trackSlices`, formats/slices.ts).
 *
 * Траса NFS5 — мережа доріг: сегменти зрізів ідуть у масиві підряд (`parseSlices().branches` — їхні довжини), і
 * кінець одного сегмента зазвичай далеко від початку наступного (на автобані 46 сегментів, стрибки 95 м…4,6 км).
 * Тож карта — не одна ламана, а окремі частини: ламана рветься, де сусідні зрізи далі за `MAX_STEP` (крок зрізу —
 * 6 м, найдовший у даних — 11 м на Монако 4). Колись (до 2026-12-13) усе йшло однією ламаною — карту перетинали
 * прямі між кінцями сегментів («павутина» на автобані).
 *
 * Кожна частина проріджується окремо (до ~400 точок на всю трасу, кінці частин зберігаються), а кінець частини,
 * що стикується з іншою дорогою (розвилка, з'їзд — до `JOIN` м), дотягується до найближчої точки тієї дороги, щоб
 * на розвилках не було щілин.
 *
 * Вихід — частини у координатах карти: (x, −z) парами, як малює `ui/hud.ts` (`drawMap`).
 */

/** Сусідні зрізи далі за це (м) — розрив між сегментами. */
export const MAX_STEP = 30;
/** Кінець частини ближче за це (м) до іншої дороги — дотягнути до неї. */
export const JOIN = 20;
/** Скільки точок на всю карту (проріджування). */
const BUDGET = 400;

export function mapRoads(slices: Float32Array): Float32Array[] {
  const n = Math.floor(slices.length / 3);
  if (n < 2) return [];
  const x = (k: number) => slices[k * 3];
  const z = (k: number) => -slices[k * 3 + 2];
  // Частини без розривів: [початок, кінець] включно.
  const runs: [number, number][] = [];
  let a = 0;
  for (let k = 1; k <= n; k++) {
    if (k === n || Math.hypot(x(k) - x(k - 1), z(k) - z(k - 1)) > MAX_STEP) {
      if (k - 1 > a) runs.push([a, k - 1]);
      a = k;
    }
  }
  const step = Math.max(1, Math.floor(n / BUDGET));
  /** Найближча до (px, pz) точка інших частин, якщо ближче за JOIN. */
  const near = (px: number, pz: number, self: number): [number, number] | null => {
    let best: [number, number] | null = null;
    let bd = JOIN * JOIN;
    runs.forEach(([s, e], r) => {
      if (r === self) return;
      for (let k = s; k <= e; k++) {
        const d = (x(k) - px) ** 2 + (z(k) - pz) ** 2;
        if (d < bd && d > 1e-6) {
          bd = d;
          best = [x(k), z(k)];
        }
      }
    });
    return best;
  };
  return runs.map(([s, e], r) => {
    const pts: number[] = [];
    const head = near(x(s), z(s), r);
    if (head) pts.push(head[0], head[1]);
    for (let k = s; k < e; k += step) pts.push(x(k), z(k));
    pts.push(x(e), z(e));
    const tail = near(x(e), z(e), r);
    if (tail) pts.push(tail[0], tail[1]);
    return new Float32Array(pts);
  });
}
