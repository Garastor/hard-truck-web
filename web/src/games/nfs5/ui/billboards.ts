/**
 * Табло підсумків після фінішу — черга накладок `HBillBoard` оригіналу (`0x426c90`, черга `0x60c9c4`, `0x425950`;
 * re/notes/nfs5/fe.md «Після фінішу»). Видно лише перше табло; воно закривається пробілом (тут ще й дотиком) або
 * само через 640 тіків (10 с), тоді з'являється наступне (звук слоту 4). Табло без кнопок.
 *  - медаль (`0x41caf0`, `0x41d050`): лише місця 1–3 — коло `circlefull`, обідок `circleoutline`, дуга `congrats1`
 *    і цифра (`congrats3/4`), тонована: 1 — (255,190,2), 2 — (180,180,180), 3 — (195,100,5); проявляється за 2 с,
 *    зникає сама за 3 с; наступне табло пускає вже через 2,75 с (накладаються);
 *  - таблиця (`0x42bcd0` результати, `0x433830` рекорди, `0x431860` залік): заголовок у смузі, рядки до 8, рядок
 *    гравця підсвічено; унизу — підказки 18100 «Esc — вихід» і 18101 «пробіл — продовжити».
 * Коли черга спорожніла — `onEmpty` (з'являється панель повтору).
 */
import type { FileSource } from '@shared/source';
import { parseFfn } from '../formats/ffn';
import { parseFsh, type FshImage } from '../formats/fsh';
import { feePath } from '../fe/assets';
import { FeFont } from '../fe/font';
import { initSfx, playSfx } from '../fe/sfx';
import { CORNER_MARGIN, FONT_BUTTON, FONT_TITLE, HUD_H, HUD_W, OPEN_TIME, PANEL, SFX_BUTTON, SFX_OVERLAY, drawCorner, drawHudPanel, hudPoint, layoutHud, type HudView } from './hudPanel';

export interface TableBoard {
  kind: 'table';
  title: string;
  /** Другий рядок (режим: «Одиночна гра», «Виліт»…) — у верхній смузі ліворуч. */
  subtitle?: string;
  columns: { label: string; w: number }[];
  rows: string[][];
  /** Рядок гравця (підсвічено). */
  highlight?: number;
  /** Не закривається сама (мережа, Factory Driver). */
  sticky?: boolean;
}
export interface MedalBoard {
  kind: 'medal';
  place: number;
}
export type Board = TableBoard | MedalBoard;

/** Автозакриття табло, с (0x280 тіків). */
export const BOARD_AUTO = 10;
/** Медаль: проява, кінець, коли пускає наступне табло, с (128, 192, 176 тіків). */
export const MEDAL_FADE = 2;
export const MEDAL_END = 3;
export const MEDAL_NEXT = 2.75;
/** Колір цифри медалі за місцем (`0x5b2a18`). */
export const MEDAL_TINT = ['rgb(255,190,2)', 'rgb(180,180,180)', 'rgb(195,100,5)'];
const ROW_H = 22;

export interface BillboardHints {
  exit: string;
  next: string;
}

export interface Billboards {
  /** Показати чергу табло (попередня скидається). */
  show(boards: Board[]): void;
  /** Закрити поточне (пробіл, дотик). */
  skip(): void;
  readonly active: boolean;
  /** Крок часу, с (у кадрі гри; пауза повтору таблиць не зупиняє — як в оригіналі, тіки HUD). */
  update(dt: number): void;
  dispose(): void;
}

/** Картинка FSH у полотно; tint — цифра медалі: біла форма, зафарбована кольором місця. */
const imageCanvas = (im: FshImage, tint?: string): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = im.width;
  c.height = im.height;
  const g = c.getContext('2d')!;
  g.putImageData(new ImageData(new Uint8ClampedArray(im.rgba), im.width, im.height), 0, 0);
  if (tint) {
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = tint;
    g.fillRect(0, 0, im.width, im.height);
  }
  return c;
};

export function createBillboards(
  source: FileSource,
  opts: { touch: () => boolean; hints: BillboardHints; onEmpty: () => void; onExit?: () => void; sfxVolume?: number },
): Billboards {
  const canvas = document.createElement('canvas');
  canvas.className = 'nfs5-boards';
  const style = document.createElement('style');
  style.textContent = `.nfs5-boards { position: fixed; inset: 0; width: 100vw; height: 100vh; height: 100dvh; z-index: 38;
    touch-action: none; user-select: none; -webkit-user-select: none; }
    .nfs5-boards[hidden] { display: none; }`;
  document.head.append(style);
  canvas.hidden = true;
  document.body.append(canvas);
  const g = canvas.getContext('2d')!;
  initSfx(source, opts.sfxVolume ?? 1);

  let fontBtn: FeFont | null = null;
  let fontTitle: FeFont | null = null;
  void Promise.all([
    source.read(feePath('Art', FONT_BUTTON)).then((b) => (fontBtn = new FeFont(parseFfn(b)))),
    source.read(feePath('Art', FONT_TITLE)).then((b) => (fontTitle = new FeFont(parseFfn(b)))),
  ]).catch(() => undefined);
  // Медаль: картинки DashHud (лівий верхній кут — від'ємне поле extra FSH, у кадрі 640×480). Усі текстури кіл —
  // 128×128, але контур і дуга мають кут (246,168), а заливка — (256,176): прямокутник, симетричний щодо центру
  // кадру (320,240), — 148×144 і 128×128. Тож кожен спрайт розтягуємо на свій симетричний прямокутник — центри
  // збігаються (ГІПОТЕЗА: функцію малювання медалі не розбирали; з рідним розміром контур з'їжджав на 10×8 пікс).
  type Sprite = { c: HTMLCanvasElement; x: number; y: number; w: number; h: number };
  const medal: { full?: Sprite; outline?: Sprite; arc?: Sprite; digits: Sprite[] } = { digits: [] };
  const sprite = (im: FshImage, tint?: string, fit = false): Sprite => {
    const x = -im.extra[0], y = -im.extra[1];
    return { c: imageCanvas(im, tint), x, y, w: fit ? HUD_W - 2 * x : im.width, h: fit ? HUD_H - 2 * y : im.height };
  };
  const fsh = (name: string) => source.read(`DashHud/${name}.fsh`).then(parseFsh).then((f) => f.images);
  void Promise.all([fsh('circlefull'), fsh('circleoutline'), fsh('congrats1'), fsh('congrats3'), fsh('congrats4')])
    .then(([full, outline, arc, c3, c4]) => {
      medal.full = full[0] && sprite(full[0], undefined, true);
      medal.outline = outline[0] && sprite(outline[0], undefined, true);
      medal.arc = arc[0] && sprite(arc[0], undefined, true);
      const one = c3.find((i) => i.name.startsWith('1'));
      const two = c4.find((i) => i.name.startsWith('2'));
      const three = c4.find((i) => i.name.startsWith('3'));
      medal.digits = [one, two, three].map((im, k) => (im ? sprite(im, MEDAL_TINT[k]) : null)).filter((s): s is Sprite => !!s);
    })
    .catch(() => undefined);

  let queue: Board[] = [];
  /** Кнопки нижньої смуги (телефон), у кадрі 640×480. */
  let buttons: { id: 'exit' | 'next'; x: number; y: number; w: number; h: number }[] = [];
  /** Час поточного табло, с; друге (після медалі) — накладається. */
  let t = 0;
  let view: HudView = { scale: 1, ox: 0, oy: 0 };
  const layout = () => (view = layoutHud(canvas, opts.touch()));

  const cur = () => queue[0] ?? null;
  const advance = () => {
    queue.shift();
    t = 0;
    if (!queue.length) {
      canvas.hidden = true;
      playSfx(SFX_OVERLAY);
      opts.onEmpty();
      return;
    }
    playSfx(SFX_OVERLAY);
  };

  const drawTable = (b: TableBoard, k: number) => {
    const { y, h } = drawHudPanel(g, k, b.title, fontTitle);
    if (k < 1 || !fontBtn) return;
    // Усі чотири кути рамки — одним шрифтом заголовка, на одному відступі (drawCorner).
    if (b.subtitle && fontTitle) drawCorner(g, fontTitle, b.subtitle, 'top', 'left', y, h);
    const total = b.columns.reduce((s, c) => s + c.w, 0);
    const x0 = Math.round(PANEL.x + (PANEL.w - total) / 2);
    const y0 = y + PANEL.bandTop + 10;
    const cell = (text: string, x: number, w: number, yy: number, color: string, shadow: boolean) => {
      // Не влазить — відкидаємо цілі слова з кінця (не обрізаємо посеред слова); одне слово — по літерах.
      let s = text;
      while (s.includes(' ') && fontBtn!.measure(s) > w - 6) s = s.slice(0, s.lastIndexOf(' '));
      while (s.length > 1 && fontBtn!.measure(s) > w - 6) s = s.slice(0, -1);
      if (shadow) fontBtn!.draw(g, s, x + 4, yy + 1, 'rgba(0,0,0,0.6)');
      fontBtn!.draw(g, s, x + 3, yy, color);
    };
    let x = x0;
    // Без підписів колонок (повідомлення HInfo) — без смуги заголовка.
    if (b.columns.some((c) => c.label)) {
      g.fillStyle = 'rgba(30,20,22,0.55)';
      g.fillRect(x0, y0 - 3, total, ROW_H - 2);
    }
    for (const c of b.columns) {
      cell(c.label, x, c.w, y0, 'rgb(250,180,0)', false);
      x += c.w;
    }
    b.rows.slice(0, 8).forEach((r, i) => {
      const yy = y0 + ROW_H * (i + 1);
      const hot = i === b.highlight;
      if (hot) {
        g.fillStyle = 'rgba(250,180,0,0.75)';
        g.fillRect(x0, yy - 3, total, ROW_H - 2);
      }
      let cx = x0;
      b.columns.forEach((c, j) => {
        cell(r[j] ?? '', cx, c.w, yy, hot ? '#000000' : '#ffffff', !hot);
        cx += c.w;
      });
    });
    // Підказки — у нижній смузі (18100 ліворуч, 18101 праворуч).
    if (fontTitle) {
      // Телефон: куточки нижньої смуги — кнопки (червоні, як HButtonVisual меню): «меню» ліворуч, «далі» праворуч.
      buttons = [];
      if (opts.touch()) {
        const by = y + h - PANEL.bandBottom + 2, bh = PANEL.bandBottom - 4;
        const box = (text: string, side: 'left' | 'right', id: 'exit' | 'next') => {
          if (!text) return;
          const w = fontTitle!.measure(text) + 16;
          const x = side === 'left' ? PANEL.x + CORNER_MARGIN - 8 : PANEL.x + PANEL.w - CORNER_MARGIN + 8 - w;
          g.fillStyle = 'rgb(188,0,0)';
          g.fillRect(x, by, w, bh);
          g.fillStyle = 'rgba(255,255,255,0.35)';
          g.fillRect(x, by, w, 1);
          buttons.push({ id, x, y: by, w, h: bh });
        };
        box(opts.hints.exit, 'left', 'exit');
        box(opts.hints.next, 'right', 'next');
      }
      drawCorner(g, fontTitle, opts.hints.exit, 'bottom', 'left', y, h);
      drawCorner(g, fontTitle, opts.hints.next, 'bottom', 'right', y, h);
    }
  };

  const drawMedal = (b: MedalBoard, time: number) => {
    const a = Math.max(0, Math.min(1, time / MEDAL_FADE, (MEDAL_END - time) / 0.25));
    if (a <= 0) return;
    g.globalAlpha = a;
    const put = (s?: Sprite) => s && g.drawImage(s.c, s.x, s.y, s.w, s.h);
    if (medal.full) {
      g.globalAlpha = a * 0.55;
      put(medal.full);
      g.globalAlpha = a;
    }
    put(medal.outline);
    if (medal.arc) {
      // Дуга обертається навколо центру кола (ГІПОТЕЗА: у 0x41d050 кут не розбирали).
      const s = medal.arc;
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      g.save();
      g.translate(cx, cy);
      g.rotate(time * 2.5);
      g.drawImage(s.c, -s.w / 2, -s.h / 2, s.w, s.h);
      g.restore();
    }
    put(medal.digits[b.place - 1]);
    g.globalAlpha = 1;
  };

  const draw = () => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const b = cur();
    if (!b) return;
    g.setTransform(view.scale, 0, 0, view.scale, view.ox, view.oy);
    g.imageSmoothingEnabled = true;
    if (b.kind === 'medal') {
      // Наступне табло з'являється ще під медаллю (0xB0 тіків) — малюємо його першим.
      const next = queue[1];
      if (next?.kind === 'table' && t >= MEDAL_NEXT) drawTable(next, Math.min(1, (t - MEDAL_NEXT) / OPEN_TIME));
      drawMedal(b, t);
    } else drawTable(b, Math.min(1, t / OPEN_TIME));
  };

  const onResize = () => {
    if (!canvas.hidden) layout();
    draw();
  };
  window.addEventListener('resize', onResize);
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    // Кнопка «меню» (телефон) — вихід; решта табло (і «далі») — наступне табло.
    const [px, py] = hudPoint(canvas, view, e.clientX, e.clientY);
    const hit = buttons.find((b) => px >= b.x - 6 && px <= b.x + b.w + 6 && py >= b.y - 8 && py <= b.y + b.h + 8);
    if (hit?.id === 'exit' && opts.onExit) {
      playSfx(SFX_BUTTON);
      opts.onExit();
      return;
    }
    api.skip();
  });

  const api: Billboards = {
    show(boards) {
      queue = boards.filter((b) => b.kind !== 'medal' || (b.place >= 1 && b.place <= 3));
      t = 0;
      if (!queue.length) {
        canvas.hidden = true;
        opts.onEmpty();
        return;
      }
      canvas.hidden = false;
      layout();
      playSfx(SFX_OVERLAY);
      draw();
    },
    skip() {
      const b = cur();
      // Табло, що не зникає (мережа), пробілом не закривається.
      if (!b || (b.kind === 'table' && b.sticky)) return;
      // Медаль, під якою вже з'явилась таблиця, — закриває обидві сходинки: спершу медаль.
      if (b.kind === 'medal' && queue[1] && t >= MEDAL_NEXT) {
        queue.shift();
        t = OPEN_TIME;
        draw();
        return;
      }
      advance();
      draw();
    },
    get active() {
      return queue.length > 0;
    },
    update(dt) {
      const b = cur();
      if (!b) return;
      t += dt;
      if (b.kind === 'medal') {
        if (t >= MEDAL_END) {
          queue.shift();
          // Наступне табло вже йде MEDAL_END − MEDAL_NEXT с.
          t = MEDAL_END - MEDAL_NEXT;
          if (!queue.length) {
            canvas.hidden = true;
            opts.onEmpty();
          }
        }
      } else if (!b.sticky && t >= BOARD_AUTO) advance();
      draw();
    },
    dispose() {
      window.removeEventListener('resize', onResize);
      canvas.remove();
      style.remove();
    },
  };
  return api;
}
