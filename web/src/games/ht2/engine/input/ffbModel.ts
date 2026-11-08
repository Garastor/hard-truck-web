/**
 * Сили віддачі керма в другій грі. В оригіналі (king.exe) є повзунок «віддача» ([EFFECTS] force) для керма з
 * віддачею DirectInput, але самих сил не розібрано, тож модель — власна, на прохання користувача (як у першій грі,
 * числа підібрано заново під дані другої):
 *
 * - Двигун працює — підсилювач: на місці кермо майже вільне (слабке самоцентрування й трохи в'язкості), зі швидкістю
 *   самоцентрування міцнішає (кастор коліс).
 * - Двигун заглушено — підсилювача немає: кермо туге.
 * - «Вага» керма — від зчеплення покриття (`grip`: μ покриття king.exe відносно асфальту, у дощ менше): на ґрунті,
 *   піску, в багні передні колеса тримають слабше — кермо легшає.
 * - Нерівності під передніми колесами (`bump`: різниця висот лівого й правого — нерівність дороги king.exe 0x502780,
 *   TruckVehicle.frontBump) смикають кермо: на асфальті ледь (±2 см), на ґрунті помітно (±10 см).
 * - Покриття (SURFACE_FFB за номером покриття 1…13) — дрібна вібрація поверх нерівностей; брід (`wade`) — найсильніша.
 * - Удар — короткий поштовх у бік, протилежний удару; пробій підвіски (`thud`, приземлення) — короткий трус.
 *
 * Сила −1…1: плюс — тягне кермо праворуч. Загальну силу множить повзунок «віддача» (WheelFfb.gain).
 */

/** Самоцентрування на місці з підсилювачем (частка повної сили на упорі). */
export const CENTER_STILL = 0.06;
/** Додаток самоцентрування на швидкості CENTER_SPEED км/год і вище. */
export const CENTER_SPEED_GAIN = 0.32;
export const CENTER_SPEED = 70;
/** В'язкість з підсилювачем і без. */
export const DAMP_ASSIST = 0.12;
export const DAMP_NO_ASSIST = 0.55;
/** Центрування без підсилювача (двигун заглушено) і його додаток зі швидкістю. */
export const CENTER_NO_ASSIST = 0.3;
export const CENTER_NO_ASSIST_SPEED = 0.15;
/** Найлегше кермо (найменший множник «ваги» на слизькому). */
export const GRIP_FLOOR = 0.25;
/** Поштовх від удару: сила за зміну швидкості (м/с), найбільший, час згасання, с. */
export const JOLT_PER_DV = 0.12;
export const JOLT_MAX = 0.7;
export const JOLT_DECAY = 0.12;
/** Нерівність передніх коліс: сила за метр різниці висот лівого й правого, найбільша. */
export const BUMP_GAIN = 1.2;
export const BUMP_MAX = 0.15;
/** Пробій підвіски: розмах трусу за 1 м/с² удару (suspHit / 10 — як гучність звуку), найбільший, згасання, с, частота. */
export const THUD_GAIN = 0.25;
export const THUD_DECAY = 0.15;
export const THUD_HZ = 12;
/** Брід: вібрація на глибині WADE_FULL м і більше, частота; додаткова в'язкість (вода гальмує колеса). */
export const WADE_VIB = 0.17;
export const WADE_HZ = 9;
export const WADE_FULL = 0.6;
export const WADE_DAMP = 0.2;
/** Найбільша сума сил (запас, щоб не вирвати кермо з рук). */
export const FORCE_MAX = 0.85;
/** Вібрація на повну — від цієї швидкості, км/год (повільніше — слабша). */
export const VIB_FULL_KMH = 40;

/**
 * Дрібна вібрація за покриттям king.exe 1…13 (номер — друге число заголовка блоку 23 колайдера, drive.updateSurface).
 * Назв покриттів у даних немає; групи — за гілками нерівності 0x502780 і опором кочення 0x5021c0
 * (re/notes/ht2/telemetry.md «тряска за покриттям», upgrades.md §13), назви — гіпотеза:
 * 1, 5 — асфальт (лише нерівність); 10 — тверде, але з гілки «грубих» (бруківка?); 2 — ґрунт; 3, 6, 11 — бездоріжжя;
 * 4, 7, 9 — м'яке, глибоке (пісок, багно?); 12, 13 — μ = 0 (непрохідне).
 */
export const SURFACE_FFB: Record<number, { vib: number; hz: number }> = {
  1: { vib: 0, hz: 0 },
  5: { vib: 0, hz: 0 },
  10: { vib: 0.04, hz: 22 },
  2: { vib: 0.04, hz: 16 },
  3: { vib: 0.07, hz: 12 },
  6: { vib: 0.06, hz: 14 },
  11: { vib: 0.07, hz: 12 },
  4: { vib: 0.03, hz: 7 },
  7: { vib: 0.03, hz: 7 },
  9: { vib: 0.02, hz: 6 },
  12: { vib: 0.02, hz: 6 },
  13: { vib: 0.02, hz: 6 },
};

export interface FfbInput {
  /** Положення керма −1…1. */
  steer: number;
  kmh: number;
  engineOn: boolean;
  /** Покриття king.exe 1…13; немає — як асфальт. */
  surface?: number;
  /** Зчеплення покриття відносно сухого асфальту (μ king.exe, з погодою), 0…1; немає — 1. */
  grip?: number;
  /** Передні колеса на землі (у стрибку покриття не відчувається). */
  grounded?: boolean;
  /** Нерівність під передніми колесами: висота лівого мінус правого, м. */
  bump?: number;
  /** Глибина води над дорогою, м (брід); 0 — сухо. */
  wade?: number;
}

/** Вібрація: знак міняється щопівперіоду, розмах кожного — 60…100 % (нерівності не однакові). */
class Shake {
  private phase = 0;
  private sign = 1;
  private amp = 1;
  next(hz: number, dt: number, rnd: () => number): number {
    this.phase += dt * hz * 2;
    if (this.phase >= 1) {
      this.phase %= 1;
      this.sign = -this.sign;
      this.amp = 0.6 + 0.4 * rnd();
    }
    return this.sign * this.amp;
  }
}

export class FfbModel {
  private jolt = 0;
  private thudAmp = 0;
  private readonly road = new Shake();
  private readonly wadeShake = new Shake();
  private readonly thudShake = new Shake();

  constructor(private readonly rnd: () => number = Math.random) {}

  /** Удар: dv — зміна швидкості за крок, м/с; side — бік удару (−1 зліва … 1 справа). */
  hit(dv: number, side: number): void {
    // Удар справа штовхає передок ліворуч — кермо смикає ліворуч.
    const j = -Math.sign(side) * Math.min(JOLT_MAX, dv * JOLT_PER_DV) * Math.min(1, Math.abs(side) * 2);
    if (Math.abs(j) > Math.abs(this.jolt)) this.jolt = j;
  }

  /** Пробій підвіски (приземлення, яма): сила відбійників / маса, м/с² (TruckVehicle.suspHit). */
  thud(a: number): void {
    this.thudAmp = Math.max(this.thudAmp, Math.min(1, a / 10) * THUD_GAIN);
  }

  /** Сила й в'язкість на цей кадр. */
  update(i: FfbInput, dt: number): { force: number; damper: number } {
    const speed = Math.min(1, Math.abs(i.kmh) / CENTER_SPEED);
    const ground = i.grounded !== false;
    const weight = ground ? Math.max(GRIP_FLOOR, Math.min(1, i.grip ?? 1)) : 1;
    const center = (i.engineOn ? CENTER_STILL + CENTER_SPEED_GAIN * speed : CENTER_NO_ASSIST + CENTER_NO_ASSIST_SPEED * speed) * weight;
    const wade = Math.min(1, Math.max(0, i.wade ?? 0) / WADE_FULL);
    const damper = Math.min(1, (i.engineOn ? DAMP_ASSIST : DAMP_NO_ASSIST) * weight + WADE_DAMP * wade);
    let force = -i.steer * center + this.jolt;
    if (ground) {
      const v = Math.min(1, Math.abs(i.kmh) / VIB_FULL_KMH);
      const fx = SURFACE_FFB[i.surface ?? 1] ?? SURFACE_FFB[1];
      if (fx.vib * v > 1e-3) force += fx.vib * v * this.road.next(fx.hz, dt, this.rnd);
      if (wade * v > 1e-3) force += WADE_VIB * wade * v * this.wadeShake.next(WADE_HZ, dt, this.rnd);
      force += Math.max(-BUMP_MAX, Math.min(BUMP_MAX, (i.bump ?? 0) * BUMP_GAIN));
    }
    if (this.thudAmp > 1e-3) force += this.thudAmp * this.thudShake.next(THUD_HZ, dt, this.rnd);
    this.jolt *= Math.exp(-dt / JOLT_DECAY);
    if (Math.abs(this.jolt) < 0.01) this.jolt = 0;
    this.thudAmp *= Math.exp(-dt / THUD_DECAY);
    if (this.thudAmp < 1e-3) this.thudAmp = 0;
    return { force: Math.max(-FORCE_MAX, Math.min(FORCE_MAX, force)), damper };
  }
}
