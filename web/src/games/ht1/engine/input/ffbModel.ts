/**
 * Сили віддачі керма в першій грі. В оригіналі віддачі немає (re/notes/ht1/force-feedback.md: HTruck.exe лише читає
 * осі DirectInput), тож модель — власна, на прохання користувача: кермо з підсилювачем.
 *
 * - Двигун працює — підсилювач: на місці кермо майже вільне (лише слабке самоцентрування й трохи в'язкості), зі
 *   швидкістю самоцентрування міцнішає (кастор коліс), як у справжньої вантажівки з гідропідсилювачем.
 * - Двигун заглушено — підсилювача немає: кермо туге (сильна в'язкість, жорсткіше центрування).
 * - Удар — короткий поштовх кермом у бік, звідки прийшов удар.
 * - Покриття (SURFACE_FFB) — вібрація кермом (гравій — легка й часта, узбіччя/трава — сильніша, брід — найсильніша)
 *   і «вага» керма: на болоті передні колеса тонуть у багні — кермо майже без опору.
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

/** Покриття під машиною (як drive.ts визначає за матеріалом дороги). */
export type FfbSurface = 'asphalt' | 'gravel' | 'dirt' | 'sand' | 'swamp' | 'water';

/**
 * Віддача покриття (власне налаштування порту, на прохання користувача): vib — розмах вібрації (частка повної
 * сили на VIB_FULL_KMH і вище), hz — її частота (кермо оновлюється щокадру — до ≈ 30 Гц), weight — множник
 * самоцентрування й в'язкості (менше 1 — кермо легше).
 */
export const SURFACE_FFB: Record<FfbSurface, { vib: number; hz: number; weight: number }> = {
  asphalt: { vib: 0, hz: 0, weight: 1 },
  gravel: { vib: 0.05, hz: 24, weight: 1 },
  sand: { vib: 0.04, hz: 12, weight: 0.8 },
  dirt: { vib: 0.1, hz: 14, weight: 1 },
  water: { vib: 0.17, hz: 9, weight: 0.9 },
  swamp: { vib: 0.02, hz: 6, weight: 0.25 },
};
/** Вібрація на повну — від цієї швидкості, км/год (повільніше — слабша). */
export const VIB_FULL_KMH = 40;

export interface FfbInput {
  /** Положення керма −1…1. */
  steer: number;
  kmh: number;
  engineOn: boolean;
  /** Покриття під колесами; немає (в повітрі, невідомо) — як асфальт без вібрації. */
  surface?: FfbSurface;
  /** Колеса на землі (у стрибку вібрації немає). */
  grounded?: boolean;
}

export class FfbModel {
  private jolt = 0;
  /** Фаза вібрації (півперіоди) і поточний півперіод: знак і розмах (трохи випадковий — як нерівності). */
  private vibPhase = 0;
  private vibSign = 1;
  private vibAmp = 0;

  /** Удар: dv — зміна швидкості за крок, side — бік удару (−1 зліва … 1 справа). */
  hit(dv: number, side: number): void {
    // Удар справа штовхає передок ліворуч — кермо смикає ліворуч.
    const j = -Math.sign(side) * Math.min(0.7, dv * JOLT_PER_DV) * Math.min(1, Math.abs(side) * 2);
    if (Math.abs(j) > Math.abs(this.jolt)) this.jolt = j;
  }

  /** Сила й в'язкість на цей кадр. */
  update(i: FfbInput, dt: number): { force: number; damper: number } {
    const speed = Math.min(1, Math.abs(i.kmh) / CENTER_SPEED);
    const fx = SURFACE_FFB[i.surface ?? 'asphalt'];
    const ground = i.grounded !== false;
    const weight = ground ? fx.weight : 1;
    const center = (i.engineOn ? CENTER_STILL + CENTER_SPEED_GAIN * speed : CENTER_NO_ASSIST + 0.15 * speed) * weight;
    const damper = (i.engineOn ? DAMP_ASSIST : DAMP_NO_ASSIST) * weight;
    const force = -i.steer * center + this.jolt + this.vibration(ground ? fx : SURFACE_FFB.asphalt, i.kmh, dt);
    this.jolt *= Math.exp(-dt / JOLT_DECAY);
    if (Math.abs(this.jolt) < 0.01) this.jolt = 0;
    return { force: Math.max(-FORCE_MAX, Math.min(FORCE_MAX, force)), damper };
  }

  /** Вібрація покриття: знак міняється щопівперіоду, розмах кожного — 60…100 % (нерівності не однакові). */
  private vibration(fx: { vib: number; hz: number }, kmh: number, dt: number): number {
    const a = fx.vib * Math.min(1, Math.abs(kmh) / VIB_FULL_KMH);
    if (a < 1e-3) return 0;
    this.vibPhase += dt * fx.hz * 2;
    if (this.vibPhase >= 1) {
      this.vibPhase %= 1;
      this.vibSign = -this.vibSign;
      this.vibAmp = 0.6 + 0.4 * Math.random();
    }
    return this.vibSign * a * (this.vibAmp || 1);
  }
}
