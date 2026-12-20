/**
 * Стан машини в мережі: кожен телефон рахує свою машину сам (physics/car.ts) і шле її стан щокроку фізики (32 рази на
 * секунду) каналом `fast` (без повторів — запізнілий пакет не потрібен). Машину друга малюємо за цими пакетами із
 * запізненням INTERP_DELAY: між двома відомими станами — плавно (позиція — кубічно за швидкостями, поворот — slerp),
 * якщо пакети не встигли — далі вздовж траси (`Guide`, net/deadReckon.ts) до MAX_GUIDE, без траси — трохи вперед за
 * швидкістю. Стрибки при відновленні згладжує net/smooth.ts. Копія games/ht2/net/state.ts (Docs/ht2/multiplayer.md §3) зі
 * своїми полями машини (ковзання коліс — для слідів і диму).
 */
import * as THREE from 'three';
import { emptyMotion, type Car, type CarMotion } from '../physics/car';
import type { Guide } from './deadReckon';

/** Частота надсилання стану, Гц: щокроку фізики (`STEP` = 1/32 с, physics/car.ts). */
export const STATE_RATE = 32;
/** Запізнення показу машини друга, с: ≈ 3 пакети — один-два загублені не помітні. */
const INTERP_DELAY = 0.1;
/** Найдовше передбачення за швидкістю, коли пакети не приходять (машина не на трасі), с. */
const MAX_EXTRAPOLATE = 0.3;
/** Найдовше ведення вздовж траси без пакетів, с (далі — стоїть, поки не прийдуть). */
export const MAX_GUIDE = 2;
/** Стільки останніх пакетів для оцінки різниці годинників. */
const OFFSET_WINDOW = 90;
const BUFFER = 32;

export const FLAG_LIGHTS = 1;
export const FLAG_BRAKE = 2;
export const FLAG_REVERSE = 4;
/** Колесо i торкається дороги: `FLAG_WHEEL << i` (порядок `Car.wheels`). */
export const FLAG_WHEEL = 8;
/** Міняється щоразу, коли машину переставили (повернення на дорогу, `Car.placed`): показ стрибає, а не ковзає. */
export const FLAG_PLACED = 128;

export interface CarState {
  /** Час відправника, с (його performance.now). */
  time: number;
  /** Середина між центрами коліс (`Car.pos`). */
  pos: THREE.Vector3;
  /** Орієнтація кузова (`Car.q`). */
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  /** Кут передніх коліс, рад (+ — уліво; `Car.steerAngle`). */
  steer: number;
  rpm: number;
  /** Рискання, рад/с (удари: швидкість точок кузова). */
  yawRate: number;
  /** Газ 0…1. */
  throttle: number;
  /** Колеса (порядок `Car.wheels`): хід підвіски, м; ковзання 0…1 (сліди й дим); оберти, рад/с. */
  comp: Float32Array;
  slip: Float32Array;
  omega: Float32Array;
  /** Зони пошкоджень 0…100 (`Damage.visualZones`). */
  damage: Float32Array;
  flags: number;
  /** Зріз дороги, якою їде машина (`RoadTracker.at` власника; −1 — невідомо), і коло (`Racer.lap`). */
  road: number;
  lap: number;
  /** Керування й решта стану фізики: з ними крок рахується далі, як у власника (net/predict.ts). */
  motion: CarMotion;
  /** Додати до `time` — спільний час сесії (годинник господаря), с; null — ще не виміряно (net/netRace.ts). */
  shift: number | null;
}

/**
 * Пакет кількох машин: тип 3 (1 байт), кількість (1), далі для кожної — номер (1 байт), час її відправника (float64),
 * 12 чисел float32 (позиція, поворот, швидкість, кут коліс, оберти), прапорці й газ (по байту), рискання (int16),
 * на кожне колесо — хід підвіски (int8), ковзання (байт) й оберти (int16), 10 зон пошкоджень (по байту), зріз дороги
 * (uint16, 65535 — невідомо) і коло (int8), далі керування й решта стану фізики (`packMotion`) і зсув до часу сесії
 * (int32, 0,1 мс) — 128 байтів на машину (4 КБ/с; сім чужих машин — один пакет мережі). Час — у кожної машини свій: господар збирає в один пакет машини різних телефонів (FleetMixer), у кожного —
 * свій годинник. Номер — номер гравця (місце на старті).
 */
const KIND_FLEET = 4;
const HEAD = 2;
const FLOATS = 12;
const ZONES = 10;
/** Після чисел float32: прапорці, газ, рискання, хід ×4, ковзання ×4, оберти ×4, зони. */
const TAIL = 9 + FLOATS * 4;
const AT_COMP = TAIL + 4;
const AT_SLIP = AT_COMP + 4;
const AT_OMEGA = AT_SLIP + 4;
const AT_DAMAGE = AT_OMEGA + 8;
const AT_ROAD = AT_DAMAGE + ZONES;
const AT_MOTION = AT_ROAD + 3;
const AT_SHIFT = AT_MOTION + 34;
export const CAR_BYTES = AT_SHIFT + 4;
const NO_SHIFT = -0x80000000;
const SHIFT_SCALE = 10000;
const NO_ROAD = 0xffff;
const CAR = CAR_BYTES;
/** Масштаби цілих: рискання, рад/с; хід, м; оберти, рад/с. */
const YAW_SCALE = 1000;
const COMP_SCALE = 400;
const OMEGA_SCALE = 50;

/** Ціле з масштабом у межах ±max (не число — 0). */
function fixed(x: number, scale: number, max: number): number {
  return Math.max(-max, Math.min(max, Math.round(x * scale) || 0));
}

const NO_ROAD_UNDER = -0x8000;
/** Прапорці стану фізики (біти 0…11; далі — колеса в повітрі). */
const MOTION_FLAGS = ['automatic', 'abs', 'traction', 'held', 'finished', 'free', 'stalled', 'fromNeutral', 'shiftUp', 'onGround', 'rearAir'] as const;
const HANDBRAKE = 1 << 11;
const WHEEL_AIR = 12;

/** 34 байти: кермо й гальмо (газ — у `CarState.throttle`), коробка, кутові швидкості, прискорення, посадка, навантаження коліс, прапорці. */
function packMotion(v: DataView, at: number, m: CarMotion): void {
  const i16 = (o: number, x: number, scale: number) => v.setInt16(at + o, fixed(x, scale, 32767), true);
  i16(0, m.controls.steer, 32767);
  i16(2, m.steerUnits, 256);
  i16(4, m.rates[0], 6000);
  i16(6, m.rates[1], 6000);
  i16(8, m.lastLat, 256);
  i16(10, m.lastLong, 256);
  i16(12, m.dc4, 16000);
  i16(14, m.dc8, 16000);
  i16(16, m.gravityK, 8000);
  i16(18, m.clearance, 1000);
  v.setInt16(at + 20, m.road === null || Math.abs(m.road) > 32 ? NO_ROAD_UNDER : fixed(m.road, 1000, 32767), true);
  let flags = m.controls.handbrake ? HANDBRAKE : 0;
  MOTION_FLAGS.forEach((k, i) => (flags |= m[k] ? 1 << i : 0));
  for (let i = 0; i < 4; i++) {
    flags |= m.wheelAir[i] ? 1 << (WHEEL_AIR + i) : 0;
    v.setUint8(at + 28 + i, Math.max(0, fixed(m.load[i], 10, 255)));
  }
  v.setUint16(at + 22, flags, true);
  v.setUint8(at + 24, Math.max(0, fixed(m.controls.brake, 255, 255)));
  v.setInt8(at + 25, fixed(m.gear, 1, 127));
  v.setUint8(at + 26, Math.max(0, fixed(m.shiftTicks, 1, 255)));
  v.setUint8(at + 27, Math.max(0, fixed(m.cut, 1, 255)));
}

function readMotion(v: DataView, at: number, throttle: number, m: CarMotion): void {
  const i16 = (o: number, scale: number) => v.getInt16(at + o, true) / scale;
  const c = m.controls;
  c.steer = i16(0, 32767);
  c.throttle = throttle;
  c.brake = v.getUint8(at + 24) / 255;
  m.steerUnits = i16(2, 256);
  m.rates[0] = i16(4, 6000);
  m.rates[1] = i16(6, 6000);
  m.lastLat = i16(8, 256);
  m.lastLong = i16(10, 256);
  m.dc4 = i16(12, 16000);
  m.dc8 = i16(14, 16000);
  m.gravityK = i16(16, 8000);
  m.clearance = i16(18, 1000);
  const road = v.getInt16(at + 20, true);
  m.road = road === NO_ROAD_UNDER ? null : road / 1000;
  const flags = v.getUint16(at + 22, true);
  c.handbrake = (flags & HANDBRAKE) !== 0;
  MOTION_FLAGS.forEach((k, i) => (m[k] = (flags & (1 << i)) !== 0));
  for (let i = 0; i < 4; i++) {
    m.wheelAir[i] = (flags & (1 << (WHEEL_AIR + i))) !== 0;
    m.load[i] = v.getUint8(at + 28 + i) / 10;
  }
  m.gear = v.getInt8(at + 25);
  m.shiftTicks = v.getUint8(at + 26);
  m.cut = v.getUint8(at + 27);
}

/** Пакет машин; час кожної — s.time (час її відправника). */
export function packFleet(cars: { id: number; s: CarState }[]): ArrayBuffer {
  const buf = new ArrayBuffer(HEAD + cars.length * CAR);
  const v = new DataView(buf);
  v.setUint8(0, KIND_FLEET);
  v.setUint8(1, cars.length);
  for (let k = 0; k < cars.length; k++) {
    const { id, s } = cars[k];
    const at = HEAD + k * CAR;
    v.setUint8(at, id);
    v.setFloat64(at + 1, s.time, true);
    const f = (i: number, x: number) => v.setFloat32(at + 9 + i * 4, x, true);
    f(0, s.pos.x);
    f(1, s.pos.y);
    f(2, s.pos.z);
    f(3, s.quat.x);
    f(4, s.quat.y);
    f(5, s.quat.z);
    f(6, s.quat.w);
    f(7, s.vel.x);
    f(8, s.vel.y);
    f(9, s.vel.z);
    f(10, s.steer);
    f(11, s.rpm);
    v.setUint8(at + TAIL, s.flags);
    v.setUint8(at + TAIL + 1, Math.max(0, fixed(s.throttle, 255, 255)));
    v.setInt16(at + TAIL + 2, fixed(s.yawRate, YAW_SCALE, 32767), true);
    for (let i = 0; i < 4; i++) {
      v.setInt8(at + AT_COMP + i, fixed(s.comp[i], COMP_SCALE, 127));
      v.setUint8(at + AT_SLIP + i, Math.max(0, fixed(s.slip[i], 255, 255)));
      v.setInt16(at + AT_OMEGA + i * 2, fixed(s.omega[i], OMEGA_SCALE, 32767), true);
    }
    for (let i = 0; i < ZONES; i++) v.setUint8(at + AT_DAMAGE + i, Math.max(0, fixed(s.damage[i], 1, 100)));
    v.setUint16(at + AT_ROAD, s.road >= 0 && s.road < NO_ROAD ? s.road : NO_ROAD, true);
    v.setInt8(at + AT_ROAD + 2, fixed(s.lap, 1, 127));
    packMotion(v, at + AT_MOTION, s.motion);
    v.setInt32(at + AT_SHIFT, s.shift === null ? NO_SHIFT : fixed(s.shift, SHIFT_SCALE, 0x7fffffff), true);
  }
  return buf;
}

/** Стан для розбору пакетів — один на всі (одержувач копіює, RemoteTrack.push): без нових об'єктів на кожен пакет. */
const READ = emptyState();

/**
 * Розбір пакета машин: для кожної — each(номер, стан); стан — спільний буфер, дійсний лише під час виклику.
 * Повертає false, якщо пакет не такий.
 */
export function readFleet(buf: ArrayBuffer, each: (id: number, s: CarState) => void): boolean {
  if (buf.byteLength < HEAD) return false;
  const v = new DataView(buf);
  const n = v.getUint8(1);
  if (v.getUint8(0) !== KIND_FLEET || buf.byteLength !== HEAD + n * CAR) return false;
  const s = READ;
  for (let k = 0; k < n; k++) {
    const at = HEAD + k * CAR;
    const f = (i: number) => v.getFloat32(at + 9 + i * 4, true);
    s.time = v.getFloat64(at + 1, true);
    s.pos.set(f(0), f(1), f(2));
    s.quat.set(f(3), f(4), f(5), f(6)).normalize();
    s.vel.set(f(7), f(8), f(9));
    s.steer = f(10);
    s.rpm = f(11);
    s.flags = v.getUint8(at + TAIL);
    s.throttle = v.getUint8(at + TAIL + 1) / 255;
    s.yawRate = v.getInt16(at + TAIL + 2, true) / YAW_SCALE;
    for (let i = 0; i < 4; i++) {
      s.comp[i] = v.getInt8(at + AT_COMP + i) / COMP_SCALE;
      s.slip[i] = v.getUint8(at + AT_SLIP + i) / 255;
      s.omega[i] = v.getInt16(at + AT_OMEGA + i * 2, true) / OMEGA_SCALE;
    }
    for (let i = 0; i < ZONES; i++) s.damage[i] = v.getUint8(at + AT_DAMAGE + i);
    const road = v.getUint16(at + AT_ROAD, true);
    s.road = road === NO_ROAD ? -1 : road;
    s.lap = v.getInt8(at + AT_ROAD + 2);
    readMotion(v, at + AT_MOTION, s.throttle, s.motion);
    const shift = v.getInt32(at + AT_SHIFT, true);
    s.shift = shift === NO_SHIFT ? null : shift / SHIFT_SCALE;
    if (Number.isFinite(s.time + s.pos.x + s.pos.y + s.pos.z + s.quat.w + s.vel.x + s.vel.y + s.vel.z + s.steer + s.rpm)) each(v.getUint8(at), s);
  }
  return true;
}

/** Розбір пакета машин у нові об'єкти (для тестів і налагодження). */
export function unpackFleet(buf: ArrayBuffer): { id: number; s: CarState }[] | null {
  const out: { id: number; s: CarState }[] = [];
  const ok = readFleet(buf, (id, s) => {
    const c = emptyState();
    copyState(c, s);
    out.push({ id, s: c });
  });
  return ok ? out : null;
}

/**
 * Змішувач у господаря: замість пересилати кожен пакет гостя кожному іншому гостю (кількість відправлень — квадрат
 * кількості гравців) господар запам'ятовує найновіший стан кожної машини (add) і STATE_RATE разів на секунду шле
 * кожному гостю один пакет з усіма оновленими машинами, крім його власної (flush).
 */
export class FleetMixer {
  private readonly cars = new Map<number, { s: CarState; fresh: boolean }>();
  private readonly fresh: { id: number; s: CarState }[] = [];

  /** Пакет від гравця (чи власний господаря): новіші стани його машин. false — пакет не такий. */
  add(buf: ArrayBuffer): boolean {
    return readFleet(buf, (id, s) => {
      let c = this.cars.get(id);
      if (!c) this.cars.set(id, (c = { s: emptyState(), fresh: false }));
      else if (s.time <= c.s.time) return; // запізнілий (канал без порядку)
      copyState(c.s, s);
      c.fresh = true;
    });
  }

  /** Машини гравця, що вийшов (наступний з тим самим номером — з іншим годинником). */
  drop(id: number): void {
    this.cars.delete(id);
  }

  /** Оновлені з минулого разу машини — кожному одержувачу (номер гравця) без його власної. */
  flush(recipients: Iterable<number>, send: (to: number, data: ArrayBuffer) => void): void {
    const fresh = this.fresh;
    fresh.length = 0;
    for (const [id, c] of this.cars) {
      if (!c.fresh) continue;
      fresh.push({ id, s: c.s });
      c.fresh = false;
    }
    if (!fresh.length) return;
    for (const to of recipients) {
      const cars = fresh.filter((c) => c.id !== to);
      if (cars.length) send(to, packFleet(cars));
    }
  }
}

/** Показ машини друга за пакетами (місцевий час — секунди, performance.now / 1000). */
export class RemoteTrack {
  /** Останні стани (об'єкти повторно використовуються: найстаріший стає новим). */
  private readonly states: CarState[] = [];
  /** Кільце різниць годинників за останні OFFSET_WINDOW пакетів. */
  private readonly offsets = new Float64Array(OFFSET_WINDOW);
  private offsetCount = 0;
  private offsetAt = 0;
  /** Місцевий час мінус час відправника (найменший за вікно — найшвидший шлях пакета). */
  offset: number | null = null;
  /** Місцевий час останнього пакета. */
  lastHeard = -Infinity;
  /** Скільки секунд показ (останній `sample`) іде далі за останній пакет; 0 — між відомими станами. */
  ahead = 0;
  /** Відомий стан, від якого ведемо далі (`ahead` > 0). */
  anchor: CarState | null = null;

  /** Останній пакет. */
  get latest(): CarState | null {
    return this.states[this.states.length - 1] ?? null;
  }

  push(s: CarState, localNow: number): void {
    const last = this.states[this.states.length - 1];
    if (last && s.time <= last.time) return; // запізнілий чи повтор
    const slot = this.states.length >= BUFFER ? this.states.shift()! : emptyState();
    copyState(slot, s);
    this.states.push(slot);
    this.offsets[this.offsetAt] = localNow - s.time;
    this.offsetAt = (this.offsetAt + 1) % OFFSET_WINDOW;
    this.offsetCount = Math.min(OFFSET_WINDOW, this.offsetCount + 1);
    let min = Infinity;
    for (let i = 0; i < this.offsetCount; i++) min = Math.min(min, this.offsets[i]);
    this.offset = min;
    this.lastHeard = localNow;
  }

  /** Стан на місцевий час localNow (null — пакетів ще не було). */
  sample(localNow: number, out: CarState, guide?: Guide): CarState | null {
    const n = this.states.length;
    if (!n || this.offset === null) return null;
    const t = localNow - this.offset - INTERP_DELAY;
    let i = n - 1;
    while (i > 0 && this.states[i - 1].time > t) i--;
    let b = this.states[i];
    let a = i > 0 ? this.states[i - 1] : null;
    // Між станами машину переставили: до другого — так, ніби його ще немає (не ковзати між місцями крізь світ).
    if (a && t < b.time && jumped(a, b)) {
      b = a;
      a = null;
    }
    this.anchor = b;
    this.ahead = Math.max(0, t - b.time);
    if (!a || t >= b.time) {
      // Новіших пакетів немає — далі вздовж траси, інакше трохи вперед за швидкістю (не далі за MAX_EXTRAPOLATE).
      const ahead = Math.max(0, t - b.time);
      if (guide && ahead > 0 && guide.follow(b, Math.min(ahead, MAX_GUIDE), out)) {
        out.time = t;
        return out;
      }
      const dt = Math.min(ahead, MAX_EXTRAPOLATE);
      copyState(out, b);
      out.pos.addScaledVector(b.vel, dt);
      out.time = t;
      return out;
    }
    const span = b.time - a.time;
    const u = span > 1e-4 ? (t - a.time) / span : 1;
    hermite(out.pos, a.pos, a.vel, b.pos, b.vel, span, u);
    out.quat.slerpQuaternions(a.quat, b.quat, u);
    out.vel.lerpVectors(a.vel, b.vel, u);
    out.steer = a.steer + (b.steer - a.steer) * u;
    out.rpm = a.rpm + (b.rpm - a.rpm) * u;
    out.yawRate = a.yawRate + (b.yawRate - a.yawRate) * u;
    const near = u < 0.5 ? a : b;
    out.throttle = near.throttle;
    out.slip.set(near.slip);
    out.damage.set(near.damage);
    out.flags = near.flags;
    out.road = near.road;
    out.lap = near.lap;
    for (let k = 0; k < 4; k++) {
      out.comp[k] = a.comp[k] + (b.comp[k] - a.comp[k]) * u;
      out.omega[k] = a.omega[k] + (b.omega[k] - a.omega[k]) * u;
    }
    out.time = t;
    return out;
  }
}

export function emptyState(): CarState {
  return { time: 0, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), steer: 0, rpm: 0, yawRate: 0, throttle: 0,
    comp: new Float32Array(4), slip: new Float32Array(4), omega: new Float32Array(4), damage: new Float32Array(ZONES), flags: 0, road: -1, lap: 0, motion: emptyMotion(), shift: null };
}

/** Стан машини c для пакета (дорогу, коло й зсув годинника ставить NetRace). */
export function fillState(s: CarState, c: Car, time: number): void {
  s.time = time;
  s.pos.set(c.pos[0], c.pos[1], c.pos[2]);
  s.quat.set(c.q[0], c.q[1], c.q[2], c.q[3]);
  s.vel.set(c.vel[0], c.vel[1], c.vel[2]);
  s.steer = c.steerAngle;
  s.rpm = c.rpm;
  s.yawRate = c.yawRate;
  s.throttle = c.controls.throttle;
  s.flags = (c.controls.brake > 0.1 ? FLAG_BRAKE : 0) | (c.gear === -1 ? FLAG_REVERSE : 0) | (c.placed & 1 ? FLAG_PLACED : 0);
  c.wheels.forEach((w, i) => {
    s.comp[i] = w.compression;
    s.slip[i] = w.contact ? w.slip : 0;
    s.omega[i] = w.omega;
    if (w.contact) s.flags |= FLAG_WHEEL << i;
  });
  c.getMotion(s.motion);
  if (c.damage) s.damage.set(c.damage.visualZones());
}

export function copyState(out: CarState, s: CarState): void {
  out.time = s.time;
  out.pos.copy(s.pos);
  out.quat.copy(s.quat);
  out.vel.copy(s.vel);
  out.steer = s.steer;
  out.rpm = s.rpm;
  out.yawRate = s.yawRate;
  out.throttle = s.throttle;
  out.comp.set(s.comp);
  out.slip.set(s.slip);
  out.omega.set(s.omega);
  out.damage.set(s.damage);
  out.flags = s.flags;
  out.road = s.road;
  out.lap = s.lap;
  copyMotion(out.motion, s.motion);
  out.shift = s.shift;
}

function copyMotion(out: CarMotion, m: CarMotion): void {
  const { controls, rates, load, wheelAir } = out;
  Object.assign(out, m);
  out.controls = Object.assign(controls, m.controls);
  out.rates = rates;
  out.load = load;
  out.wheelAir = wheelAir;
  for (let i = 0; i < 4; i++) {
    load[i] = m.load[i];
    wheelAir[i] = m.wheelAir[i];
  }
  rates[0] = m.rates[0];
  rates[1] = m.rates[1];
}

/** Зайва відстань між сусідніми станами понад проїхане за цей час — переставлено (двічі за розрив: прапорець той самий), м. */
const JUMP_DIST = 12;

/** Машину переставили між станами a і b. */
export function jumped(a: CarState, b: CarState): boolean {
  if ((a.flags ^ b.flags) & FLAG_PLACED) return true;
  return a.pos.distanceTo(b.pos) > Math.max(a.vel.length(), b.vel.length()) * (b.time - a.time) * 1.5 + JUMP_DIST;
}

/** Кубічна крива Ерміта між p0 і p1 зі швидкостями v0, v1 (м/с) на відрізку span секунд, u — 0…1. */
function hermite(out: THREE.Vector3, p0: THREE.Vector3, v0: THREE.Vector3, p1: THREE.Vector3, v1: THREE.Vector3, span: number, u: number): void {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  out.set(
    h00 * p0.x + h10 * span * v0.x + h01 * p1.x + h11 * span * v1.x,
    h00 * p0.y + h10 * span * v0.y + h01 * p1.y + h11 * span * v1.y,
    h00 * p0.z + h10 * span * v0.z + h01 * p1.z + h11 * span * v1.z,
  );
}
