/**
 * Траси меню NFS5 (`FEData/Data/nfs5.trk`) — 15 записів по 1192 Б, без заголовка. Docs/nfs5/formats.md.
 *
 * Запис: u32 номер траси (8…34), u32 номер назви в `festrings.loc` (300…315: `Normandie`, `Alps`…), 0x08 — файл
 * траси (`GameData/Track/<…>.crp`, регістр довільний), 0x1C — `bk` (*невідомо*), 0x30 — набір декорацій (*гіпотеза*),
 * 0x44 — велика картинка `TrackArt/<…>.fsh`, 0x58 — мала (рядки по 20 Б); 0x7C — 7 × u16 моделі трафіку (номери
 * `nfs5.car`; i-та машина — [i mod 7]), 0x8A — 5 × u16 моделі міліції (re/notes/nfs5/drive.md «Трафік»); з 0x1AE — суперники нокауту: записи по 0x4C Б (ім'я з 0x02, машина з 0x16; *гіпотеза* розміру).
 */

export const TRACK_RECORD = 1192;

export interface TrackRecord {
  id: number;
  nameId: number;
  /** Файл траси малими літерами (`alps`, `monaco1`). */
  file: string;
  scenery: string;
  art: string;
  artSmall: string;
  /** u16 0x6C: 3 — траса тест-драйву відкривається лише турнірами кар'єри (0x502990; дані «Їзди»). */
  access: number;
  /** u16 ×7 з 0x7C: моделі трафіку (номери записів `nfs5.car`), i-та машина — [i mod 7]; skidpad — нулі. */
  traffic: number[];
  /** u16 ×5 з 0x8A: моделі міліції траси (номери `nfs5.car`). */
  cops: number[];
}

const dec = new TextDecoder('latin1');

function str(d: Uint8Array, o: number, n: number): string {
  let e = o;
  while (e < o + n && d[e]) e++;
  return dec.decode(d.subarray(o, e));
}

export function parseTrackDb(d: Uint8Array): TrackRecord[] {
  if (d.length % TRACK_RECORD !== 0) throw new Error(`nfs5.trk: розмір ${d.length} не кратний ${TRACK_RECORD}`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: TrackRecord[] = [];
  for (let o = 0; o < d.length; o += TRACK_RECORD) {
    out.push({
      id: v.getUint32(o, true),
      nameId: v.getUint32(o + 4, true),
      file: str(d, o + 0x08, 20).toLowerCase(),
      scenery: str(d, o + 0x30, 20),
      art: str(d, o + 0x44, 20),
      artSmall: str(d, o + 0x58, 20),
      access: v.getUint16(o + 0x6c, true),
      traffic: Array.from({ length: 7 }, (_, i) => v.getUint16(o + 0x7c + 2 * i, true)),
      cops: Array.from({ length: 5 }, (_, i) => v.getUint16(o + 0x8a + 2 * i, true)),
    });
  }
  return out;
}
