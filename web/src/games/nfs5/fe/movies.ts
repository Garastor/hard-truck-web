/**
 * Місця для відео меню (`FEData/Movies/*.mad`, EA MAD — розбір і програвач робить сесія «Вигляд»).
 *
 * Файли: `EArts-av` (логотип EA, 0.4 МБ), `inPC-av` (вступ, 25 МБ), `er1…4pc-av` (ери: класична, золота,
 * сучасна, еволюція — *гіпотеза* за назвою й порядком), `ch1…6` (хроніка Porsche, 9–20 МБ).
 *
 * Поки програвача немає (`setMoviePlayer` не викликано), усі місця працюють як раніше: вступу немає, в овалі —
 * картинка ери. Коли з'явиться `playMovie`, досить зареєструвати його: `setMoviePlayer((path, o) => …)`.
 */
export interface MovieHandle {
  /** Поточний кадр (canvas, ImageBitmap, video…) чи null, поки не готовий. */
  frame(): CanvasImageSource | null;
  /** Закінчився (для `loop` — ніколи). */
  readonly ended: boolean;
  stop(): void;
}

export type PlayMovie = (path: string, opts: { loop?: boolean; muted?: boolean }) => MovieHandle | null;

export const MOVIES = {
  logo: 'FEData/Movies/EArts-av.mad',
  intro: 'FEData/Movies/inPC-av.mad',
  /** Ролик ери 1…4. */
  era: (n: number) => `FEData/Movies/er${n}pc-av.mad`,
  /** Ролик хроніки 1…6 (`chroniclemoviemain.lay`; сімейства — 1…5, ch6 хроніка не використовує). */
  chronicle: (n: number) => `FEData/Movies/ch${n}.mad`,
};

let player: PlayMovie | null = null;

/** Під'єднати програвач (сесія «Вигляд»); null — вимкнути відео. */
export function setMoviePlayer(p: PlayMovie | null): void {
  player = p;
  oval?.handle.stop();
  oval = null;
  stopBoxMovie();
}

export const hasMovies = () => player !== null;

let oval: { path: string; loop: boolean; handle: MovieHandle } | null = null;

/**
 * Відео в овалі головних екранів (MOVIECIRCLE, де в оригіналі — ролик): ролик ери вибраної машини, по колу, без
 * звуку. null — малювати замість нього картинку ери, як зараз.
 */
export function ovalMovie(era: number): MovieHandle | null {
  if (!player) return null;
  const path = MOVIES.era(Math.max(1, Math.min(4, era)));
  if (oval?.path !== path || !oval.loop) {
    oval?.handle.stop();
    const handle = player(path, { loop: true, muted: true });
    oval = handle ? { path, loop: true, handle } : null;
  }
  return oval?.handle ?? null;
}

/** Ера, чий ролик зараз іде в овалі головних екранів (`ovalMovieCycle`); 0 — ще не починали. */
let cycleEra = 0;

/**
 * Овал головних екранів: ролики всіх чотирьох ер по черзі, почавши з ери вибраної машини (власне, на прохання
 * користувача 2026-12-13 — різноманітніше; оригінал крутить по колу лише ролик ери машини, як `ovalMovie`).
 * Кожен ролик — один раз, після кінця — наступна ера (4 → 1). Черга не скидається між екранами меню.
 */
export function ovalMovieCycle(startEra: number): MovieHandle | null {
  if (!player) return null;
  if (!cycleEra) cycleEra = Math.max(1, Math.min(4, startEra));
  if (oval && !oval.loop && oval.path === MOVIES.era(cycleEra) && oval.handle.ended) cycleEra = (cycleEra % 4) + 1;
  const path = MOVIES.era(cycleEra);
  if (oval?.path !== path || oval.loop) {
    oval?.handle.stop();
    const handle = player(path, { loop: false, muted: true });
    oval = handle ? { path, loop: false, handle } : null;
  }
  return oval?.handle ?? null;
}

/** Зупинити відео в овалі (перехід до їзди, екрани без овалу). */
export function stopOvalMovie(): void {
  oval?.handle.stop();
  oval = null;
}

let strip: { path: string; handle: MovieHandle } | null = null;

/** Смужка відео під таблицею хроніки (MOVIEBOX `chronicle.lay`, othersource=chroniclemain, audio=0): по колу, без звуку. */
export function stripMovie(path: string): MovieHandle | null {
  if (!player) return null;
  if (strip?.path !== path) {
    strip?.handle.stop();
    const handle = player(path, { loop: true, muted: true });
    strip = handle ? { path, handle } : null;
  }
  return strip?.handle ?? null;
}

/** Зупинити смужку хроніки (вихід з екрана timeline). */
export function stopStripMovie(): void {
  strip?.handle.stop();
  strip = null;
}

let box: { path: string; handle: MovieHandle } | null = null;

/**
 * Ролик у полі екрана (MOVIEBOX `chroniclemoviemain.lay`), зі звуком, один раз. null — програвача немає (екран
 * показує заглушку). Інший шлях зупиняє попередній ролик.
 */
export function boxMovie(path: string, muted = false): MovieHandle | null {
  if (!player) return null;
  if (box?.path !== path) {
    box?.handle.stop();
    const handle = player(path, { muted });
    box = handle ? { path, handle } : null;
  }
  return box?.handle ?? null;
}

/** Зупинити ролик у полі (вихід з екрана). */
export function stopBoxMovie(): void {
  box?.handle.stop();
  box = null;
}

/** Повноекранні ролики по черзі (вступ: логотип, потім `inPC`); null — програвача немає, показувати нічого. */
export function fullscreenMovies(paths: string[]): { current(): MovieHandle | null; skip(): void; readonly done: boolean } | null {
  if (!player) return null;
  const p = player;
  let i = -1;
  let h: MovieHandle | null = null;
  const next = () => {
    h?.stop();
    h = null;
    while (++i < paths.length && !(h = p(paths[i], {})));
  };
  next();
  return {
    current() {
      if (h?.ended) next();
      return h;
    },
    skip: next,
    get done() {
      return i >= paths.length;
    },
  };
}
