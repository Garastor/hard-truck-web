/**
 * Factory Driver NFS5 — стан і правила (екрани — fe/index.ts; дані — завдання `nfs5.fac`, formats/fac.ts).
 * Зберігається в слоті гравця (fe/profiles.ts). Правил оригіналу в даних немає — усе, що не з файлів, **гіпотеза
 * порту**:
 *
 * - Завдання йдуть по черзі в порядку файлу (`0M01` — вступний іспит, далі рівні 1…3), наступне відкривається після
 *   виконаного; переграти можна будь-яке виконане.
 * - Умова виконання: з суперниками (`rivals`) — перше місце; без них — фініш не довше за ліміт часу (`timeLimit`, с;
 *   0 — лише фініш). Конуси, розвороти, доставки, штрафи — справа їзди (`<траса>_st<код>.scn`), поки не враховуються.
 * - Вступний іспит дає ліцензію молодшого тест-пілота; кожен пройдений рівень — підвищення (тексти 3191/3342/3495,
 *   звання 3496…3499) і службову машину рівня (`prizeCar`, `nfs5.car` 221…223) у гараж кар'єри.
 */
import type { FacMission } from '../formats/fac';
import type { RaceResult } from './career';
import { takeResult } from './career';

export interface FactoryState {
  version: 1;
  /** Номер наступного завдання (індекс у `nfs5.fac`); `missions.length` — усе пройдено. */
  next: number;
  /** Найкращий час виконаних завдань, с (за індексом). */
  best: Record<number, number>;
  /** Звання: 0 — кандидат, 1 — молодший тест-пілот, 2 — тест-пілот, 3 — головний, 4 — ас. */
  rank: number;
  /** Завдання, яке грається зараз (вибране на екрані брифінгу). */
  selected: number;
  /** Запущене з меню завдання: результат з `nfs5.result.v1` не старіший за `ts`. */
  pending: { mission: number; ts: number } | null;
  /** Що показати після повернення: підвищення (рівень 1…3), вступ пройдено, усе пройдено. */
  event: { kind: 'level'; level: number } | { kind: 'first' } | null;
  /** Службові машини, які ще не забрали в гараж (`ACCEPTPRIZECAR`). */
  prizes: number[];
  /** Повідомлення про останнє завдання. */
  news: string[];
}

export function newFactory(): FactoryState {
  return { version: 1, next: 0, best: {}, rank: 0, selected: 0, pending: null, event: null, prizes: [], news: [] };
}

/** Звання (`festrings` 3496…3499) за рангом; 0 — без звання. */
export const RANK_TITLE = [0, 3496, 3497, 3498, 3499];

export function finished(s: FactoryState, all: FacMission[]): boolean {
  return s.next >= all.length;
}

/** Чи можна грати завдання (виконані й наступне). */
export function playable(s: FactoryState, i: number): boolean {
  return i <= s.next;
}

/** Чи виконано завдання за результатом заїзду. */
/**
 * Чи виконано завдання. Їзда (race/mission.ts) сама вирішує провал (`failed`: не встиг, пошкодив машину в
 * доставці, програв суперникам); `time` — уже з штрафом за конуси (`penalties` — їх кількість). Для старих
 * результатів без `failed` — ті самі правила тут.
 */
export function passed(m: FacMission, r: RaceResult): boolean {
  if (!r.finished || r.failed) return false;
  if (m.rivals.length) return r.place === 1;
  return !m.timeLimit || (r.time !== undefined && r.time <= m.timeLimit);
}

/** Зарахувати результат завдання (повертає true, якщо виконано вперше). */
export function applyMission(s: FactoryState, all: FacMission[], i: number, r: RaceResult, fmt: (t: number) => string): boolean {
  const m = all[i];
  if (!m) return false;
  if (!passed(m, r)) {
    const why = !r.finished
      ? r.failed && m.timeLimit && r.time !== undefined && r.time >= m.timeLimit
        ? `час вийшов (ліміт ${fmt(m.timeLimit)})`
        : 'завдання не завершено'
      : r.failed && !m.rivals.length && (!m.timeLimit || (r.time !== undefined && r.time <= m.timeLimit))
        ? 'умову завдання порушено'
      : m.rivals.length
        ? `${r.place}-е місце — треба перемогти`
        : `час ${r.time !== undefined ? fmt(r.time) : '—'}, ліміт ${fmt(m.timeLimit)}`;
    s.news.push(`Не вдалося: ${why}. Спробуй ще раз`);
    return false;
  }
  if (r.time !== undefined && (s.best[i] === undefined || r.time < s.best[i])) s.best[i] = r.time;
  const first = i === s.next;
  const cones = r.penalties ? ` (конусів збито: ${r.penalties})` : '';
  s.news.push(`Завдання виконано${r.time !== undefined ? `: ${fmt(r.time)}` : ''}${cones}`);
  if (!first) return false;
  s.next++;
  if (i === 0) {
    s.rank = 1;
    s.event = { kind: 'first' };
  } else if (!all[s.next] || all[s.next].level !== m.level) {
    // Останнє завдання рівня — підвищення й службова машина.
    s.rank = Math.min(4, m.level + 1);
    s.event = { kind: 'level', level: m.level };
    if (m.prizeCar) s.prizes.push(m.prizeCar);
  }
  s.selected = Math.min(s.next, all.length - 1);
  return true;
}

/** Після повернення з їзди: зарахувати результат запущеного завдання. Повертає true, якщо було завдання. */
export function settleMission(s: FactoryState, all: FacMission[], fmt: (t: number) => string): boolean {
  const p = s.pending;
  if (!p) return false;
  s.pending = null;
  const r = takeResult();
  // Результат іншого завдання (mission не збігається) чи старіший за запуск — не зараховувати.
  if (r && r.ts >= p.ts && (r.mission === undefined || r.mission === p.mission)) applyMission(s, all, p.mission, r, fmt);
  else s.news.push('Завдання не завершено — результат не зараховано');
  return true;
}
