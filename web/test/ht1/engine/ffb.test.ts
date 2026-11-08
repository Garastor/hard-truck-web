/**
 * Пакети віддачі старих коліс Logitech (класичний протокол, 7 байтів) — числа звірено з hid-lg4ff / new-lg4ff.
 */
import { describe, expect, it } from 'vitest';
import { FfbModel } from '@ht1/engine/input/ffbModel';
import { AUTOCENTER_OFF, packAutocenter, packConstant, packDamper } from '@ht1/engine/input/ffb';

const hex = (a: Uint8Array) => [...a].map((b) => b.toString(16).padStart(2, '0')).join(' ');

describe('віддача Logitech: пакети', () => {
  it('постійна сила — слот 0, нуль = 0x80', () => {
    expect(hex(packConstant(0))).toBe('11 00 80 00 00 00 00');
    expect(packConstant(1)[2]).toBe(0xff);
    expect(packConstant(-1)[2]).toBe(0x01);
    expect(packConstant(5)[2]).toBe(0xff);
  });

  it('вбудована пружина: вимкнути й на повну (MOMO без поправки, інші — половина першого коефіцієнта)', () => {
    expect(hex(AUTOCENTER_OFF)).toBe('f5 00 00 00 00 00 00');
    expect(packAutocenter(0, true).map(hex)).toEqual(['f5 00 00 00 00 00 00']);
    expect(packAutocenter(1, true).map(hex)).toEqual(['fe 0d 0f 0f ff 00 00', '14 00 00 00 00 00 00']);
    expect(packAutocenter(1, false)[0][2]).toBe(7);
  });

  it('демпфер — слот 1, 4 біти на бік; нуль — вимкнути слот', () => {
    expect(hex(packDamper(1))).toBe('21 0c 0f 00 0f 00 ff');
    expect(hex(packDamper(0.2, 0.5))).toBe('21 0c 03 00 03 00 80');
    expect(hex(packDamper(0))).toBe('23 00 00 00 00 00 00');
  });
});

describe('віддача: сили першої гри (власні — в оригіналі віддачі немає)', () => {
  it('підсилювач: на місці кермо легке, на швидкості центрування міцніше, завжди до центру', () => {
    const m = new FfbModel();
    const still = m.update({ steer: 1, kmh: 0, engineOn: true }, 0.016);
    const fast = m.update({ steer: 1, kmh: 90, engineOn: true }, 0.016);
    expect(still.force).toBeLessThan(0);
    expect(Math.abs(still.force)).toBeLessThan(0.1);
    expect(Math.abs(fast.force)).toBeGreaterThan(0.3);
    expect(m.update({ steer: -0.5, kmh: 40, engineOn: true }, 0.016).force).toBeGreaterThan(0);
    expect(still.damper).toBeLessThan(0.2);
  });

  it('двигун заглушено — без підсилювача туге', () => {
    const m = new FfbModel();
    const off = m.update({ steer: 0.5, kmh: 0, engineOn: false }, 0.016);
    const on = m.update({ steer: 0.5, kmh: 0, engineOn: true }, 0.016);
    expect(Math.abs(off.force)).toBeGreaterThan(Math.abs(on.force) * 2);
    expect(off.damper).toBeGreaterThan(on.damper * 3);
  });

  it('покриття: гравій легко вібрує, узбіччя сильніше, брід найсильніше; на асфальті й у повітрі — тихо', () => {
    const swing = (surface: 'asphalt' | 'gravel' | 'dirt' | 'water', grounded = true) => {
      const m = new FfbModel();
      let lo = 0;
      let hi = 0;
      for (let k = 0; k < 120; k++) {
        const f = m.update({ steer: 0, kmh: 60, engineOn: true, surface, grounded }, 1 / 60).force;
        lo = Math.min(lo, f);
        hi = Math.max(hi, f);
      }
      return hi - lo;
    };
    expect(swing('asphalt')).toBe(0);
    expect(swing('water', false)).toBe(0);
    expect(swing('gravel')).toBeGreaterThan(0.04);
    expect(swing('dirt')).toBeGreaterThan(swing('gravel') * 1.2);
    expect(swing('water')).toBeGreaterThan(swing('dirt') * 1.2);
  });

  it('болото: кермо значно легше', () => {
    const m = new FfbModel();
    const road = m.update({ steer: 1, kmh: 20, engineOn: true, surface: 'asphalt' }, 0.016);
    const swamp = new FfbModel().update({ steer: 1, kmh: 20, engineOn: true, surface: 'swamp' }, 0.016);
    expect(Math.abs(swamp.force)).toBeLessThan(Math.abs(road.force) * 0.5);
    expect(swamp.damper).toBeLessThan(road.damper * 0.5);
  });

  it('удар справа смикає кермо ліворуч і згасає', () => {
    const m = new FfbModel();
    m.hit(5, 1);
    const a = m.update({ steer: 0, kmh: 30, engineOn: true }, 0.016).force;
    expect(a).toBeLessThan(-0.4);
    let f = a;
    for (let i = 0; i < 40; i++) f = m.update({ steer: 0, kmh: 30, engineOn: true }, 0.016).force;
    expect(f).toBe(0);
    m.hit(5, 0.05);
    expect(Math.abs(m.update({ steer: 0, kmh: 30, engineOn: true }, 0.016).force)).toBeLessThan(0.1);
  });
});
