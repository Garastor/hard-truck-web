/**
 * Блискавки — як `Porsche.exe` (re/notes/nfs5/look.md §6м; реверс 0x45ccf0, 0x45cd90, 0x45cef0, 0x45df50,
 * 0x45e3d0, 0x45e550): спалах малюється не в текстурі хмар, а в **кольорах вершин купола** (змішані карти
 * `st*`/`sc*` 16×16) кожного шару неба.
 *
 * - **Гроза** — «гроза» доріжки атмосфери (`storm`): < 0,04 — немає; рівень 0/1/2 за межами 0,33/0,66. Поки
 *   спалаху немає, удар — з імовірністю dt·{1/30, 1/15, 1/10} за крок (dt = тіки/2, ≤ 64); тривалість
 *   round((1 + rand)·60) кроків. Точка: φ = rand, ρ = {0,4; 0,3; 0,2}[L] + rand·{0,2; 0,1; 0,1}[L],
 *   X = trunc(15·(½ − sin 2πφ·ρ/2)), Y = trunc(15·(½ + cos 2πφ·ρ/2)) — стовпець і рядок карти (вершина купола).
 * - **Малювальник шару**: запис [викликів N = 90, сегментів, f, пік 255, стартів на dt] з `RECORDS` — за рівнем
 *   список {0,0,1}/{1,1,2}/{2,3,4}, з нього елемент 0 (2/3) чи 2 (1/3). Сегмент — одна вершина (X+dx, Y+dy), dx і dy
 *   незалежно з таблиці рівня (`OFFSETS`); пік = round(rand·255), крок = max(1, round(2·пік / max(2, rand·90·f))).
 *   За виклик: N − 1; вільний сегмент стартує (якщо стартів < стартів·dt і N > 0) — нові dx, dy, межа ltmp, v = 0;
 *   активний: на піку крок міняє знак, v += крок, при v ≥ 0 канал = **min**(канал + v·dt, ltmp) (може й темнити).
 *   Карта щовиклику відновлюється зі знімка; поки спалах триває, змішування погоди A/B заморожене.
 * - **ltmp** — 7×7 у `Sky/<траса>.fsh` (лише Autobahn, Industrial): межа для (dx, dy) — піксель (рядок dx+3,
 *   стовпець dy+3); немає — 255.
 * Туман, тло й світло світу спалах не змінює. ГІПОТЕЗИ: виклик малювальника — 30 разів/с (в оригіналі — щокадру);
 * сегменти поза картою відкидаються (в оригіналі — перенос на наступний рядок / запис за межі); грім — не наш.
 */
import type { FshImage } from '../formats/fsh';

const GRID = 16;
/** Викликів малювальника за секунду (ГІПОТЕЗА: кадр оригіналу). */
export const LIGHTNING_CALLS = 30;

/** [викликів, сегментів, f, пік, стартів на dt] (0x5cf018). */
const RECORDS: [number, number, number, number, number][] = [
  [90, 35, 0.82, 255, 6],
  [90, 8, 0.68, 255, 5],
  [90, 80, 0.3, 255, 5],
  [90, 8, 0.26, 255, 5],
  [90, 33, 0.11, 255, 18],
];
const RECORD_LISTS = [
  [0, 0, 1],
  [1, 1, 2],
  [2, 3, 4],
];
/** Зсуви сегментів від точки удару за рівнем (0x5cf144, 32 значення; dx і dy — незалежно). */
const OFFSETS: number[][] = [
  [...Array(8).fill(0), ...Array(6).fill(1), 2, 2, ...Array(8).fill(0), ...Array(6).fill(-1), -2, -2],
  [...Array(8).fill(0), ...Array(5).fill(1), ...Array(11).fill(0), ...Array(5).fill(-1), 0, 0, 0],
  Array(32).fill(0),
];
const RHO_A = [0.4, 0.3, 0.2];
const RHO_B = [0.2, 0.1, 0.1];
const CHANCE = [1 / 30, 1 / 15, 1 / 10];
const SEGMENTS = 200;

/** Глобальний стан грози (спільний для шарів). */
export class Storm {
  level = 0;
  flash = false;
  x = 0;
  y = 0;
  private counter = 0;
  private end = 0;
  constructor(private readonly rand: () => number = Math.random) {}
  /** Крок за dt (кроки = тіки/2), гроза — `storm` доріжки атмосфери. */
  step(dt: number, storm: number): void {
    dt = Math.min(64, dt);
    this.counter += dt;
    if (this.flash) {
      if (this.counter > this.end) this.flash = false;
      return;
    }
    if (storm < 0.04) return;
    this.level = storm < 0.33 ? 0 : storm < 0.66 ? 1 : 2;
    if (this.rand() >= dt * CHANCE[this.level]) return;
    this.flash = true;
    this.end = this.counter + Math.round((1 + this.rand()) * 60);
    const phi = this.rand() * 2 * Math.PI;
    const rho = RHO_A[this.level] + this.rand() * RHO_B[this.level];
    const clamp = (v: number) => Math.trunc(Math.min(15, Math.max(0, v)));
    this.x = clamp(15 * (0.5 - (Math.sin(phi) * rho) / 2));
    this.y = clamp(15 * (0.5 + (Math.cos(phi) * rho) / 2));
  }
}

/** Межі ltmp (R, G, B за [dx+3][dy+3]); null — 255. */
export function ltmpLimits(im: FshImage | null): Uint8Array | null {
  if (!im || im.width < 7 || im.height < 7) return null;
  const out = new Uint8Array(49 * 3);
  for (let r = 0; r < 7; r++)
    for (let c = 0; c < 7; c++) for (let k = 0; k < 3; k++) out[(r * 7 + c) * 3 + k] = im.rgba[(r * im.width + c) * 4 + k];
  return out;
}

/** Малювальник одного шару: тримає знімок кольорів вершин (0…255, RGBA 16×16) і сегменти. */
export class LightningPainter {
  active = false;
  private snapshot = new Float32Array(GRID * GRID * 4);
  private calls = 0;
  private count = 0;
  private starts = 0;
  private f = 0;
  private readonly peak = new Float32Array(SEGMENTS);
  private readonly stepV = new Float32Array(SEGMENTS);
  private readonly v = new Float32Array(SEGMENTS);
  private readonly cell = new Int32Array(SEGMENTS);
  private readonly limit = new Int32Array(SEGMENTS);
  constructor(
    private readonly limits: Uint8Array | null,
    private readonly rand: () => number = Math.random,
  ) {}
  /**
   * Один виклик (0x45df50): `colors` — змішані кольори вершин шару (0…255), змінюються на місці. Повертає true, якщо
   * карту взято зі знімка (змішування погоди треба пропустити).
   */
  call(storm: Storm, colors: Float32Array, dt: number): boolean {
    if (this.active) {
      colors.set(this.snapshot);
      this.paint(storm, colors, dt);
      return true;
    }
    if (!storm.flash) return false;
    // Новий (під)спалах у точці удару: знімок, запис, сегменти; цього виклику не малює.
    this.snapshot.set(colors);
    const list = RECORD_LISTS[storm.level];
    const rec = RECORDS[list[this.rand() < 2 / 3 ? 0 : 2]];
    this.calls = rec[0];
    this.count = rec[1];
    this.f = rec[2];
    this.starts = rec[4];
    for (let i = 0; i < SEGMENTS; i++) {
      const peak = Math.round(this.rand() * 255);
      this.peak[i] = peak;
      this.stepV[i] = Math.max(1, Math.round((2 * peak) / Math.max(2, this.rand() * 90 * this.f)));
      this.v[i] = -1;
    }
    this.active = true;
    return true;
  }
  private paint(storm: Storm, colors: Float32Array, dt: number): void {
    this.calls--;
    let started = 0;
    let busy = false;
    const offsets = OFFSETS[storm.level];
    for (let i = 0; i < this.count; i++) {
      if (this.v[i] < 0) {
        if (started < this.starts * dt && this.calls > 0) {
          let dx = 0;
          let dy = 0;
          let x = 0;
          let y = 0;
          let ok = false;
          for (let t = 0; t < 8 && !ok; t++) {
            dx = offsets[Math.floor(this.rand() * 32)];
            dy = offsets[Math.floor(this.rand() * 32)];
            x = storm.x + dx;
            y = storm.y + dy;
            ok = x >= 0 && x < GRID && y >= 0 && y < GRID;
          }
          if (!ok) continue;
          started++;
          busy = true;
          this.cell[i] = y * GRID + x;
          this.limit[i] = (dx + 3) * 7 + (dy + 3);
          this.v[i] = 0;
          this.stepV[i] = Math.abs(this.stepV[i]);
        }
        continue;
      }
      if (this.v[i] >= this.peak[i] && this.stepV[i] > 0) this.stepV[i] = -this.stepV[i];
      this.v[i] += this.stepV[i];
      if (this.v[i] < 0) continue;
      busy = true;
      const o = this.cell[i] * 4;
      const add = this.v[i] * dt;
      for (let k = 0; k < 3; k++) {
        const lim = this.limits ? this.limits[this.limit[i] * 3 + k] : 255;
        colors[o + k] = Math.min(colors[o + k] + add, lim);
      }
    }
    if (!busy) this.active = false;
  }
}
