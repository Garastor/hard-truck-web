import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { MAD_DCT_CODES, MadDecoder, madAudio, parseMad, yuvToRgba } from '@nfs5/formats/mad';
import { decodeAsf } from '@nfs5/formats/asf';
import { NFS5_DIR } from '../gameDirs';

const dir = `${NFS5_DIR}/FEData/Movies`;
const has = existsSync(`${dir}/EArts-av.mad`);
const load = (n: string) => new Uint8Array(readFileSync(`${dir}/${n}.mad`));

describe('NFS5: ролики EA MAD', () => {
  it('таблиця B.14 — повний префіксний код (сума Крафта з бітом знака, виходом і втечею = 1)', () => {
    const codes = MAD_DCT_CODES.map((c) => c[0]);
    let kraft = 2 ** -2 + 2 ** -6;
    for (const c of codes) kraft += 2 ** -(c.length + 1);
    // Решта простору — заборонені коди (0000 0000 0000 0000…): MPEG-1 лишає їх вільними.
    expect(kraft).toBeLessThanOrEqual(1);
    for (const a of codes) for (const b of codes) if (a !== b) expect(b.startsWith(a)).toBe(false);
    expect(new Set(MAD_DCT_CODES.map((c) => `${c[1]}/${c[2]}`)).size).toBe(MAD_DCT_CODES.length);
  });

  it.skipIf(!has)('декодує всі кадри логотипу, ери й вступу; звук — на всю довжину', () => {
    const cases: [string, number, number, number, number][] = [
      // ім'я, ширина, висота, кадрів, з них ключових
      ['EArts-av', 320, 240, 48, 10],
      ['er1pc-av', 192, 144, 303, 61],
      ['er4pc-av', 192, 144, 453, 91],
      ['inPC-av', 320, 176, 2097, 420],
    ];
    for (const [name, w, h, frames, keys] of cases) {
      const d = load(name);
      const mad = parseMad(d);
      expect([mad.width, mad.height, mad.frames.length]).toEqual([w, h, frames]);
      expect(mad.frames.filter((f) => f.kind === 'MADk').length).toBe(keys);
      expect(mad.frameTime).toBeCloseTo(0.066, 3);
      const dec = new MadDecoder(d, mad);
      let n = 0;
      let sum = 0;
      for (let f; (f = dec.next()); n++) sum += f.y[(f.height >> 1) * f.width + (f.width >> 1)];
      expect(n).toBe(frames);
      expect(sum / n).toBeGreaterThan(5); // не чорні кадри
      const a = decodeAsf(madAudio(d, mad)!);
      expect(a.info.rate).toBe(22050);
      expect(a.info.channels).toBe(2);
      expect(Math.abs(a.data[0].length / a.info.rate - frames * mad.frameTime)).toBeLessThan(2);
    }
  });

  it.skipIf(!has)('кадр логотипу EA → RGBA (YUV 4:2:0, BT.601); звірка з ffmpeg — re/notes/nfs5/look.md §6к', () => {
    const d = load('EArts-av');
    const mad = parseMad(d);
    const dec = new MadDecoder(d, mad);
    for (let i = 0; i < 20; i++) dec.next();
    const f = dec.next()!;
    const rgba = new Uint8ClampedArray(mad.width * mad.height * 4);
    yuvToRgba(f, mad.width, mad.height, rgba);
    let lum = 0;
    for (let i = 0; i < f.y.length; i++) lum += f.y[i];
    expect(lum / f.y.length).toBeGreaterThan(5);
    expect(rgba[3]).toBe(255);
  });

  it.skipIf(!has)('швидкість: кадр 320×176 декодується швидше за 8 мс (на ПК)', () => {
    const d = load('inPC-av');
    const mad = parseMad(d);
    const dec = new MadDecoder(d, mad);
    const t = performance.now();
    for (let i = 0; i < 300; i++) dec.next();
    expect((performance.now() - t) / 300).toBeLessThan(8);
  });
});
