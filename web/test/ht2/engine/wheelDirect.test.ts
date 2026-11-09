/**
 * Кермо з педалями в другій грі — 1 : 1 (вимога користувача): положення керма прямо на колеса без межі від швидкості й
 * без плавного підведення, педалі аналогові; клавіатура — як була (межа зчеплення king.exe). Пристрій — підмінений
 * navigator.getGamepads, розкладка — у підміненому localStorage (ht2.wheel.v1).
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Input as InputT } from '@ht2/engine/input/input';
import type { WheelMap } from '@ht2/engine/input/wheel';
import { Engine } from '@ht2/engine/vehicle/engine';
import { HT2_ENGINE, HT2_INPUT } from '@ht2/vehicles/controls';

const ID = 'Logitech MOMO Racing (Vendor: 046d Product: ca03)';
const pad = { id: ID, connected: true, mapping: '', axes: [0, 1, 1], buttons: [0, 0, 0].map(() => ({ pressed: false, value: 0 })) };
const MAP: WheelMap = {
  steer: { axis: 0, center: 0, left: -1, right: 1 },
  gas: { axis: 1, rest: 1, full: -1 },
  brake: { axis: 2, rest: 1, full: -1 },
  buttons: { handbrake: 0, horn: 1 },
};
const store = new Map<string, string>();
let Input: typeof InputT;

beforeAll(async () => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal('navigator', { userAgent: 'test', platform: 'test', maxTouchPoints: 0, getGamepads: () => [pad] });
  ({ Input } = await import('@ht2/engine/input/input'));
});

describe('HT2: кермо 1 : 1', () => {
  it('без розкладки — як було (клавіатура з межею зчеплення, не direct)', () => {
    store.clear();
    const inp = new Input(HT2_INPUT);
    inp.steerLimit = () => 0.3;
    inp.speedKmh = 90;
    pad.axes[0] = 1;
    const s = inp.update(1 / 60);
    expect(s.direct).toBe(false);
    expect(inp.wheelSteer).toBeNull();
  });

  it('кермо до упору на 90 км/год — колеса до упору одразу; педалі й кнопки з розкладки', () => {
    store.set('ht2.wheel.v1', JSON.stringify({ [ID]: MAP }));
    const inp = new Input(HT2_INPUT);
    // Межа зчеплення на швидкості (клавіатура) — 0,3; кермо її не бачить.
    inp.steerLimit = () => 0.3;
    inp.speedKmh = 90;
    const horn: string[] = [];
    inp.onCommand = (c) => horn.push(c);
    pad.axes = [1, 0, 1];
    pad.buttons[0].pressed = true;
    pad.buttons[1].pressed = true;
    let s = inp.update(1 / 60);
    expect(s.direct).toBe(true);
    expect(s.steer).toBe(1);
    expect(inp.wheelSteer).toBe(1);
    expect(s.throttle).toBeCloseTo(0.46 / 0.96, 3);
    expect(s.brake).toBe(0);
    expect(s.handbrake).toBe(true);
    // Сигнал — по натисканню, раз.
    s = inp.update(1 / 60);
    expect(horn).toEqual(['horn']);
    // Половина керма — половина кута, ліворуч до упору — −1, без наростання.
    pad.axes[0] = 0.5;
    expect(inp.update(1 / 60).steer).toBe(0.5);
    pad.axes[0] = -1;
    expect(inp.update(1 / 60).steer).toBe(-1);
    pad.axes[0] = 0;
    expect(inp.update(1 / 60).steer).toBe(0);
  });

  it('клавіші керма поверх керма — знов клавіатурний режим', () => {
    const inp = new Input(HT2_INPUT);
    inp.steerLimit = () => 0.3;
    inp.speedKmh = 90;
    pad.axes = [0, 1, 1];
    inp.press('right', true);
    let s = inp.update(1 / 60);
    for (let i = 0; i < 120; i++) s = inp.update(1 / 60);
    expect(s.direct).toBe(false);
    expect(s.steer).toBeCloseTo(0.3, 2);
  });

  it('аналоговий газ — без наростання клавіш', () => {
    const e = new Engine({ maxTorque: 950, tachMaxPower: 1600, rearAxle: 5.29, reverse: -4, gears: [7.44, 4.1, 2.29, 1.47, 1.0], wheelRadius: 0.533 }, HT2_ENGINE);
    e.update(1 / 60, 0.6, 0, 5, false, false, true);
    expect(e.throttle).toBeCloseTo(0.6, 6);
    const k = new Engine({ maxTorque: 950, tachMaxPower: 1600, rearAxle: 5.29, reverse: -4, gears: [7.44, 4.1, 2.29, 1.47, 1.0], wheelRadius: 0.533 }, HT2_ENGINE);
    k.update(1 / 60, 0.6, 0, 5);
    expect(k.throttle).toBeLessThan(0.1);
  });
});
