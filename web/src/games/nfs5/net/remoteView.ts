/**
 * Показ однієї машини друга: пакети (`RemoteTrack`) → місце на цей момент, без пакетів — уздовж дороги, якою машина
 * їде (`RoadGuide`) →
 * плавні стрибки (`Smoother`) → посадка на полотно (`RoadSeat`). Docs/nfs5/multiplayer.md §3 «Плавність».
 */
import * as THREE from 'three';
import type { RoadNet } from '../race/roadTracker';
import { RoadGuide } from './deadReckon';
import { RoadSeat, type RoadUnder, type SeatGeometry } from './roadSeat';
import { Smoother } from './smooth';
import { emptyState, FLAG_PLACED, RemoteTrack, type CarState } from './state';

/** Удар показано одразу; пакети з ним приходять пізніше — чекати їх не довше, с. */
const PUSH_MAX = 0.8;
/** Зсув від удару згасає, коли пакети його наздогнали, зі сталою часу, с. */
const PUSH_TAU = 0.13;

export class RemoteView {
  readonly track = new RemoteTrack();
  readonly smooth = new Smoother();
  readonly guide: RoadGuide | undefined;
  readonly seat: RoadSeat | null;
  /** Стан з мережі (до згладжування) — для налагодження. */
  readonly raw: CarState = emptyState();
  private readonly shown: CarState = emptyState();
  /** Щойно був телепорт. */
  snapped = false;
  /** Удар, якого ще немає в пакетах: зміна швидкості, швидкість з пакетів до нього, накопичений зсув місця. */
  private readonly pushVel = new THREE.Vector3();
  private readonly velBefore = new THREE.Vector3();
  private readonly pushOff = new THREE.Vector3();
  private pushAge = Infinity;
  /** Прапорець перестановки останнього показаного стану (−1 — ще не було). */
  private placed = -1;

  constructor(net?: RoadNet | null, road?: RoadUnder, geo?: SeatGeometry) {
    this.guide = net ? new RoadGuide(net) : undefined;
    this.seat = road && geo ? new RoadSeat(road, geo) : null;
  }

  /** Що показати на місцевий час clock (спільний об'єкт; null — пакетів ще не було). */
  step(clock: number, dt: number): CarState | null {
    if (!this.track.sample(clock, this.raw, this.guide)) return null;
    const placed = this.raw.flags & FLAG_PLACED;
    this.snapped = this.smooth.step(this.raw, dt, this.shown, this.placed >= 0 && placed !== this.placed);
    this.placed = placed;
    this.push(dt);
    this.seat?.step(this.raw, this.track.anchor ?? this.raw, this.track.ahead, this.shown, dt, this.snapped);
    return this.shown;
  }

  /** Своя машина вдарила цю: показати відліт одразу — зміна швидкості (м/с) і розведення (м) у площині. */
  impulse(dvx: number, dvz: number, dx: number, dz: number): void {
    this.pushOff.x += dx;
    this.pushOff.z += dz;
    if (!dvx && !dvz) return;
    if (this.pushAge === Infinity) {
      this.pushVel.set(0, 0, 0);
      this.velBefore.copy(this.raw.vel);
    }
    this.pushAge = 0;
    this.pushVel.x += dvx;
    this.pushVel.z += dvz;
  }

  private push(dt: number): void {
    if (this.snapped) {
      this.pushAge = Infinity;
      this.pushOff.set(0, 0, 0);
    }
    if (this.pushAge !== Infinity) {
      const p = this.pushVel, v = this.raw.vel, b = this.velBefore;
      this.pushAge += dt;
      // Пакети вже несуть удар: швидкість змінилась туди ж хоча б наполовину.
      const seen = (v.x - b.x) * p.x + (v.z - b.z) * p.z >= 0.5 * (p.x * p.x + p.z * p.z);
      if (seen || this.pushAge > PUSH_MAX) this.pushAge = Infinity;
      else {
        this.pushOff.addScaledVector(p, dt);
        this.shown.vel.add(p);
      }
    }
    if (this.pushAge === Infinity) this.pushOff.multiplyScalar(Math.exp(-dt / PUSH_TAU));
    this.shown.pos.add(this.pushOff);
  }

  /** Жодне колесо не торкається дороги. */
  get air(): boolean {
    return this.seat?.air ?? false;
  }
}
