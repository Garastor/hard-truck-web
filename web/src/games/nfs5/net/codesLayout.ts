/**
 * Розкладка панелі з'єднання (net/codes.ts) у css-пікселях: квадрат (камера, QR, код текстом) і поле тексту й кнопок.
 * Ландшафт — квадрат на всю висоту екрана ліворуч, портрет — на всю ширину згори; безпечні зони телефона (виріз,
 * смуга «додому») — поза полем тексту й поза клітинками QR.
 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Безпечні відступи екрана: верх, право, низ, ліво. */
export type Insets = [number, number, number, number];

export interface CodesLayout {
  portrait: boolean;
  square: Box;
  /** Частина квадрата поза смугою «додому» й вирізом — тут клітинки QR (квадрат, по центру вільного). */
  code: Box;
  side: Box;
}

const PAD = 12;
/** Найменше місце для тексту й кнопок: збоку (ширина) і знизу (висота) — у вікнах, близьких до квадрата. */
const SIDE_MIN_W = 250;
const SIDE_MIN_H = 270;

export function codesLayout(w: number, h: number, [t, r, b, l]: Insets): CodesLayout {
  const portrait = h > w;
  const s = Math.max(80, Math.floor(portrait ? Math.min(w, h - t - b - SIDE_MIN_H) : Math.min(h, w - l - r - SIDE_MIN_W)));
  const square: Box = portrait ? { x: Math.floor((w - s) / 2), y: t, w: s, h: s } : { x: l, y: 0, w: s, h: s };
  const x0 = Math.max(square.x, l);
  const x1 = Math.min(square.x + s, w - r);
  const y0 = Math.max(square.y, t);
  const y1 = Math.min(square.y + s, h - b);
  const c = Math.min(x1 - x0, y1 - y0);
  const code: Box = { x: x0 + (x1 - x0 - c) / 2, y: y0 + (y1 - y0 - c) / 2, w: c, h: c };
  // Під полем кнопок — не менше PAD до краю екрана (смуга «додому» вже дає відступ).
  const low = Math.max(b, PAD);
  const side: Box = portrait
    ? { x: l + PAD, y: square.y + s + PAD, w: w - l - r - 2 * PAD, h: h - low - square.y - s - PAD }
    : { x: square.x + s + PAD, y: t + PAD, w: w - r - square.x - s - 2 * PAD, h: h - low - t - PAD };
  return { portrait, square, code, side };
}
