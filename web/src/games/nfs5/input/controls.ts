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
  /** Педалі ліворуч, кермо праворуч. */
  pedalsLeft?: boolean;
  /** Кермо: кнопки чи нахил телефона (DeviceOrientation; на iOS дозвіл — з першого дотику). */
  steerMode?: 'buttons' | 'tilt';
  /** Чутливість керма 0,5…1,5. */
  steerSensitivity?: number;
  /** Розмір кнопок 0,8 / 1 / 1,25. */
  buttonScale?: number;
}

/** Кут нахилу (градуси) для повного керма при чутливості 1 (ГІПОТЕЗА; власне рішення для телефона). */
const TILT_FULL = 28;

export type DriveCommand = 'camera' | 'reset' | 'exit' | 'gearUp' | 'gearDown' | 'gearbox' | 'pause' | 'autopilot';
type Action = 'left' | 'right' | 'gas' | 'brake' | 'handbrake';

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
.nfs5-touch .steer { bottom: calc(14px + env(safe-area-inset-bottom)); width: 92px; height: 92px; }
.nfs5-touch .left { left: calc(14px + env(safe-area-inset-left)); }
.nfs5-touch .right { left: calc(118px + env(safe-area-inset-left)); }
.nfs5-touch .gas { right: calc(14px + env(safe-area-inset-right)); bottom: calc(14px + env(safe-area-inset-bottom));
  width: 92px; height: 120px; }
.nfs5-touch .brake { right: calc(118px + env(safe-area-inset-right)); bottom: calc(14px + env(safe-area-inset-bottom));
  width: 84px; height: 84px; }
.nfs5-touch .hand { right: calc(118px + env(safe-area-inset-right)); bottom: calc(108px + env(safe-area-inset-bottom));
  width: 84px; height: 48px; font-size: 13px; }
.nfs5-touch.mirror .left { left: auto; right: calc(118px + env(safe-area-inset-right)); }
.nfs5-touch.mirror .right { left: auto; right: calc(14px + env(safe-area-inset-right)); }
.nfs5-touch.mirror .gas { right: auto; left: calc(14px + env(safe-area-inset-left)); }
.nfs5-touch.mirror .brake, .nfs5-touch.mirror .hand { right: auto; left: calc(118px + env(safe-area-inset-left)); }
.nfs5-touch .top { top: calc(8px + env(safe-area-inset-top)); width: 48px; height: 40px; font-size: 18px; }
`;

const ICON = {
  left: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M17 4L6 12l11 8z"/></svg>',
  right: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M7 4l11 8-11 8z"/></svg>',
  gas: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M4 17l8-11 8 11z"/></svg>',
  brake: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M4 7l8 11 8-11z"/></svg>',
};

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
  private readonly onTilt = (e: DeviceOrientationEvent) => {
    if (e.beta === null) return;
    // У ландшафті кермо — нахил уздовж довгої осі (beta); знак — від того, яким боком повернуто телефон.
    const angle = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 90) as number;
    const portrait = angle === 0 || angle === 180;
    const raw = portrait ? (e.gamma ?? 0) : e.beta * (angle === 90 ? 1 : -1);
    this.tilt = Math.max(-1, Math.min(1, (raw / TILT_FULL) * this.opts.steerSensitivity));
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
      pedalsLeft: !!opts.pedalsLeft,
      steerMode: opts.steerMode === 'tilt' ? 'tilt' : 'buttons',
      steerSensitivity: Math.max(0.5, Math.min(1.5, opts.steerSensitivity ?? 1)),
      buttonScale: Math.max(0.6, Math.min(1.6, opts.buttonScale ?? 1)),
    };
    if (this.opts.steerMode === 'tilt') window.addEventListener('deviceorientation', this.onTilt);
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
    root.className = this.opts.pedalsLeft ? 'nfs5-touch mirror' : 'nfs5-touch';
    const scale = this.opts.buttonScale;
    const tilt = this.opts.steerMode === 'tilt';
    // iOS: доступ до нахилу — лише з жесту користувача.
    const askTilt = () => {
      const D = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      if (tilt && D.requestPermission) D.requestPermission().catch(() => undefined);
      root.removeEventListener('pointerdown', askTilt);
    };
    root.addEventListener('pointerdown', askTilt);
    const hold = (cls: string, action: Action, html: string) => {
      const b = document.createElement('button');
      b.className = cls;
      b.innerHTML = html;
      if (scale !== 1) {
        // Масштаб від найближчого кута екрана.
        const right = cls.includes('gas') || cls.includes('brake') || cls.includes('hand') ? !this.opts.pedalsLeft : this.opts.pedalsLeft;
        b.style.transform = `scale(${scale})`;
        b.style.transformOrigin = right ? 'right bottom' : 'left bottom';
      }
      const down = (e: PointerEvent) => {
        e.preventDefault();
        b.setPointerCapture?.(e.pointerId);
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
    const h = this.held;
    const dir = (h.has('right') ? 1 : 0) - (h.has('left') ? 1 : 0);
    const slow = (1 - (1 - STEER_FAST) * Math.min(1, Math.abs(v) / 50)) * this.opts.steerSensitivity;
    if (dir === 0 && this.tilt !== null) {
      // Нахил телефона: кермо прямо з кута (клавіші мають перевагу).
      this.steer = this.tilt;
    } else if (dir !== 0) {
      // Протилежний бік — спершу швидко до нуля.
      const rate = (Math.sign(this.steer) === -dir ? STEER_RETURN : STEER_RATE * slow) * dt;
      this.steer = Math.max(-1, Math.min(1, this.steer + dir * rate));
    } else {
      const r = STEER_RETURN * dt;
      this.steer = Math.abs(this.steer) <= r ? 0 : this.steer - Math.sign(this.steer) * r;
    }
    const ramp = (cur: number, on: boolean, up: number, down: number) => Math.max(0, Math.min(1, cur + (on ? up : -down) * dt));
    this.throttle = ramp(this.throttle, h.has('gas'), 4, 8);
    this.brake = ramp(this.brake, h.has('brake'), 5, 10);
    this.handbrake = h.has('handbrake');
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('deviceorientation', this.onTilt);
    this.touch?.remove();
    this.style?.remove();
  }
}
