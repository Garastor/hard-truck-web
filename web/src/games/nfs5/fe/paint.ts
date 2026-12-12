/**
 * Кольори фарбування за оригіналом (re/notes/nfs5/fe.md «Редактор власного кольору й списки фарби»):
 * список `NFS5.ColorBox` — N кольорів палітри `nfs5.car`, потім «custom...» (рядок 611, лише з `allowcustom=1`;
 * відкриває редактор 610), потім непорожні з 8 власних кольорів гравця (спільні для всіх списків і машин, у профілі).
 * Кроки ◂▸ «custom...» пропускають (0x4b95a0). Модель редактора — HLS (0x4d8900 / 0x4d8bd0).
 *
 * Колір у збереженнях — номер у палітрі або власний колір 0xRRGGBB (в оригіналі машина зберігає ARGB; номер палітри —
 * спосіб порту не губити зв'язок зі списком).
 */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export const SLOT_COUNT = 8;
/** 8 власних кольорів (0xRRGGBB; null — порожня клітинка). */
export type ColorSlots = (number | null)[];

export const rgbInt = (c: Rgb): number => ((c.r & 255) << 16) | ((c.g & 255) << 8) | (c.b & 255);
export const intRgb = (v: number): Rgb => ({ r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 });
export const rgbCss = (c: Rgb): string => `rgb(${c.r},${c.g},${c.b})`;

/** Порожні 8 клітинок або збережені (довжина й тип перевіряються). */
export function normSlots(v: unknown): ColorSlots {
  const a = Array.isArray(v) ? v : [];
  return Array.from({ length: SLOT_COUNT }, (_, i) => (typeof a[i] === 'number' && a[i] >= 0 && a[i] <= 0xffffff ? (a[i] as number) : null));
}

/** HLS → RGB (H, S, L у 0…1; канали — trunc(x·255), як 0x4d8900). */
export function hlsToRgb(h: number, s: number, l: number): Rgb {
  const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s;
  const m1 = 2 * l - m2;
  const ch = (hue: number) => {
    let x = hue - Math.floor(hue);
    x *= 6;
    if (x < 1) return m1 + (m2 - m1) * x;
    if (x < 3) return m2;
    if (x < 4) return m1 + (m2 - m1) * (4 - x);
    return m1;
  };
  const v = (x: number) => Math.max(0, Math.min(255, Math.trunc(x * 255)));
  if (s === 0) return { r: v(l), g: v(l), b: v(l) };
  return { r: v(ch(h + 1 / 3)), g: v(ch(h)), b: v(ch(h - 1 / 3)) };
}

/** RGB → HLS (0x4d8bd0): відтінок, насиченість, яскравість у 0…1. */
export function rgbToHls(c: Rgb): { h: number; s: number; l: number } {
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return { h: 0, s: 0, l };
  const d = mx - mn;
  const s = l <= 0.5 ? d / (mx + mn) : d / (2 - mx - mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h / 6, s, l };
}

/** Що вибрано пунктом списку. */
export type ColorPick = { kind: 'palette'; index: number } | { kind: 'custom' } | { kind: 'slot'; rgb: number };

const filled = (slots: ColorSlots) => slots.filter((x): x is number => x !== null);

/**
 * Список кольорів ColorBox: `palette` — N кольорів, `custom` — `allowcustom`; поточне значення — номер палітри
 * (`index`) або власний колір (`rgb`, перемагає номер).
 */
export function colorList(
  palette: Rgb[],
  slots: ColorSlots,
  custom: boolean,
  cur: { index: number; rgb?: number | null },
  name: (i: number) => string,
  customLabel: string,
): { labels: string[]; swatches: string[]; index: number; skip?: number } {
  const n = palette.length;
  const labels = palette.map((_, i) => name(i));
  const swatches = palette.map(rgbCss);
  if (!custom) return { labels, swatches, index: Math.max(0, Math.min(n - 1, cur.index)) };
  const own = filled(slots);
  labels.push(customLabel, ...own.map((_, k) => `${customLabel.replace(/\.+$/, '')} ${k + 1}`));
  swatches.push('', ...own.map((v) => rgbCss(intRgb(v))));
  let index = Math.max(0, Math.min(n - 1, cur.index));
  if (cur.rgb !== undefined && cur.rgb !== null) {
    const k = own.indexOf(cur.rgb);
    index = k >= 0 ? n + 1 + k : n;
  }
  return { labels, swatches, index, skip: n };
}

/** Пункт `i` списку з `n` кольорами палітри. */
export function pickColor(i: number, n: number, slots: ColorSlots): ColorPick {
  if (i < n) return { kind: 'palette', index: i };
  if (i === n) return { kind: 'custom' };
  const v = filled(slots)[i - n - 1];
  return v === undefined ? { kind: 'palette', index: 0 } : { kind: 'slot', rgb: v };
}
