/**
 * Архів VIV (`BIGF`) — музика, звуки, частина меню. Docs/nfs5/formats.md.
 *
 * Заголовок (big-endian): `BIGF`, u32 розмір файлу, u32 кількість записів, u32 розмір заголовка; далі записи —
 * u32 зсув, u32 розмір, ім'я з нулем у кінці. Компактний різновид `C0 FB` (камери трас `Track/Data/tr*.viv`):
 * u16 невідомо (0x0080), u16 кількість, записи — u24 зсув, u24 розмір, ім'я.
 */
export interface VivEntry {
  name: string;
  offset: number;
  size: number;
}

export interface Viv {
  entries: VivEntry[];
  /** Дані запису за іменем (без урахування регістру) чи null. */
  get(name: string): Uint8Array | null;
}

export function parseViv(d: Uint8Array): Viv {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (d[0] === 0xc0 && d[1] === 0xfb) return parseC0fb(d, v);
  const magic = String.fromCharCode(d[0], d[1], d[2], d[3]);
  if (magic !== 'BIGF' && magic !== 'BIG4') throw new Error(`VIV: сигнатура ${magic}`);
  const total = v.getUint32(4, false);
  // Деякі архіви на байт довші за розмір у заголовку (вирівнювання).
  if (total > d.length || d.length - total > 16) throw new Error(`VIV: розмір у заголовку ${total}, файл ${d.length}`);
  const count = v.getUint32(8, false);
  const headerSize = v.getUint32(12, false);
  const entries: VivEntry[] = [];
  let p = 16;
  for (let i = 0; i < count; i++) {
    const offset = v.getUint32(p, false);
    const size = v.getUint32(p + 4, false);
    p += 8;
    let name = '';
    while (d[p] !== 0) name += String.fromCharCode(d[p++]);
    p++;
    if (offset + size > d.length) throw new Error(`VIV: запис ${name} за межами файлу`);
    entries.push({ name, offset, size });
  }
  if (p > headerSize) throw new Error('VIV: записи довші за заголовок');
  return makeViv(d, entries);
}

function parseC0fb(d: Uint8Array, v: DataView): Viv {
  // u16 за сигнатурою (0x0080) — не розмір заголовка (записи довші); заголовок закінчується на першому записі.
  const count = v.getUint16(4, false);
  const u24 = (o: number) => (d[o] << 16) | (d[o + 1] << 8) | d[o + 2];
  const entries: VivEntry[] = [];
  let p = 6;
  for (let i = 0; i < count; i++) {
    const offset = u24(p);
    const size = u24(p + 3);
    p += 6;
    let name = '';
    while (d[p] !== 0) name += String.fromCharCode(d[p++]);
    p++;
    if (offset + size > d.length) throw new Error(`VIV: запис ${name} за межами файлу`);
    entries.push({ name, offset, size });
  }
  if (entries.some((e) => e.offset < p)) throw new Error('VIV: запис усередині заголовка');
  return makeViv(d, entries);
}

function makeViv(d: Uint8Array, entries: VivEntry[]): Viv {
  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]));
  return {
    entries,
    get(name) {
      const e = byName.get(name.toLowerCase());
      return e ? d.subarray(e.offset, e.offset + e.size) : null;
    },
  };
}
