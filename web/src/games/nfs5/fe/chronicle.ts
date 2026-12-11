/**
 * Хроніка Porsche (`FEData/Chron/*.fsh`; екрани `chronicle.lay`, `chroniclepicture.lay`, `chroniclemedia.lay`).
 * Підписів у даних немає — лише картинки. Ім'я файлу: `p` — фото («beauty shots»), `M` — преса («print media»);
 * літера сімейства (A — 356, B — 911, C — 914/928/Boxster, D — 924/944/968, E — гоночні; кнопки chronicle.lay),
 * дві цифри року (48 → 1948, 00 → 2000), номер і варіант (`pB651a` — 911, 1965, перше фото).
 *
 * FSH — атлас шматків (позиції `x/y` у файлі для складання не годяться): спершу 1–2 значки 41×25 (мініатюра; у
 * преси другий — *гіпотеза*: підсвічений), далі шматки рядками; ширини стовпців повторюються з рядка в рядок, тож
 * довжина рядка — найменший період ширин (±1 піксель; 4 шматки, у MC871a — 5; перевірено на всіх 177
 * файлах). Фото — 458 завширшки (128+128+128+74; зазвичай 286 заввишки), сторінки преси — 432…626 завширшки й
 * вищі (до 650); усе показується на ширину поля 458, вище за поле — гортається.
 */
import type { FeShapes } from './assets';

export type ChronKind = 'p' | 'M';

export interface ChronItem {
  file: string;
  kind: ChronKind;
  family: string;
  year: number;
}

/** Сімейства за кнопками chronicle.lay (callback → літера). */
export const CHRON_FAMILY: Record<string, string> = { 356: 'A', 911: 'B', 914: 'C', 924: 'D', RACEMODEL: 'E' };

export const CHRON_WIDTH = 458;

export function chronItems(names: string[]): ChronItem[] {
  const out: ChronItem[] = [];
  for (const file of names) {
    const m = /^([pM])([A-E])(\d\d)\d[a-z]$/.exec(file);
    if (!m) continue;
    const yy = Number(m[3]);
    out.push({ file, kind: m[1] as ChronKind, family: m[2], year: yy < 47 ? 2000 + yy : 1900 + yy });
  }
  return out.sort((a, b) => a.year - b.year || a.file.localeCompare(b.file));
}

const isIcon = (w: number, h: number) => w === 41 && h === 25;

/** Мініатюра 41×25 (перший значок файлу). */
export function chronIcon(sh: FeShapes): HTMLCanvasElement | null {
  for (let i = 0; i < sh.count; i++) {
    const s = sh.get(i)!;
    if (isIcon(s.image.width, s.image.height)) return s.canvas;
  }
  return null;
}

/**
 * Шматків у рядку: найменше k ≥ 2, за якого другий рядок повторює ширини першого (±1 піксель). Останній рядок
 * сторінки преси може мати інші ширини (MA601a — нижня смуга 118+138+105+97).
 */
export function chronColumns(widths: number[]): number {
  for (let k = 2; 2 * k <= widths.length; k++) {
    let ok = true;
    for (let i = 0; i < k && ok; i++) ok = Math.abs(widths[i] - widths[i + k]) <= 1;
    if (ok) return k;
  }
  return widths.length;
}

/** Рядки сторінки: розміри шматків (без значків). */
export function chronRows<T extends { width: number; height: number }>(sizes: T[]): T[][] {
  const tiles = sizes.filter((t) => !isIcon(t.width, t.height));
  const k = chronColumns(tiles.map((t) => t.width));
  const rows: T[][] = [];
  for (let i = 0; i < tiles.length; i += k) rows.push(tiles.slice(i, i + k));
  return rows;
}

/** Складена картинка: рядки шматків, ширина — найширший рядок. */
export function composeChron(sh: FeShapes): HTMLCanvasElement {
  const shapes = Array.from({ length: sh.count }, (_, i) => sh.get(i)!);
  const rows = chronRows(shapes.map((s) => ({ width: s.image.width, height: s.image.height, canvas: s.canvas })));
  const c = document.createElement('canvas');
  c.width = Math.max(1, ...rows.map((r) => r.reduce((a, t) => a + t.width, 0)));
  c.height = Math.max(1, rows.reduce((a, r) => a + Math.max(...r.map((t) => t.height)), 0));
  const g = c.getContext('2d')!;
  let y = 0;
  for (const r of rows) {
    let x = 0;
    for (const t of r) {
      g.drawImage(t.canvas, x, y);
      x += t.width;
    }
    y += Math.max(...r.map((t) => t.height));
  }
  return c;
}
