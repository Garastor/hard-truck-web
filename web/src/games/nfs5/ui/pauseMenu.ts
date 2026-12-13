/**
 * Меню паузи заїзду, як в оригіналі — накладка HUD `HPause` (vtable 0x5b2d54, від `HBillBoard`; кнопки
 * `HButtonVisual`), не `.lay` (re/notes/nfs5/fe.md, «Екран завантаження й меню паузи»). Поверх застиглого кадру
 * гри — панель із темними смугами згори й знизу, тіло — градієнт від золотаво-кремового до сіро-блакитного,
 * праворуч угорі білий заголовок; панель розгортається по висоті за ~5 кадрів. Поза панеллю кадр не змінюється.
 * Тексти — `GameData/DashHud/hud.loc` (рос.) у перекладі:
 * - пауза (18128): «продовжити» 18108, «рестарт заїзду» 18109 (в «Еволюції» й нокауті кнопка є, але не діє),
 *   «вихід…» 18110 → панель «вихід» 18106: «перегляд повтору» 18102 (заїзд закінчується, далі — повтор),
 *   «вихід у систему» 18103 (підтвердження 18174/18171, «так» 18141 / «ні» 18142; у браузері — вибір гри),
 *   «вихід у меню» 18104 (одразу, без підтвердження), «скасувати» 18105 (назад до паузи).
 * Координати — 640×480 зі знімка оригіналу (1024-кадр, масштаб 1,6) і реверсу: кнопки 142×19 від x 249, y 194 з
 * кроком 30 (у панелі «вихід» — 179, 209, 240, 270). Звичайна кнопка — червона 188,0,0 з білим текстом, під
 * вказівником — 250,180,0 з чорним. Звуки банку меню `fesfx.bnk`: поява й зникнення панелі — слот 4, наведення й
 * натиск — слот 9. На ПК — рівномірний масштаб усього кадру `min(W/640, H/480)`; на телефоні (є сенсорні кнопки) —
 * масштаб за панеллю на всю висоту, щоб кнопки були під палець.
 *
 * Керування: P (і Esc) — відкрити й закрити (у відкритому Esc — крок назад), ↑↓ — пункт, Enter/пробіл — натиснути;
 * миша й дотик. На телефоні меню відкриває кнопка ⏸ сенсорного керування.
 */
import type { FileSource } from '@shared/source';
import { parseFfn } from '../formats/ffn';
import { feePath } from '../fe/assets';
import { FeFont } from '../fe/font';
import { initSfx, playSfx } from '../fe/sfx';
import { FONT_BUTTON, FONT_TITLE, HUD_W, OPEN_TIME, SFX_BUTTON, SFX_OVERLAY, drawHudPanel, hudPoint, layoutHud } from './hudPanel';

const W = HUD_W;
const BTN = { x: 249, w: 142, h: 19, main: 'rgb(188,0,0)', hover: 'rgb(250,180,0)' };

export interface PauseActions {
  resume(): void;
  /** null — кнопка є, але не діє (кар'єра, нокаут — як в оригіналі). */
  restart: (() => void) | null;
  /** Перегляд повтору (null — повтору немає: кнопки немає). */
  replay: (() => void) | null;
  /** Вихід у меню гри. */
  exit(): void;
  /** «Вихід у систему» — у браузері вибір гри (null — кнопки немає). */
  quit: (() => void) | null;
}

export interface PauseMenu {
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  dispose(): void;
}

interface Item {
  label: string;
  y: number;
  run: () => void;
}
interface Page {
  title: string;
  /** Текст над кнопками (підтвердження). */
  text?: string;
  items: Item[];
  /** Esc у цій панелі. */
  back(): void;
}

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
  /** Розгортання панелі: час від появи, с (≥ OPEN_TIME — розгорнута). */
  let openT = OPEN_TIME;
  let anim = 0;
  /** Перетворення 640×480 → пікселі полотна. */
  let scale = 1;
  let ox = 0;
  let oy = 0;

  // Панелі.
  const go = (p: Page) => {
    page = p;
    hot = 0;
    playSfx(SFX_OVERLAY);
    unfold();
  };
  const main: Page = {
    title: 'Меню паузи',
    items: [
      { label: 'продовжити', y: 194, run: () => actions.resume() },
      { label: 'рестарт заїзду', y: 224, run: () => actions.restart?.() },
      { label: 'вихід…', y: 254, run: () => go(exitPage) },
    ],
    back: () => actions.resume(),
  };
  const confirm: Page = {
    title: 'Підтвердження',
    text: 'Ви впевнені, що хочете вийти?',
    items: [
      { label: 'так', y: 209, run: () => actions.quit?.() },
      { label: 'ні', y: 240, run: () => go(exitPage) },
    ],
    back: () => go(exitPage),
  };
  const exitItems: Item[] = [];
  if (actions.replay) exitItems.push({ label: 'перегляд повтору', y: 0, run: () => actions.replay?.() });
  if (actions.quit) exitItems.push({ label: 'вихід у систему', y: 0, run: () => go(confirm) });
  exitItems.push({ label: 'вихід у меню', y: 0, run: () => actions.exit() });
  exitItems.push({ label: 'скасувати', y: 0, run: () => go(main) });
  // y панелі «вихід» — 179, 209, 240, 270 (коли кнопок менше — нижні).
  const EXIT_Y = [179, 209, 240, 270];
  exitItems.forEach((it, i) => (it.y = EXIT_Y[EXIT_Y.length - exitItems.length + i]));
  const exitPage: Page = { title: 'вихід', items: exitItems, back: () => go(main) };
  let page: Page = main;

  const layout = () => {
    // Телефон (є сенсорні кнопки): масштаб — за самою панеллю, на всю висоту екрана, щоб кнопки були під палець
    // (у кадрі 640×480 на 375 px заввишки вони лише 14 px). Інакше — як оригінал: увесь кадр 640×480.
    ({ scale, ox, oy } = layoutHud(canvas, !!document.querySelector('.nfs5-touch')));
  };

  function unfold(): void {
    openT = 0;
    cancelAnimationFrame(anim);
    let last = performance.now();
    const step = (now: number) => {
      openT += Math.max(0, now - last) / 1000;
      last = now;
      draw();
      if (open && openT < OPEN_TIME) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
    draw();
  }

  function draw(): void {
    if (!open) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(scale, 0, 0, scale, ox, oy);
    g.imageSmoothingEnabled = true;
    const k = Math.min(1, openT / OPEN_TIME);
    drawHudPanel(g, k, page.title, fontTitle);
    if (k < 1) return;
    if (page.text && fontBtn) {
      const tw = fontBtn.measure(page.text);
      fontBtn.draw(g, page.text, Math.round(W / 2 - tw / 2), 170, '#ffffff');
    }
    page.items.forEach((it, i) => {
      const bx = BTN.x;
      const byy = it.y;
      const isHot = i === hot;
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(bx + 2, byy + 2, BTN.w, BTN.h);
      g.fillStyle = isHot ? BTN.hover : BTN.main;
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
        const tw = fontBtn.measure(it.label);
        const tx = bx + Math.round((BTN.w - tw) / 2);
        const ty = byy + Math.round((BTN.h - fontBtn.height) / 2);
        if (!isHot) fontBtn.draw(g, it.label, tx + 1, ty + 1, 'rgba(0,0,0,0.6)');
        fontBtn.draw(g, it.label, tx, ty, isHot ? '#000000' : '#ffffff');
      }
    });
  }

  const itemAt = (e: PointerEvent): number => {
    const [px, py] = hudPoint(canvas, { scale, ox, oy }, e.clientX, e.clientY);
    if (px < BTN.x || px > BTN.x + BTN.w) return -1;
    // Зона дотику — увесь крок між кнопками (≈30).
    const pad = 5;
    return page.items.findIndex((it) => py >= it.y - pad && py < it.y + BTN.h + pad);
  };
  const setHot = (i: number) => {
    if (i < 0 || i === hot) return;
    hot = i;
    playSfx(SFX_BUTTON);
    draw();
  };
  const run = (i: number) => {
    const it = page.items[i];
    if (!it || openT < OPEN_TIME) return;
    playSfx(SFX_BUTTON);
    it.run();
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
    const n = page.items.length;
    if (e.code === 'ArrowUp' || e.code === 'KeyW') setHot((hot + n - 1) % n);
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') setHot((hot + 1) % n);
    else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
      if (!e.repeat) run(hot);
    } else if (e.code === 'Escape') {
      if (!e.repeat) page.back();
    } else if (e.code === 'KeyP') {
      if (!e.repeat) actions.resume();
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
      page = main;
      hot = 0;
      layout();
      canvas.hidden = false;
      document.body.classList.add('nfs5-paused');
      playSfx(SFX_OVERLAY);
      unfold();
    },
    close() {
      if (!open) return;
      open = false;
      cancelAnimationFrame(anim);
      canvas.hidden = true;
      document.body.classList.remove('nfs5-paused');
      playSfx(SFX_OVERLAY);
    },
    dispose() {
      cancelAnimationFrame(anim);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      canvas.remove();
      style.remove();
      document.body.classList.remove('nfs5-paused');
    },
  };
}
