/**
 * Кермо з педалями: навчання розкладки (майстер) і читання осей. Пристрої — імітація: окремі педалі з діапазоном
 * −1…1 (як Momo Racing у Chrome на Windows) і спільна вісь педалей з оберненим кермом.
 */
import { describe, expect, it } from 'vitest';
import { readPedal, readSteer, WheelCalibrator } from '@ht1/engine/input/wheel';

/** Подати стан на dur с кадрами по 1/60. */
function hold(c: WheelCalibrator, axes: number[], dur: number, clock: { t: number }, pressed: boolean[] = []): void {
  for (const end = clock.t + dur; clock.t < end; clock.t += 1 / 60) c.feed(axes, pressed, clock.t);
}

describe('кермо: навчання розкладки', () => {
  it('окремі педалі, відпущена педаль = 1 (а до руху Chrome віддає 0)', () => {
    const c = new WheelCalibrator(['camera']);
    const k = { t: 0 };
    // Кермо — вісь 0, газ — вісь 2, гальмо — вісь 1; педалі ще «не рухали» — 0.
    hold(c, [0, 0, 0], 0.2, k);
    hold(c, [0.98, 0, 0], 0.8, k);
    expect(c.step).toBe('left');
    hold(c, [0, 0, 0], 0.2, k);
    hold(c, [-0.97, 0, 0], 0.8, k);
    expect(c.step).toBe('gas');
    hold(c, [0, 0, 0], 0.2, k);
    hold(c, [0, 0, -1], 0.8, k);
    expect(c.phase).toBe('release');
    hold(c, [0, 0, 1], 0.6, k);
    expect(c.step).toBe('brake');
    // Гальмо ще не рухали (0): натиснули — пішло від спокою (1) до −1.
    hold(c, [0, 0, 1], 0.2, k);
    hold(c, [0, 0.6, 1], 0.05, k);
    hold(c, [0, -1, 1], 0.8, k);
    hold(c, [0, 1, 1], 0.6, k);
    expect(c.step).toEqual({ button: 'camera' });
    hold(c, [0, 1, 1], 0.1, k, [false, false, false]);
    hold(c, [0, 1, 1], 0.1, k, [false, false, true]);
    expect(c.step).toBe('done');
    const m = c.result()!;
    expect(m.steer).toEqual({ axis: 0, center: 0, right: 0.98, left: -0.97 });
    expect(m.gas).toEqual({ axis: 2, rest: 1, full: -1 });
    expect(m.brake).toEqual({ axis: 1, rest: 1, full: -1 });
    expect(m.buttons).toEqual({ camera: 2 });
    expect(readPedal(m.gas!, 1)).toBe(0);
    expect(readPedal(m.gas!, -1)).toBe(1);
    expect(readPedal(m.gas!, 0)).toBeCloseTo(0.48, 2);
  });

  it('спільна вісь педалей і обернене кермо', () => {
    const c = new WheelCalibrator([]);
    const k = { t: 0 };
    hold(c, [0, 0], 0.2, k);
    hold(c, [-1, 0], 0.8, k); // праворуч — до −1
    hold(c, [0, 0], 0.2, k);
    hold(c, [1, 0], 0.8, k);
    hold(c, [0, 0], 0.2, k);
    hold(c, [0, -1], 0.8, k); // газ — вісь 1 до −1
    hold(c, [0, 0], 0.6, k);
    expect(c.step).toBe('brake');
    // Та сама вісь у бік газу — не гальмо.
    hold(c, [0, -1], 0.8, k);
    expect(c.step).toBe('brake');
    hold(c, [0, 0], 0.2, k);
    hold(c, [0, 1], 0.8, k);
    hold(c, [0, 0], 0.6, k);
    expect(c.step).toBe('done');
    const m = c.result()!;
    expect(readSteer(m.steer, -1)).toBe(1);
    expect(readSteer(m.steer, 0.5)).toBe(-0.5);
    expect(readPedal(m.gas!, 0.6)).toBe(0);
    expect(readPedal(m.brake!, 0.6)).toBeGreaterThan(0.5);
    expect(readPedal(m.gas!, -0.6)).toBeGreaterThan(0.5);
  });

  it('без педалей: пропуск кроків, розкладка лише з кермом', () => {
    const c = new WheelCalibrator(['horn', 'camera']);
    const k = { t: 0 };
    hold(c, [0], 0.2, k);
    hold(c, [1], 0.8, k);
    hold(c, [0], 0.2, k);
    hold(c, [-1], 0.8, k);
    c.skip();
    c.skip();
    expect(c.step).toEqual({ button: 'horn' });
    c.finish();
    expect(c.step).toBe('done');
    expect(c.result()).toEqual({ steer: { axis: 0, center: 0, right: 1, left: -1 }, gas: null, brake: null, buttons: {} });
  });

  it('кнопка, що лишилась натиснутою з попереднього кроку, не призначається', () => {
    const c = new WheelCalibrator(['camera', 'horn']);
    const k = { t: 0 };
    hold(c, [0], 0.2, k);
    hold(c, [1], 0.8, k);
    hold(c, [0], 0.2, k);
    hold(c, [-1], 0.8, k);
    c.skip();
    c.skip();
    hold(c, [0], 0.1, k, [false]);
    hold(c, [0], 0.1, k, [true]);
    expect(c.step).toEqual({ button: 'horn' });
    hold(c, [0], 0.1, k, [true, false]);
    expect(c.step).toEqual({ button: 'horn' });
    hold(c, [0], 0.1, k, [false, true]);
    expect(c.result()!.buttons).toEqual({ camera: 0, horn: 1 });
  });

  it('мертві зони: кермо біля центру й ледь натиснута педаль — нуль', () => {
    expect(readSteer({ axis: 0, center: 0, left: -1, right: 1 }, 0.005)).toBe(0);
    expect(readPedal({ axis: 0, rest: 1, full: -1 }, 0.95)).toBe(0);
  });
});
