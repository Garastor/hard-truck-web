import { describe, expect, it } from 'vitest';
import { colorList, hlsToRgb, normSlots, pickColor, plateText, rgbToHls } from '../../src/games/nfs5/fe/paint';
import { paintParam, parsePaint } from '../../src/games/nfs5/driveUrl';

describe('NFS5 — кольори фарбування (fe/paint.ts)', () => {
  it('HLS ↔ RGB: основні кольори й сірий', () => {
    expect(hlsToRgb(0, 1, 0.5)).toEqual({ r: 255, g: 0, b: 0 });
    expect(hlsToRgb(1 / 3, 1, 0.5)).toEqual({ r: 0, g: 255, b: 0 });
    expect(hlsToRgb(2 / 3, 1, 0.5)).toEqual({ r: 0, g: 0, b: 255 });
    expect(hlsToRgb(0.3, 0, 0.5)).toEqual({ r: 127, g: 127, b: 127 });
    const c = { r: 40, g: 120, b: 200 };
    const h = rgbToHls(c);
    const back = hlsToRgb(h.h, h.s, h.l);
    for (const k of ['r', 'g', 'b'] as const) expect(Math.abs(back[k] - c[k])).toBeLessThanOrEqual(1);
  });

  it('список: палітра, «custom...», власні кольори; кроки пропускають «custom...»', () => {
    const pal = [{ r: 1, g: 2, b: 3 }, { r: 4, g: 5, b: 6 }];
    const slots = normSlots([null, 0x112233, null, 0x445566]);
    const l = colorList(pal, slots, true, { index: 1 }, (i) => `колір ${i + 1}`, 'свій колір...');
    expect(l.labels).toEqual(['колір 1', 'колір 2', 'свій колір...', 'свій колір 1', 'свій колір 2']);
    expect(l.index).toBe(1);
    expect(l.skip).toBe(2);
    expect(colorList(pal, slots, true, { index: 0, rgb: 0x445566 }, String, 'c').index).toBe(4);
    expect(colorList(pal, slots, true, { index: 0, rgb: 0x999999 }, String, 'c').index).toBe(2);
    expect(colorList(pal, slots, false, { index: 5 }, String, 'c')).toMatchObject({ index: 1, labels: ['0', '1'] });
    expect(pickColor(1, 2, slots)).toEqual({ kind: 'palette', index: 1 });
    expect(pickColor(2, 2, slots)).toEqual({ kind: 'custom' });
    expect(pickColor(4, 2, slots)).toEqual({ kind: 'slot', rgb: 0x445566 });
  });

  it('фарба через адресу їзди: туди й назад', () => {
    const p = { colors: [{ r: 12, g: 18, b: 222 }, { r: 255, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }, { r: 32, g: 32, b: 32 }], package: 3, raceNumber: 7 };
    const s = paintParam(p)!;
    expect(s).toBe('0c12de.ff0000.ffffff.202020.3.7');
    expect(parsePaint(s)).toEqual(p);
    expect(parsePaint(paintParam({ ...p, raceNumber: null }))?.raceNumber).toBeNull();
    expect(parsePaint('нісенітниця')).toBeUndefined();
  });
});

describe('номерний знак', () => {
  it('кирилиця — транслітом із регістром, латиниця як є', () => {
    expect(plateText('Тарас')).toBe('Taras');
    expect(plateText('Їжак Щука')).toBe('Izhak Shchuka');
    expect(plateText('Taras')).toBe('Taras');
    expect(plateText('')).toBeNull();
    expect(plateText(null)).toBeNull();
  });
});
