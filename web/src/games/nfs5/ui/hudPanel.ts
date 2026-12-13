/**
 * Панель накладок заїзду оригіналу — `HBillBoard` (ctor `0x41a510`, малювання `0x41a7a0`; re/notes/nfs5/fe.md
 * «Меню паузи»): темні смуги згори й знизу, тіло — градієнт від золотаво-кремового до сіро-блакитного, заголовок
 * праворуч у верхній смузі; розгортається по висоті за ~5 кадрів. Спільна для меню паузи (ui/pauseMenu.ts) і табло
 * підсумків (ui/billboards.ts). Координати — кадр 640×480.
 */
import type { FeFont } from '../fe/font';

export const HUD_W = 640;
export const HUD_H = 480;
/** Панель і її смуги (знімок: тонована частина з y 101, нижня смуга з 360). */
export const PANEL = { x: 69, y: 74, w: 501, h: 307, bandTop: 27, bandBottom: 21 };
/** Висота, з якої панель розгортається, і час розгортання (≈5 кадрів оригіналу), с. */
export const OPEN_FROM = 40;
export const OPEN_TIME = 0.09;
export const TITLE = { right: 561, y: 89 };
export const FONT_BUTTON = 'Univers11b.ffn';
export const FONT_TITLE = 'Univers14b.ffn';
/** Слоти `fesfx.bnk`: поява/зникнення накладки заїзду й кнопки `HButtonVisual`. */
export const SFX_OVERLAY = 4;
export const SFX_BUTTON = 9;

/** Перетворення кадру 640×480 у пікселі полотна. */
export interface HudView {
  scale: number;
  ox: number;
  oy: number;
}

/**
 * Розміри полотна на весь екран і перетворення: на ПК — рівномірний масштаб кадру `min(W/640, H/480)`, на телефоні
 * (є сенсорні кнопки) — за самою панеллю на всю висоту, щоб кнопки й текст були під палець.
 */
export function layoutHud(canvas: HTMLCanvasElement, touch: boolean): HudView {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = window.innerWidth;
  const ch = window.innerHeight;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  // Телефон: панель — на весь екран, але поза бровкою й заокругленими кутами (env(safe-area-inset-*)).
  const [l, r, t, b] = touch ? safeInsets() : [0, 0, 0, 0];
  const aw = cw - l - r, ah = ch - t - b;
  const s = touch ? Math.min(aw / (PANEL.w + 20), ah / (PANEL.h + 12)) : Math.min(cw / HUD_W, ch / HUD_H);
  const cx = touch ? PANEL.x + PANEL.w / 2 : HUD_W / 2;
  const cy = touch ? PANEL.y + PANEL.h / 2 : HUD_H / 2;
  return { scale: s * dpr, ox: (l + aw / 2 - cx * s) * dpr, oy: (t + ah / 2 - cy * s) * dpr };
}

/** Відступи безпечної зони екрана (бровка, кути) у CSS px: ліво, право, верх, низ. */
function safeInsets(): [number, number, number, number] {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const v = [cs.paddingLeft, cs.paddingRight, cs.paddingTop, cs.paddingBottom].map((x) => parseFloat(x) || 0) as [number, number, number, number];
  probe.remove();
  return v;
}

/** Точка екрана (CSS px) → кадр 640×480. */
export function hudPoint(canvas: HTMLCanvasElement, v: HudView, clientX: number, clientY: number): [number, number] {
  const dpr = canvas.width / Math.max(1, window.innerWidth);
  return [(clientX * dpr - v.ox) / v.scale, (clientY * dpr - v.oy) / v.scale];
}

/**
 * Панель з розгортанням k ∈ [0; 1]: тіло, смуги, рамка й заголовок. Повертає верх і висоту панелі в цю мить.
 */
export function drawHudPanel(g: CanvasRenderingContext2D, k: number, title: string, fontTitle: FeFont | null): { y: number; h: number } {
  const { x, w, bandTop, bandBottom } = PANEL;
  const h = Math.round(OPEN_FROM + (PANEL.h - OPEN_FROM) * Math.min(1, k));
  const y = Math.round(PANEL.y + (PANEL.h - h) / 2);
  // Тіло: золотаво-кремове (α 0,7) → сіро-блакитне (α 0,5) — реверс; стопи підібрано за знімком (ГІПОТЕЗА).
  const body = g.createLinearGradient(0, y + bandTop, 0, y + h - bandBottom);
  body.addColorStop(0, 'rgba(250,215,140,0.62)');
  body.addColorStop(0.55, 'rgba(205,195,140,0.55)');
  body.addColorStop(1, 'rgba(150,160,175,0.5)');
  g.fillStyle = body;
  g.fillRect(x, y + bandTop, w, Math.max(0, h - bandTop - bandBottom));
  // Смуги: білий полиск на краю, далі темні (знімок: 243 → 33 згори, 133 → 22 знизу).
  const top = g.createLinearGradient(0, y, 0, y + bandTop);
  top.addColorStop(0, 'rgba(235,225,225,0.9)');
  top.addColorStop(0.15, 'rgba(140,128,128,0.92)');
  top.addColorStop(0.55, 'rgba(52,36,36,0.95)');
  top.addColorStop(1, 'rgba(30,20,22,0.97)');
  g.fillStyle = top;
  g.fillRect(x, y, w, bandTop);
  const by = y + h - bandBottom;
  const bot = g.createLinearGradient(0, by, 0, by + bandBottom);
  bot.addColorStop(0, 'rgba(133,127,131,0.9)');
  bot.addColorStop(0.4, 'rgba(60,48,54,0.95)');
  bot.addColorStop(1, 'rgba(22,16,20,0.97)');
  g.fillStyle = bot;
  g.fillRect(x, by, w, bandBottom);
  // М'яка рамка по боках.
  g.fillStyle = 'rgba(20,14,16,0.8)';
  g.fillRect(x - 1, y, 1, h);
  g.fillRect(x + w, y, 1, h);
  if (fontTitle && title) drawCorner(g, fontTitle, title, 'top', 'right', y, h);
  return { y, h };
}

/** Відступ напису від бокового краю рамки (заголовок оригіналу: правий край 561 = 570 − 9). */
export const CORNER_MARGIN = PANEL.x + PANEL.w - TITLE.right;

/**
 * Напис у кутку рамки: верхня смуга — по центру заголовка оригіналу (y 89), нижня — по центру смуги; один відступ
 * від краю для всіх чотирьох кутів, щоб написи стояли однаково.
 */
export function drawCorner(g: CanvasRenderingContext2D, font: FeFont, text: string, band: 'top' | 'bottom', side: 'left' | 'right', y: number, h: number): void {
  if (!text) return;
  const cy = band === 'top' ? y + (TITLE.y - PANEL.y) : y + h - PANEL.bandBottom / 2;
  const x = side === 'left' ? PANEL.x + CORNER_MARGIN : PANEL.x + PANEL.w - CORNER_MARGIN - font.measure(text);
  font.draw(g, text, x, Math.round(cy - font.height / 2), '#ffffff');
}
