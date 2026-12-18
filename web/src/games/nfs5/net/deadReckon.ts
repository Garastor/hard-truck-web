/**
 * Машина друга, поки пакетів немає (розрив з'єднання, втрати): не завмирає, а «їде сама» вздовж лінії траси
 * (`race.path`, та сама, що в суперників) — з останньою швидкістю вздовж траси, тим самим зсувом убік і висотою над
 * лінією; курс плавно (за HEADING_TAU) вирівнюється вздовж траси, нахили кузова — як в останньому пакеті.
 * Docs/nfs5/multiplayer.md §3 «Плавність».
 */
import * as THREE from 'three';
import type { Path } from '../race/driver';
import type { CarState } from './state';

/** Курс машини сходиться до напрямку траси з такою сталою часу, с. */
const HEADING_TAU = 0.6;
/** Далі за стільки від осі траси (понад півширину) — машина не на трасі: вести не беремося, м. */
const OFF_TRACK = 15;
/** Повільніше — стоїть чи розвертається: не вести, м/с. */
const MIN_SPEED = 2;
/** Курс відхилений від траси більше — розворот чи занос: не вести, рад. */
const MAX_HEADING_OFF = 1.1;

/** Те, що веде машину без пакетів: від стану from на dt секунд уперед → out; false — не береться. */
export interface Guide {
  follow(from: CarState, dt: number, out: CarState): boolean;
}

interface At {
  x: number;
  y: number;
  z: number;
  /** Одиничний напрямок траси в площині XZ. */
  tx: number;
  tz: number;
  /** Ухил (підйом на метр плану). */
  ty: number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class PathGuide implements Guide {
  private hint = -1;
  private readonly fwd = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(private readonly path: Path) {}

  /** Точка траси на відстані s від початку (на колі — по колу, інакше — у межах). */
  at(s: number): At {
    const p = this.path;
    const n = p.pts.length;
    const len = p.length;
    if (p.loop) s = ((s % len) + len) % len;
    else s = Math.max(0, Math.min(p.dist[n - 1], s));
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (p.dist[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const i = lo;
    const j = p.loop ? (i + 1) % n : Math.min(n - 1, i + 1);
    const a = p.pts[i];
    const b = p.pts[j];
    const segEnd = j === 0 && i === n - 1 ? len : p.dist[j];
    const seg = segEnd - p.dist[i];
    const u = seg > 1e-6 ? Math.max(0, Math.min(1, (s - p.dist[i]) / seg)) : 0;
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    let dy = b.y - a.y;
    if (i === j) {
      // Кінець відкритого шляху — напрямок останнього відрізка.
      const pa = p.pts[Math.max(0, i - 1)];
      dx = a.x - pa.x;
      dz = a.z - pa.z;
      dy = a.y - pa.y;
    }
    const l = Math.hypot(dx, dz) || 1;
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u, tx: dx / l, tz: dz / l, ty: dy / l };
  }

  follow(from: CarState, dt: number, out: CarState): boolean {
    const p = this.path;
    if (p.pts.length < 2) return false;
    const { x, y, z } = from.pos;
    const i = p.nearest(x, y, z, this.hint);
    this.hint = i;
    const { s } = p.project(i, x, z);
    const a0 = this.at(s);
    // Права нормаль (як PathPoint.sx/sz: праворуч по ходу) — з напрямку.
    const lat = (x - a0.x) * -a0.tz + (z - a0.z) * a0.tx;
    if (Math.abs(lat) > p.pts[i].half + OFF_TRACK) return false;
    const v = from.vel.x * a0.tx + from.vel.z * a0.tz;
    if (v < MIN_SPEED) return false;
    this.fwd.set(0, 0, 1).applyQuaternion(from.quat);
    const carHeading = Math.atan2(this.fwd.x, this.fwd.z);
    const off = wrap(carHeading - Math.atan2(a0.tx, a0.tz));
    if (Math.abs(off) > MAX_HEADING_OFF) return false;
    // Відстань шляху — уздовж ухилу, швидкість v — на плані.
    const a1 = this.at(s + v * Math.hypot(1, a0.ty) * dt);
    const dy = y - a0.y;
    out.time = from.time + dt;
    out.pos.set(a1.x + -a1.tz * lat, a1.y + dy, a1.z + a1.tx * lat);
    const heading = Math.atan2(a1.tx, a1.tz) + off * Math.exp(-dt / HEADING_TAU);
    // Поворот навколо вертикалі на зміну курсу — нахили кузова з останнього пакета лишаються.
    out.quat.setFromAxisAngle(this.up, wrap(heading - carHeading)).multiply(from.quat);
    // Вертикальна швидкість — за ухилом: з нулем згладжування вважало б підйом стрибком і топило б машину.
    out.vel.set(a1.tx * v, a1.ty * v, a1.tz * v);
    out.steer = from.steer * Math.exp(-dt / HEADING_TAU);
    out.rpm = from.rpm;
    out.yawRate = 0;
    out.throttle = from.throttle;
    out.slip.fill(0);
    out.comp.set(from.comp);
    out.omega.set(from.omega);
    out.damage.set(from.damage);
    out.flags = from.flags;
    return true;
  }
}
