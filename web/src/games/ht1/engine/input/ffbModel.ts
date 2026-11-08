/**
 * Сили віддачі керма в першій грі. В оригіналі віддачі немає (re/notes/ht1/force-feedback.md: HTruck.exe лише читає
 * осі DirectInput), тож модель — власна, на прохання користувача: кермо з підсилювачем.
 *
 * - Двигун працює — підсилювач: на місці кермо майже вільне (лише слабке самоцентрування й трохи в'язкості), зі
 *   швидкістю самоцентрування міцнішає (кастор коліс), як у справжньої вантажівки з гідропідсилювачем.
 * - Двигун заглушено — підсилювача немає: кермо туге (сильна в'язкість, жорсткіше центрування).
 * - Удар — короткий поштовх кермом у бік, звідки прийшов удар.
 *
 * Сила −1…1: плюс — тягне кермо праворуч. Загальну силу множить налаштування (WheelFfb.gain).
 */

/** Самоцентрування на місці з підсилювачем (частка повної сили на упорі). */
export const CENTER_STILL = 0.06;
/** Додаток самоцентрування на швидкості CENTER_SPEED і вище. */
export const CENTER_SPEED_GAIN = 0.32;
export const CENTER_SPEED = 70;
/** В'язкість з підсилювачем і без. */
export const DAMP_ASSIST = 0.12;
export const DAMP_NO_ASSIST = 0.55;
/** Центрування без підсилювача (двигун заглушено). */
export const CENTER_NO_ASSIST = 0.3;
/** Поштовх від удару: сила за зміну швидкості (м/с) і час згасання, с. */
export const JOLT_PER_DV = 0.12;
export const JOLT_DECAY = 0.12;
/** Найбільша сума сил (запас, щоб не вирвати кермо з рук). */
export const FORCE_MAX = 0.85;

export interface FfbInput {
  /** Положення керма −1…1. */
  steer: number;
  kmh: number;
  engineOn: boolean;
}

export class FfbModel {
  private jolt = 0;

  /** Удар: dv — зміна швидкості за крок, side — бік удару (−1 зліва … 1 справа). */
  hit(dv: number, side: number): void {
    // Удар справа штовхає передок ліворуч — кермо смикає ліворуч.
    const j = -Math.sign(side) * Math.min(0.7, dv * JOLT_PER_DV) * Math.min(1, Math.abs(side) * 2);
    if (Math.abs(j) > Math.abs(this.jolt)) this.jolt = j;
  }

  /** Сила й в'язкість на цей кадр. */
  update(i: FfbInput, dt: number): { force: number; damper: number } {
    const speed = Math.min(1, Math.abs(i.kmh) / CENTER_SPEED);
    const center = i.engineOn ? CENTER_STILL + CENTER_SPEED_GAIN * speed : CENTER_NO_ASSIST + 0.15 * speed;
    const damper = i.engineOn ? DAMP_ASSIST : DAMP_NO_ASSIST;
    const force = -i.steer * center + this.jolt;
    this.jolt *= Math.exp(-dt / JOLT_DECAY);
    if (Math.abs(this.jolt) < 0.01) this.jolt = 0;
    return { force: Math.max(-FORCE_MAX, Math.min(FORCE_MAX, force)), damper };
  }
}
