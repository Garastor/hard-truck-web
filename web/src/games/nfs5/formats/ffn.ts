/**
 * Растрові шрифти меню NFS5 (`FEData/Art/*.ffn`, сигнатура `FNTF`). Docs/nfs5/formats.md.
 *
 * Заголовок (0x20 Б): `FNTF`, u32 розмір файлу, u16 версія (100/101), u16 кількість символів, u16 (0/1/9 — невідомо),
 * u16 0, u16 + u16 (у версії 100 — 0x12: висота рядка; у 101 — інакше, *гіпотеза*), u32 зсув таблиці символів (0x20),
 * u32 0, u32 зсув атласу. Символ — 11 Б: u16 код (байт кодування cp1251: у встановленій «російській версії» коди
 * 0xC0–0xFF — кирилиця), u8 ширина, u8 висота, u16 x, u16 y у атласі, u8 крок, i8 зсув x, i8 зсув y (від верху
 * рядка). Атлас — зображення FSH без каталогу: тип 0x7A (4 біти прозорості, старша половина байта — лівий піксель),
 * ширина 240.
 */

export interface FfnGlyph {
  code: number;
  w: number;
  h: number;
  x: number;
  y: number;
  advance: number;
  dx: number;
  dy: number;
}

export interface Ffn {
  version: number;
  glyphs: Map<number, FfnGlyph>;
  /** Атлас: ширина, висота, прозорість 0–255 на піксель. */
  width: number;
  height: number;
  alpha: Uint8Array;
  /** Висота рядка — найнижчий край символів (dy + h) серед літер. */
  lineHeight: number;
}

export function parseFfn(d: Uint8Array): Ffn {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const sig = String.fromCharCode(...d.subarray(0, 4));
  if (sig !== 'FNTF') throw new Error(`FFN: сигнатура ${sig}`);
  const version = v.getUint16(8, true);
  const count = v.getUint16(10, true);
  const table = v.getUint32(0x14, true);
  const atlas = v.getUint32(0x1c, true);
  const glyphs = new Map<number, FfnGlyph>();
  let lineHeight = 0;
  for (let i = 0; i < count; i++) {
    const o = table + i * 11;
    const g: FfnGlyph = {
      code: v.getUint16(o, true),
      w: d[o + 2],
      h: d[o + 3],
      x: v.getUint16(o + 4, true),
      y: v.getUint16(o + 6, true),
      advance: d[o + 8],
      dx: v.getInt8(o + 9),
      dy: v.getInt8(o + 10),
    };
    glyphs.set(g.code, g);
    if (g.code > 32 && g.code < 128) lineHeight = Math.max(lineHeight, g.dy + g.h);
  }
  if ((d[atlas] & 0x7f) !== 0x7a) throw new Error(`FFN: атлас типу 0x${d[atlas].toString(16)}`);
  const width = v.getUint16(atlas + 4, true);
  const height = v.getUint16(atlas + 6, true);
  const px = atlas + 16;
  if (px + (width * height) / 2 > d.length) throw new Error('FFN: атлас за межами файлу');
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const b = d[px + (i >> 1)];
    alpha[i] = ((i & 1 ? b : b >> 4) & 15) * 17;
  }
  for (const g of glyphs.values())
    if (g.x + g.w > width || g.y + g.h > height) throw new Error(`FFN: символ ${g.code} за межами атласу`);
  return { version, glyphs, width, height, alpha, lineHeight };
}
