/**
 * Плавний показ машини друга (Docs/nfs5/multiplayer.md §3 «Плавність»): стан з `RemoteTrack` іноді стрибає — пакети
 * відновилися після розриву, а машина, яку вели вздовж траси (net/deadReckon.ts), насправді була трохи деінде.
 * Стрибок не показуємо: він стає похибкою (позиції й повороту), яка згасає за CORRECT_TIME, — машина «доїжджає» на
 * справжнє місце. Стрибок далі за SNAP_DIST (розворот, вилет, довгий обрив) — телепорт, як і був.
 * Поки похибка велика чи щойно був телепорт — машина «привид» (`ghost`): не штовхає гравця тим, чого він не бачив.
 */
import * as THREE from 'three';
import type { CarState } from './state';

/** Похибка згасає до ~5 % за стільки, с. */
export const CORRECT_TIME = 0.4;
const TAU = CORRECT_TIME / 3;
/** Стрибок понад це — телепорт, м. */
export const SNAP_DIST = 18;
/** Поки похибка більша — без зіткнень, м. */
export const GHOST_ERR = 1.5;
/** Поворот за крок понад це — стрибок (≈ 3,8 рад/с — швидше машина не крутиться), рад. */
const TURN_JUMP = 0.12;
/** Після телепорту — без зіткнень стільки, с. */
export const GHOST_AFTER_SNAP = 0.5;

export class Smoother {
  private readonly err = new THREE.Vector3();
  private readonly qErr = new THREE.Quaternion();
  private readonly last = new THREE.Vector3();
  private readonly lastQ = new THREE.Quaternion();
  private readonly lastVel = new THREE.Vector3();
  private readonly expect = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private started = false;
  /** Час (с) до якого машина — привид після телепорту. */
  private ghostLeft = 0;

  /** Почати заново (машина зникла чи щойно з'явилась). */
  reset(): void {
    this.started = false;
    this.err.set(0, 0, 0);
    this.qErr.identity();
    this.ghostLeft = 0;
  }

  /** Крок dt: target — стан з мережі на цей момент; out — що показати. Повертає true, якщо був телепорт. */
  step(target: CarState, dt: number, out: CarState): boolean {
    let snapped = false;
    if (this.started) {
      // Очікуване — з попереднього місця за швидкістю (середня з двох станів); решта — стрибок. Саме за швидкістю,
      // не «як за попередній крок»: одиничний викид інакше повертався б удвічі (туди й назад).
      this.expect.copy(this.lastVel).add(target.vel).multiplyScalar(dt / 2).add(this.last).sub(target.pos);
      this.err.add(this.expect);
      // Поворот: різкіший за TURN_JUMP — стрибок (показане лишається, як було: похибка qErr·останній·ціль⁻¹).
      this.tmpQ.copy(target.quat).invert().premultiply(this.lastQ);
      const turn = 2 * Math.acos(Math.min(1, Math.abs(this.tmpQ.w)));
      if (turn > TURN_JUMP) this.qErr.multiply(this.tmpQ);
      if (this.err.length() > SNAP_DIST) {
        this.err.set(0, 0, 0);
        this.qErr.identity();
        this.ghostLeft = GHOST_AFTER_SNAP;
        snapped = true;
      }
    }
    this.started = true;
    this.last.copy(target.pos);
    this.lastQ.copy(target.quat);
    this.lastVel.copy(target.vel);
    // Згасання похибки.
    const k = Math.exp(-dt / TAU);
    this.err.multiplyScalar(k);
    this.qErr.slerp(IDENTITY, 1 - k);
    this.ghostLeft = Math.max(0, this.ghostLeft - dt);
    copyState(out, target);
    out.pos.add(this.err);
    out.quat.premultiply(this.qErr).normalize();
    return snapped;
  }

  /** Поточна похибка показу, м. */
  get error(): number {
    return this.err.length();
  }

  /** Машина зараз не повинна штовхати (велика корекція чи щойно телепорт). */
  get ghost(): boolean {
    return this.ghostLeft > 0 || this.err.length() > GHOST_ERR;
  }
}

const IDENTITY = new THREE.Quaternion();

function copyState(out: CarState, s: CarState): void {
  out.time = s.time;
  out.pos.copy(s.pos);
  out.quat.copy(s.quat);
  out.vel.copy(s.vel);
  out.steer = s.steer;
  out.rpm = s.rpm;
  out.slip = s.slip;
  out.flags = s.flags;
}
