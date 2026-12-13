/**
 * Рекорди трас (екран `trackrecords.lay`): localStorage `nfs5.records.v1` — об'єкт
 * `{ "<траса>:<f|b>": RecordEntry[] }` (f — уперед, b — назад), у кожному списку — до 10 найкращих часів за
 * зростанням. Пише їзда після фінішу (`addRecord`), меню лише показує й очищує.
 */

export const RECORDS_KEY = 'nfs5.records.v1';
const MAX = 10;

export interface RecordEntry {
  /** Ім'я гравця (поки профілів немає — «гравець»). */
  player: string;
  /** Назва машини як у nfs5.car (`'56 356 A 1600 Coupé`) чи модель. */
  car: string;
  /** Час заїзду, с. */
  time: number;
  /** Коли поставлено (мс від 1970), необов'язково. */
  date?: number;
}

export const recordKey = (track: string, reverse: boolean): string => `${track.toLowerCase()}:${reverse ? 'b' : 'f'}`;

function readAll(): Record<string, RecordEntry[]> {
  try {
    const v = JSON.parse(localStorage.getItem(RECORDS_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, RecordEntry[]>): void {
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(all));
  } catch {
    /* приватний режим */
  }
}

export function loadRecords(track: string, reverse: boolean): RecordEntry[] {
  const list = readAll()[recordKey(track, reverse)];
  return Array.isArray(list) ? list.filter((e) => e && Number.isFinite(e.time)).sort((a, b) => a.time - b.time) : [];
}

/** Додати час; повертає місце (з 1) чи 0, якщо до десятки не потрапив. */
export function addRecord(track: string, reverse: boolean, entry: RecordEntry): number {
  const all = readAll();
  const key = recordKey(track, reverse);
  const list = [...(all[key] ?? []), { date: Date.now(), ...entry }].sort((a, b) => a.time - b.time).slice(0, MAX);
  all[key] = list;
  writeAll(all);
  const place = list.findIndex((e) => e.time === entry.time && e.car === entry.car && e.player === entry.player);
  return place + 1;
}

/**
 * Усі рекорди порту за трасою (обидва напрямки разом — оригінал тримає один список на трасу) — для `nfs5.trk`
 * (formats/trackRecords.ts).
 */
export function recordsByTrack(): Map<string, RecordEntry[]> {
  const out = new Map<string, RecordEntry[]>();
  for (const [key, list] of Object.entries(readAll())) {
    if (!Array.isArray(list)) continue;
    const track = key.split(':')[0];
    out.set(track, [...(out.get(track) ?? []), ...list]);
  }
  return out;
}

/** Підмінити рекорди траси (імпорт `nfs5.trk` оригіналу — у список «уперед»). */
export function replaceRecords(track: string, reverse: boolean, list: RecordEntry[]): void {
  const all = readAll();
  all[recordKey(track, reverse)] = [...list].sort((a, b) => a.time - b.time).slice(0, MAX);
  writeAll(all);
}

export function clearRecords(track: string, reverse: boolean): void {
  const all = readAll();
  delete all[recordKey(track, reverse)];
  writeAll(all);
}

/** Час як `1:23.45`. */
export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
