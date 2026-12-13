/**
 * Керування їздою NFS5: клавіатура й сенсорні кнопки для телефона в ландшафті (за зразком HT2, власна реалізація —
 * ігри не імпортують одна одну). Осі: steer −1…1 (ліво/право), throttle і brake 0…1.
 *
 * Клавіші: стрілки чи WASD — кермо, газ, гальмо (стоячи — задній хід); пробіл — ручне гальмо; C — камера; R —
 * поставити на дорогу; A/Z — передача вгору/вниз (ручна коробка), M — автомат/ручна; Esc — вихід.
 * Сенсорно: ліворуч унизу — ◀ ▶ (кермо), праворуч — гальмо (▼) і газ (▲) праворуч від нього, як у машині (і з педалями
 * ліворуч), над гальмом — ручне; верх ручного й газу — одна лінія; угорі — камера,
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
  // Esc, як в оригіналі, — меню паузи (вихід — з нього).
  Escape: 'pause',
  KeyA: 'gearUp',
  KeyZ: 'gearDown',
  KeyM: 'gearbox',
  KeyP: 'pause',
  KeyO: 'autopilot',
  // Фари (команда 0xd оригіналу, `d87 ^= 3`); клавішу оригіналу не встановлено — ГІПОТЕЗА.
  KeyL: 'lights',
};


const CSS = `
.nfs5-touch { position: fixed; inset: 0; pointer-events: none; z-index: 20; user-select: none; -webkit-user-select: none;
  touch-action: none; }
.nfs5-touch button { position: absolute; pointer-events: auto; border: 2px solid rgba(250,180,0,.3);
  background: rgba(0,0,0,.28); color: rgb(250,180,0); border-radius: 6px; font: 600 15px system-ui, sans-serif;
  display: flex; align-items: center; justify-content: center; touch-action: none; -webkit-tap-highlight-color: transparent; }
.nfs5-touch button.on { background: rgba(250,180,0,.3); }
.nfs5-touch .steer { bottom: calc(14px * var(--s, 1) + env(safe-area-inset-bottom)); width: calc(92px * var(--s, 1)); height: calc(92px * var(--s, 1)); }
.nfs5-touch .left { left: calc(14px * var(--s, 1) + env(safe-area-inset-left)); }
.nfs5-touch .right { left: calc(118px * var(--s, 1) + env(safe-area-inset-left)); }
.nfs5-touch .gas { right: calc(14px * var(--s, 1) + env(safe-area-inset-right)); bottom: calc(14px * var(--s, 1) + env(safe-area-inset-bottom));
  width: calc(92px * var(--s, 1)); height: calc(136px * var(--s, 1)); }
.nfs5-touch .brake { right: calc(118px * var(--s, 1) + env(safe-area-inset-right)); bottom: calc(14px * var(--s, 1) + env(safe-area-inset-bottom));
  width: calc(84px * var(--s, 1)); height: calc(84px * var(--s, 1)); }
.nfs5-touch .hand { right: calc(118px * var(--s, 1) + env(safe-area-inset-right)); bottom: calc(108px * var(--s, 1) + env(safe-area-inset-bottom));
  width: calc(84px * var(--s, 1)); height: calc(42px * var(--s, 1)); font-size: 13px; }
.nfs5-touch.mirror .left { left: auto; right: calc(118px * var(--s, 1) + env(safe-area-inset-right)); }
.nfs5-touch.mirror .right { left: auto; right: calc(14px * var(--s, 1) + env(safe-area-inset-right)); }
.nfs5-touch.mirror .gas { right: auto; left: calc(110px * var(--s, 1) + env(safe-area-inset-left)); }
.nfs5-touch.mirror .brake, .nfs5-touch.mirror .hand { right: auto; left: calc(14px * var(--s, 1) + env(safe-area-inset-left)); }
.nfs5-touch .top { width: 40px; height: 40px; padding: 0; font-size: 18px; border-radius: 4px; }
`;

const ICON = {
  left: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M17 4L6 12l11 8z"/></svg>',
  right: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M7 4l11 8-11 8z"/></svg>',
  gas: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M4 17l8-11 8 11z"/></svg>',
  brake: '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M4 7l8 11 8-11z"/></svg>',
  // Верхні кнопки — SVG кольору тексту (емодзі ⏸/🎥 на телефонах кольорові й не перефарбовуються в жовтий).
  // viewBox обрізано по самому значку (без порожніх полів 24×24). Розмір: ×1,75 до початкового виявилось завелико
  // (користувач) — на 30 % менше: спільний масштаб ×1,225 до початкових розмірів для всіх чотирьох (однаковий, щоб
  // значки були узгоджені; найбільший — фари 24,5×19,6 — уміщається в кнопку 40×40, усередині 36×36).
  pause: '<svg viewBox="6 5 12 14" width="12.3" height="14.3" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
  camera: '<svg viewBox="3 7 18 10" width="20.2" height="11.2" fill="currentColor"><path d="M3 7h12v10H3zM16 10l5-3v10l-5-3z"/></svg>',
  reset: '<svg viewBox="2.8 2.8 17.4 17.4" width="19.6" height="19.6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 12a7 7 0 1 0 2.1-5"/><path d="M4 4v5h5" fill="currentColor" stroke-linejoin="round"/></svg>',
  // Фари — власний значок (знак фар на щитку): у ресурсах оригіналу (DashHud/hud.psh, FEData/Art/hud.fsh,
  // weeicons.fsh, replay.fsh) значка фар немає — оригінал вмикав їх лише клавішею.
  lights: '<svg viewBox="2 4 20 16" width="24.5" height="19.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 5c4 0 7 3 7 7s-3 7-7 7c-1.2 0-2-.6-2-2V7c0-1.4.8-2 2-2z" fill="currentColor"/><path d="M3 8h6M3 12h6M3 16h6"/></svg>',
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
export function stepAxes(ax: DriveAxes, held: ReadonlySet<Action>, _dt: number, _v: number, sensitivity = 1, tilt: number | null = null): void {
  const dir = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
  // Клавіші, як в оригіналі (запис 2026-12-12 114308): стрілка — одразу повне кермо (`steer_in` = ±126), газ і
  // гальмо — одразу повні (252). Плавність дає машина: кермо наздоганяє ≤12 од./тік фізики (0x49dd20, car.ts).
  // Чутливість меню порту зменшує кермо з клавіш (більше 100 % — не більше упору).
  if (dir === 0 && tilt !== null) {
    // Нахил телефона: кермо прямо з кута (клавіші мають перевагу).
    ax.steer = tilt;
  } else ax.steer = dir * Math.min(1, sensitivity);
  ax.throttle = held.has('gas') ? 1 : 0;
  ax.brake = held.has('brake') ? 1 : 0;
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
  /** Верхні кнопки-команди з перемикачем (фари): підсвічення `.on` ставить гра — `setOn`. */
  private readonly cmdButtons = new Map<DriveCommand, HTMLButtonElement>();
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
    const cmd = (label: string, title: string, c: DriveCommand, left: number, top: number) => {
      // `left` — відступ від правого краю (від безпечної зони), `top` — від верху, пікс.
      const b = document.createElement('button');
      b.className = 'top';
      b.innerHTML = label;
      b.title = title;
      // Безпечна зона оболонки (app/platform/notch.ts): з боку «бровки» — виріз, з протилежного — 0. Кнопки руху
      // лишаються на `env(safe-area-inset-*)` з обох боків — симетрично, як у HT2.
      b.style.right = `calc(${left}px + var(--sar, env(safe-area-inset-right)))`;
      b.style.top = `calc(${top}px + env(safe-area-inset-top))`;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.onCommand?.(c);
      });
      root.append(b);
      this.cmdButtons.set(c, b);
    };
    // Один ряд справа наліво: кнопки 40×40 з кроком 44 (розмір кнопок користувачеві підходить; більшими — лише значки).
    // 40×40, а не 34 у висоту: так їх і бачили — загальний стиль оболонки дає кнопкам min-height 40 і поля 12 пікс
    // з боків (через них значки стискалися); тут поля 0.
    cmd(ICON.pause, 'Пауза', 'pause', 8, 6);
    cmd(ICON.camera, 'Камера', 'camera', 52, 6);
    cmd(ICON.reset, 'На дорогу', 'reset', 96, 6);
    cmd(ICON.lights, 'Фари', 'lights', 140, 6);
    parent.append(root);
    this.touch = root;
  }

  /** Підсвітити верхню кнопку-перемикач (фари) — стан той самий, що й від клавіші. */
  setOn(c: DriveCommand, on: boolean): void {
    this.cmdButtons.get(c)?.classList.toggle('on', on);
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
