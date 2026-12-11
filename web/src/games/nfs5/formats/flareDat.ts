/**
 * `Render/flare.dat` — описи відблисків ліхтарів траси (re/notes/nfs5/look.md §6р; завантаження 0x4522b0, типові
 * значення 0x4524a0). Без заголовка: записи по 0x8C байт (35 × u32), відсортовані за ідентифікатором.
 * - [0] ідентифікатор — 4 символи як u32 LE (байти розвернуті: у файлі `yrts` → `stry`); так само на нього
 *   посилається частина `ef` типу 2 траси (+0x24).
 * - [1], [2] — текстури шарів 0 і 1 з `Render/common.fsh` (так само розвернуті; `null` — шару немає).
 * - [7], [8] — колір шарів, ARGB (альфа — сила шару); [13], [14] — розмір шарів (f32; сторона квада = розмір·0,1).
 * - [0x13] прапорці (у всіх записах 4 — квад обертається), [0x14] фаза, [0x15]/[0x16] — тіків горить / не горить
 *   (обидва 0 — горить завжди). Решта слів — нулі, гра їх не читає.
 */
export interface FlareLayer {
  /** Назва картинки в `common.fsh` (`GLAR`, `SPIK`, `BLUR`…). */
  texture: string;
  /** ARGB. */
  color: number;
  /** Розмір (сторона квада = size·0,1 одиниць траси). */
  size: number;
}

export interface FlareDef {
  id: string;
  /** Шари 0 і 1 (null — шару немає). */
  layers: [FlareLayer | null, FlareLayer | null];
  flags: number;
  phase: number;
  on: number;
  off: number;
}

export const FLARE_RECORD = 0x8c;

/** Чотири символи u32 у порядку, в якому їх пише гра (байти u32 LE задом наперед). */
function tag(v: DataView, o: number): string {
  let s = '';
  for (let i = 3; i >= 0; i--) s += String.fromCharCode(v.getUint8(o + i));
  return s;
}

export function parseFlareDat(data: Uint8Array): FlareDef[] {
  if (data.byteLength % FLARE_RECORD) throw new Error(`flare.dat: ${data.byteLength} не кратне 0x8C`);
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: FlareDef[] = [];
  for (let o = 0; o < data.byteLength; o += FLARE_RECORD) {
    const w = (k: number) => o + k * 4;
    const layer = (k: 0 | 1): FlareLayer | null => {
      const t = tag(v, w(1 + k));
      if (t === 'null' || !v.getUint32(w(1 + k), true)) return null;
      return { texture: t, color: v.getUint32(w(7 + k), true), size: v.getFloat32(w(13 + k), true) };
    };
    out.push({
      id: tag(v, w(0)),
      layers: [layer(0), layer(1)],
      flags: v.getUint32(w(0x13), true),
      phase: v.getUint32(w(0x14), true),
      on: v.getUint32(w(0x15), true),
      off: v.getUint32(w(0x16), true),
    });
  }
  return out;
}

/** Ідентифікатор відблиску в частині `ef` траси (u32 LE, байти задом наперед — як у `flare.dat`). */
export function flareTag(v: DataView, offset: number): string {
  return tag(v, offset);
}
