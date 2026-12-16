/**
 * Прокрутка списків меню пальцем (fe/dragScroll.ts): поріг дотик/тягнення, вершина за пальцем у межах, інерція.
 */
import { describe, expect, it } from 'vitest';
import { axisCoord, DragScroll, PAN_SLOP, panFor, touchOnlyHit, withPan, type PanTarget } from '@nfs5/fe/dragScroll';
import type { Hit } from '@nfs5/fe/screen';

const list = (rows: number, vis: number) => {
  let top = 0;
  const t: PanTarget = { key: 'shop', rowH: 13, get: () => top, set: (v) => (top = v), max: () => rows - vis };
  return { t, top: () => top };
};

describe('NFS5: прокрутка списків меню пальцем', () => {
  it('рух у межах порогу — дотик (вибір рядка), список не зрушив', () => {
    const p = new DragScroll();
    const l = list(40, 10);
    expect(p.down(l.t, 100, 0)).toBe(true);
    expect(p.move(100 - PAN_SLOP, 0.05)).toBe(false);
    expect(p.up(100 - PAN_SLOP, 0.1)).toBe(false);
    expect(l.top()).toBe(0);
  });

  it('за порогом — прокрутка: вершина йде за пальцем рядок за рядком, вибору немає', () => {
    const p = new DragScroll();
    const l = list(40, 10);
    p.down(l.t, 200, 0);
    expect(p.move(200 - PAN_SLOP - 1, 0.02)).toBe(true);
    expect(p.move(200 - 13 * 5, 0.2)).toBe(true);
    expect(l.top()).toBe(5);
    // Назад вниз далі за початок — не вище першого рядка.
    p.move(400, 0.4);
    expect(l.top()).toBe(0);
    // Повільне відпускання — без інерції.
    expect(p.up(400, 1)).toBe(true);
    expect(p.gliding(1)).toBe(false);
  });

  it('межа знизу — рядків мінус видимих', () => {
    const p = new DragScroll();
    const l = list(25, 10);
    p.down(l.t, 300, 0);
    p.move(-1000, 0.1);
    expect(l.top()).toBe(15);
    p.up(-1000, 0.5);
  });

  it('швидкий змах — інерція докручує й згасає; новий натиск її зупиняє', () => {
    const p = new DragScroll();
    const l = list(200, 10);
    p.down(l.t, 300, 0);
    for (let k = 1; k <= 5; k++) p.move(300 - k * 26, k * 0.02);
    p.up(300 - 6 * 26, 0.12);
    const after = l.top();
    expect(p.gliding(0.12)).toBe(true);
    let t = 0.12;
    for (let k = 0; k < 120 && p.gliding(t); k++) p.step('shop', (t += 1 / 60));
    expect(l.top()).toBeGreaterThan(after + 10);
    expect(p.gliding(t)).toBe(false);
    // Новий змах і одразу натиск — інерцію зупинено.
    p.down(l.t, 300, 5);
    for (let k = 1; k <= 5; k++) p.move(300 - k * 26, 5 + k * 0.02);
    p.up(300 - 6 * 26, 5.12);
    expect(p.gliding(5.12)).toBe(true);
    p.down(l.t, 100, 5.13);
    expect(p.gliding(5.13)).toBe(false);
    p.up(100, 5.2);
  });

  it('інерція — лише для свого списку', () => {
    const p = new DragScroll();
    const l = list(200, 10);
    p.down(l.t, 300, 0);
    for (let k = 1; k <= 5; k++) p.move(300 - k * 26, k * 0.02);
    p.up(300 - 6 * 26, 0.12);
    const v = l.top();
    p.step('cart', 0.2);
    expect(l.top()).toBe(v);
    // Список не малюється 0,3 с (інший екран) — інерцію покинуто.
    expect(p.gliding(0.5)).toBe(false);
  });

  describe('шкала часу хроніки (горизонтально, лише дотик)', () => {
    // Роки 1948…2000: вершина — номер року, колонка 91 логічний піксель.
    const timeline = () => {
      let year = 0;
      const t: PanTarget = { key: 'chronicle', axis: 'x', touchOnly: true, rowH: 91, get: () => year, set: (v) => (year = v), max: () => 52 };
      return { t, year: () => year };
    };

    it('тап у межах порогу — вибір клітинки, шкала стоїть', () => {
      const p = new DragScroll();
      const l = timeline();
      p.down(l.t, axisCoord(l.t, 300, 100), 0);
      expect(p.move(p.coord(300 + PAN_SLOP, 140), 0.05)).toBe(false);
      expect(p.up(p.coord(300 + PAN_SLOP, 140), 0.1)).toBe(false);
      expect(l.year()).toBe(0);
    });

    it('за порогом по x — шкала за пальцем: уліво — пізніші роки, управо — назад до 1948', () => {
      const p = new DragScroll();
      const l = timeline();
      p.down(l.t, axisCoord(l.t, 400, 100), 0);
      // Вертикальний рух горизонтальну шкалу не тягне.
      expect(p.move(p.coord(400, 160), 0.05)).toBe(false);
      expect(p.move(p.coord(400 - 91 * 3, 100), 0.3)).toBe(true);
      expect(l.year()).toBe(3);
      p.move(p.coord(600, 100), 0.5);
      expect(l.year()).toBe(0);
      expect(p.up(p.coord(600, 100), 1)).toBe(true);
    });

    it('свайп — інерція далі по роках', () => {
      const p = new DragScroll();
      const l = timeline();
      p.down(l.t, 400, 0);
      p.move(p.coord(300, 100), 0.05);
      p.up(p.coord(200, 100), 0.1);
      expect(p.gliding(0.1)).toBe(true);
      for (let t = 0.12; t < 1; t += 0.02) p.step('chronicle', t);
      expect(l.year()).toBeGreaterThan(3);
    });

    it('миша — без тягнення шкали й без порожньої зони', () => {
      const l = timeline();
      const cell = withPan({ x: 0, y: 0, w: 88, h: 58, help: '', run: () => {} } as unknown as Hit, l.t);
      const bg = withPan({ x: 0, y: 0, w: 455, h: 160, help: '', run: () => {} } as unknown as Hit, l.t, true);
      expect(panFor(cell, false)).toBeUndefined();
      expect(panFor(cell, true)).toBe(l.t);
      expect(touchOnlyHit(bg)).toBe(true);
      expect(touchOnlyHit(cell)).toBe(false);
    });
  });
});
