/**
 * Нокаут NFS5 (`knockout.lay`, `quickknockout.lay`): серія заїздів, після кожного вибуває останній. Правила звірено з
 * реверсом (re/notes/nfs5/fe.md: 0x4de060 — гравець нижче N − k вибуває, інакше вибуває останній; між заїздами — екран
 * `knockoutraceinfo`); склад суперників за складністю й траси `Track<k+1>` оригіналу — ще не відтворено:
 *
 * - Суперників N (`Game.NumKOOpponents`, 1…7); у кожному заїзді їдуть усі, хто лишився. Гравець останній — вибув,
 *   інакше вибуває останній суперник. Лишився сам — перемога (N заїздів).
 * - Швидкий нокаут — усі заїзди на вибраній трасі; звичайний — траси по колу, починаючи з вибраної.
 *
 * Стан — localStorage `nfs5.knockout.v1` (поточна серія; результат заїзду — `nfs5.result.v1`, як у кар'єри).
 */
import { takeResult, type RaceResult } from './career';

export const KNOCKOUT_KEY = 'nfs5.knockout.v1';

export interface KnockoutState {
  version: 1;
  quick: boolean;
  /** Траси серії (файли), по одній на заїзд. */
  tracks: string[];
  reverse: boolean;
  /** Номер заїзду (з 0) і скільки суперників ще в серії. */
  round: number;
  remaining: number;
  /** Чим скінчилась серія: null — триває. */
  outcome: 'won' | 'out' | null;
  pending: { ts: number } | null;
  news: string[];
  /**
   * Суперники серії (оригінал 0x4ddf30: вибрані на старті й ті самі до кінця): особистості `nfs5.per` (id), машини
   * `nfs5.car` (id) і секції `.clr` (з 0) — i-й елемент кожного списку — i-й живий суперник. Вибулого прибирає
   * `applyKnockout` за `order` результату. Немає — їзда вибирає сама (старі збереження).
   */
  drivers?: number[];
  cars?: number[];
  colors?: number[];
  /** Місце гравця на старті наступного заїзду 1…N+1: перший заїзд — останнє, далі — місце в попередньому (гіпотеза 0x247). */
  grid?: number;
}

/** Суперники серії: особистості, машини, кольори (по одному на суперника). */
export interface KnockoutField {
  drivers: number[];
  cars: number[];
  colors: number[];
}

export function newKnockout(
  quick: boolean, opponents: number, track: string, allTracks: string[], reverse: boolean, field?: KnockoutField,
): KnockoutState {
  const n = Math.max(1, Math.min(7, opponents));
  const k = Math.max(0, allTracks.indexOf(track));
  const tracks = Array.from({ length: n }, (_, i) => (quick ? track : allTracks[(k + i) % allTracks.length]));
  const f = field ? { drivers: field.drivers.slice(0, n), cars: field.cars.slice(0, n), colors: field.colors.slice(0, n) } : {};
  return { version: 1, quick, tracks, reverse, round: 0, remaining: n, outcome: null, pending: null, news: [], ...f, grid: n + 1 };
}

/**
 * Номер вибулого суперника (з 0, у порядку списків серії): останній серед суперників у `order` (0 — гравець,
 * 1…N — суперники); без `order` — останній у списку.
 */
export function eliminatedRival(r: RaceResult, remaining: number): number {
  const rivals = (r.order ?? []).filter((x) => x >= 1 && x <= remaining);
  return rivals.length === remaining ? rivals[rivals.length - 1] - 1 : remaining - 1;
}

export function loadKnockout(): KnockoutState | null {
  try {
    const s = JSON.parse(localStorage.getItem(KNOCKOUT_KEY) ?? 'null') as KnockoutState | null;
    return s && s.version === 1 ? s : null;
  } catch {
    return null;
  }
}

export function saveKnockout(s: KnockoutState | null): void {
  try {
    if (s) localStorage.setItem(KNOCKOUT_KEY, JSON.stringify(s));
    else localStorage.removeItem(KNOCKOUT_KEY);
  } catch {
    /* приватний режим */
  }
}

/** Зарахувати заїзд серії. */
export function applyKnockout(s: KnockoutState, r: RaceResult, trackName: (file: string) => string): void {
  const field = s.remaining + 1;
  const where = trackName(s.tracks[s.round] ?? r.track);
  if (!r.finished || r.place >= field) {
    s.outcome = 'out';
    s.news.push(`${where}: ${r.finished ? `${r.place}-е місце з ${field}` : 'не фінішував'} — ти вибув`);
    return;
  }
  const out = eliminatedRival(r, s.remaining);
  for (const list of [s.drivers, s.cars, s.colors]) if (list && out < list.length) list.splice(out, 1);
  s.grid = Math.max(1, Math.min(s.remaining, r.place));
  s.remaining--;
  s.round++;
  s.news.push(`${where}: ${r.place}-е місце з ${field} — вибуває останній`);
  if (s.remaining === 0) {
    s.outcome = 'won';
    s.news.push('Нокаут виграно!');
  } else s.news.push(`Далі: ${trackName(s.tracks[s.round])}, суперників ${s.remaining}`);
}

/** Після повернення з їзди: зарахувати заїзд серії. Повертає true, якщо заїзд нокауту був запущений з меню. */
export function settleKnockout(s: KnockoutState, trackName: (file: string) => string): boolean {
  const p = s.pending;
  if (!p) return false;
  s.pending = null;
  const r = takeResult();
  if (r && r.ts >= p.ts) applyKnockout(s, r, trackName);
  else s.news.push('Заїзд не завершено — результат не зараховано');
  return true;
}
