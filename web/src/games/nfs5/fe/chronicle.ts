/**
 * Хроніка Porsche (`FEData/Chron/*.fsh`; екрани `chronicle.lay`, `chroniclepicture.lay`, `chroniclemedia.lay`).
 * Підписів у даних немає — лише картинки. Ім'я файлу: `p` — фото («beauty shots»), `M` — преса («print media»);
 * літера сімейства (A — 356, B — 911, C — гоночні, D — 924/944/968, E — 914/928/Boxster; кнопки chronicle.lay),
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

/**
 * Сімейства за кнопками chronicle.lay (рядок 0x5b8b04 `"CBADE"` — порядок race, 911, 356, 924, 914): літера файлів,
 * мініатюри таблиці `Chron/<icons>.fsh`, ролик смужки й екрана відео, перший рік (повзунок стрибає на нього при
 * виборі), останній рік повзунка (0x5089f0: 2000, у 911 — 2001).
 */
export interface ChronFamily {
  callback: string;
  letter: string;
  icons: string;
  movie: number;
  first: number;
  last: number;
}

export const CHRON_FAMILIES: ChronFamily[] = [
  { callback: 'RACEMODEL', letter: 'C', icons: 'iconsRace', movie: 5, first: 1954, last: 2000 },
  { callback: '911', letter: 'B', icons: 'icons911', movie: 3, first: 1965, last: 2001 },
  { callback: '356', letter: 'A', icons: 'icons356', movie: 1, first: 1948, last: 2000 },
  { callback: '924', letter: 'D', icons: 'icons924', movie: 2, first: 1976, last: 2000 },
  { callback: '914', letter: 'E', icons: 'icons914', movie: 4, first: 1970, last: 2000 },
];

/** Перший рік повзунка (Chronicle.Year). */
export const CHRON_FIRST_YEAR = 1948;

/** Мініатюра таблиці: номери зображень у `icons*.fsh` (сіра — звичайна, кольорова — під мишею) і підпис (вкладення 0x6F сірої). */
export interface ChronThumb {
  gray: number;
  colour: number;
  text?: string;
}

/** Рядки таблиці: p — фото (beauty shots), m — преса (print media), v — відео (не малюється). */
export type ChronRowKind = 'p' | 'm' | 'v';
export type ChronIndex = Map<number, Record<ChronRowKind, ChronThumb[]>>;

const fullYear = (yy: number) => (yy < 47 ? 2000 + yy : 1900 + yy);

/**
 * Індекс мініатюр (0x506fe0): зображення 88×58 парами (сіре, кольорове) з іменем `yyT` (T — p/m/v); порядок пар
 * одного року й типу — варіант 0, 1, 2… (літери a, b, c файлів).
 */
export function chronIndex(images: { name: string; text?: string }[]): ChronIndex {
  const idx: ChronIndex = new Map();
  for (let i = 0; i + 1 < images.length; i += 2) {
    const m = /^(\d\d)([pmv])/.exec(images[i].name);
    if (!m) continue;
    const year = fullYear(Number(m[1]));
    let e = idx.get(year);
    if (!e) idx.set(year, (e = { p: [], m: [], v: [] }));
    e[m[2] as ChronRowKind].push({ gray: i, colour: i + 1, ...(images[i].text ? { text: images[i].text } : {}) });
  }
  return idx;
}

/** Колонки таблиці від року повзунка (0x507990): рік займає стільки колонок, скільки має варіантів (принаймні одну). */
export function chronTableColumns(idx: ChronIndex, start: number, n = 5): { year: number; variant: number }[] {
  const out: { year: number; variant: number }[] = [];
  for (let year = start; out.length < n; year++) {
    const e = idx.get(year);
    const count = Math.max(1, e ? Math.max(e.p.length, e.m.length, e.v.length) : 0);
    for (let v = 0; v < count && out.length < n; v++) out.push({ year, variant: v });
  }
  return out;
}

/**
 * Картинки клітинки (0x5074a0): `Chron/<p|M><літера><yy><n><варіант>.fsh`, n = 1…4 підряд до першого відсутнього.
 * `names` — імена файлів без `.fsh` (регістр як у теці).
 */
export function chronCellFiles(names: readonly string[], kind: 'p' | 'M', letter: string, year: number, variant: number): string[] {
  const have = new Set(names.map((x) => x.toLowerCase()));
  const yy = String(year % 100).padStart(2, '0');
  const out: string[] = [];
  for (let n = 1; n <= 4; n++) {
    const f = `${kind}${letter}${yy}${n}${String.fromCharCode(97 + variant)}`;
    if (!have.has(f.toLowerCase())) break;
    out.push(names.find((x) => x.toLowerCase() === f.toLowerCase())!);
  }
  return out;
}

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
