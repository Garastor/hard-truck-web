/**
 * Текстури FSH (`SHPI`) — траси, машини, приладова панель, меню. Часто стиснені RefPack. Docs/nfs5/formats.md.
 *
 * Заголовок: `SHPI`, u32 розмір, u32 кількість зображень, 4 символи каталогу (`GIMX`); далі на кожне зображення —
 * 4 символи імені й u32 зсув. Зображення: u8 тип, u24 відстань до наступного вкладення (0 — немає), u16 ширина,
 * висота, центр x, y, позиція x, y (позиція — місце шматка на сторінці текстур машини; старші 4 біти y — кількість
 * мип-рівнів), далі пікселі рядками згори (біт 0x80 типу — пікселі стиснені RefPack). Вкладення того ж формату:
 * палітра (0x2A — 32 біти, 0x29 — 565, ширина — кількість кольорів), текст (0x6F) тощо.
 */
import { unrefpack } from './refpack';

export interface FshImage {
  name: string;
  /** Код формату пікселів (0x7D — 32 біти, 0x7B — 8 біт із палітрою…). */
  type: number;
  width: number;
  height: number;
  /** Позиція шматка на сторінці текстур (машини складають сторінку з кількох зображень). */
  x: number;
  y: number;
  /**
   * Поля заголовка +8 і +10 (i16). Подряпини машин (`<car>D.fsh`/`L.fsh`): +8 — сторінка текстур з 0, +10 — поріг
   * зони (0 — накладати з альфою за пошкодженням; > 0 — непрозоро, коли пошкодження більше за поріг).
   */
  extra: [number, number];
  /** Пікселі RGBA, рядки згори вниз. */
  rgba: Uint8Array;
  /**
   * 8-бітне зображення з палітрою не 0x2A — пікселі так, як їх бачить фарбування машини (0x444130): палітра читається
   * як u32 ARGB по 4 байти незалежно від типу (24-бітна 0x24 — теж; записи за кінцем палітри — наступні байти файлу,
   * запис 255 — порожній). Лише gt3 `det2` (re/notes/nfs5/look.md Q7).
   */
  tintRgba?: Uint8Array;
  /** Текстове вкладення 0x6F (u32 довжина + текст; без нулів, `\r\n` і зайвих пробілів) — напр. назва моделі в хроніці. */
  text?: string;
}

export interface Fsh {
  directory: string;
  images: FshImage[];
  /** Перше зображення з іменем (4 символи, як у файлі) чи null. */
  get(name: string): FshImage | null;
}

/** Байтів на піксель основних форматів (0x7A — 4 біти: половина байта). */
const BPP: Record<number, number> = { 0x7d: 4, 0x7f: 3, 0x7e: 2, 0x78: 2, 0x6d: 2, 0x7b: 1, 0x7a: 0.5 };

/** Розібрати FSH (стиснений чи ні). */
export function parseFsh(raw: Uint8Array): Fsh {
  const d = unrefpack(raw);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const str = (o: number, n: number) => String.fromCharCode(...d.subarray(o, o + n));
  if (str(0, 4) !== 'SHPI') throw new Error(`FSH: сигнатура ${str(0, 4)}`);
  const count = v.getUint32(8, true);
  const directory = str(12, 4);
  const images: FshImage[] = [];
  for (let i = 0; i < count; i++) {
    const name = str(16 + i * 8, 4);
    const off = v.getUint32(20 + i * 8, true);
    images.push(readImage(d, v, name, off));
  }
  return {
    directory,
    images,
    get: (name) => images.find((im) => im.name === name) ?? null,
  };
}

function readImage(d: Uint8Array, v: DataView, name: string, off: number): FshImage {
  // Біт 0x80 типу — пікселі стиснені RefPack (меню FEData: 0xF8, 0xFB, 0xED); вкладення — у файлі, як завжди.
  const packed = (d[off] & 0x80) !== 0;
  const type = d[off] & 0x7f;
  const width = v.getUint16(off + 4, true);
  const height = v.getUint16(off + 6, true);
  const x = v.getUint16(off + 12, true) & 0x3ff;
  const y = v.getUint16(off + 14, true) & 0x3ff;
  const extra: [number, number] = [v.getInt16(off + 8, true), v.getInt16(off + 10, true)];
  const bpp = BPP[type];
  if (!bpp) throw new Error(`FSH: невідомий формат 0x${type.toString(16)} (${name})`);
  const n = width * height;
  let px = off + 16;
  let pd = d;
  let pv = v;
  if (packed) {
    pd = unrefpack(d.subarray(px));
    pv = new DataView(pd.buffer, pd.byteOffset, pd.byteLength);
    px = 0;
  }
  if (px + Math.ceil(n * bpp) > pd.length) throw new Error(`FSH: зображення ${name} за межами файлу`);
  // Вкладення (палітра тощо): ланцюжок від заголовка зображення.
  const attachments: number[] = [];
  for (let o = off, next = d[o + 1] | (d[o + 2] << 8) | (d[o + 3] << 16); next; ) {
    o += next;
    attachments.push(o);
    next = d[o + 1] | (d[o + 2] << 8) | (d[o + 3] << 16);
  }
  const rgba = new Uint8Array(n * 4);
  let tintRgba: Uint8Array | undefined;
  switch (type) {
    case 0x7d:
      for (let i = 0; i < n; i++) {
        rgba[i * 4] = pd[px + i * 4 + 2];
        rgba[i * 4 + 1] = pd[px + i * 4 + 1];
        rgba[i * 4 + 2] = pd[px + i * 4];
        rgba[i * 4 + 3] = pd[px + i * 4 + 3];
      }
      break;
    case 0x7f:
      for (let i = 0; i < n; i++) {
        rgba[i * 4] = pd[px + i * 3 + 2];
        rgba[i * 4 + 1] = pd[px + i * 3 + 1];
        rgba[i * 4 + 2] = pd[px + i * 3];
        rgba[i * 4 + 3] = 255;
      }
      break;
    case 0x7e: // 1555
      for (let i = 0; i < n; i++) {
        const c = pv.getUint16(px + i * 2, true);
        rgba[i * 4] = x5(c >> 10);
        rgba[i * 4 + 1] = x5(c >> 5);
        rgba[i * 4 + 2] = x5(c);
        rgba[i * 4 + 3] = c & 0x8000 ? 255 : 0;
      }
      break;
    case 0x78: // 565
      for (let i = 0; i < n; i++) {
        const c = pv.getUint16(px + i * 2, true);
        rgba[i * 4] = x5(c >> 11);
        rgba[i * 4 + 1] = ((c >> 5) & 63) * 255 / 63;
        rgba[i * 4 + 2] = x5(c);
        rgba[i * 4 + 3] = 255;
      }
      break;
    case 0x6d: // 4444
      for (let i = 0; i < n; i++) {
        const c = pv.getUint16(px + i * 2, true);
        rgba[i * 4] = ((c >> 8) & 15) * 17;
        rgba[i * 4 + 1] = ((c >> 4) & 15) * 17;
        rgba[i * 4 + 2] = (c & 15) * 17;
        rgba[i * 4 + 3] = (c >> 12) * 17;
      }
      break;
    case 0x7a: // 4 біти — лише прозорість (атласи шрифтів .ffn), колір білий; старша половина байта — лівий піксель
      for (let i = 0; i < n; i++) {
        const b = pd[px + (i >> 1)];
        rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = 255;
        rgba[i * 4 + 3] = ((i & 1 ? b : b >> 4) & 15) * 17;
      }
      break;
    case 0x7b: {
      const pal = readPalette(d, v, attachments, name);
      for (let i = 0; i < n; i++) rgba.set(pal.subarray(pd[px + i] * 4, pd[px + i] * 4 + 4), i * 4);
      const at = attachments.find((o) => d[o] === 0x24 || d[o] === 0x2d || d[o] === 0x29);
      if (at !== undefined && !attachments.some((o) => d[o] === 0x2a)) {
        const tp = new Uint8Array(256 * 4);
        for (let e = 0; e < 255; e++) {
          const o = at + 16 + e * 4;
          if (o + 4 > d.length) break;
          tp[e * 4] = d[o + 2];
          tp[e * 4 + 1] = d[o + 1];
          tp[e * 4 + 2] = d[o];
          tp[e * 4 + 3] = d[o + 3];
        }
        const tint = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) tint.set(tp.subarray(pd[px + i] * 4, pd[px + i] * 4 + 4), i * 4);
        tintRgba = tint;
      }
      break;
    }
  }
  const textAt = attachments.find((o) => d[o] === 0x6f && o + 8 <= d.length);
  const text = textAt === undefined ? undefined
    : String.fromCharCode(...d.subarray(textAt + 8, Math.min(d.length, textAt + 8 + v.getUint32(textAt + 4, true))))
      .replace(/\0.*$/s, '').replace(/\s+/g, ' ').trim();
  return { name, type, width, height, x, y, extra, rgba, ...(tintRgba ? { tintRgba } : {}), ...(text ? { text } : {}) };
}

const x5 = (c: number) => ((c & 31) * 255) / 31;

/** Палітра 8-бітного зображення (256 кольорів RGBA) з вкладень. */
function readPalette(d: Uint8Array, v: DataView, attachments: number[], name: string): Uint8Array {
  const pal = new Uint8Array(256 * 4);
  const at = attachments.find((o) => d[o] === 0x2a || d[o] === 0x24 || d[o] === 0x2d || d[o] === 0x29);
  if (at === undefined) throw new Error(`FSH: у ${name} немає палітри`);
  const colors = Math.min(256, v.getUint16(at + 4, true));
  const p = at + 16;
  for (let i = 0; i < colors; i++) {
    if (d[at] === 0x2a) {
      pal[i * 4] = d[p + i * 4 + 2];
      pal[i * 4 + 1] = d[p + i * 4 + 1];
      pal[i * 4 + 2] = d[p + i * 4];
      pal[i * 4 + 3] = d[p + i * 4 + 3];
    } else if (d[at] === 0x24) {
      pal[i * 4] = d[p + i * 3 + 2];
      pal[i * 4 + 1] = d[p + i * 3 + 1];
      pal[i * 4 + 2] = d[p + i * 3];
      pal[i * 4 + 3] = 255;
    } else if (d[at] === 0x29) {
      // 565 (меню FEData)
      const c = v.getUint16(p + i * 2, true);
      pal[i * 4] = x5(c >> 11);
      pal[i * 4 + 1] = (((c >> 5) & 63) * 255) / 63;
      pal[i * 4 + 2] = x5(c);
      pal[i * 4 + 3] = 255;
    } else {
      const c = v.getUint16(p + i * 2, true);
      pal[i * 4] = x5(c >> 10);
      pal[i * 4 + 1] = x5(c >> 5);
      pal[i * 4 + 2] = x5(c);
      pal[i * 4 + 3] = c & 0x8000 ? 255 : 0;
    }
  }
  return pal;
}
