/**
 * Рекорди трас оригіналу — у копії бази трас `SaveData/nfs5.trk` (той самий формат, що й `FEData/Data/nfs5.trk`,
 * formats/trackDb.ts; гра пише туди нові рекорди, а `FEData`-копія тримає заводські). У кожному записі траси
 * (1192 Б): u16 кількість @0x1AE (8) і 8 рядків по 0x4C Б з @0x1B0 — ім'я [20], машина [52], u32 час. Решта запису
 * (0x410…0x4A8) — нулі; skidpad — без рекордів (кількість 0). Один список на трасу (без напрямку). Час — 1/64 с (ГІПОТЕЗА: так само рахує час завдань у
 * профілі `.sav`; із сотими секунди рекорди оригіналу на 356 B виходили б удвічі швидшими за суперників порту).
 */
import type { RecordEntry } from '../fe/records';

export const TRACK_RECORD = 1192;
const COUNT = 0x1ae;
const ENTRIES = 0x1b0;
const ENTRY = 0x4c;
const NAME = 20;
const CAR = 52;
export const TRACK_RECORDS_MAX = 8;
const TICKS = 64;
/** Назва машини без року (`'56 356 A` чи `56 356 A` → `356 A`), як у рекордах оригіналу. */
export const carName = (s: string): string => s.replace(/^'?\d{2}\s+/, '');

const text = (d: Uint8Array, o: number, n: number): string => {
  let s = '';
  for (let i = 0; i < n && d[o + i]; i++) s += String.fromCharCode(d[o + i]);
  return s;
};

/** Рядок у байти cp1252 (латиниця й символи до 0xFF як є, решта — «?»), з нулем у кінці. */
const putText = (d: Uint8Array, o: number, n: number, s: string): void => {
  d.fill(0, o, o + n);
  for (let i = 0; i < Math.min(s.length, n - 1); i++) {
    const c = s.charCodeAt(i);
    d[o + i] = c < 256 ? c : 0x3f;
  }
};

/** Файл траси запису (`coastal`, `alps`…) у нижньому регістрі. */
const trackFile = (d: Uint8Array, o: number): string => text(d, o + 0x08, 40).toLowerCase();

/** Рекорди за файлом траси. */
export function readTrackRecords(d: Uint8Array): Map<string, RecordEntry[]> {
  if (!d.length || d.length % TRACK_RECORD) throw new Error(`nfs5.trk: розмір ${d.length} не кратний ${TRACK_RECORD}`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out = new Map<string, RecordEntry[]>();
  for (let o = 0; o < d.length; o += TRACK_RECORD) {
    const n = Math.min(TRACK_RECORDS_MAX, v.getUint16(o + COUNT, true));
    const list: RecordEntry[] = [];
    for (let k = 0; k < n; k++) {
      const e = o + ENTRIES + k * ENTRY;
      const time = v.getUint32(e + NAME + CAR, true);
      if (!time) continue;
      list.push({ player: text(d, e, NAME), car: text(d, e + NAME, CAR), time: time / TICKS });
    }
    out.set(trackFile(d, o), list);
  }
  return out;
}

/**
 * Записати рекорди в копію бази трас (base — `nfs5.trk`, заводський чи вже збережений): траси, яких немає в lists,
 * лишаються як були; список — до 8 найкращих за зростанням часу.
 */
export function writeTrackRecords(base: Uint8Array, lists: Map<string, RecordEntry[]>): Uint8Array {
  const d = base.slice();
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  for (let o = 0; o < d.length; o += TRACK_RECORD) {
    const list = lists.get(trackFile(d, o));
    if (!list) continue;
    const top = [...list].filter((e) => Number.isFinite(e.time) && e.time > 0).sort((a, b) => a.time - b.time).slice(0, TRACK_RECORDS_MAX);
    // Той самий список — запис траси не чіпаємо: оригінал лишає після нуля в імені залишки старих рядків.
    const was = readTrackRecords(d.subarray(o, o + TRACK_RECORD)).get(trackFile(d, o)) ?? [];
    const key = (e: RecordEntry) => `${e.player}|${carName(e.car)}|${Math.round(e.time * TICKS)}`;
    if (was.length === top.length && was.every((e, i) => key(e) === key(top[i]))) continue;
    d.fill(0, o + ENTRIES, o + ENTRIES + TRACK_RECORDS_MAX * ENTRY);
    v.setUint16(o + COUNT, top.length, true);
    top.forEach((r, k) => {
      const e = o + ENTRIES + k * ENTRY;
      putText(d, e, NAME, r.player);
      putText(d, e + NAME, CAR, carName(r.car));
      v.setUint32(e + NAME + CAR, Math.max(1, Math.round(r.time * TICKS)), true);
    });
  }
  return d;
}

/** Злити списки (порт + заводські оригіналу) у 8 найкращих; однакові (ім'я, машина, час) — один раз. */
export function mergeRecords(...lists: RecordEntry[][]): RecordEntry[] {
  const seen = new Set<string>();
  return lists
    .flat()
    .filter((e) => {
      const k = `${e.player}|${carName(e.car)}|${Math.round(e.time * TICKS)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return Number.isFinite(e.time);
    })
    .sort((a, b) => a.time - b.time)
    .slice(0, TRACK_RECORDS_MAX);
}
