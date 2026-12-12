/**
 * Повтор керування з запису оригіналу (`tools/re/nfs5/telemetry.py`, 64 рядки/с з тіком гри) у фізиці порту — щоб
 * подати ті самі входи й порівняти поведінку машини (Docs/nfs5/driving.md, «Повтор запису оригіналу»).
 *
 * Два режими входів:
 * - `keys` — сирі клавіші запису (`keys`, біт i = KEYS[i]) через обробку клавіатури порту (`input/controls.ts`
 *   `stepAxes`, передачі A/Z): перевіряє і криві газу/керма, і фізику;
 * - `game` — оброблені значення гри (`steer_in`, `throttle_b`, `brake_b`, `handbrake`, `gear_req`) прямо в машину:
 *   лише фізику.
 *
 * Координати порту — координати гри з дзеркальним z (як `Ground`). Порівняння — у системі оригіналу.
 */
import { stepAxes, type Action, type DriveAxes } from '../input/controls';
import { STEP, type Car } from './car';
import type { Ground, Walls } from './ground';

/** Рядок запису: назва колонки → число. */
export type OrigRow = Record<string, number>;

/** Біти колонки `keys` (порядок KEYS у telemetry.py). */
export const ORIG_KEYS = ['up', 'down', 'left', 'right', 'space', 'a', 'z', 'q', 'w', 's', 'd', 'shift', 'ctrl', 'x', 'c', 'e'];

/** Тік, з якого оригінал дає рушати (`0x49b090`: лічильник заїзду > 448). */
export const ORIG_GO_TICK = 449;

export function parseTelemetry(text: string): OrigRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(',');
  return lines.slice(1).map((l) => {
    const v = l.split(',');
    const r: OrigRow = {};
    head.forEach((h, i) => (r[h] = Number(v[i])));
    return r;
  });
}

export type ReplayMode = 'keys' | 'game';

/** Стан машини для порівняння, у координатах оригіналу. */
export interface PoseSample {
  t: number;
  x: number;
  y: number;
  z: number;
  /** Курс: atan2(fwd_x, fwd_z) оригіналу, рад. */
  heading: number;
  /** Швидкість уздовж кузова, км/год. */
  kmh: number;
  rpm: number;
  /** Передача в нумерації оригіналу: 0 — R, 1 — N, 2 — перша. */
  gear: number;
  /** Тангаж — y осі «вперед», крен — y осі «праворуч» (asin, рад). */
  pitch: number;
  roll: number;
  /** Кут заносу: між віссю кузова й горизонтальною швидкістю, рад (0 при < 3 м/с). */
  slip: number;
}

const asin = (x: number) => Math.asin(Math.max(-1, Math.min(1, x)));

function slipOf(vx: number, vz: number, fx: number, fz: number): number {
  const v = Math.hypot(vx, vz);
  if (v < 3) return 0;
  const l = Math.hypot(fx, fz) || 1;
  return Math.atan2((fx * vz - fz * vx) / l, (fx * vx + fz * vz) / l);
}

export function origSample(r: OrigRow, t: number): PoseSample {
  const fx = r.fwd_x, fy = r.fwd_y, fz = r.fwd_z;
  return {
    t, x: r.x, y: r.y, z: r.z,
    heading: Math.atan2(fx, fz),
    kmh: r.v_fwd * 3.6,
    rpm: r.rpm,
    gear: r.gear,
    pitch: asin(fy),
    roll: asin(r.rt_y),
    slip: slipOf(r.vx, r.vz, fx, fz),
  };
}

export function portSample(car: Car, t: number): PoseSample {
  const [x, y, z, w] = car.q;
  // Осі кузова порту (уперед — локальна +z, угору — +y), z дзеркалимо в систему оригіналу.
  const f = [2 * (x * z + w * y), 2 * (y * z - w * x), -(1 - 2 * (x * x + y * y))];
  const u = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), -(2 * (y * z + w * x))];
  // Праворуч = угору × уперед (так у записі: rt = up × fwd).
  const rtY = u[2] * f[0] - u[0] * f[2];
  return {
    t, x: car.pos[0], y: car.pos[1], z: -car.pos[2],
    heading: Math.atan2(f[0], f[2]),
    kmh: car.forwardSpeed * 3.6,
    rpm: car.rpm,
    gear: car.gear + 1,
    pitch: asin(f[1]),
    roll: asin(rtY),
    slip: slipOf(car.vel[0], -car.vel[2], f[0], f[2]),
  };
}

/** Повтор: рядки від старту (тік ≥ `ORIG_GO_TICK`, якщо в записі є відлік), входи на кожен тік порту. */
export class OriginalReplay {
  readonly rows: OrigRow[];
  /** Ручна коробка: у записі натискали A/Z (інакше — автомат, як у порту за замовчуванням). */
  readonly manual: boolean;
  private readonly axes: DriveAxes = { steer: 0, throttle: 0, brake: 0, handbrake: false };
  private prevKeys = 0;
  private i = 0;
  readonly tick0: number;
  /** Висота центру в записі мінус висота машини порту на старті (точки відліку різні, ≈0,33 м). */
  yOffset = 0;
  /** Тік порту (1/32 с від старту). */
  k = 0;

  constructor(all: OrigRow[], readonly mode: ReplayMode) {
    const go = all.findIndex((r) => r.tick >= ORIG_GO_TICK);
    this.rows = all.slice(go > 0 && all[0].tick < ORIG_GO_TICK ? go : 0);
    if (!this.rows.length) throw new Error('Запис порожній');
    this.tick0 = this.rows[0].tick;
    // Ручна: після натискання A/Z протягом 0,5 с змінилась запитана передача (A/Z поза заїздом — меню, не рахуємо).
    const az = (1 << ORIG_KEYS.indexOf('a')) | (1 << ORIG_KEYS.indexOf('z'));
    this.manual = this.rows.some((r, i) => (r.keys & az) !== 0 && this.rows.slice(i + 1, i + 33).some((q) => q.gear_req !== r.gear_req));
  }

  get duration(): number {
    return (this.rows[this.rows.length - 1].tick - this.tick0) / 64;
  }

  get done(): boolean {
    return this.tick0 + 2 * this.k > this.rows[this.rows.length - 1].tick;
  }

  /** Рядок запису на поточний тік порту (останній з тіком ≤ потрібного). */
  row(): OrigRow {
    const want = this.tick0 + 2 * this.k;
    while (this.i + 1 < this.rows.length && this.rows[this.i + 1].tick <= want) this.i++;
    return this.rows[this.i];
  }

  /**
   * Рядок із входами для кроку k → k + 1: стан запису на тіку k + 1 уже враховує входи того ж тіку (кермо `steer`
   * наздоганяє `steer_in` у тому самому тіку), тож беремо рядок k + 1 — інакше порт відстає на тік (−12 од. керма).
   */
  private inputRow(): OrigRow {
    const want = this.tick0 + 2 * (this.k + 1);
    let j = this.i;
    while (j + 1 < this.rows.length && this.rows[j + 1].tick <= want) j++;
    return this.rows[j];
  }

  /** Поставити машину як у першому рядку: місце, курс, швидкість, передача, коробка. */
  start(car: Car, ground: Ground): void {
    const r = this.rows[0];
    car.place(ground, r.x, r.y, -r.z, r.fwd_x, -r.fwd_z);
    car.vel[0] = r.vx;
    car.vel[1] = r.vy;
    car.vel[2] = -r.vz;
    car.automatic = !this.manual;
    car.shift(Math.max(0, r.gear - 1));
    // Оберти на старті: оригінал крутить двигун на нейтралі під час відліку.
    car.rpm = r.rpm;
    this.yOffset = r.y - car.pos[1];
    Object.assign(car.controls, { steer: 0, throttle: 0, brake: 0, handbrake: false });
    this.axes.steer = this.axes.throttle = this.axes.brake = 0;
    this.prevKeys = r.keys;
    this.i = 0;
    this.k = 0;
  }

  /**
   * Стан машини — як у поточному рядку запису (пересинхронізація стенду): місце, курс, швидкості, кутова швидкість
   * курсу (`yaw_rate` — оберти/с), тангаж і крен кузова, кермо, передача, лічильник перемикання, оберти.
   */
  sync(car: Car): void {
    const r = this.row();
    car.pos[0] = r.x;
    car.pos[1] = r.y - this.yOffset;
    car.pos[2] = -r.z;
    car.vel[0] = r.vx;
    car.vel[1] = r.vy;
    car.vel[2] = -r.vz;
    // Курс порту ψ: уперед (sin ψ, cos ψ) у дзеркальному z ⇒ курс гри = π − ψ.
    car.yaw = Math.atan2(r.fwd_x, -r.fwd_z);
    car.yawRate = -r.yaw_rate * 2 * Math.PI;
    // Тангаж порту додатний — ніс донизу; крен — правий бік угору (за знаком orient()).
    const body = car as unknown as { pitch: number; roll: number; pitchRate: number; rollRate: number; shiftTicks: number };
    body.pitch = -asin(r.fwd_y);
    body.roll = -asin(r.rt_y);
    body.pitchRate = body.rollRate = 0;
    car.steerUnits = -r.steer;
    car.gear = r.gear - 1;
    body.shiftTicks = r.shift_cnt ?? 0;
    car.rpm = r.rpm;
    (car as unknown as { orient(): void }).orient();
    // Сильно нахилена чи перекинута (вгору·y ≤ 0,7) — повна орієнтація й кутова швидкість (`av_*` — об/с, світ;
    // ГІПОТЕЗА щодо системи). Дзеркало z: вектори (x, y, −z), псевдовектор ω — (−x, −y, z); «ліво» = −«вправо».
    const tau = 2 * Math.PI;
    car.setBody([-r.rt_x, -r.rt_y, r.rt_z], [r.up_x, r.up_y, -r.up_z], [r.fwd_x, r.fwd_y, -r.fwd_z],
      [-(r.av_x ?? 0) * tau, -r.yaw_rate * tau, (r.av_z ?? 0) * tau]);
    // Оригінал знову на колесах (поставлений на дорогу) — двигун працює, лічильник перекидання скинуто.
    if (r.up_y > 0.7) car.revive();
    car.prevPos.splice(0, 3, ...car.pos);
    car.prevQ = car.q;
  }

  /** Входи поточного тіку в `car.controls` (і передачі ручної коробки). */
  apply(car: Car): void {
    // Клавіші в записі випереджають steer_in на 1–2 тіки (опитування Python) — для них рядок k.
    const r = this.mode === 'game' ? this.inputRow() : this.row();
    const c = car.controls;
    if (this.mode === 'game') {
      // Знак керма: у грі «праворуч» — додатне (`steer_in` = +126 зі стрілкою вправо), у порту — controls.steer > 0.
      c.steer = Math.max(-1, Math.min(1, r.steer_in / 127));
      // ГІПОТЕЗА: повний газ з клавіатури в оригіналі — 252 (0xfc), у порту — 1.
      c.throttle = Math.min(1, r.throttle_b / 252);
      c.brake = Math.min(1, r.brake_b / 252);
      c.handbrake = r.handbrake !== 0;
      if (this.manual && r.gear_req - 1 !== car.gear) car.shift(r.gear_req - 1);
      return;
    }
    const k = r.keys;
    const on = (n: string) => (k & (1 << ORIG_KEYS.indexOf(n))) !== 0;
    const held = new Set<Action>();
    if (on('up') || on('w')) held.add('gas');
    if (on('down') || on('s')) held.add('brake');
    if (on('left')) held.add('left');
    if (on('right')) held.add('right');
    if (on('space')) held.add('handbrake');
    stepAxes(this.axes, held, STEP, car.speed);
    Object.assign(c, this.axes);
    // Передачі — за фронтом натискання, як команди gearUp/gearDown у drive.ts.
    const pressed = (n: string) => on(n) && (this.prevKeys & (1 << ORIG_KEYS.indexOf(n))) === 0;
    if (pressed('a')) {
      car.automatic = false;
      car.shift(car.gear + 1);
    }
    if (pressed('z')) {
      car.automatic = false;
      car.shift(car.gear - 1);
    }
    this.prevKeys = k;
  }
}

export interface ReplayPoint {
  orig: PoseSample;
  port: PoseSample;
  /** Горизонтальне відхилення, м; різниці курсу й заносу, рад (у межах ±π). */
  dPos: number;
  dHeading: number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Детермінований прогін повтору: кожен тік порту — входи, крок фізики, точка порівняння. */
export function runOriginalReplay(car: Car, ground: Ground, walls: Walls | null, rows: OrigRow[], mode: ReplayMode,
  maxSec = Infinity, resync = 0): { points: ReplayPoint[]; manual: boolean } {
  const rep = new OriginalReplay(rows, mode);
  let seed = 12345;
  car.random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  rep.start(car, ground);
  const points: ReplayPoint[] = [];
  const push = () => {
    const t = rep.k * STEP;
    const o = origSample(rep.row(), t), p = portSample(car, t);
    points.push({ orig: o, port: p, dPos: Math.hypot(o.x - p.x, o.z - p.z), dHeading: wrap(p.heading - o.heading) });
  };
  push();
  const every = resync > 0 ? Math.round(resync / STEP) : 0;
  while (!rep.done && rep.k * STEP < maxSec) {
    // Пересинхронізація: розбіжність лише за інтервал — без накопиченого відходу траєкторії.
    if (every && rep.k > 0 && rep.k % every === 0) {
      rep.sync(car);
      points[points.length - 1] = { ...points[points.length - 1], port: portSample(car, rep.k * STEP), dPos: 0, dHeading: 0 };
    }
    rep.apply(car);
    car.step(ground, walls);
    rep.k++;
    if (!rep.done) push();
  }
  return { points, manual: rep.manual };
}

/**
 * Зведення розбіжності: RMS різниць по секундних вікнах і моменти, коли відхилення положення переходить пороги —
 * точки для налаштування.
 */
export function replaySummary(points: ReplayPoint[]): {
  thresholds: { m: number; t: number | null }[];
  windows: { t: number; dPos: number; dKmh: number; dRpm: number; dHeadingDeg: number; dPitchDeg: number; dRollDeg: number; dSlipDeg: number; gearDiff: number }[];
} {
  const deg = 180 / Math.PI;
  const thresholds = [0.5, 1, 2, 5, 10, 20].map((m) => ({ m, t: points.find((p) => p.dPos > m)?.port.t ?? null }));
  const windows = [];
  const W = 32;
  for (let i = 0; i < points.length; i += W) {
    const part = points.slice(i, i + W);
    const rms = (f: (p: ReplayPoint) => number) => Math.sqrt(part.reduce((s, p) => s + f(p) ** 2, 0) / part.length);
    windows.push({
      t: part[0].port.t,
      dPos: +Math.max(...part.map((p) => p.dPos)).toFixed(2),
      dKmh: +rms((p) => p.port.kmh - p.orig.kmh).toFixed(1),
      dRpm: Math.round(rms((p) => p.port.rpm - p.orig.rpm)),
      dHeadingDeg: +(rms((p) => p.dHeading) * deg).toFixed(1),
      dPitchDeg: +(rms((p) => p.port.pitch - p.orig.pitch) * deg).toFixed(2),
      dRollDeg: +(rms((p) => p.port.roll - p.orig.roll) * deg).toFixed(2),
      dSlipDeg: +(rms((p) => wrap(p.port.slip - p.orig.slip)) * deg).toFixed(1),
      gearDiff: part.filter((p) => p.port.gear !== p.orig.gear).length / part.length,
    });
  }
  return { thresholds, windows };
}
