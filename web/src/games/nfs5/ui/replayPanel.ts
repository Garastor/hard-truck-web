/**
 * Панель повтору після гонки — клас `0x42c910` оригіналу (`DashHud/replay.fsh`, вхід `0x42d880`; re/notes/nfs5/fe.md
 * «Після фінішу»): значки без підписів, з'являється, коли черга табло підсумків спорожніла (`0x42d4a0`), і ховається,
 * поки табло видно. Кнопки (рядки 18147–18152) і дії (`0x4152e0` → `0x414850`):
 *  - «камера» (cam, код 6) — наступний режим камери;
 *  - «спочатку» (rest, 7) — повтор з початку (табло вдруге не показуються);
 *  - «пауза» (paus / play, 8) — пауза програвання;
 *  - «швидкість» (I.1X, I.2X, I.25, I.5; 0xA…0xD) — по колу;
 *  - «підсумок» (Irac, 0xE) — знову табло підсумків (без медалі);
 *  - «зберегти повтор» (save, 0xF) — у порту повтор уже збережено в «повтори заїздів» (`race/replay.ts`), кнопка
 *    лише повідомляє про це (замість вікна `HReplaySave` з назвою файла);
 *  - «вихід» (quit, 9) — у меню.
 * Розкладку значків оригіналу (поле extra FSH перекривається) не з'ясовано — тут смуга по центру внизу в стилі кнопок
 * `HButtonVisual` (ГІПОТЕЗА). На телефоні — більша, під палець.
 */
import type { FileSource } from '@shared/source';
import { parseFsh, type FshImage } from '../formats/fsh';
import { playSfx } from '../fe/sfx';
import { SFX_BUTTON } from './hudPanel';

export type ReplaySpeed = 1 | 2 | 0.25 | 0.5;
/** Порядок швидкостей (значки I.1X, I.2X, I.25, I.5). */
export const REPLAY_SPEEDS: ReplaySpeed[] = [1, 2, 0.25, 0.5];

export interface ReplayPanelActions {
  camera(): void;
  restart(): void;
  /** Пауза програвання: повертає новий стан. */
  pause(): boolean;
  speed(s: ReplaySpeed): void;
  summary(): void;
  save(): void;
  exit(): void;
}

export interface ReplayPanel {
  show(): void;
  hide(): void;
  readonly visible: boolean;
  dispose(): void;
}

const BTN_W = 30;
const BTN_H = 24;
const GAP = 6;

export function createReplayPanel(source: FileSource, actions: ReplayPanelActions, touch: () => boolean): ReplayPanel {
  const bar = document.createElement('div');
  bar.className = 'nfs5-rpanel';
  const style = document.createElement('style');
  style.textContent = `.nfs5-rpanel { position: fixed; left: 50%; bottom: calc(10px + env(safe-area-inset-bottom)); z-index: 37;
    transform: translateX(-50%) scale(var(--rp-scale, 1)); transform-origin: 50% 100%; display: flex; gap: ${GAP}px;
    padding: 6px 10px; border-radius: 3px; touch-action: none; user-select: none; -webkit-user-select: none;
    background: linear-gradient(rgba(235,225,225,.85), rgba(52,36,36,.92) 35%, rgba(22,16,20,.95)); box-shadow: 0 2px 6px #0008; }
    .nfs5-rpanel[hidden] { display: none; }
    .nfs5-rpanel button { width: ${BTN_W}px; height: ${BTN_H}px; padding: 0; border: 1px solid #000; border-radius: 0;
      background: linear-gradient(rgba(255,255,255,.35), rgba(255,255,255,0) 45%, rgba(0,0,0,.4)), rgb(188,0,0);
      display: grid; place-items: center; cursor: pointer; }
    .nfs5-rpanel button:hover, .nfs5-rpanel button:focus-visible { background-color: rgb(250,180,0); outline: none; }
    .nfs5-rpanel button:hover canvas, .nfs5-rpanel button:focus-visible canvas { filter: invert(1); }
    .nfs5-rpanel canvas { image-rendering: pixelated; pointer-events: none; }
    .nfs5-rtoast { position: fixed; left: 50%; bottom: calc(64px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 37;
      color: #fff; background: #000a; padding: 6px 12px; border-radius: 4px; font: 600 14px system-ui, sans-serif; pointer-events: none; }
    .nfs5-rtoast[hidden] { display: none; }`;
  document.head.append(style);
  bar.hidden = true;
  const toast = document.createElement('div');
  toast.className = 'nfs5-rtoast';
  toast.hidden = true;
  document.body.append(bar, toast);
  let toastTimer = 0;
  const hint = (text: string) => {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.hidden = true), 3000);
  };

  const icons = new Map<string, FshImage>();
  const iconCanvas = (name: string): HTMLCanvasElement => {
    const c = document.createElement('canvas');
    const im = icons.get(name);
    if (!im) return c;
    c.width = im.width;
    c.height = im.height;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(im.rgba), im.width, im.height), 0, 0);
    return c;
  };
  const setIcon = (b: HTMLButtonElement, name: string) => b.replaceChildren(iconCanvas(name));

  let paused = false;
  let speedIx = 0;
  const speedIcon = (s: ReplaySpeed) => ({ 1: 'I.1X', 2: 'I.2X', 0.25: 'I.25', 0.5: 'I.5' })[s];
  type Def = { icon: string; title: string; run: (b: HTMLButtonElement) => void };
  const defs: Def[] = [
    { icon: 'cam', title: 'камера', run: () => actions.camera() },
    { icon: 'rest', title: 'спочатку', run: () => actions.restart() },
    {
      icon: 'paus', title: 'пауза', run: (b) => {
        paused = actions.pause();
        setIcon(b, paused ? 'play' : 'paus');
      },
    },
    {
      icon: 'I.1X', title: 'швидкість', run: (b) => {
        speedIx = (speedIx + 1) % REPLAY_SPEEDS.length;
        actions.speed(REPLAY_SPEEDS[speedIx]);
        setIcon(b, speedIcon(REPLAY_SPEEDS[speedIx]));
      },
    },
    { icon: 'Irac', title: 'підсумок', run: () => actions.summary() },
    {
      icon: 'save', title: 'зберегти повтор', run: () => {
        actions.save();
        hint('Повтор збережено — «повтори заїздів» у головному меню');
      },
    },
    { icon: 'quit', title: 'вихід', run: () => actions.exit() },
  ];
  const buttons = defs.map((d) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = d.title;
    b.setAttribute('aria-label', d.title);
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      playSfx(SFX_BUTTON);
      d.run(b);
    });
    bar.append(b);
    return b;
  });
  void source
    .read('DashHud/replay.fsh')
    .then(parseFsh)
    .then((f) => {
      for (const im of f.images) icons.set(im.name.trim(), im);
      defs.forEach((d, i) => setIcon(buttons[i], d.icon));
    })
    .catch(() => defs.forEach((d, i) => (buttons[i].textContent = d.title.slice(0, 2))));

  const layout = () => {
    // ПК — як кадр 640×480 (масштаб min(W/640, H/480)); телефон — удвічі більше, під палець (≈36 px у 740×360).
    const s = Math.min(window.innerWidth / 640, window.innerHeight / 480) * (touch() ? 2 : 1);
    bar.style.setProperty('--rp-scale', String(Math.max(0.8, s)));
  };
  window.addEventListener('resize', layout);
  return {
    show() {
      layout();
      bar.hidden = false;
    },
    hide() {
      bar.hidden = true;
      toast.hidden = true;
    },
    get visible() {
      return !bar.hidden;
    },
    dispose() {
      window.removeEventListener('resize', layout);
      clearTimeout(toastTimer);
      bar.remove();
      toast.remove();
      style.remove();
    },
  };
}
