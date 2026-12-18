/**
 * Посадка машини друга на полотно (Docs/nfs5/multiplayer.md §3 «Плавність»). Показане місце (net/smooth.ts) і місце
 * без пакетів (net/deadReckon.ts) — не там, де машина була насправді, тож її висота й нахил там чужі: машина
 * провалювалась під асфальт або летіла над ним. Тому з пакета беремо посадку ВІДНОСНО дороги — просвіт і поворот
 * кузова в рамці полотна під справжнім місцем — і ставимо її на полотно під показаним. Де місця збігаються, виходить
 * рівно стан з пакета. У стрибку (жодне колесо не торкається дороги) — висота з пакета; без пакетів — політ за
 * гравітацією до землі. Переходи — плавні.
 */
import * as THREE from 'three';
import type { GroundHit } from '../physics/ground';
import type { CarState } from './state';

/** Полотно (physics/ground.ts `Ground`). */
export interface RoadUnder {
  height(x: number, z: number, top: number, out: GroundHit): GroundHit | null;
}

/** Розміри ходової: центри коліс і радіус (physics/params.ts `CarGeometry`). */
export interface SeatGeometry {
  wheels: readonly (readonly number[])[];
  wheelRadius: number;
}

/** Усі колеса вище за це над дорогою — машина в повітрі, м. */
const AIR_GAP = 0.1;
/** Полотно далі за висотою — не її дорога (міст над тунелем), м. */
const REACH = 4;
/** Перехід «земля ↔ повітря», с. */
const AIR_BLEND = 0.15;
/** Різниця посадки при зникненні й поверненні пакетів згасає з такою сталою часу, с. */
const SEAT_TAU = 0.13;
/** Пакет, що просто запізнився, — ще не розрив: стільки посадка й хід підвіски лишаються з останнього, с. */
const REST_AFTER = 0.25;
/** Без пакетів кузов вирівнюється на дорозі з такою сталою часу, с. */
const REST_TAU = 0.3;
/** Прискорення падіння (як у physics/car.ts: 0,30625 м/с за крок 1/32 с), м/с². */
const GRAVITY = 9.8;

/** Рамка дороги під машиною. */
interface Frame {
  /** Висота дороги під серединою коліс. */
  y: number;
  /** Поворот «уздовж полотна з курсом машини». */
  q: THREE.Quaternion;
  /** Висоти під колесами. */
  h: number[];
}

const IDENTITY = new THREE.Quaternion();

export class RoadSeat {
  /** Машина в повітрі (сліди й дим коліс не потрібні). */
  air = false;
  /** Покриття під колесами показаного місця: матеріал і тип поверхні (пил, дим, сліди). */
  readonly material = [0, 0, 0, 0];
  readonly surface = [1, 1, 1, 1];
  /** Без пакетів колеса повертаються в арки разом з вирівнюванням кузова: частка ходу з пакета. */
  private travel = 1;
  private readonly offs: [number, number][];
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
  private readonly from: Frame = { y: 0, q: new THREE.Quaternion(), h: [0, 0, 0, 0] };
  private readonly to: Frame = { y: 0, q: new THREE.Quaternion(), h: [0, 0, 0, 0] };
  /** Посадка: просвіт (м) і поворот кузова в рамці дороги. */
  private clear = 0;
  private readonly rel = new THREE.Quaternion();
  /** Різниця, що згасає (щоб посадка не стрибала). */
  private resClear = 0;
  private readonly resRel = new THREE.Quaternion();
  /** Показана посадка минулого кроку. */
  private usedClear = 0;
  private readonly usedRel = new THREE.Quaternion();
  private started = false;
  private held = false;
  /** Час пакета, з якого взято посадку без новіших. */
  private anchorTime = NaN;
  /** Без пакетів: політ, що почався до розриву. */
  private falling = false;
  /** Частка «висота з пакета» (1 — у повітрі). */
  private airMix = 0;
  private readonly v = new THREE.Vector3();
  private readonly f = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly x = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();

  constructor(private readonly road: RoadUnder, private readonly geo: SeatGeometry) {
    const w = geo.wheels;
    const cx = w.reduce((s, p) => s + p[0], 0) / w.length;
    const cz = w.reduce((s, p) => s + p[2], 0) / w.length;
    this.offs = w.map((p) => [p[0] - cx, p[2] - cz]);
  }

  /**
   * Крок dt: raw — стан з мережі на цей момент, anchor — останній відомий стан (без пакетів — останній пакет), ahead —
   * скільки секунд пакетів немає (0 — є), shown — показане місце після згладжування: висота й поворот правляться тут.
   */
  step(raw: CarState, anchor: CarState, ahead: number, shown: CarState, dt: number, snapped: boolean): void {
    const held = ahead > 0;
    // Новий пакет, хоч і запізнілий, — нова посадка.
    const turned = held !== this.held || (held && anchor.time !== this.anchorTime);
    if (!held || turned) {
      if (!this.frame(held ? anchor : raw, this.from)) {
        // Під справжнім місцем дороги немає — посадку взяти нізвідки.
        this.started = false;
        return;
      }
      this.take(held ? anchor : raw);
      this.falling = held && this.air;
    }
    this.held = held;
    this.anchorTime = held ? anchor.time : NaN;
    const rest = held && ahead > REST_AFTER;
    if (!this.frame(shown, this.to)) {
      this.started = false;
      return;
    }
    const R = this.geo.wheelRadius;
    if (held) {
      if (this.falling) {
        this.clear = anchor.pos.y + anchor.vel.y * ahead - (GRAVITY / 2) * ahead * ahead - R - this.to.y;
        if (this.clear <= 0) {
          this.clear = 0;
          this.falling = false;
          this.air = false;
        }
      } else if (rest) {
        const k = Math.exp(-dt / REST_TAU);
        this.clear *= k;
        this.rel.slerp(IDENTITY, 1 - k);
      }
    }
    if (rest) this.travel *= Math.exp(-dt / REST_TAU);
    else this.travel += (1 - this.travel) * (1 - Math.exp(-dt / SEAT_TAU));
    for (let i = 0; i < 4; i++) shown.comp[i] *= this.travel;
    if (!this.started || snapped) {
      this.resClear = 0;
      this.resRel.identity();
      this.airMix = this.air && !held ? 1 : 0;
      this.started = true;
    } else if (turned) {
      this.resClear = this.usedClear - this.clear;
      this.resRel.copy(this.rel).invert().premultiply(this.usedRel);
    }
    const k = Math.exp(-dt / SEAT_TAU);
    this.resClear *= k;
    this.resRel.slerp(IDENTITY, 1 - k);
    this.usedClear = this.clear + this.resClear;
    this.usedRel.copy(this.resRel).multiply(this.rel);

    const y = this.to.y + R + this.usedClear;
    this.q.copy(this.to.q).multiply(this.usedRel);
    // У повітрі з пакетами — висота й поворот зі згладженого стану, але не нижче дороги.
    const step = dt / AIR_BLEND;
    this.airMix = Math.max(0, Math.min(1, this.airMix + (this.air && !held ? step : -step)));
    const free = Math.max(shown.pos.y, this.to.y + R);
    shown.pos.y = y + (free - y) * this.airMix;
    shown.quat.copy(this.q.slerp(shown.quat, this.airMix)).normalize();
  }

  /** Посадка стану s на дорозі from. */
  private take(s: CarState): void {
    const R = this.geo.wheelRadius;
    this.clear = s.pos.y - R - this.from.y;
    this.rel.copy(this.from.q).invert().multiply(s.quat);
    let low = Infinity;
    for (let i = 0; i < 4; i++) {
      this.v.set(this.offs[i][0], -R, this.offs[i][1]).applyQuaternion(s.quat);
      low = Math.min(low, s.pos.y + this.v.y - this.from.h[i]);
    }
    this.air = low > AIR_GAP;
  }

  /** Рамка дороги під станом s: висоти під колесами, площина через них (як `Car.plane`); false — дороги немає. */
  private frame(s: CarState, out: Frame): boolean {
    const f = this.f.set(0, 0, 1).applyQuaternion(s.quat);
    const l = Math.hypot(f.x, f.z);
    // Ніс прямо вгору чи вниз — курсу немає.
    if (l < 0.05) return false;
    const sin = f.x / l, cos = f.z / l;
    const ref = s.pos.y - this.geo.wheelRadius;
    let found = 0;
    for (let i = 0; i < 4; i++) {
      const [ox, oz] = this.offs[i];
      out.h[i] = this.under(s.pos.x + ox * cos + oz * sin, s.pos.z - ox * sin + oz * cos, ref, i);
      if (Number.isFinite(out.h[i])) found++;
    }
    if (!found) return false;
    // Колесо без дороги — висота сусіда (по осі, по боці, навскоси).
    if (found < 4) {
      const h = [...out.h];
      for (let i = 0; i < 4; i++) if (!Number.isFinite(h[i])) out.h[i] = [i ^ 1, i ^ 2, i ^ 3].map((j) => h[j]).find(Number.isFinite)!;
    }
    const [fl, fr, rl, rr] = out.h;
    const base = (this.offs[0][1] + this.offs[1][1] - this.offs[2][1] - this.offs[3][1]) / 2 || 2.4;
    const track = Math.abs(this.offs[0][0] - this.offs[1][0]) || 1.5;
    const sp = (fl + fr - rl - rr) / 2 / base;
    const sl = (fl + rl - fr - rr) / 2 / track;
    out.y = (fl + fr + rl + rr) / 4;
    this.n.set(-(sp * sin + sl * cos), 1, -(sp * cos - sl * sin)).normalize();
    f.set(sin, 0, cos).addScaledVector(this.n, -(sin * this.n.x + cos * this.n.z)).normalize();
    this.x.crossVectors(this.n, f);
    out.q.setFromRotationMatrix(this.m.makeBasis(this.x, this.n, f));
    return true;
  }

  /** Висота полотна в (x, z), найближчого до y (мости, тунелі — не найвищого); NaN — немає в межах REACH. */
  private under(x: number, z: number, y: number, wheel: number): number {
    let best = NaN;
    let bestD = REACH;
    let top = y + REACH;
    for (let k = 0; k < 16; k++) {
      const h = this.road.height(x, z, top, this.hit);
      if (!h) break;
      const d = Math.abs(h.y - y);
      // Грані без типу поверхні — не дорога для коліс (як `Ground.wheel`).
      if (h.surface !== 0 && d < bestD) {
        bestD = d;
        best = h.y;
        this.material[wheel] = h.material;
        this.surface[wheel] = h.surface ?? 1;
      }
      if (h.y < y - bestD) break;
      top = h.y - 0.001;
    }
    return best;
  }
}
