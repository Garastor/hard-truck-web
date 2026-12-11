/**
 * Вигляд машин NFS5: фарба `.clr`, зони фарби в альфі текстур кузова, вибір зображень за секціями `.tpg`. Без гри —
 * пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hsvToRgb, parseClr } from '@nfs5/formats/clr';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { parseTpg } from '@nfs5/formats/tpg';
import { NFS5_LOOK_FILES } from '@nfs5/files';
import { imageShown } from '@nfs5/render/crpScene';
import { bandColors, bandOf, paintPixels, parsePackages } from '@nfs5/render/carPaint';
import { parseIni } from '@nfs5/formats/ini';
import { NFS5_DIR } from '../gameDirs';

const DATA = join(NFS5_DIR, 'GameData');
const has = existsSync(DATA);
const read = (p: string) => new Uint8Array(readFileSync(join(DATA, p)));

describe.skipIf(!has)('NFS5: вигляд машин', () => {
  it('файли вигляду є в грі', () => {
    // `FEData/…` (кімнати меню) лежить поруч із GameData.
    for (const f of NFS5_LOOK_FILES) expect(existsSync(f.startsWith('FEData/') ? join(NFS5_DIR, f) : join(DATA, f)), f).toBe(true);
  });

  it('усі .clr: секції з чотирма кольорами, HSV і RGB у 0–255', () => {
    for (const f of NFS5_LOOK_FILES.filter((p) => p.endsWith('.clr'))) {
      const s = parseClr(read(f));
      expect(s.length, f).toBeGreaterThan(0);
      for (const sec of s) {
        expect(sec.colors.length, f).toBe(4);
        for (const c of sec.colors) for (const v of [c.r, c.g, c.b]) expect(v >= 0 && v <= 255, f).toBe(true);
      }
    }
    const c356 = parseClr(read('CarModel/356_1.clr'));
    expect(c356.length).toBe(21);
    expect(c356[0].stripePackage).toBe(2);
    expect(c356[0].colors[0]).toEqual({ h: 51, s: 13, v: 255, r: 252, g: 255, b: 242 });
    expect(c356[0].colors[1]).toMatchObject({ r: 255, g: 0, b: 0 });
    // RGB у файлах — те саме, що HSV (тон 0–255): перерахунок для postship.clr, де лише HSV.
    expect(hsvToRgb(51, 13, 255)).toEqual({ r: 252, g: 255, b: 242 });
    expect(hsvToRgb(175, 255, 191)).toEqual({ r: 22, g: 0, b: 191 });
    expect(parseClr(read('CarModel/postship.clr'))[0].colors[0]).toMatchObject({ h: 43, s: 255, v: 255 });
  });

  it('альфа текстур кузова 356 — смуги оригіналу (0x444130): 204 — 3, 230 — 1, 153 — 7, 179 — 5, 77 — 12, 166 — 6', () => {
    expect([204, 230, 153, 179, 77, 166, 50, 51].map(bandOf)).toEqual([3, 1, 7, 5, 12, 6, 15, 14]);
    expect([0, 11, 128, 139, 255].map(bandOf)).toEqual([null, null, null, null, null]);
    const crp = parseCrp(read('CarModel/356_1.crp'));
    const ext = parseFsh(crp.fsh.get(0)!);
    const levels = new Map<number, number>();
    for (const im of ext.images) for (let i = 3; i < im.rgba.length; i += 4) levels.set(im.rgba[i], (levels.get(im.rgba[i]) ?? 0) + 1);
    const total = [...levels.values()].reduce((a, b) => a + b, 0);
    const known = [0, 255, 204, 230, 153, 179, 77, 166];
    const near = [...levels].filter(([a]) => known.some((k) => Math.abs(k - a) <= 4)).reduce((s, [, n]) => s + n, 0);
    expect(near / total).toBeGreaterThan(0.99);
    expect(levels.get(204)).toBeGreaterThan(40000);
  });

  it('packages.ini: пакети смуг (3 — смуга 1 = S1, смуга 7 = S2), без пакета — салон 14/15; піксель = колір × R / 256', () => {
    const packs = parsePackages(parseIni(read('CarModel/packages.ini')));
    expect(packs.length).toBe(8);
    expect([...packs[0]]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 3, 0, 0]);
    expect([packs[2][1], packs[2][7], packs[2][3]]).toEqual([1, 2, 0]);
    expect([packs[7][1], packs[7][6], packs[7][7], packs[7][12]]).toEqual([1, 1, 1, 2]);
    const red = { r: 255, g: 0, b: 0 };
    const kit = { packages: packs, license: null, raceDecal: null };
    const colors = [{ r: 200, g: 100, b: 50 }, red, { r: 0, g: 0, b: 0 }, { r: 98, g: 99, b: 100 }];
    const bands = bandColors({ colors, package: 2, kit });
    expect([...bands.subarray(3, 6)]).toEqual([255, 0, 0]); // смуга 1 — S1
    expect([...bands.subarray(9, 12)]).toEqual([200, 100, 50]); // смуга 3 — кузов
    expect([...bands.subarray(42, 45)]).toEqual([98, 99, 100]); // смуга 14 — салон
    const px = new Uint8ClampedArray([128, 90, 90, 204, 128, 90, 90, 255, 128, 90, 90, 230]);
    paintPixels(px, bands);
    expect([...px]).toEqual([100, 50, 25, 255, 128, 90, 90, 255, 127, 0, 0, 255]);
  });

  it('.tpg 356: дах купе (top) і кабріолета (top1) — за стилем; диски — варіант слота 13; номер — лише в перегонах', () => {
    const tpg = parseTpg(read('CarModel/356_1.tpg'));
    const [coupe, cabrio] = tpg.styles;
    expect(imageShown(tpg, 0, 'top ', coupe)).toBe(true);
    expect(imageShown(tpg, 0, 'top1', coupe)).toBe(false);
    expect(imageShown(tpg, 0, 'top ', cabrio)).toBe(false);
    expect(imageShown(tpg, 0, 'top1', cabrio)).toBe(true);
    expect(imageShown(tpg, 2, 'whg ', coupe)).toBe(true);
    expect(imageShown(tpg, 2, 'whg1', coupe)).toBe(false);
    expect(imageShown(tpg, 2, 'whg1', coupe, { options: new Map([[13, 1]]) })).toBe(true);
    expect(imageShown(tpg, 2, 'whf ', coupe)).toBe(false);
    expect(imageShown(tpg, 2, 'whf ', coupe, { frontend: true })).toBe(true);
    expect(imageShown(tpg, 0, 'decr', coupe)).toBe(false);
    expect(imageShown(tpg, 0, 'decr', coupe, { race: true })).toBe(true);
    expect(imageShown(tpg, 0, 'sid ', coupe)).toBe(true);
  });
});
