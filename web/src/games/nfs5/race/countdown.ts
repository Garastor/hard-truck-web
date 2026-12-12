/**
 * Відлік старту за оригіналом (віджет `0x417a60`, малювання `0x4184f0`; re/notes/nfs5/drive.md, раунд 29).
 *
 * Лічильник заїзду — 64 тіки/с з початку (разом зі стартовим прольотом). Віджет видно на тіках 256…448: цифри 3-2-1
 * по 64 тіки, кадр f = ⌊15·(p + 1)/64⌋ (p — тік у межах секунди). Рушати можна з тіку 449 (`0x49b090`), «Go» — лише
 * звук (коментатор). Графіка — `GameData/DashHud`: коло (`circlefull` / `circleoutline`), суцільні й контурні цифри
 * (`321go`, `321go2`); поверх — «приціл» через центр і затемнення «годинником».
 */
import type { Fsh, FshImage } from '../formats/fsh';

/** Початок відліку й старт заїзду, с від початку (тіки 256 і 448 по 64 за секунду). */
export const COUNTDOWN_SHOW = 256 / 64;
export const COUNTDOWN_GO = 448 / 64;

/** Файли графіки відліку (`DashHud/<файл>.fsh`). */
export const COUNTDOWN_FILES = ['circlefull', 'circleoutline', '321go', '321go2'].map((f) => `DashHud/${f}.fsh`);

export interface CountdownArt {
  fill: FshImage | null;
  outline: FshImage | null;
  /** Суцільні й контурні цифри «3», «2», «1». */
  solid: (FshImage | null)[];
  open: (FshImage | null)[];
}

/** Графіка з розібраних `circlefull`, `circleoutline`, `321go`, `321go2`. */
export function countdownArt(fill: Fsh | null, outline: Fsh | null, go: Fsh | null, go2: Fsh | null): CountdownArt {
  const img = (f: Fsh | null, name: string) => f?.images.find((i) => i.name.trim() === name.trim()) ?? null;
  return {
    fill: img(fill, 'circ') ?? fill?.images[0] ?? null,
    outline: img(outline, 'full') ?? outline?.images[0] ?? null,
    solid: [img(go, '3Sol'), img(go, '2Sol'), img(go2, '1Sol')],
    open: [img(go, '3OL'), img(go, '2OL'), img(go2, '1OL')],
  };
}

/** Масштаб і колір суцільної цифри за кадром f (таблиця ключів віджета з індексу 0x81). */
const SOLID: [number, number][] = [
  [0, 0], [0, 0], [0, 0], [0, 0], [0, 0],
  [8, 0x3f], [7, 0x3f], [6, 0x3f], [5, 0x3f],
  [4, 0x80], [3, 0x80], [2, 0x80],
  [1, 0xbf], [1, 0xbf],
  [1, 0x80], [1, 0x80],
];

/** Зображення FSH у полотно з кольором ARGB (множення, як вершинний колір Direct3D). */
function tinted(im: FshImage, argb: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = im.width;
  c.height = im.height;
  const g = c.getContext('2d')!;
  const px = new Uint8ClampedArray(im.rgba);
  const r = (argb >>> 16) & 255, gr = (argb >>> 8) & 255, b = argb & 255;
  for (let i = 0; i < px.length; i += 4) {
    px[i] = (px[i] * r) / 255;
    px[i + 1] = (px[i + 1] * gr) / 255;
    px[i + 2] = (px[i + 2] * b) / 255;
  }
  g.putImageData(new ImageData(px, im.width, im.height), 0, 0);
  return c;
}

export interface Countdown {
  /** Полотно поверх кадру (на весь екран, без подій миші). */
  element: HTMLCanvasElement;
  /** t — с від початку заїзду (`Race.time`). */
  update(t: number): void;
  dispose(): void;
}

export function createCountdown(art: CountdownArt): Countdown {
  const element = document.createElement('canvas');
  element.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:5';
  const g = element.getContext('2d')!;
  const white = (im: FshImage | null) => (im ? tinted(im, 0xffffff) : null);
  const fill = art.fill ? tinted(art.fill, 0xfab400) : null;
  const ring = art.outline ? tinted(art.outline, 0xfab400) : null;
  const solid = art.solid.map(white);
  const open = art.open.map(white);
  let shown = false;
  const update = (t: number) => {
    const tick = Math.floor(t * 64);
    const on = tick >= 256 && tick <= 448;
    if (!on) {
      if (shown) g.clearRect(0, 0, element.width, element.height);
      shown = false;
      element.hidden = true;
      return;
    }
    element.hidden = false;
    shown = true;
    const W = Math.round(element.clientWidth * devicePixelRatio) || innerWidth;
    const H = Math.round(element.clientHeight * devicePixelRatio) || innerHeight;
    if (element.width !== W || element.height !== H) {
      element.width = W;
      element.height = H;
    }
    g.clearRect(0, 0, W, H);
    // Спрайти мають розміри для 640×480 (ГІПОТЕЗА: на знімку 1024×768 коло ≈200 px = 128·1,6).
    const k = H / 480;
    const cx = W / 2, cy = H / 2;
    const idx = Math.min(2, Math.floor((tick - 256) / 64));
    const f = Math.floor((15 * ((tick % 64) + 1)) / 64);
    const draw = (c: HTMLCanvasElement | null, scale: number, alpha: number) => {
      if (!c || scale <= 0 || alpha <= 0) return;
      const w = c.width * k * scale, h = c.height * k * scale;
      g.globalAlpha = Math.min(1, alpha);
      g.drawImage(c, cx - w / 2, cy - h / 2, w, h);
    };
    // Затемнення «годинником» (`0x418910`): f + 1 з 16 секторів від центру, з верху за годинниковою стрілкою, чорне α 0,2
    // (точна геометрія трикутників — ГІПОТЕЗА).
    g.globalAlpha = 0x33 / 255;
    g.fillStyle = '#000';
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, Math.hypot(W, H), -Math.PI / 2, -Math.PI / 2 + ((f + 1) / 16) * Math.PI * 2);
    g.closePath();
    g.fill();
    // Коло: заливка α 0,25, контур α 0,5.
    draw(fill, 1, 0x3f / 255);
    draw(ring, 1, 0x80 / 255);
    // «Приціл»: дві лінії через центр, чорні α 0,5.
    g.globalAlpha = 0x80 / 255;
    g.fillRect(0, Math.round(cy), W, Math.max(1, Math.round(k / 1.6)));
    g.fillRect(Math.round(cx), 0, Math.max(1, Math.round(k / 1.6)), H);
    // Попередня цифра лишається, поки нова ще не з'явилась (f ≤ 4); її контур гасне як 256/f.
    if (idx > 0) {
      if (f <= 4) draw(solid[idx - 1], 1, 0x80 / 255);
      draw(open[idx - 1], 1, f >= 2 ? Math.floor(256 / f) / 255 : 0);
    }
    const [s, a] = SOLID[f];
    draw(solid[idx], s, a / 255);
    // Контурна цифра — пилка α (f & 7)·32, двічі за секунду.
    draw(open[idx], 1, ((f & 7) * 32) / 255);
    g.globalAlpha = 1;
  };
  return { element, update, dispose: () => element.remove() };
}
