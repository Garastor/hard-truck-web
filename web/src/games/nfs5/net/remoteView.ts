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

/** Удар показано одразу; пакети з ним приходять пізніше — чекати їх не довше, с (кожен удар — свій строк). */
const PUSH_MAX = 0.8;
/**
 * …а слабкий дотик (зміна швидкості до SOFT_DV, м/с) — не довше SOFT_MAX, с: у терті їх кілька на секунду, шини власника
 * гасять їх одразу, і пакети їх так і не покажуть. Межа й строки — власне рішення порту.
 */
const SOFT_DV = 1;
const SOFT_MAX = 0.3;
/**
 * Зсув від удару згасає, коли пакети його наздогнали, зі сталою часу, с. Підтверджений пакетами — не швидше, ніж
 * накопичувався (стала — вік удару): зсув ≈ швидкість × вік, тож показ пригальмовує, але назад не йде.
 */
const PUSH_TAU = 0.13;
/** Ударів, що чекають на пакети, водночас — не більше (найстаріший вважаємо підтвердженим). */
const PUSH_KEEP = 32;

/** Удар, якого ще немає в пакетах. */
interface Push {
  /** Зміна швидкості чужої машини, м/с. */
  x: number;
  z: number;
  /** Швидкість з пакетів у мить удару. */
  vx: number;
  vz: number;
  /** Накопичений зсув місця, м. */
  ox: number;
  oz: number;
  age: number;
  /** Чекати не довше, с. */
  max: number;
  /** Пакети його вже несуть: зсув згасає з цією сталою, с (0 — ще чекаємо). */
  tau: number;
}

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
  /**
   * Удари, яких ще немає в пакетах. Кожен живе сам: у терті дотики йдуть один за одним, і спільний строк ніколи б не
   * скінчився — показ відходив би на десятки метрів.
   */
  private readonly pushes: Push[] = [];
  /** Зсув від уже підтверджених (чи прострочених) ударів — згасає. */
  private readonly fade = new THREE.Vector3();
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
    if (!dvx && !dvz) {
      this.fade.x += dx;
      this.fade.z += dz;
      return;
    }
    if (this.pushes.length >= PUSH_KEEP) this.settle(0);
    const v = this.raw.vel;
    const max = Math.hypot(dvx, dvz) < SOFT_DV ? SOFT_MAX : PUSH_MAX;
    this.pushes.push({ x: dvx, z: dvz, vx: v.x, vz: v.z, ox: dx, oz: dz, age: 0, max, tau: 0 });
  }

  /** Удар i далі не чекаємо: його зсув згасає разом з іншими. */
  private settle(i: number): void {
    const [p] = this.pushes.splice(i, 1);
    this.fade.x += p.ox;
    this.fade.z += p.oz;
  }

  private push(dt: number): void {
    if (this.snapped) {
      this.pushes.length = 0;
      this.fade.set(0, 0, 0);
    }
    this.fade.multiplyScalar(Math.exp(-dt / PUSH_TAU));
    const v = this.raw.vel, { pos, vel } = this.shown;
    for (let i = this.pushes.length - 1; i >= 0; i--) {
      const p = this.pushes[i];
      if (p.tau) {
        const k = Math.exp(-dt / p.tau);
        p.ox *= k;
        p.oz *= k;
        if (Math.hypot(p.ox, p.oz) < 0.01) this.settle(i);
        else {
          pos.x += p.ox;
          pos.z += p.oz;
        }
        continue;
      }
      p.age += dt;
      // Пакети вже несуть удар: швидкість змінилась туди ж хоча б наполовину.
      const seen = (v.x - p.vx) * p.x + (v.z - p.vz) * p.z >= 0.5 * (p.x * p.x + p.z * p.z);
      if (seen && p.age > PUSH_TAU) {
        p.tau = p.age;
        pos.x += p.ox;
        pos.z += p.oz;
        continue;
      }
      if (seen || p.age > p.max) {
        this.settle(i);
        continue;
      }
      p.ox += p.x * dt;
      p.oz += p.z * dt;
      pos.x += p.ox;
      pos.z += p.oz;
      vel.x += p.x;
      vel.z += p.z;
    }
    pos.add(this.fade);
  }

  /** Без зіткнень: щойно телепорт чи завелика похибка. */
  get ghost(): boolean {
    return this.smooth.ghost;
  }

  /** Зсув показу від ударів, яких пакети ще не підтвердили, м. */
  get pushed(): number {
    let { x, z } = this.fade;
    for (const p of this.pushes) (x += p.ox), (z += p.oz);
    return Math.hypot(x, z);
  }

  /** Жодне колесо не торкається дороги. */
  get air(): boolean {
    return this.seat?.air ?? false;
  }
}
