/**
 * Керування їздою NFS5: клавіатура й сенсорні кнопки для телефона в ландшафті (за зразком HT2, власна реалізація —
 * ігри не імпортують одна одну). Осі: steer −1…1 (ліво/право), throttle і brake 0…1.
 *
 * Клавіші: стрілки чи WASD — кермо, газ, гальмо (стоячи — задній хід); пробіл — ручне гальмо; C — камера; R —
 * поставити на дорогу; A/Z — передача вгору/вниз (ручна коробка), M — автомат/ручна; Esc — вихід.
 * Сенсорно: ліворуч унизу — ◀ ▶ (кермо), праворуч — газ (▲) і гальмо (▼), над ними — ручне гальмо; угорі — камера,
 * на дорогу, вихід. Опції меню (`nfs5.fe.v1`, `InputOptions`): педалі ліворуч (дзеркально), кермо нахилом телефона,
 * чутливість керма, розмір кнопок.
 */

export interface InputOptions {
  /** Педалі праворуч, кермо ліворуч; типово (false) — педалі ліворуч, кермо праворуч. */
  pedalsRight?: boolean;
  /** Кермо: кнопки чи нахил телефона (DeviceMotion; на iOS дозвіл — з першого дотику). */
  steerMode?: 'buttons' | 'tilt';
  /** Чутливість керма 0,5…1,5. */
  steerSensitivity?: number;
  /** Розмір кнопок 0,8 / 1 / 1,25. */
  buttonScale?: number;
}

/** Кут нахилу (градуси) для повного керма при чутливості 1 (ГІПОТЕЗА; власне рішення для телефона). */
const TILT_FULL = 28;

export type DriveCommand = 'camera' | 'reset' | 'exit' | 'gearUp' | 'gearDown' | 'gearbox' | 'pause' | 'autopilot' | 'lights';
export type Action = 'left' | 'right' | 'gas' | 'brake' | 'handbrake';

const KEYS: Record<string, Action> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'gas',
  KeyW: 'gas',
  ArrowDown: 'brake',
  KeyS: 'brake',
  Space: 'handbrake',
};
const COMMANDS: Record<string, DriveCommand> = {
  KeyC: 'camera',
  KeyR: 'reset',
  Escape: 'exit',
  KeyA: 'gearUp',
  KeyZ: 'gearDown',
  KeyM: 'gearbox',
  KeyP: 'pause',
  KeyO: 'autopilot',
  // Фари (команда 0xd оригіналу, `d87 ^= 3`); клавішу оригіналу не встановлено — ГІПОТЕЗА.
  KeyL: 'lights',
};

/** Швидкість керма з клавіш/кнопок, 1/с: до упору й назад до центру (ГІПОТЕЗА; уточнити за оригіналом). */
const STEER_RATE = 3.2;
const STEER_RETURN = 5;
/** На швидкості кермо з клавіш повертається повільніше (частка на 50 м/с). */
const STEER_FAST = 0.45;

const CSS = `
.nfs5-touch { position: fixed; inset: 0; pointer-events: none; z-index: 20; user-select: none; -webkit-user-select: none;
  touch-action: none; }
.nfs5-touch button { position: absolute; pointer-events: auto; border: 2px solid rgba(255,255,255,.55);
  background: rgba(0,0,0,.28); color: #fff; border-radius: 14px; font: 600 15px system-ui, sans-serif;
  display: flex; align-items: center; justify-content: center; touch-action: none; -webkit-tap-highlight-color: transparent; }
.nfs5-touch button.on { background: rgba(255,255,255,.35); }
.nfs5-touch .steer { bottom: calc(14px * var(--s, 1) + env(safe-area-inset-bottom)); width: calc(92px * var(--s, 1)); height: calc(92px * var(--s, 1)); }
.nfs5-touch .left { left: calc(14px * var(--s, 1) + env(safe-area-inset-left)); }
.nfs5-touch .right { left: calc(118px * var(--s, 1) + env(safe-area-inset-left)); }
.nfs5-touch .gas { right: calc(14px * var(--s, 1) + env(safe-area-inset-right)); bottom: calc(14px * var(--s, 1) + env(safe-area-inset-bottom));
  width: calc(92px * var(--s, 1)); height: calc(120px * var(--s, 1)); }
.nfs5-touch .brake { right: calc(118px * var(--s, 1) + env(safe-area-inset-right)); bottom: calc(14px * var(--s, 1) + env(safe-area-inset-bottom));
  width: calc(84px * var(--s, 1)); height: calc(84px * var(--s, 1)); }
.nfs5-touch .hand { right: calc(118px * var(--s, 1) + env(safe-area-inset-right)); bottom: calc(108px * var(--s, 1) + env(safe-area-inset-bottom));
  width: calc(84px * var(--s, 1)); height: calc(48px * var(--s, 1)); font-size: 13px; }
.nfs5-touch.mirror .left { left: auto; right: calc(118px * var(--s, 1) + env(safe-area-inset-right)); }
.nfs5-touch.mirror .right { left: auto; right: calc(14px * var(--s, 1) + env(safe-area-inset-right)); }
.nfs5-touch.mirror .gas { right: auto; left: calc(14px * var(--s, 1) + env(safe-area-inset-left)); }
.nfs5-touch.mirror .brake, .nfs5-touch.mirror .hand { right: auto; left: calc(118px * var(--s, 1) + env(safe-area-inset-left)); }
.nfs5-touch .top { top: calc(8px + env(safe-area-inset-top)); width: 48px; height: 40px; font-size: 18px; }
`;

const ICON = {
  left: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M17 4L6 12l11 8z"/></svg>',
  right: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M7 4l11 8-11 8z"/></svg>',
  gas: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M4 17l8-11 8 11z"/></svg>',
  brake: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M4 7l8 11 8-11z"/></svg>',
};

export interface DriveAxes {
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
}

/**
 * Осі з натиснутих дій за dt (с) при швидкості v (м/с) — та сама обробка для клавіатури, кнопок і повтору клавіш
 * із запису оригіналу (physics/original.ts).
 */
export function stepAxes(ax: DriveAxes, held: ReadonlySet<Action>, dt: number, v: number, sensitivity = 1, tilt: number | null = null): void {
  const dir = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
  const slow = (1 - (1 - STEER_FAST) * Math.min(1, Math.abs(v) / 50)) * sensitivity;
  if (dir === 0 && tilt !== null) {
    // Нахил телефона: кермо прямо з кута (клавіші мають перевагу).
    ax.steer = tilt;
  } else if (dir !== 0) {
    // Протилежний бік — спершу швидко до нуля.
    const rate = (Math.sign(ax.steer) === -dir ? STEER_RETURN : STEER_RATE * slow) * dt;
    ax.steer = Math.max(-1, Math.min(1, ax.steer + dir * rate));
  } else {
    const r = STEER_RETURN * dt;
    ax.steer = Math.abs(ax.steer) <= r ? 0 : ax.steer - Math.sign(ax.steer) * r;
  }
  const ramp = (cur: number, on: boolean, up: number, down: number) => Math.max(0, Math.min(1, cur + (on ? up : -down) * dt));
  ax.throttle = ramp(ax.throttle, held.has('gas'), 4, 8);
  ax.brake = ramp(ax.brake, held.has('brake'), 5, 10);
  ax.handbrake = held.has('handbrake');
}

export class DriveInput {
  readonly held = new Set<Action>();
  steer = 0;
  throttle = 0;
  brake = 0;
  handbrake = false;
  onCommand: ((c: DriveCommand) => void) | null = null;
  private touch: HTMLElement | null = null;
  /** Кермо нахилом: останнє значення −1…1 (null — датчик ще не дав даних). */
  private tilt: number | null = null;
  private readonly opts: Required<InputOptions>;
  /**
   * Кермо нахилом: складова сили тяжіння вздовж довгої осі телефона (devicemotion) — працює і коли телефон лежить,
   * і коли його тримають вертикально, як кермо. У ландшафті 90° верх телефона ліворуч: поворот за годинниковою
   * стрілкою піднімає верх → ay > 0 → кермо праворуч; у 270° — навпаки; у портреті — вісь x.
   */
  private readonly onTilt = (e: DeviceMotionEvent) => {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x === null || g.y === null) return;
    const angle = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 90) as number;
    const a = angle === 90 ? g.y : angle === 270 || angle === -90 ? -g.y : angle === 180 ? g.x : -g.x;
    const deg = (Math.asin(Math.max(-1, Math.min(1, a / 9.81))) * 180) / Math.PI;
    this.tilt = Math.max(-1, Math.min(1, (deg / TILT_FULL) * this.opts.steerSensitivity));
  };
  private style: HTMLStyleElement | null = null;
  private readonly onKey = (e: KeyboardEvent) => {
    if (e.repeat && e.type === 'keydown' && COMMANDS[e.code]) return;
    const a = KEYS[e.code];
    if (a) {
      if (e.type === 'keydown') this.held.add(a);
      else this.held.delete(a);
      e.preventDefault();
      return;
    }
    if (e.type === 'keydown' && COMMANDS[e.code]) {
      this.onCommand?.(COMMANDS[e.code]);
      e.preventDefault();
    }
  };
  private readonly onBlur = () => this.held.clear();

  constructor(opts: InputOptions = {}) {
    this.opts = {
      pedalsRight: !!opts.pedalsRight,
      steerMode: opts.steerMode === 'tilt' ? 'tilt' : 'buttons',
      steerSensitivity: Math.max(0.5, Math.min(1.5, opts.steerSensitivity ?? 1)),
      buttonScale: Math.max(0.6, Math.min(1.6, opts.buttonScale ?? 1)),
    };
    if (this.opts.steerMode === 'tilt') window.addEventListener('devicemotion', this.onTilt);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.onBlur);
  }

  /** Сенсорні кнопки (показуємо завжди на сенсорних екранах; на ПК — лише з `?touch`). */
  mountTouch(parent: HTMLElement, force = false): void {
    const coarse = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    if (!coarse && !force) return;
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.append(this.style);
    const root = document.createElement('div');
    root.className = this.opts.pedalsRight ? 'nfs5-touch' : 'nfs5-touch mirror';
    // Розмір кнопок: усі розміри й відступи нижніх кнопок множаться на --s (без накладання).
    root.style.setProperty('--s', String(this.opts.buttonScale));
    const tilt = this.opts.steerMode === 'tilt';
    // iOS: доступ до нахилу — лише з жесту користувача.
    const askTilt = () => {
      const D = (window.DeviceMotionEvent ?? {}) as unknown as { requestPermission?: () => Promise<string> };
      if (tilt && D.requestPermission) D.requestPermission().catch(() => undefined);
      root.removeEventListener('pointerdown', askTilt);
    };
    root.addEventListener('pointerdown', askTilt);
    const hold = (cls: string, action: Action, html: string) => {
      const b = document.createElement('button');
      b.className = cls;
      b.innerHTML = html;
      const down = (e: PointerEvent) => {
        e.preventDefault();
        try {
          b.setPointerCapture?.(e.pointerId);
        } catch {
          /* вказівник без захоплення (синтетичний, зник) — кнопка все одно тримається до pointerup */
        }
        this.held.add(action);
        b.classList.add('on');
      };
      const up = (e: PointerEvent) => {
        e.preventDefault();
        this.held.delete(action);
        b.classList.remove('on');
      };
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      root.append(b);
    };
    if (!tilt) {
      hold('steer left', 'left', ICON.left);
      hold('steer right', 'right', ICON.right);
    }
    hold('gas', 'gas', ICON.gas);
    hold('brake', 'brake', ICON.brake);
    hold('hand', 'handbrake', 'Ручне');
    const cmd = (label: string, title: string, c: DriveCommand, left: number) => {
      const b = document.createElement('button');
      b.className = 'top';
      b.textContent = label;
      b.title = title;
      b.style.right = `calc(${left}px + env(safe-area-inset-right))`;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.onCommand?.(c);
      });
      root.append(b);
    };
    cmd('✕', 'Вихід', 'exit', 10);
    cmd('🎥', 'Камера', 'camera', 66);
    cmd('⟲', 'На дорогу', 'reset', 122);
    parent.append(root);
    this.touch = root;
  }

  /** Оновити осі за час dt (с) при швидкості машини v (м/с). */
  update(dt: number, v: number): void {
    stepAxes(this, this.held, dt, v, this.opts.steerSensitivity, this.tilt);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('devicemotion', this.onTilt);
    this.touch?.remove();
    this.style?.remove();
  }
}
