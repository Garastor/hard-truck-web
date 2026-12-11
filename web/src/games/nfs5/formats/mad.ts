/**
 * Відеоролики EA MAD (`FEData/Movies/*.mad`, NFS5). Власна реалізація за описом формату (re/notes/nfs5/look.md §6к).
 *
 * Контейнер — блоки `tag(4) u32 LE довжина (з заголовком)`: відео `MADk` (ключовий кадр), `MADm` (кадр з рухом,
 * опорний для наступного), `MADe` (кадр з рухом, не опорний — ГІПОТЕЗА); звук — `SCHl`/`SCCl`/`SCDl`/`SCEl` (EA-XA R1,
 * formats/asf.ts). Заголовок кадру (16 Б після тегу й довжини): +6 u16 тривалість кадру, мс; +8 u16 ширина; +10 u16
 * висота; +13 u8 крок квантування. Далі бітовий потік: 16-бітні слова LE, біти — від старшого.
 *
 * Кадр — YUV 4:2:0, макроблоки 16×16 рядками: 4 блоки яскравості 8×8 і по одному Cb, Cr. Блок — або внутрішній
 * (DC: 8 біт зі знаком + 128; AC — коди довжини серії/рівня таблиці B.14 MPEG-1 у зигзагу, вихід — `10`, втеча
 * `000001` + 6 біт серії + 10 біт рівня зі знаком; деквантування — матриця MPEG-1 × крок), або копія блоку
 * попереднього кадру зі зсувом руху й додатком яскравості.
 */

export interface MadFrame {
  /** Номер блоку у файлі та тип. */
  kind: 'MADk' | 'MADm' | 'MADe';
  offset: number;
  length: number;
}

export interface MadAudioChunk {
  offset: number;
  length: number;
}

export interface MadFile {
  width: number;
  height: number;
  /** Тривалість кадру, с. */
  frameTime: number;
  frames: MadFrame[];
  /** Блоки звуку (SCHl…SCEl) — у порядку файлу; `madAudio` збирає з них потік ASF. */
  audio: MadAudioChunk[];
}

const tagAt = (d: Uint8Array, o: number) => String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]);

export function parseMad(d: Uint8Array): MadFile {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const frames: MadFrame[] = [];
  const audio: MadAudioChunk[] = [];
  let width = 0;
  let height = 0;
  let frameTime = 1 / 15;
  for (let o = 0; o + 8 <= d.length; ) {
    const t = tagAt(d, o);
    const len = v.getUint32(o + 4, true);
    if (len < 8 || o + len > d.length) break;
    if (t === 'MADk' || t === 'MADm' || t === 'MADe') {
      if (!width) {
        frameTime = v.getUint16(o + 8 + 6, true) / 1000 || frameTime;
        width = v.getUint16(o + 8 + 8, true);
        height = v.getUint16(o + 8 + 10, true);
      }
      frames.push({ kind: t, offset: o, length: len });
    } else if (t === 'SCHl' || t === 'SCCl' || t === 'SCDl' || t === 'SCEl') audio.push({ offset: o, length: len });
    o += len;
  }
  if (!width) throw new Error('MAD: немає кадрів відео');
  return { width, height, frameTime, frames, audio };
}

/** Потік ASF зі звукових блоків ролика (для decodeAsf) чи null, якщо звуку немає. */
export function madAudio(d: Uint8Array, mad: MadFile): Uint8Array | null {
  if (!mad.audio.length || tagAt(d, mad.audio[0].offset) !== 'SCHl') return null;
  const out = new Uint8Array(mad.audio.reduce((s, c) => s + c.length, 0));
  let w = 0;
  for (const c of mad.audio) {
    out.set(d.subarray(c.offset, c.offset + c.length), w);
    w += c.length;
  }
  return out;
}

// --- Бітовий потік: слова LE, біти від старшого. ---
class Bits {
  private pos = 0;
  constructor(private readonly d: Uint8Array, private readonly start: number, private readonly end: number) {}
  private bit(i: number): number {
    const byte = this.start + ((i >> 4) << 1) + (((i >> 3) & 1) ^ 1);
    return byte < this.end ? (this.d[byte] >> (7 - (i & 7))) & 1 : 0;
  }
  get(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 1) | this.bit(this.pos++);
    return v;
  }
  peek(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 1) | this.bit(this.pos + k);
    return v;
  }
  skip(n: number): void {
    this.pos += n;
  }
  signed(n: number): number {
    const v = this.get(n);
    return v >= 1 << (n - 1) ? v - (1 << n) : v;
  }
  get overrun(): boolean {
    return this.start + (this.pos >> 3) > this.end + 4;
  }
}

/**
 * Таблиця B.14 MPEG-1 (коефіцієнти ДКП): код (без біта знака) → серія, рівень. Вихід `10`, втеча `000001`.
 * Перший рядок — довжина серії 0, рівні по порядку тощо; записано як [код, серія, рівень].
 */
const DCT_CODES: [string, number, number][] = [
  ['11', 0, 1], ['011', 1, 1], ['0100', 0, 2], ['0101', 2, 1], ['00101', 0, 3], ['00111', 3, 1], ['00110', 4, 1],
  ['000110', 1, 2], ['000111', 5, 1], ['000101', 6, 1], ['000100', 7, 1], ['0000110', 0, 4], ['0000100', 2, 2],
  ['0000111', 8, 1], ['0000101', 9, 1], ['00100110', 0, 5], ['00100001', 0, 6], ['00100101', 1, 3],
  ['00100100', 3, 2], ['00100111', 10, 1], ['00100011', 11, 1], ['00100010', 12, 1], ['00100000', 13, 1],
  ['0000001010', 0, 7], ['0000001100', 1, 4], ['0000001011', 2, 3], ['0000001111', 4, 2], ['0000001001', 5, 2],
  ['0000001110', 14, 1], ['0000001101', 15, 1], ['0000001000', 16, 1], ['000000011101', 0, 8],
  ['000000011000', 0, 9], ['000000010011', 0, 10], ['000000010000', 0, 11], ['000000011011', 1, 5],
  ['000000010100', 2, 4], ['000000011100', 3, 3], ['000000010010', 4, 3], ['000000011110', 6, 2],
  ['000000010101', 7, 2], ['000000010001', 8, 2], ['000000011111', 17, 1], ['000000011010', 18, 1],
  ['000000011001', 19, 1], ['000000010111', 20, 1], ['000000010110', 21, 1], ['0000000011010', 0, 12],
  ['0000000011001', 0, 13], ['0000000011000', 0, 14], ['0000000010111', 0, 15], ['0000000010110', 1, 6],
  ['0000000010101', 1, 7], ['0000000010100', 2, 5], ['0000000010011', 3, 4], ['0000000010010', 5, 3],
  ['0000000010001', 9, 2], ['0000000010000', 10, 2], ['0000000011111', 22, 1], ['0000000011110', 23, 1],
  ['0000000011101', 24, 1], ['0000000011100', 25, 1], ['0000000011011', 26, 1], ['00000000011111', 0, 16],
  ['00000000011110', 0, 17], ['00000000011101', 0, 18], ['00000000011100', 0, 19], ['00000000011011', 0, 20],
  ['00000000011010', 0, 21], ['00000000011001', 0, 22], ['00000000011000', 0, 23], ['00000000010111', 0, 24],
  ['00000000010110', 0, 25], ['00000000010101', 0, 26], ['00000000010100', 0, 27], ['00000000010011', 0, 28],
  ['00000000010010', 0, 29], ['00000000010001', 0, 30], ['00000000010000', 0, 31], ['000000000011000', 0, 32],
  ['000000000010111', 0, 33], ['000000000010110', 0, 34], ['000000000010101', 0, 35], ['000000000010100', 0, 36],
  ['000000000010011', 0, 37], ['000000000010010', 0, 38], ['000000000010001', 0, 39], ['000000000010000', 0, 40],
  ['000000000011111', 1, 8], ['000000000011110', 1, 9], ['000000000011101', 1, 10], ['000000000011100', 1, 11],
  ['000000000011011', 1, 12], ['000000000011010', 1, 13], ['000000000011001', 1, 14],
  ['0000000000010011', 1, 15], ['0000000000010010', 1, 16], ['0000000000010001', 1, 17],
  ['0000000000010000', 1, 18], ['0000000000010100', 6, 3], ['0000000000011010', 11, 2],
  ['0000000000011001', 12, 2], ['0000000000011000', 13, 2], ['0000000000010111', 14, 2],
  ['0000000000010110', 15, 2], ['0000000000010101', 16, 2], ['0000000000011111', 27, 1],
  ['0000000000011110', 28, 1], ['0000000000011101', 29, 1], ['0000000000011100', 30, 1],
  ['0000000000011011', 31, 1],
];
export const MAD_DCT_CODES = DCT_CODES;

/** Таблиця пошуку на 16 біт: (довжина << 16) | (серія << 8) | рівень; рівень 0 — втеча, 255 — кінець блоку. */
const LOOKUP = (() => {
  const t = new Uint32Array(1 << 16);
  const put = (code: string, value: number) => {
    const n = code.length;
    const base = parseInt(code, 2) << (16 - n);
    for (let i = 0; i < 1 << (16 - n); i++) t[base + i] = (n << 16) | value;
  };
  for (const [c, run, level] of DCT_CODES) put(c, (run << 8) | level);
  put('10', 255);
  put('000001', 0);
  return t;
})();

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
  28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
  54, 47, 55, 62, 63,
];

/** Типова матриця квантування внутрішніх блоків MPEG-1 (рядками). */
const INTRA = [
  8, 16, 19, 22, 26, 27, 29, 34, 16, 16, 22, 24, 27, 29, 34, 37, 19, 22, 26, 27, 29, 34, 34, 38, 22, 22, 26, 27, 29,
  34, 37, 40, 22, 26, 27, 29, 32, 35, 40, 48, 26, 27, 29, 32, 35, 40, 48, 58, 26, 27, 29, 34, 38, 46, 56, 69, 27, 29,
  35, 38, 46, 56, 69, 83,
];

/** Базис ОДКП 8: B[n·8 + u] = C(u)/2 · cos((2n + 1)uπ/16). */
const BASIS = (() => {
  const b = new Float32Array(64);
  for (let n = 0; n < 8; n++)
    for (let u = 0; u < 8; u++) b[n * 8 + u] = (u ? 0.5 : Math.SQRT1_2 / 2) * Math.cos(((2 * n + 1) * u * Math.PI) / 16);
  return b;
})();

/** Кадр YUV 4:2:0 (ширина й висота кратні 16). */
export interface YuvFrame {
  width: number;
  height: number;
  y: Uint8Array;
  u: Uint8Array;
  v: Uint8Array;
}

function newFrame(w: number, h: number): YuvFrame {
  return { width: w, height: h, y: new Uint8Array(w * h), u: new Uint8Array((w * h) >> 2), v: new Uint8Array((w * h) >> 2) };
}

/**
 * Декодер ролика: `next()` — наступний кадр (YUV) чи null наприкінці. Кадри з рухом посилаються на попередній
 * опорний кадр.
 */
export class MadDecoder {
  private index = 0;
  private ref: YuvFrame | null = null;
  private cur: YuvFrame;
  private readonly coef = new Float32Array(64);
  private readonly tmp = new Float32Array(64);
  private readonly quant = new Float32Array(64);
  private q = -1;
  /** Налагодження: кадр, що декодується, і останній блок. */
  work: YuvFrame | null = null;
  at: number[] = [];

  constructor(private readonly data: Uint8Array, readonly mad: MadFile) {
    this.cur = newFrame(align(mad.width), align(mad.height));
  }

  get frame(): number {
    return this.index;
  }

  rewind(): void {
    this.index = 0;
    this.ref = null;
  }

  next(): YuvFrame | null {
    const f = this.mad.frames[this.index];
    if (!f) return null;
    this.index++;
    const d = this.data;
    const h = f.offset + 8;
    const q = d[h + 13];
    if (q !== this.q) {
      this.q = q;
      // Деквантування: F = рівень·W·q/8 (як MPEG-1 intra), DC окремо.
      for (let i = 0; i < 64; i++) this.quant[i] = (INTRA[i] * q) / 8;
    }
    const inter = f.kind !== 'MADk';
    // Кадр з рухом пишемо в новий буфер: опорний лишається незмінним, поки кадр не готовий.
    const out = this.ref && this.ref === this.cur ? newFrame(this.cur.width, this.cur.height) : this.cur;
    const bits = new Bits(d, h + 16, f.offset + f.length);
    this.work = out;
    const mbw = out.width >> 4;
    const mbh = out.height >> 4;
    for (let my = 0; my < mbh; my++)
      for (let mx = 0; mx < mbw; mx++) {
        let map = 0;
        let mvx = 0;
        let mvy = 0;
        if (inter) {
          const k = bits.get(1) ? 0 : 2 - bits.get(1);
          if (k < 2) {
            map = k ? bits.get(6) : 63;
            mvx = motion(bits);
            mvy = motion(bits);
          }
        }
        for (let j = 0; j < 6; j++) {
          this.at = [mx, my, j, map, mvx, mvy];
          if (map & (1 << j)) {
            const add = 2 * motion(bits);
            if (this.ref) this.copy(out, this.ref, mx, my, j, mvx, mvy, add);
          } else {
            this.intra(bits);
            this.put(out, mx, my, j);
          }
        }
        if (bits.overrun) throw new Error(`MAD: кадр ${this.index - 1} — потік скінчився на макроблоці ${mx},${my}`);
      }
    if (f.kind !== 'MADe') this.ref = out;
    this.cur = out;
    return out;
  }

  private intra(b: Bits): void {
    const c = this.coef;
    c.fill(0);
    c[0] = (128 + b.signed(8)) * 8;
    if (madDebug.log) madDebug.log.push(`| DC${c[0] / 8 - 128}`);
    let i = 0;
    for (;;) {
      const e = madDebug.first && i === 0 && b.peek(1) ? (1 << 16) | 1 : LOOKUP[b.peek(16)];
      const len = e >>> 16;
      if (!len) throw new Error('MAD: невідомий код коефіцієнта');
      b.skip(len);
      const level = e & 255;
      let run: number;
      let value: number;
      if (level === 255) break;
      if (level === 0) {
        if (madDebug.log) madDebug.log.push(`esc[${b.peek(16).toString(2).padStart(16, '0')} ${b.peek(32).toString(2).padStart(32, '0').slice(16)}]`);
        run = b.get(6);
        value = escapeLevel(b);
      } else {
        run = (e >> 8) & 255;
        value = b.get(1) ? -level : level;
      }
      i += run + 1;
      if (madDebug.log) madDebug.log.push(`${run}/${value}${level === 0 ? 'e' : ''}`);
      if (i > 63) throw new Error('MAD: вихід за межі блоку');
      const j = ZIGZAG[i];
      const mag = Math.trunc(Math.abs(value) * this.quant[j]);
      const odd = mag === 0 ? 0 : (mag - 1) | 1;
      c[j] = value < 0 ? -odd : odd;
    }
  }

  /** ОДКП блоку coef → пікселі (з обмеженням 0…255). */
  private put(f: YuvFrame, mx: number, my: number, j: number): void {
    const c = this.coef;
    const t = this.tmp;
    const B = BASIS;
    // Рядки: t[v·8 + x] = Σ_u B[x·8 + u]·c[v·8 + u]
    for (let v = 0; v < 8; v++)
      for (let x = 0; x < 8; x++) {
        let s = 0;
        for (let u = 0; u < 8; u++) s += B[x * 8 + u] * c[v * 8 + u];
        t[v * 8 + x] = s;
      }
    let plane: Uint8Array;
    let stride: number;
    let x0: number;
    let y0: number;
    if (j < 4) {
      plane = f.y;
      stride = f.width;
      x0 = mx * 16 + (j & 1) * 8;
      y0 = my * 16 + (j & 2) * 4;
    } else {
      plane = j === 4 ? f.u : f.v;
      stride = f.width >> 1;
      x0 = mx * 8;
      y0 = my * 8;
    }
    for (let y = 0; y < 8; y++) {
      const row = (y0 + y) * stride + x0;
      for (let x = 0; x < 8; x++) {
        let s = 0;
        for (let v = 0; v < 8; v++) s += B[y * 8 + v] * t[v * 8 + x];
        const p = Math.round(s);
        plane[row + x] = p < 0 ? 0 : p > 255 ? 255 : p;
      }
    }
  }

  private copy(f: YuvFrame, r: YuvFrame, mx: number, my: number, j: number, mvx: number, mvy: number, add: number): void {
    let dst: Uint8Array;
    let src: Uint8Array;
    let stride: number;
    let x0: number;
    let y0: number;
    let dx: number;
    let dy: number;
    let hgt: number;
    if (j < 4) {
      dst = f.y;
      src = r.y;
      stride = f.width;
      hgt = f.height;
      x0 = mx * 16 + (j & 1) * 8;
      y0 = my * 16 + (j & 2) * 4;
      dx = mvx;
      dy = mvy;
    } else {
      dst = j === 4 ? f.u : f.v;
      src = j === 4 ? r.u : r.v;
      stride = f.width >> 1;
      hgt = f.height >> 1;
      x0 = mx * 8;
      y0 = my * 8;
      dx = Math.trunc(mvx / 2);
      dy = Math.trunc(mvy / 2);
    }
    for (let y = 0; y < 8; y++) {
      const sy = Math.min(hgt - 1, Math.max(0, y0 + y + dy));
      for (let x = 0; x < 8; x++) {
        const sx = Math.min(stride - 1, Math.max(0, x0 + x + dx));
        const p = src[sy * stride + sx] + add;
        dst[(y0 + y) * stride + x0 + x] = p < 0 ? 0 : p > 255 ? 255 : p;
      }
    }
  }
}

/** Зсув руху: 0 — `0`; інакше `1` + знак-біт (1 — від'ємний: −17 + …) + 4 біти. */
function motion(b: Bits): number {
  if (!b.get(1)) return 0;
  const neg = b.get(1);
  return (neg ? -17 : 0) + b.get(4) + 1;
}

const align = (n: number) => (n + 15) & ~15;

/** YUV → RGBA (BT.601, повний діапазон — ГІПОТЕЗА) у буфер w×h (обрізаючи вирівнювання). */
export function yuvToRgba(f: YuvFrame, w: number, h: number, out: Uint8ClampedArray): void {
  const cw = f.width >> 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const Y = f.y[y * f.width + x];
      const ci = (y >> 1) * cw + (x >> 1);
      const U = f.u[ci] - 128;
      const V = f.v[ci] - 128;
      const o = (y * w + x) * 4;
      out[o] = Y + 1.402 * V;
      out[o + 1] = Y - 0.344136 * U - 0.714136 * V;
      out[o + 2] = Y + 1.772 * U;
      out[o + 3] = 255;
    }
}


/** Рівень після втечі (налагодження варіантів). */
export const madDebug: { escape: number; log: string[] | null; first: boolean } = { escape: 10, log: null, first: false };
function escapeLevel(b: Bits): number {
  const e = madDebug.escape;
  if (e > 0) return b.signed(e);
  // MPEG-1: 8 біт; −128 → ще 8 (від'ємні), 0 → ще 8 (додатні).
  const v = b.signed(8);
  if (v === -128) return b.get(8) - 256;
  if (v === 0) return b.get(8);
  return v;
}
