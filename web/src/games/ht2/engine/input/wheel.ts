/**
 * Кермо з педалями (і будь-який нестандартний пристрій Gamepad API): розкладка осей і кнопок, яку гравець «навчає»
 * в майстрі налаштування (ui/wheelSetup.ts). Номери осей і їхні діапазони різні в Windows (DirectInput через Chrome)
 * і macOS (HID через Safari), тож розкладку не зашиваємо — записуємо, що робить сам пристрій, окремо для кожного
 * `Gamepad.id`. Зберігається в `ht2.wheel.v1`. Друга гра: кермо з керма — прямо на колеса, 1 : 1 (ControlState.direct).
 */

/**
 * Кнопки, які можна призначити на кермі: ручник і «різко» (Ctrl — газ без антибукса) утримуються, решта — одноразові
 * команди (як клавіші, engine/input Command).
 */
export type WheelButton = 'handbrake' | 'sharp' | 'camera' | 'horn' | 'reset' | 'lights' | 'wipers' | 'map' | 'mirror' | 'engine' | 'attach';
export const WHEEL_BUTTONS: [WheelButton, string][] = [
  ['handbrake', 'Ручне гальмо'],
  ['sharp', 'Різко (Ctrl)'],
  ['camera', 'Камера'],
  ['horn', 'Сигнал'],
  ['reset', 'Відновитися'],
  ['lights', 'Фари'],
  ['wipers', 'Двірники'],
  ['map', 'Навігація'],
  ['mirror', 'Дзеркало'],
  ['engine', 'Двигун'],
  ['attach', 'Напівпричіп'],
];

/** Кнопки, що діють, поки їх тримають (решта — команда по натисканню). */
export const HELD_BUTTONS: ReadonlySet<WheelButton> = new Set(['handbrake', 'sharp']);

/** Вісь керма: значення в центрі й на упорах (вісь може бути оберненою). */
export interface SteerAxis {
  axis: number;
  center: number;
  left: number;
  right: number;
}
/** Вісь педалі: значення відпущеної й натиснутої до кінця (спільна вісь газу й гальма — та сама вісь, різні боки). */
export interface PedalAxis {
  axis: number;
  rest: number;
  full: number;
}
export interface WheelMap {
  steer: SteerAxis;
  gas: PedalAxis | null;
  brake: PedalAxis | null;
  buttons: Partial<Record<WheelButton, number>>;
}

/** Мертва зона керма (частка ходу): шум потенціометра біля центру. */
const STEER_DEAD = 0.01;
/** Мертва зона педалей: відпущена педаль не повинна трохи газувати чи гальмувати. */
const PEDAL_DEAD = 0.04;

/** Кермо −1 (ліво) … 1 (право). */
export function readSteer(s: SteerAxis, v: number): number {
  const d = v - s.center;
  const r = s.right - s.center;
  const l = s.left - s.center;
  const x = d * r > 0 ? d / r : d * l > 0 ? -d / l : 0;
  if (Math.abs(x) < STEER_DEAD) return 0;
  return Math.max(-1, Math.min(1, x));
}

/** Педаль 0 … 1. */
export function readPedal(p: PedalAxis, v: number): number {
  const span = p.full - p.rest;
  if (Math.abs(span) < 1e-3) return 0;
  const x = (v - p.rest) / span;
  return x <= PEDAL_DEAD ? 0 : Math.min(1, (x - PEDAL_DEAD) / (1 - PEDAL_DEAD));
}

const STORE_KEY = 'ht2.wheel.v1';
export function loadWheelMaps(): Record<string, WheelMap> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, WheelMap>) : {};
  } catch {
    return {};
  }
}
export function saveWheelMap(id: string, map: WheelMap | null): void {
  const all = loadWheelMaps();
  if (map) all[id] = map;
  else delete all[id];
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    /* приватний режим — лише на цей сеанс */
  }
}

/** Вибрати пристрій: спершу той, для якого є розкладка, далі перший підключений. */
export function pickPad(pads: readonly (Gamepad | null)[], maps: Record<string, WheelMap>): Gamepad | null {
  let first: Gamepad | null = null;
  for (const p of pads) {
    if (!p || !p.connected) continue;
    if (maps[p.id]) return p;
    first ??= p;
  }
  return first;
}

/** Кроки майстра. */
export type CalStep = 'right' | 'left' | 'gas' | 'brake' | { button: WheelButton } | 'done';

/** Наскільки вісь має відхилитися (з 2 — повного ходу −1…1), щоб її впізнати. */
const DETECT = 0.4;
/** Скільки тримати положення (упор, натиснуту педаль), с. */
const HOLD = 0.5;
/** Відпущену педаль чекаємо, поки вона не стоїть стільки, с. */
const SETTLE = 0.3;
/** «Стоїть»: зміна не більша за це. */
const STILL = 0.03;

/**
 * Навчання розкладки: кроки «кермо праворуч до упору», «ліворуч до упору», «газ до кінця й відпустити», «гальмо
 * до кінця й відпустити», далі кнопки. Перед кожним кроком осі мають бути в спокої (кермо рівно, педалі відпущені) —
 * це й є відлік, від якого шукаємо вісь, що рухається найбільше. Педаль, якої немає, і кнопки можна пропустити.
 */
export class WheelCalibrator {
  step: CalStep = 'right';
  /** Частка виконання поточного кроку 0…1 (для смужки в майстрі). */
  progress = 0;
  /** Підказка до стану кроку ('' — ще нічого не зроблено; 'release' — відпустіть). */
  phase: '' | 'hold' | 'release' = '';
  private base: number[] | null = null;
  private steer: SteerAxis | null = null;
  private gas: PedalAxis | null = null;
  private brake: PedalAxis | null = null;
  private readonly buttons: Partial<Record<WheelButton, number>> = {};
  private axis = -1;
  private peak = 0;
  private lo = 0;
  private hi = 0;
  private since = 0;
  private last = 0;
  private pressedAtStart: boolean[] | null = null;

  constructor(private readonly buttonSteps: WheelButton[] = WHEEL_BUTTONS.map(([b]) => b)) {}

  /** Новий кадр стану пристрою, t — секунди. */
  feed(axes: readonly number[], pressed: readonly boolean[], t: number): void {
    const s = this.step;
    if (s === 'done') return;
    if (typeof s === 'object') return this.feedButton(s.button, pressed);
    if (!this.base) {
      this.base = [...axes];
      this.since = t;
      return;
    }
    if (s === 'right' || s === 'left') this.feedSteer(s, axes, t);
    else this.feedPedal(s, axes, t);
  }

  private candidate(axes: readonly number[], allow: (i: number, d: number) => boolean): [number, number] {
    let best = -1;
    let dev = 0;
    axes.forEach((v, i) => {
      const d = v - this.base![i];
      if (Math.abs(d) > Math.abs(dev) && allow(i, d)) {
        best = i;
        dev = d;
      }
    });
    return [best, dev];
  }

  /** Тримається на місці HOLD с — крок виконано. */
  private held(v: number, t: number): boolean {
    if (Math.abs(v - this.last) > STILL) this.since = t;
    this.last = v;
    return t - this.since >= HOLD;
  }

  private feedSteer(s: 'right' | 'left', axes: readonly number[], t: number): void {
    if (s === 'right') {
      const [i, d] = this.candidate(axes, () => true);
      this.progress = Math.min(1, Math.abs(d) / 1);
      if (Math.abs(d) < DETECT) return void ((this.phase = ''), (this.since = t));
      this.phase = 'hold';
      if (i !== this.axis) ((this.axis = i), (this.since = t));
      if (!this.held(axes[i], t)) return;
      this.steer = { axis: i, center: this.base![i], right: axes[i], left: this.base![i] - (axes[i] - this.base![i]) };
      this.next('left');
    } else {
      const st = this.steer!;
      const d = axes[st.axis] - st.center;
      const opposite = d * (st.right - st.center) < 0;
      this.progress = opposite ? Math.min(1, Math.abs(d)) : 0;
      if (!opposite || Math.abs(d) < DETECT) return void ((this.phase = ''), (this.since = t));
      this.phase = 'hold';
      if (!this.held(axes[st.axis], t)) return;
      st.left = axes[st.axis];
      this.next('gas');
    }
  }

  private feedPedal(s: 'gas' | 'brake', axes: readonly number[], t: number): void {
    const steerAxis = this.steer?.axis ?? -1;
    if (this.phase !== 'release') {
      const g = this.gas;
      const [i, d] = this.candidate(axes, (k, dk) => k !== steerAxis && !(s === 'brake' && g && k === g.axis && dk * (g.full - g.rest) >= 0));
      this.progress = Math.min(1, Math.abs(d) / 1);
      if (Math.abs(d) < DETECT) return void ((this.phase = ''), (this.axis = -1), (this.since = t));
      this.phase = 'hold';
      if (i !== this.axis) ((this.axis = i), (this.since = t), (this.lo = this.hi = axes[i]));
      if (Math.abs(axes[i] - this.base![i]) > Math.abs(this.peak - this.base![i])) this.peak = axes[i];
      this.track(axes[i]);
      if (!this.held(axes[i], t)) return;
      this.phase = 'release';
      this.since = t;
      return;
    }
    // Відпустили: педаль відійшла від упору й стоїть — це її спокій (не відлік: Chrome віддає 0 для осі, якої
    // ще не рухали, хоч відпущена педаль може бути й −1).
    const v = axes[this.axis];
    this.track(v);
    const base = this.base![this.axis];
    const away = Math.abs(v - this.peak) > 0.6 * Math.abs(this.peak - base);
    this.progress = 1;
    if (!away) return void (this.since = t);
    if (Math.abs(v - this.last) > STILL) this.since = t;
    this.last = v;
    if (t - this.since < SETTLE) return;
    // Упор — найдальше від спокою значення за крок.
    const pedal = { axis: this.axis, rest: v, full: Math.abs(this.lo - v) > Math.abs(this.hi - v) ? this.lo : this.hi };
    if (s === 'gas') this.gas = pedal;
    else this.brake = pedal;
    this.next(s === 'gas' ? 'brake' : this.buttonStep(0));
  }

  private track(v: number): void {
    this.lo = Math.min(this.lo, v);
    this.hi = Math.max(this.hi, v);
  }

  private feedButton(b: WheelButton, pressed: readonly boolean[]): void {
    if (!this.pressedAtStart) {
      this.pressedAtStart = [...pressed];
      return;
    }
    // Кнопка, натиснута після початку кроку (а не та, що лишилась з попереднього).
    const i = pressed.findIndex((p, k) => p && !this.pressedAtStart![k]);
    for (let k = 0; k < pressed.length; k++) if (!pressed[k]) this.pressedAtStart[k] = false;
    if (i < 0) return;
    this.buttons[b] = i;
    this.next(this.buttonStep(this.buttonSteps.indexOf(b) + 1));
  }

  private buttonStep(k: number): CalStep {
    return k < this.buttonSteps.length ? { button: this.buttonSteps[k] } : 'done';
  }

  private next(s: CalStep): void {
    this.step = s;
    this.base = null;
    this.axis = -1;
    this.peak = 0;
    this.phase = '';
    this.progress = 0;
    this.pressedAtStart = null;
  }

  /** Пропустити крок (немає педалі, кнопка не потрібна). Кермо пропустити не можна. */
  skip(): void {
    const s = this.step;
    if (s === 'right' || s === 'left' || s === 'done') return;
    if (s === 'gas') this.next('brake');
    else if (s === 'brake') this.next(this.buttonStep(0));
    else this.next(this.buttonStep(this.buttonSteps.indexOf(s.button) + 1));
  }

  /** Решту кнопок не призначати. */
  finish(): void {
    if (this.steer && typeof this.step === 'object') this.next('done');
  }

  /** Готова розкладка (після кроку керма — навіть без педалей). */
  result(): WheelMap | null {
    if (!this.steer || this.step === 'right' || this.step === 'left') return null;
    return { steer: this.steer, gas: this.gas, brake: this.brake, buttons: { ...this.buttons } };
  }
}
