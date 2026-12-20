/**
 * Показ машини друга тією самою фізикою, що й у власника (Docs/nfs5/multiplayer.md §3 «Передбачення»): копія машини
 * (`Car` з її характеристиками, пошкодженнями, коробкою) стає на стан з останнього пакета й рахує кроки вперед до
 * теперішнього часу з керуванням, яке пакет приніс, — тож машина показана там, де вона є ЗАРАЗ, а не де була.
 * Новий пакет — перерахунок від нього; різниця зі старим передбаченням стає похибкою (місця й повороту) і згасає.
 * Своя машина штовхає копію і в перерахунку: її місця за останню секунду пам'ятає `Trail` — удар, якого в пакетах ще
 * немає, перерахунок повторює сам. Інший спосіб показу (із запізненням між пакетами) — net/remoteView.ts.
 */
import * as THREE from 'three';
import { Car, STEP } from '../physics/car';
import { contact, hitBody, newHitBody, collideCars, storeBody, type HitBody } from '../physics/carHit';
import type { Ground, Walls } from '../physics/ground';
import type { CarSpec } from '../physics/params';
import type { Damage } from '../physics/damage';
import type { RoadNet } from '../race/roadTracker';
import { RoadGuide } from './deadReckon';
import { FLAG_BRAKE, FLAG_PLACED, FLAG_REVERSE, FLAG_WHEEL, MAX_GUIDE, RemoteTrack, copyState, emptyState, jumped, type CarState } from './state';

/** Похибка передбачення згасає з такою сталою часу, с. */
const ERR_TAU = 0.15;
/** Похибка понад це — телепорт, м. */
const SNAP_DIST = 18;
/** Поки похибка більша — без зіткнень, м. */
const GHOST_ERR = 2.5;
const GHOST_AFTER_SNAP = 0.5;
/**
 * Без пакетів довше — останнє керування вже нічого не каже: кермо веде вздовж дороги (`RoadGuide`), педалі тримають
 * швидкість. Власне рішення порту.
 */
const CONTROL_HOLD = 0.25;
/** Точка прицілу керма без пакетів — на стільки секунд попереду. */
const GUIDE_LOOK = 0.5;
const TRAIL = 48;

/** Місця своєї машини за останні кроки (місцевий годинник) — після кроку фізики, до ударів цього кроку. */
export class Trail {
  private readonly rows = Array.from({ length: TRAIL }, () => ({ t: -Infinity, b: newHitBody() }));
  private at = 0;

  constructor(readonly id: number) {}

  push(t: number, car: Car): void {
    const r = this.rows[this.at];
    this.at = (this.at + 1) % TRAIL;
    r.t = t;
    hitBody(car, r.b);
    r.b.vel = [...car.vel];
  }

  /** Місце на час t (найближчий крок, зсунутий за швидкістю); null — не пам'ятає. */
  get(t: number, out: HitBody): HitBody | null {
    let best: (typeof this.rows)[0] | null = null;
    for (const r of this.rows) if (Math.abs(r.t - t) <= STEP * 0.51 && (!best || Math.abs(r.t - t) < Math.abs(best.t - t))) best = r;
    if (!best) return null;
    const { b } = best, d = t - best.t;
    for (let k = 0; k < 3; k++) {
      out.pos[k] = b.pos[k] + b.vel[k] * d;
      out.left[k] = b.left[k];
      out.up[k] = b.up[k];
      out.fwd[k] = b.fwd[k];
      out.omega[k] = b.omega[k];
    }
    out.vel = [...b.vel];
    out.half = b.half;
    out.mass = b.mass;
    return out;
  }
}

export interface SimWorld {
  ground: Ground;
  walls: Walls | null;
  net?: RoadNet | null;
  /** Свої машини: їхні місця за останню секунду. */
  trails: readonly Trail[];
}

const IDENTITY = new THREE.Quaternion();

export class SimView {
  readonly track = new RemoteTrack();
  /** Копія машини: місце без похибки показу. */
  readonly sim: Car;
  private readonly guide: RoadGuide | null;
  /** Стан без похибки (її додано в `shown`). */
  readonly raw: CarState = emptyState();
  private readonly shown: CarState = emptyState();
  /** Пакет, від якого рахуємо, і час власника, до якого дійшла копія. */
  private readonly base: CarState = emptyState();
  private simT = -Infinity;
  private started = false;
  snapped = false;
  private ghostLeft = 0;
  private readonly err = new THREE.Vector3();
  private readonly qErr = new THREE.Quaternion();
  private readonly aim: CarState = emptyState();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly p2 = new THREE.Vector3();
  private readonly q2 = new THREE.Quaternion();
  private readonly A = newHitBody();
  private readonly B = newHitBody();
  /** Місцевий час мінус час власника (з останнього кроку показу). */
  private localShift = 0;
  /** Останній місцевий час, для якого свої машини вже порахували удари. */
  private liveFrom = -Infinity;
  /** Налагодження: розмір останньої поправки й скільки кроків фізики пораховано. */
  readonly stats = { fix: 0, steps: 0 };

  constructor(spec: CarSpec, damage: Damage | null, private readonly world: SimWorld, human: boolean) {
    this.sim = new Car(spec);
    this.sim.damage = damage;
    this.sim.human = human;
    // Без випадкового: інакше кожен перерахунок трусив би машину на траві по-своєму.
    this.sim.random = () => 0.5;
    this.guide = world.net ? new RoadGuide(world.net) : null;
  }

  /** Мокра дорога й шини — за заїздом. */
  set wet(w: boolean) {
    this.sim.wet = w;
  }

  /**
   * Показати машину на місцевий час now + dt (кінець кроку: своя машина теж зараз зробить крок). shift — свій зсув до
   * часу сесії (`CarState.shift`); null — вік пакета за найшвидшим з них, без затримки в один бік.
   */
  step(now: number, dt: number, shift: number | null = null): CarState | null {
    const last = this.track.latest;
    if (!last || this.track.offset === null) return null;
    const own = shift !== null && last.shift !== null ? now + shift - last.shift : now - this.track.offset;
    const T = own + dt;
    this.localShift = now - own;
    this.snapped = false;
    const fresh = !this.started || last.time !== this.base.time;
    const teleport = !this.started || (fresh && jumped(this.base, last));
    if (!teleport) {
      this.advance(T);
      this.pose(T, this.p, this.q);
    }
    if (fresh) {
      copyState(this.base, last);
      this.restore(teleport);
      this.advance(T);
      if (teleport) {
        this.snap(this.started);
      } else {
        this.pose(T, this.p2, this.q2);
        this.p.sub(this.p2);
        this.stats.fix = this.p.length();
        this.err.add(this.p);
        this.qErr.multiply(this.q.multiply(this.q2.invert()));
        if (this.err.length() > SNAP_DIST) this.snap(true);
      }
      this.started = true;
    } else this.stats.fix = 0;
    const k = Math.exp(-dt / ERR_TAU);
    this.err.multiplyScalar(k);
    this.qErr.slerp(IDENTITY, 1 - k);
    this.ghostLeft = Math.max(0, this.ghostLeft - dt);
    this.out(T);
    this.liveFrom = now + dt;
    return this.shown;
  }

  private snap(seen: boolean): void {
    this.err.set(0, 0, 0);
    this.qErr.identity();
    if (seen) this.ghostLeft = GHOST_AFTER_SNAP;
    this.snapped = seen;
  }

  /** Копія — на стан пакета. */
  private restore(teleport: boolean): void {
    const c = this.sim, s = this.base;
    const far = teleport || Math.hypot(c.pos[0] - s.pos.x, c.pos[1] - s.pos.y, c.pos[2] - s.pos.z) > 15;
    c.pos[0] = c.prevPos[0] = s.pos.x;
    c.pos[1] = c.prevPos[1] = s.pos.y;
    c.pos[2] = c.prevPos[2] = s.pos.z;
    c.q = c.prevQ = [s.quat.x, s.quat.y, s.quat.z, s.quat.w];
    c.vel[0] = s.vel.x;
    c.vel[1] = s.vel.y;
    c.vel[2] = s.vel.z;
    c.yawRate = s.yawRate;
    c.rpm = s.rpm;
    c.steerAngle = s.steer;
    c.setMotion(s.motion, far);
    c.wheels.forEach((w, i) => {
      w.slip = s.slip[i];
      w.compression = s.comp[i];
    });
    c.damage?.zones.set(s.damage);
    this.simT = s.time;
  }

  /** Кроки копії до часу власника T. */
  private advance(T: number): void {
    const c = this.sim, end = Math.min(T, this.base.time + MAX_GUIDE);
    while (this.simT < end - 1e-4) {
      const age = this.simT - this.base.time;
      if (age > CONTROL_HOLD) this.steerAlong(age);
      c.step(this.world.ground, this.world.walls);
      this.stats.steps++;
      this.simT += STEP;
      const local = this.simT + this.localShift;
      // Кроки, які своя машина вже прожила: її удари повторити (на останньому вони рахуються наживо, net/netHits.ts).
      if (local <= this.liveFrom + STEP * 0.5) for (const t of this.world.trails) this.bump(t, local);
    }
  }

  /** Своя машина в минулому штовхає копію — лише копію. */
  private bump(t: Trail, local: number): void {
    const a = t.get(local, this.A);
    if (!a) return;
    const c = this.sim;
    if (Math.hypot(a.pos[0] - c.pos[0], a.pos[2] - c.pos[2]) > 8 || Math.abs(a.pos[1] - c.pos[1]) > 3) return;
    const b = hitBody(c, this.B);
    if (!contact(a, b)) return;
    const vy = c.vel[1];
    collideCars(a, b);
    storeBody(c, b);
    c.vel[1] = vy;
  }

  /** Пакетів немає: кермо — за дорогою, педалі — тримати швидкість. */
  private steerAlong(age: number): void {
    const c = this.sim, { base } = this;
    if (base.motion.finished || !this.guide?.follow(base, Math.min(MAX_GUIDE, age + GUIDE_LOOK), this.aim)) return;
    const dx = this.aim.pos.x - c.pos[0], dz = this.aim.pos.z - c.pos[2];
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    const ang = Math.atan2(fx * dz - fz * dx, fx * dx + fz * dz);
    const u = c.controls;
    if (Math.abs(ang) > 1.2) return;
    u.steer = Math.max(-1, Math.min(1, (ang * 1.8) / c.steerMax));
    u.handbrake = false;
    const want = Math.hypot(base.vel.x, base.vel.z) - Math.hypot(c.vel[0], c.vel[2]);
    u.throttle = want > 0 ? Math.min(1, 0.3 + want / 3) : 0.2;
    u.brake = want < -3 ? Math.min(1, -want / 8) : 0;
  }

  /** Місце копії на час T — між двома її останніми кроками. */
  private pose(T: number, p: THREE.Vector3, q: THREE.Quaternion): void {
    const c = this.sim, u = Math.max(0, Math.min(1, 1 - (this.simT - T) / STEP));
    p.set(c.prevPos[0] + (c.pos[0] - c.prevPos[0]) * u, c.prevPos[1] + (c.pos[1] - c.prevPos[1]) * u, c.prevPos[2] + (c.pos[2] - c.prevPos[2]) * u);
    q.set(...c.prevQ).slerp(this.q3.set(...c.q), u);
  }
  private readonly q3 = new THREE.Quaternion();

  private out(T: number): void {
    const c = this.sim, { raw, shown, base } = this;
    copyState(raw, base);
    this.pose(T, raw.pos, raw.quat);
    raw.time = T;
    // Довше за MAX_GUIDE без пакетів — стоїть.
    if (T - base.time > MAX_GUIDE) raw.vel.set(0, 0, 0);
    else raw.vel.set(c.vel[0], c.vel[1], c.vel[2]);
    raw.yawRate = c.yawRate;
    raw.steer = c.steerAngle;
    raw.rpm = c.rpm;
    raw.throttle = c.controls.throttle;
    raw.flags = (base.flags & FLAG_PLACED) | (c.controls.brake > 0.1 ? FLAG_BRAKE : 0) | (c.gear === -1 ? FLAG_REVERSE : 0);
    for (let i = 0; i < 4; i++) {
      const w = c.wheels[i];
      raw.comp[i] = w.compression;
      raw.omega[i] = w.omega;
      raw.slip[i] = w.contact ? w.slip : 0;
      if (w.contact) raw.flags |= FLAG_WHEEL << i;
    }
    this.guide?.relocate(base, raw);
    copyState(shown, raw);
    shown.pos.add(this.err);
    shown.quat.premultiply(this.qErr).normalize();
  }

  /** Удар своєї машини об цю зараз: зміна швидкості (м/с), розведення (м) у площині й рискання (рад/с). */
  impulse(dvx: number, dvz: number, dx: number, dz: number, dw = 0): void {
    const c = this.sim;
    c.vel[0] += dvx;
    c.vel[2] += dvz;
    c.pos[0] += dx;
    c.pos[2] += dz;
    c.prevPos[0] += dx;
    c.prevPos[2] += dz;
    if (dw) c.addOmega([0, dw, 0]);
  }

  /** Похибка показу, м. */
  get error(): number {
    return this.err.length();
  }

  /** Без зіткнень: щойно телепорт чи завелика поправка. */
  get ghost(): boolean {
    return this.ghostLeft > 0 || this.err.length() > GHOST_ERR;
  }

  /** Секунд від останнього пакета до показаного часу. */
  get age(): number {
    return this.raw.time - this.base.time;
  }
}
