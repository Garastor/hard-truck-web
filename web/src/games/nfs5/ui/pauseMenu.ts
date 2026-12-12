/**
 * Меню паузи заїзду, як в оригіналі (накладка `HPause`; re/notes/nfs5/fe.md, «Екран завантаження й меню паузи»):
 * поверх застиглого кадру гри — широка панель із блідо-жовтим тоном, темні смуги згори й знизу, праворуч угорі білий
 * заголовок «меню паузи», по центру три червоні кнопки меню: «продовжити», «рестарт заїзду», «вихід». Поза панеллю
 * кадр гри не змінюється. Координати — 640×480 зі знімка оригіналу (1024-кадр, масштаб 1,6), рівномірний масштаб
 * `min(W/640, H/480)` по центру, як табло. Звуки — банк меню `fesfx.bnk`: поява й зникнення — слот 4, наведення й
 * натиск кнопок — слот 9 (re/notes/nfs5/fe.md, «Звуки меню»).
 *
 * Керування: Esc/P — відкрити й закрити (у відкритому Esc — «продовжити»), ↑↓ — пункт, Enter/пробіл — натиснути;
 * миша й дотик — по кнопках. На телефоні меню відкриває кнопка ⏸ сенсорного керування.
 */
import type { FileSource } from '@shared/source';
import { parseFfn } from '../formats/ffn';
import { feePath } from '../fe/assets';
import { FeFont } from '../fe/font';
import { initSfx, playSfx } from '../fe/sfx';

const W = 640;
const H = 480;
/** Панель і її смуги (y — верх тонованої частини 101, нижня смуга з 360). */
const PANEL = { x: 69, y: 74, w: 501, h: 307, bandTop: 27, bandBottom: 21 };
/** Тон панелі (ГІПОТЕЗА: підібрано за знімком — кадр світлішає й жовтіє, контраст падає). */
const TINT = 'rgba(214,200,128,0.5)';
const TITLE = { right: 561, y: 89 };
/** Кнопки: x 249, ширина 142, висота 18, крок 30 від y 195 (знімок). Кольори — `GOTOBUTTON` меню. */
const BTN = { x: 249, y: 195, w: 142, h: 18, step: 30, main: 'rgb(188,0,0)', hover: 'rgb(255,187,0)' };
const FONT_BUTTON = 'Univers11b.ffn';
const FONT_TITLE = 'Univers14b.ffn';
/** Слоти `fesfx.bnk`: поява/зникнення накладки заїзду й кнопки `HButtonVisual`. */
const SFX_OVERLAY = 4;
const SFX_BUTTON = 9;

export interface PauseActions {
  resume(): void;
  restart(): void;
  exit(): void;
}

export interface PauseMenu {
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  dispose(): void;
}

/** Тексти (festrings оригіналу — рос.: «Меню паузы», «продолжение», «рестарт заезда», «выход»). */
const TEXT = { title: 'Меню паузи', items: ['продовжити', 'рестарт заїзду', 'вихід'] as const };

export function createPauseMenu(source: FileSource, actions: PauseActions, sfxVolume = 1): PauseMenu {
  const canvas = document.createElement('canvas');
  canvas.className = 'nfs5-pause';
  const style = document.createElement('style');
  style.textContent = `.nfs5-pause { position: fixed; inset: 0; width: 100vw; height: 100vh; height: 100dvh; z-index: 40;
    touch-action: none; user-select: none; -webkit-user-select: none; cursor: default; }
    .nfs5-pause[hidden] { display: none; }
    body.nfs5-paused .nfs5-touch { display: none; }`;
  document.head.append(style);
  canvas.hidden = true;
  document.body.append(canvas);
  const g = canvas.getContext('2d')!;
  initSfx(source, sfxVolume);

  let fontBtn: FeFont | null = null;
  let fontTitle: FeFont | null = null;
  void Promise.all([
    source.read(feePath('Art', FONT_BUTTON)).then((b) => (fontBtn = new FeFont(parseFfn(b)))),
    source.read(feePath('Art', FONT_TITLE)).then((b) => (fontTitle = new FeFont(parseFfn(b)))),
  ]).catch(() => undefined).then(() => draw());

  let open = false;
  let hot = 0;
  /** Перетворення 640×480 → пікселі полотна. */
  let scale = 1;
  let ox = 0;
  let oy = 0;

  const layout = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = window.innerWidth;
    const ch = window.innerHeight;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    // Телефон (є сенсорні кнопки): масштаб — за самою панеллю, на всю висоту екрана, щоб кнопки були під палець
    // (у кадрі 640×480 на 375 px заввишки вони лише 14 px). Інакше — як оригінал: увесь кадр 640×480.
    const touch = !!document.querySelector('.nfs5-touch');
    const s = touch ? Math.min(cw / (PANEL.w + 20), ch / (PANEL.h + 12)) : Math.min(cw / W, ch / H);
    const cx = touch ? PANEL.x + PANEL.w / 2 : W / 2;
    const cy = touch ? PANEL.y + PANEL.h / 2 : H / 2;
    scale = s * dpr;
    ox = (cw / 2 - cx * s) * dpr;
    oy = (ch / 2 - cy * s) * dpr;
  };

  const draw = () => {
    if (!open) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(scale, 0, 0, scale, ox, oy);
    g.imageSmoothingEnabled = true;
    const { x, y, w, h, bandTop, bandBottom } = PANEL;
    // Тон усередині.
    g.fillStyle = TINT;
    g.fillRect(x, y + bandTop, w, h - bandTop - bandBottom);
    // Смуги: світлий край, униз — темніє (знімок: 243 → 33 згори, 133 → 22 знизу).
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
    // Тонка темна рамка по боках.
    g.fillStyle = 'rgba(20,14,16,0.8)';
    g.fillRect(x - 1, y, 1, h);
    g.fillRect(x + w, y, 1, h);
    // Заголовок.
    if (fontTitle) {
      const tw = fontTitle.measure(TEXT.title);
      fontTitle.draw(g, TEXT.title, TITLE.right - tw, TITLE.y - Math.round(fontTitle.height / 2), '#ffffff');
    }
    // Кнопки.
    TEXT.items.forEach((label, i) => {
      const bx = BTN.x;
      const byy = BTN.y + i * BTN.step;
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(bx + 2, byy + 2, BTN.w, BTN.h);
      const base = i === hot ? BTN.hover : BTN.main;
      g.fillStyle = base;
      g.fillRect(bx, byy, BTN.w, BTN.h);
      const grad = g.createLinearGradient(0, byy, 0, byy + BTN.h);
      grad.addColorStop(0, 'rgba(255,255,255,0.35)');
      grad.addColorStop(0.45, 'rgba(255,255,255,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.4)');
      g.fillStyle = grad;
      g.fillRect(bx, byy, BTN.w, BTN.h);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(bx + BTN.w - 3, byy, 3, BTN.h);
      if (fontBtn) {
        const tw = fontBtn.measure(label);
        const tx = bx + Math.round((BTN.w - tw) / 2);
        const ty = byy + Math.round((BTN.h - fontBtn.height) / 2);
        fontBtn.draw(g, label, tx + 1, ty + 1, 'rgba(0,0,0,0.6)');
        fontBtn.draw(g, label, tx, ty, i === hot ? '#402000' : '#ffffff');
      }
    });
  };

  const itemAt = (e: PointerEvent): number => {
    const dpr = canvas.width / Math.max(1, window.innerWidth);
    const px = (e.clientX * dpr - ox) / scale;
    const py = (e.clientY * dpr - oy) / scale;
    if (px < BTN.x || px > BTN.x + BTN.w) return -1;
    // Зона дотику — увесь крок між кнопками.
    const pad = (BTN.step - BTN.h) / 2;
    for (let i = 0; i < TEXT.items.length; i++) {
      const y = BTN.y + i * BTN.step;
      if (py >= y - pad && py < y + BTN.h + pad) return i;
    }
    return -1;
  };
  const setHot = (i: number) => {
    if (i < 0 || i === hot) return;
    hot = i;
    playSfx(SFX_BUTTON);
    draw();
  };
  const run = (i: number) => {
    playSfx(SFX_BUTTON);
    if (i === 0) actions.resume();
    else if (i === 1) actions.restart();
    else if (i === 2) actions.exit();
  };

  canvas.addEventListener('pointermove', (e) => setHot(itemAt(e)));
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const i = itemAt(e);
    if (i >= 0) {
      hot = i;
      draw();
      run(i);
    }
  });
  // Клавіші — у фазі перехоплення, щоб керування машиною їх не бачило, поки меню відкрите.
  const onKey = (e: KeyboardEvent) => {
    if (!open) return;
    const n = TEXT.items.length;
    if (e.code === 'ArrowUp' || e.code === 'KeyW') setHot((hot + n - 1) % n);
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') setHot((hot + 1) % n);
    else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') run(hot);
    else if (e.code === 'Escape' || e.code === 'KeyP') {
      if (e.type === 'keydown' && !e.repeat) actions.resume();
    } else {
      // Решта клавіш (камера, «на дорогу»…) на паузі не діє; відпускання — далі, щоб керування їх скинуло.
      e.stopImmediatePropagation();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKey, true);
  const onResize = () => {
    layout();
    draw();
  };
  window.addEventListener('resize', onResize);

  return {
    get isOpen() {
      return open;
    },
    open() {
      if (open) return;
      open = true;
      hot = 0;
      layout();
      canvas.hidden = false;
      document.body.classList.add('nfs5-paused');
      playSfx(SFX_OVERLAY);
      draw();
    },
    close() {
      if (!open) return;
      open = false;
      canvas.hidden = true;
      document.body.classList.remove('nfs5-paused');
      playSfx(SFX_OVERLAY);
    },
    dispose() {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      canvas.remove();
      style.remove();
      document.body.classList.remove('nfs5-paused');
    },
  };
}
