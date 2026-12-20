/**
 * Машина друга, поки пакетів немає (розрив з'єднання, втрати): не завмирає, а «їде сама» вздовж дороги, якою їхала, —
 * основним маршрутом чи бічною гілкою (`RoadNet`, race/roadTracker.ts; зріз дороги — у пакеті, його веде власник) —
 * з останньою швидкістю вздовж неї, тим самим зсувом убік і висотою над віссю; курс плавно (за HEADING_TAU)
 * вирівнюється вздовж дороги, нахили кузова — як в останньому пакеті. Docs/nfs5/multiplayer.md §3 «Плавність».
 */
import * as THREE from 'three';
import type { RoadNet } from '../race/roadTracker';
import { copyState, type CarState } from './state';

/** Курс машини сходиться до напрямку дороги з такою сталою часу, с. */
const HEADING_TAU = 0.6;
/** Далі за стільки від краю дороги — машина не на ній: вести не беремося, м. */
const OFF_TRACK = 15;
/** Повільніше — стоїть чи розвертається: не вести, м/с. */
const MIN_SPEED = 2;
/** Курс відхилений від дороги більше — розворот чи занос: не вести, рад. */
const MAX_HEADING_OFF = 1.1;
/** На розвилці гілку видно за зсувом убік: порівнювати через стільки метрів за нею. */
const FORK_LOOK = 15;
/** Крутіший ухил осі — не дорога, а сходинка даних на стику сегментів (Industrial: 2,9 м на 0,5 м): висоту не міняє. */
const MAX_SLOPE = 0.6;

/** Те, що веде машину без пакетів: від стану from на dt секунд уперед → out; false — не береться. */
export interface Guide {
  follow(from: CarState, dt: number, out: CarState): boolean;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class RoadGuide implements Guide {
  private readonly fwd = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(private readonly net: RoadNet) {}

  /** Зріз, яким їде машина: дорога з пакета; з неї з'їхала на іншу (власник ще не певен) — та, на якій стоїть. */
  private road(s: CarState): number {
    const { net } = this;
    const { x, y, z } = s.pos;
    const i = s.road >= 0 && s.road < net.n ? net.descend(s.road, x, y, z) : -1;
    if (i >= 0 && net.off(i, x, y, z) <= 0) return i;
    const j = net.locate(x, y, z);
    if (net.off(j, x, y, z) <= 0) return j;
    return i >= 0 ? i : j;
  }

  /** Дорога (`road`) і коло (`lap`) для місця s.pos, куди машина доїхала від стану from. */
  relocate(from: CarState, s: CarState): void {
    const { net } = this;
    if (net.n < 2 || from.road < 0 || from.road >= net.n) return;
    s.road = from.road;
    s.road = this.road(s);
    s.lap = from.lap + this.lapStep(from.road, s.road);
  }

  /** Зміна кола на переході між близькими зрізами i → j: через лінію старту відстань уздовж маршруту перескакує. */
  private lapStep(i: number, j: number): number {
    const { net } = this;
    if (!net.path.loop) return 0;
    const d = net.s[j] - net.s[i];
    return Math.abs(d) > net.path.length / 2 ? -Math.sign(d) : 0;
  }

  /** Наступний зріз у напрямку dir; на розвилці — гілка, до якої машина (зсув lat праворуч) ближче. */
  private next(i: number, dir: 1 | -1, lat: number): number {
    const { net } = this;
    const c = net.next(i, dir);
    if (c.length < 2) return c[0] ?? -1;
    const rx = -net.dz[i] * dir, rz = net.dx[i] * dir;
    let best = c[0], bd = Infinity;
    for (const first of c) {
      let j = first;
      for (let way = 0; way < FORK_LOOK; ) {
        const k = net.next(j, dir)[0] ?? -1;
        if (k < 0) break;
        way += Math.hypot(net.x[k] - net.x[j], net.z[k] - net.z[j]);
        j = k;
      }
      const d = Math.abs((net.x[j] - net.x[i]) * rx + (net.z[j] - net.z[i]) * rz - lat);
      if (d < bd) {
        bd = d;
        best = first;
      }
    }
    return best;
  }

  /** Попередній зріз: з кількох доріг, що сходяться, — та, з якої машина (сходитися можуть і на різній висоті). */
  private prev(i: number, dir: 1 | -1, p: THREE.Vector3): number {
    const { net } = this;
    let best = -1, bd = Infinity;
    for (const j of net.next(i, -dir as 1 | -1)) {
      const d = net.off(j, p.x, p.y, p.z) + net.side(j, p.x, p.z) / net.half[j];
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    return best;
  }

  private tx = 0;
  private tz = 0;
  private l = 1;
  private slope = 0;

  /** Відрізок осі a → b: напрямок, довжина, м; зрізи на стику сегментів майже збігаються — тоді напрямок самого зрізу. */
  private segment(a: number, b: number, dir: 1 | -1): void {
    const { net } = this;
    const dx = net.x[b] - net.x[a], dz = net.z[b] - net.z[a];
    this.l = Math.hypot(dx, dz);
    this.slope = (net.y[b] - net.y[a]) / Math.max(this.l, 1e-3);
    if (Math.abs(this.slope) > MAX_SLOPE) this.slope = 0;
    if (this.l > 1) {
      this.tx = dx / this.l;
      this.tz = dz / this.l;
      return;
    }
    this.l = Math.max(this.l, 1e-3);
    this.tx = net.dx[b] * dir;
    this.tz = net.dz[b] * dir;
  }

  follow(from: CarState, dt: number, out: CarState): boolean {
    const { net } = this;
    if (net.n < 2) return false;
    const { x, y, z } = from.pos;
    let a = this.road(from);
    // Бік, у який машина їде (проти напрямку заїзду — теж їде дорогою).
    const dir: 1 | -1 = from.vel.x * net.dx[a] + from.vel.z * net.dz[a] < 0 ? -1 : 1;
    const ahead = (x - net.x[a]) * net.dx[a] + (z - net.z[a]) * net.dz[a];
    if (ahead * dir < 0) {
      const p = this.prev(a, dir, from.pos);
      if (p >= 0) a = p;
    }
    let b = this.next(a, dir, 0);
    if (b < 0) {
      b = a;
      a = this.prev(a, dir, from.pos);
      if (a < 0) return false;
    }
    this.segment(a, b, dir);
    let { tx, tz, l, slope } = this;
    let u = (x - net.x[a]) * tx + (z - net.z[a]) * tz;
    let rise = -slope * u;
    // Зсув праворуч по ходу.
    const lat = (x - net.x[a]) * -tz + (z - net.z[a]) * tx;
    if (Math.abs(lat) > net.half[a] + OFF_TRACK) return false;
    const v = from.vel.x * tx + from.vel.z * tz;
    if (v < MIN_SPEED) return false;
    this.fwd.set(0, 0, 1).applyQuaternion(from.quat);
    const carHeading = Math.atan2(this.fwd.x, this.fwd.z);
    const off = wrap(carHeading - Math.atan2(tx, tz));
    if (Math.abs(off) > MAX_HEADING_OFF) return false;

    copyState(out, from);
    if (from.road >= 0 && from.road < net.n) out.lap += this.lapStep(from.road, a);
    u += v * dt;
    let end = false;
    while (u > l) {
      const c = this.next(b, dir, lat);
      if (c < 0) {
        end = true;
        break;
      }
      out.lap += this.lapStep(a, b);
      rise += slope * l;
      u -= l;
      a = b;
      b = c;
      this.segment(a, b, dir);
      ({ tx, tz, l, slope } = this);
    }
    // Дороги далі немає — стоїть на її кінці.
    if (end) u = l;
    out.road = a;
    out.time = from.time + dt;
    out.pos.set(net.x[a] + tx * u - tz * lat, y + rise + slope * u, net.z[a] + tz * u + tx * lat);
    const heading = Math.atan2(tx, tz) + off * Math.exp(-dt / HEADING_TAU);
    // Поворот навколо вертикалі на зміну курсу — нахили кузова з останнього пакета лишаються.
    out.quat.setFromAxisAngle(this.up, wrap(heading - carHeading)).multiply(from.quat);
    // Вертикальна швидкість — за ухилом: з нулем згладжування вважало б підйом стрибком і топило б машину.
    if (end) out.vel.set(0, 0, 0);
    else out.vel.set(tx * v, slope * v, tz * v);
    out.steer = from.steer * Math.exp(-dt / HEADING_TAU);
    out.yawRate = 0;
    out.slip.fill(0);
    return true;
  }
}
