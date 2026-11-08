/**
 * Віддача керма другої гри: пакети класичного протоколу Logitech (7 байтів, числа звірено з hid-lg4ff / new-lg4ff) і
 * модель сил (власна — в оригіналі сил не розібрано; дані — покриття, μ, нерівності й вода HT2).
 */
import { describe, expect, it } from 'vitest';
import { FfbModel, SURFACE_FFB, type FfbInput } from '@ht2/engine/input/ffbModel';
import { AUTOCENTER_OFF, ffbGain, packAutocenter, packConstant, packDamper, setFfbGain } from '@ht2/engine/input/ffb';
import { surfaceGrip } from '@ht2/career/upgrades';

const hex = (a: Uint8Array) => [...a].map((b) => b.toString(16).padStart(2, '0')).join(' ');

describe('HT2 віддача Logitech: пакети', () => {
  it('постійна сила — слот 0, нуль = 0x80', () => {
    expect(hex(packConstant(0))).toBe('11 00 80 00 00 00 00');
    expect(packConstant(1)[2]).toBe(0xff);
    expect(packConstant(-1)[2]).toBe(0x01);
  });

  it('вбудована пружина: вимкнути й на повну', () => {
    expect(hex(AUTOCENTER_OFF)).toBe('f5 00 00 00 00 00 00');
    expect(packAutocenter(1, true).map(hex)).toEqual(['fe 0d 0f 0f ff 00 00', '14 00 00 00 00 00 00']);
    expect(packAutocenter(1, false)[0][2]).toBe(7);
  });

  it('демпфер — слот 1, 4 біти на бік; нуль — вимкнути слот', () => {
    expect(hex(packDamper(1))).toBe('21 0c 0f 00 0f 00 ff');
    expect(hex(packDamper(0))).toBe('23 00 00 00 00 00 00');
  });

  it('сила — повзунок «віддача» 0…1', () => {
    setFfbGain(0.75);
    expect(ffbGain()).toBe(0.75);
    setFfbGain(3);
    expect(ffbGain()).toBe(1);
    setFfbGain(0.5);
  });
});

/** Розмах сили за 2 с на сталій швидкості. */
function swing(i: Partial<FfbInput>): number {
  const m = new FfbModel(() => 0.5);
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < 120; k++) {
    const f = m.update({ steer: 0, kmh: 60, engineOn: true, ...i }, 1 / 60).force;
    lo = Math.min(lo, f);
    hi = Math.max(hi, f);
  }
  return hi - lo;
}

describe('HT2 віддача: сили', () => {
  it('підсилювач: на місці легке, на швидкості центрування міцніше, завжди до центру', () => {
    const m = new FfbModel();
    const still = m.update({ steer: 1, kmh: 0, engineOn: true }, 0.016);
    const fast = m.update({ steer: 1, kmh: 90, engineOn: true }, 0.016);
    expect(still.force).toBeLessThan(0);
    expect(Math.abs(still.force)).toBeLessThan(0.1);
    expect(Math.abs(fast.force)).toBeGreaterThan(0.3);
    expect(m.update({ steer: -0.5, kmh: 40, engineOn: true }, 0.016).force).toBeGreaterThan(0);
  });

  it('двигун заглушено — туге', () => {
    const off = new FfbModel().update({ steer: 0.5, kmh: 0, engineOn: false }, 0.016);
    const on = new FfbModel().update({ steer: 0.5, kmh: 0, engineOn: true }, 0.016);
    expect(Math.abs(off.force)).toBeGreaterThan(Math.abs(on.force) * 2);
    expect(off.damper).toBeGreaterThan(on.damper * 3);
  });

  it('«вага» керма — від μ покриття king.exe: асфальт 1, у дощ легше, на 9 і 12 — найлегше', () => {
    expect(surfaceGrip(1, false)).toBe(1);
    expect(surfaceGrip(1, true)).toBeCloseTo(0.83, 2);
    expect(surfaceGrip(2, false)).toBeCloseTo(0.92, 2);
    expect(surfaceGrip(9, false)).toBeCloseTo(0.33, 2);
    const road = new FfbModel().update({ steer: 1, kmh: 20, engineOn: true, grip: surfaceGrip(1, false) }, 0.016);
    const slick = new FfbModel().update({ steer: 1, kmh: 20, engineOn: true, grip: surfaceGrip(12, false) }, 0.016);
    expect(Math.abs(slick.force)).toBeLessThan(Math.abs(road.force) * 0.3);
    expect(slick.damper).toBeLessThan(road.damper * 0.3);
    // У повітрі вага не змінюється.
    const air = new FfbModel().update({ steer: 1, kmh: 20, engineOn: true, grip: 0.1, grounded: false }, 0.016);
    expect(air.force).toBeCloseTo(road.force, 6);
  });

  it('покриття: асфальт тихий, ґрунт вібрує, бездоріжжя сильніше, брід найсильніше; у повітрі тихо', () => {
    expect(swing({ surface: 1 })).toBe(0);
    expect(swing({ surface: 5 })).toBe(0);
    expect(swing({ surface: 2 })).toBeGreaterThan(0.05);
    expect(swing({ surface: 3 })).toBeGreaterThan(swing({ surface: 2 }) * 1.3);
    expect(swing({ surface: 1, wade: 0.8 })).toBeGreaterThan(swing({ surface: 3 }) * 1.5);
    expect(swing({ surface: 3, grounded: false })).toBe(0);
    for (let s = 1; s <= 13; s++) if (s !== 8) expect(SURFACE_FFB[s]).toBeDefined();
  });

  it('нерівність під передніми колесами смикає кермо: асфальт (±2 см) ледь, ґрунт (±10 см) помітно', () => {
    const at = (bump: number) => new FfbModel().update({ steer: 0, kmh: 50, engineOn: true, bump }, 0.016).force;
    expect(Math.abs(at(0.02))).toBeLessThan(0.03);
    expect(Math.abs(at(0.1))).toBeGreaterThan(0.1);
    expect(Math.sign(at(0.05))).toBe(-Math.sign(at(-0.05)));
  });

  it('удар справа смикає кермо ліворуч і згасає; пробій підвіски — короткий трус', () => {
    const m = new FfbModel();
    m.hit(5, 1);
    const a = m.update({ steer: 0, kmh: 30, engineOn: true }, 0.016).force;
    expect(a).toBeLessThan(-0.4);
    let f = a;
    for (let i = 0; i < 40; i++) f = m.update({ steer: 0, kmh: 30, engineOn: true }, 0.016).force;
    expect(f).toBe(0);
    const t = new FfbModel(() => 0.5);
    t.thud(10);
    expect(Math.abs(t.update({ steer: 0, kmh: 0, engineOn: true }, 0.016).force)).toBeGreaterThan(0.15);
    for (let i = 0; i < 60; i++) f = t.update({ steer: 0, kmh: 0, engineOn: true }, 0.016).force;
    expect(f).toBe(0);
  });
});
