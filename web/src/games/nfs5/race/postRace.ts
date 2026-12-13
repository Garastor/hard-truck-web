/**
 * Після фінішу як в оригіналі (re/notes/nfs5/fe.md «Після фінішу»): гонка йде ще 5–10 с (телекамери траси), далі
 * заїзд закінчується й сам запускається повтор — поверх нього черга табло: медаль (місця 1–3), «Підсумок заїзду»
 * (`0x42bcd0`), рекорди траси (`0x433830`); потім — панель повтору. Тут — дані для табло (живий заїзд пише їх у
 * sessionStorage, сторінка повтору читає) і умова переходу.
 */
import { formatTime, type RecordEntry } from '../fe/records';
import type { Board, TableBoard } from '../ui/billboards';

export const POST_KEY = 'nfs5.post.v1';
/** Тіків оригіналу на секунду (ГІПОТЕЗА 64 Гц). */
const TICK = 1 / 64;
/** Кінець заїзду після фінішу людини: щонайменше 320 тіків, і всі доїхали чи минуло 640 (`0x417010`). */
export const POST_MIN = 320 * TICK;
export const POST_MAX = 640 * TICK;

export interface PostRow {
  name: string;
  car: string;
  /** Найкраще коло, с (кільце). */
  best: number | null;
  /** Час заїзду, с (null — не фінішував). */
  time: number | null;
  /** Час — прогноз для недоїхалих (`0x416ac0(2)`). */
  predicted?: boolean;
}

export interface PostRace {
  /** Повтор, до якого належать табло. */
  replay: string;
  /** Кільце (колонка найкращого кола, «Рекорд кола»). */
  loop: boolean;
  /** Місце гравця (з 1) і рядок гравця в rows. */
  place: number;
  rows: PostRow[];
  /** Підзаголовок: режим (18129 «Одиночна гра», 18169 «Виліт», 18175 «Швидкий виліт»). */
  mode: string;
  /** Рекорди траси (fe/records.ts) і рядок гравця в них (−1 — не потрапив). */
  records: RecordEntry[];
  recordRow: number;
}

/** Чи закінчувати живий заїзд (перехід у повтор): фініш гравця ≥ 5 с тому, і всі доїхали чи ≥ 10 с. */
export function postRaceDue(finish: number | null, raceTime: number, allDone: boolean): boolean {
  if (finish === null) return false;
  const since = raceTime - finish;
  return since >= POST_MIN && (allDone || since >= POST_MAX);
}

/**
 * Прогноз часу недоїхалого (`0x416ac0`): за середньою швидкістю від старту — час · повна дистанція / пройдене
 * (ГІПОТЕЗА формули: функцію не розбирали; порт так само рахує час у результаті для меню).
 */
export function predictTime(raceTime: number, progress: number, total: number): number | null {
  return progress > 1 ? (raceTime * total) / progress : null;
}

const PLACE = (i: number) => `${i + 1}-й`;
const time = (t: number | null) => (t === null ? '--------------' : formatTime(t));

/** Табло підсумків: медаль (якщо withMedal і місце 1–3), «Підсумок заїзду», рекорди траси. */
export function postBoards(p: PostRace, withMedal: boolean): Board[] {
  const out: Board[] = [];
  if (withMedal && p.place >= 1 && p.place <= 3) out.push({ kind: 'medal', place: p.place });
  const cols = p.loop
    ? [{ label: '№', w: 30 }, { label: "ІМ'Я", w: 90 }, { label: 'АВТО', w: 140 }, { label: 'НАЙКРАЩЕ КОЛО', w: 100 }, { label: 'ЧАС', w: 80 }]
    : [{ label: '№', w: 30 }, { label: "ІМ'Я", w: 90 }, { label: 'АВТО', w: 140 }, { label: 'ЧАС', w: 80 }];
  const results: TableBoard = {
    kind: 'table',
    title: 'Підсумок заїзду',
    subtitle: p.mode,
    columns: cols,
    rows: p.rows.slice(0, 8).map((r, i) =>
      p.loop ? [PLACE(i), r.name, r.car, time(r.best), time(r.time)] : [PLACE(i), r.name, r.car, time(r.time)]),
    highlight: p.place - 1,
  };
  out.push(results);
  if (p.records.length) {
    out.push({
      kind: 'table',
      // Оригінал на кільці показує рекорди кола (18158); порт зберігає час усього заїзду — тож «Рекорд траси» (18133).
      title: 'Рекорд траси',
      columns: [{ label: '№', w: 40 }, { label: "ІМ'Я", w: 100 }, { label: 'АВТО', w: 120 }, { label: 'ЧАС', w: 100 }],
      rows: p.records.slice(0, 8).map((r, i) => [PLACE(i), r.player, r.car.replace(/^'\d+\s*/, ''), formatTime(r.time)]),
      ...(p.recordRow >= 0 ? { highlight: p.recordRow } : {}),
    });
  }
  return out;
}

export function savePostRace(p: PostRace): void {
  try {
    sessionStorage.setItem(POST_KEY, JSON.stringify(p));
  } catch {
    /* приватний режим */
  }
}

export function loadPostRace(replay: string): PostRace | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(POST_KEY) ?? 'null') as PostRace | null;
    return p && p.replay === replay && Array.isArray(p.rows) ? p : null;
  } catch {
    return null;
  }
}
