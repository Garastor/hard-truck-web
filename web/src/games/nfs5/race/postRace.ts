/**
 * Після фінішу як в оригіналі (re/notes/nfs5/fe.md «Після фінішу»): гонка йде ще 5 с (телекамери траси), далі
 * заїзд закінчується й сам запускається повтор — поверх нього черга табло: медаль (місця 1–3), «Підсумок заїзду»
 * (`0x42bcd0`), рекорди траси (`0x433830`); потім — панель повтору. Тут — дані для табло (живий заїзд пише їх у
 * sessionStorage, сторінка повтору читає) і умова переходу.
 */
import { POINTS, standing, type ActiveEvent } from '../fe/career';
import { formatTime, type RecordEntry } from '../fe/records';
import { carName } from '../formats/trackRecords';
import type { TrnEvent } from '../formats/trn';
import type { Board, TableBoard } from '../ui/billboards';

export const POST_KEY = 'nfs5.post.v1';
/** Тіків оригіналу на секунду (ГІПОТЕЗА 64 Гц). */
const TICK = 1 / 64;
/**
 * Кінець заїзду після фінішу людини (`0x417010`): 320 тіків, і черга коментатора порожня (`0x656ae4 == 0x657300`,
 * потоки `0x6573a8/ac` = −1) чи минуло 640. Суперників не чекає. У порту фраза фінішу звучить уже на сторінці
 * повтору, тож — рівно 5 с (короткі звуки дограє `leavePage`); POST_MAX — межа запасного шляху.
 */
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
  /** Кар'єра: колонка очок у підсумку й табло заліку події. */
  career?: CareerPost;
}

/** Залік події кар'єри після цього заїзду (`0x60ca54`). */
export interface CareerPost {
  /** Очки за цей заїзд — за рядком підсумку (8, 7, … за місцем). */
  racePoints: number[];
  /** Учасники в порядку заліку. */
  rows: { name: string; race: number; total: number; time: number }[];
  /** Рядок гравця в rows, його місце в заліку (з 1). */
  player: number;
  rank: number;
  /** Залік за сумарним часом (ралі): колонка «Час ралі» замість очок. */
  byTime: boolean;
  /** Це був останній заїзд події. */
  done: boolean;
}

/**
 * Залік події після заїзду — як `applyResult` меню (fe/career.ts), але на копії: очки 9 − місце, час, приз за місце
 * кожному за порядком фінішу; сортування — `standing` (`0x503660`). order — учасники (0 — гравець) за місцем у
 * заїзді, times — час кожного, names — імена учасників.
 */
export function careerStandings(e: TrnEvent, a: ActiveEvent, order: number[], times: number[], names: string[]): CareerPost {
  const n = a.points.length;
  const race = e.races[a.race];
  const c: ActiveEvent = {
    ...a,
    points: [...a.points],
    times: [...(a.times ?? Array(n).fill(0))],
    money: [...(a.money ?? Array(n).fill(0))],
  };
  const got: number[] = Array(n).fill(0);
  order.forEach((who, k) => {
    if (who < 0 || who >= n) return;
    got[who] = POINTS[k] ?? 0;
    c.points[who] += got[who];
    c.times![who] += times[who] ?? 0;
    c.money![who] += race?.prizes[k] ?? 0;
  });
  const idx = Array.from({ length: n }, (_, i) => i).sort((x, y) => standing(e, c, x) - standing(e, c, y));
  return {
    racePoints: order.map((_, k) => POINTS[k] ?? 0),
    rows: idx.map((who) => ({ name: names[who] ?? '', race: got[who], total: c.points[who], time: c.times![who] })),
    player: idx.indexOf(0),
    rank: standing(e, c, 0),
    byTime: e.byTime,
    done: a.race + 1 >= e.races.length,
  };
}

/** Чи закінчувати живий заїзд (перехід у повтор із табло підсумків): фініш гравця ≥ 5 с тому. */
export function postRaceDue(finish: number | null, raceTime: number): boolean {
  return finish !== null && raceTime - finish >= POST_MIN;
}

/**
 * Прогноз часу недоїхалого (`0x416ac0`): за середньою швидкістю від старту — час · повна дистанція / пройдене
 * (ГІПОТЕЗА формули: функцію не розбирали; порт так само рахує час у результаті для меню).
 */
export function predictTime(raceTime: number, progress: number, total: number): number | null {
  return progress > 1 ? (raceTime * total) / progress : null;
}

/** Найширша таблиця, що влазить у панель табло (ui/hudPanel.ts PANEL.w 501). */
const TABLE_W = 500;

const PLACE = (i: number) => `${i + 1}-й`;
const time = (t: number | null) => (t === null ? '--------------' : formatTime(t));

/** Табло підсумків: медаль (якщо withMedal і місце 1–3), «Підсумок заїзду», рекорди траси. */
export function postBoards(p: PostRace, withMedal: boolean): Board[] {
  const out: Board[] = [];
  if (withMedal && p.place >= 1 && p.place <= 3) out.push({ kind: 'medal', place: p.place });
  const cr = p.career;
  const auto = { label: 'АВТО', w: 140 };
  const cols = p.loop
    ? [{ label: '№', w: 30 }, { label: "ІМ'Я", w: 90 }, auto, { label: 'НАЙКРАЩЕ КОЛО', w: 100 }, { label: 'ЧАС', w: 80 }]
    : [{ label: '№', w: 30 }, { label: "ІМ'Я", w: 90 }, auto, { label: 'ЧАС', w: 80 }];
  // Кар'єра — ще очки заїзду (60).
  if (cr) cols.push({ label: 'ОЧКИ', w: 60 });
  // Назві машини (race/carLabel.ts — з відмінністю в дужках) — уся вільна ширина панелі.
  auto.w = Math.max(auto.w, TABLE_W - cols.reduce((s, c) => s + c.w, 0) + auto.w);
  const results: TableBoard = {
    kind: 'table',
    title: 'Підсумок заїзду',
    subtitle: p.mode,
    columns: cols,
    rows: p.rows.slice(0, 8).map((r, i) => [
      ...(p.loop ? [PLACE(i), r.name, r.car, time(r.best), time(r.time)] : [PLACE(i), r.name, r.car, time(r.time)]),
      ...(cr ? [String(cr.racePoints[i] ?? 0)] : []),
    ]),
    highlight: p.place - 1,
  };
  out.push(results);
  if (cr) {
    // Кінець події з 1–3 місцем — медаль події (ГІПОТЕЗА: той самий спрайт, що й за заїзд).
    if (withMedal && cr.done && cr.rank <= 3) out.push({ kind: 'medal', place: cr.rank });
    out.push({
      kind: 'table',
      // 18132 «Положение в соревновании»; колонки — 18167 «Счет заезда», 18166 «Общий счет» / 18162 «Время ралли».
      title: 'Залік змагання',
      subtitle: cr.done ? 'Підсумок' : 'Подія',
      columns: cr.byTime
        ? [{ label: '№', w: 30 }, { label: "ІМ'Я", w: 130 }, { label: 'ЧАС РАЛІ', w: 120 }]
        : [{ label: '№', w: 30 }, { label: "ІМ'Я", w: 130 }, { label: 'ЗА ЗАЇЗД', w: 100 }, { label: 'ЗАГАЛОМ', w: 100 }],
      rows: cr.rows.slice(0, 8).map((r, i) =>
        cr.byTime ? [PLACE(i), r.name, formatTime(r.time)] : [PLACE(i), r.name, String(r.race), String(r.total)]),
      highlight: cr.player,
    });
    // Подію завершено поза трійкою — HInfo 18160 (до наступної події не пускає).
    if (cr.done && cr.rank > 3) {
      out.push({
        kind: 'table',
        title: 'Інформація про гонку',
        columns: [{ label: '', w: 460 }],
        rows: [['Щоб пройти далі, треба потрапити до трійки лідерів']],
      });
    }
  }
  if (p.records.length) {
    out.push({
      kind: 'table',
      // Кільце — рекорди кола (18158), спринт — траси (18133); список — один на трасу, як `nfs5.trk` оригіналу.
      title: p.loop ? 'Рекорд кола' : 'Рекорд траси',
      columns: [{ label: '№', w: 40 }, { label: "ІМ'Я", w: 100 }, { label: 'АВТО', w: TABLE_W - 240 }, { label: 'ЧАС', w: 100 }],
      rows: p.records.slice(0, 8).map((r, i) => [PLACE(i), r.player, carName(r.car), formatTime(r.time)]),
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
