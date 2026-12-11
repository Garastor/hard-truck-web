/**
 * Стенд замірів фізики порту на рівній землі — ті самі вправи, що й у телеметрії оригіналу (Docs/nfs5/driving.md,
 * «Телеметрія»; порівняння — tools/re/nfs5/compare.py): розгін з місця, гальмування зі 100 км/год, ручне гальмо на
 * 60 км/год з повним кермом, повне й половинне кермо на 100 км/год.
 */
import { Car, STEP } from './car';
import type { Ground } from './ground';

export interface BenchResult {
  accel: { t50: number | null; t100: number | null; t150: number | null; t200: number | null; vmaxKmh: number;
    shifts: { from: number; to: number; kmh: number; rpm: number }[] };
  brake: { fromKmh: number; dist: number; time: number; decel: number };
  handbrake: { fromKmh: number; yaw2sDeg: number; peakRate: number; kmhAfter: number };
  steer: { kmh: number; full: SteerResult; half: SteerResult };
}

export interface SteerResult {
  /** Кутова швидкість курсу, рад/с; бічне прискорення v·ω, м/с²; втрата швидкості за 3 с, км/год. */
  rate: number;
  lat: number;
  lossKmh: number;
}

/** Рівна земля для стенду. */
export const FLAT = {
  height: (_x: number, _z: number, _t: number, o: { y: number; nx: number; ny: number; nz: number; material: number }) => {
    o.y = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.material = 0;
    return o;
  },
} as unknown as Ground;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function reset(car: Car, kmh: number): void {
  car.place(FLAT, 0, 0, 0, 0, 1);
  car.vel[2] = kmh / 3.6;
  Object.assign(car.controls, { steer: 0, throttle: 0, brake: 0, handbrake: false });
  if (kmh > 0) {
    // Передача під швидкість: кілька секунд «тримати» швидкість газом.
    car.shift(1);
    for (let i = 0; i < 3 / STEP; i++) holdSpeed(car, kmh);
  }
}

function holdSpeed(car: Car, kmh: number): void {
  car.controls.throttle = Math.max(0, Math.min(1, (kmh / 3.6 - car.forwardSpeed) * 0.5 + 0.3));
  car.step(FLAT, null);
}

export function runBench(car: Car): BenchResult {
  // Випадкові числа щотіку, як у грі (поріг автомата f21·(0,9 + 0,1·rand) тягнеться кожен тік — перемикання
  // невдовзі після 0,9·f21), але з насінням — заміри відтворювані.
  let seed = 12345;
  car.random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  // Розгін: повний газ з місця 60 с. Як на старті оригіналу — з нейтралі: газ вмикає першу, і f5 тіків двигун
  // від'єднано (телеметрія: лічильник перемикання 6 на старті).
  reset(car, 0);
  car.shift(0);
  for (let i = 0; i < 32; i++) car.step(FLAT, null);
  car.controls.throttle = 1;
  car.shift(1);
  const marks: Record<number, number | null> = { 50: null, 100: null, 150: null, 200: null };
  const shifts: BenchResult['accel']['shifts'] = [];
  let vmax = 0;
  for (let i = 0; i < 60 / STEP; i++) {
    const g = car.gear, rpm = car.rpm, kmh = car.forwardSpeed * 3.6;
    car.step(FLAT, null);
    if (car.gear !== g) shifts.push({ from: g, to: car.gear, kmh: +kmh.toFixed(1), rpm: Math.round(rpm) });
    const v = car.forwardSpeed * 3.6;
    vmax = Math.max(vmax, v);
    for (const m of [50, 100, 150, 200]) if (marks[m] === null && v >= m) marks[m] = +((i + 1) * STEP).toFixed(2);
  }
  // Гальмування зі 100 км/год до зупинки.
  reset(car, 100);
  const z0 = car.pos[2];
  car.controls.throttle = 0;
  car.controls.brake = 1;
  let n = 0;
  while (car.forwardSpeed > 0.3 && n < 20 / STEP) {
    car.step(FLAT, null);
    n++;
  }
  const time = n * STEP;
  const brake = { fromKmh: 100, dist: +Math.hypot(car.pos[0], car.pos[2] - z0).toFixed(1), time: +time.toFixed(2), decel: +(100 / 3.6 / time).toFixed(2) };
  // Ручне гальмо: 60 км/год, кермо до упору вліво, 2 с.
  reset(car, 60);
  let turned = 0;
  let peak = 0;
  let prevYaw = car.yaw;
  Object.assign(car.controls, { throttle: 0, steer: -1, handbrake: true });
  for (let i = 0; i < 2 / STEP; i++) {
    car.step(FLAT, null);
    const d = wrap(car.yaw - prevYaw);
    turned += d;
    peak = Math.max(peak, Math.abs(d) / STEP);
    prevYaw = car.yaw;
  }
  const handbrake = { fromKmh: 60, yaw2sDeg: +((Math.abs(turned) * 180) / Math.PI).toFixed(1), peakRate: +peak.toFixed(2), kmhAfter: +(car.forwardSpeed * 3.6).toFixed(1) };
  const steer = (s: number): SteerResult => {
    reset(car, 100);
    const v0 = car.forwardSpeed;
    car.controls.steer = -s;
    let rate = 0, lat = 0, k = 0;
    let prev = car.yaw;
    for (let i = 0; i < 3 / STEP; i++) {
      car.controls.throttle = 0.6;
      car.step(FLAT, null);
      const w = Math.abs(wrap(car.yaw - prev)) / STEP;
      prev = car.yaw;
      if (i >= 1 / STEP) {
        rate += w;
        lat += w * car.forwardSpeed;
        k++;
      }
    }
    return { rate: +(rate / k).toFixed(3), lat: +(lat / k).toFixed(2), lossKmh: +((v0 - car.forwardSpeed) * 3.6).toFixed(1) };
  };
  return {
    accel: { t50: marks[50], t100: marks[100], t150: marks[150], t200: marks[200], vmaxKmh: +vmax.toFixed(1), shifts },
    brake,
    handbrake,
    steer: { kmh: 100, full: steer(1), half: steer(0.5) },
  };
}
