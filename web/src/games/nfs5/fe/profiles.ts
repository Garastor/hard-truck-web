/**
 * Гравці NFS5 (екрани `selectname.lay` — вибір і «завантаження гри», `createplayer.lay` — ім'я й портрет): кожен
 * гравець — окремий слот збереження з власною кар'єрою «Еволюція» і Factory Driver. localStorage `nfs5.players.v1`.
 * Стара кар'єра одного гравця (`nfs5.career.v1`, до слотів) переноситься в першого гравця.
 *
 * Портрет — номер картинки `ALLdrivr.fsh` (0…7: чотири чоловіки M01…M04, чотири жінки F01…F04).
 */
import type { CareerState } from './career';
import type { FactoryState } from './factory';

export const PLAYERS_KEY = 'nfs5.players.v1';
const LEGACY_CAREER_KEY = 'nfs5.career.v1';
/** Гравців у списку (у ListBox selectname — до 100 пікселів по ~12; *власне обмеження*). */
export const MAX_PLAYERS = 8;
export const NAME_MAX = 12;
export const DEFAULT_PLAYER = 'гравець';

export interface Profile {
  name: string;
  picture: number;
  career: CareerState | null;
  factory: FactoryState | null;
  /** 8 власних кольорів (0xRRGGBB, null — порожня клітинка; fe/paint.ts) — спільні для всіх машин гравця. */
  colors?: (number | null)[];
}

export interface Players {
  version: 1;
  /** Вибраний гравець (-1 — немає). */
  current: number;
  list: Profile[];
}

function empty(): Players {
  return { version: 1, current: -1, list: [] };
}

export function loadPlayers(): Players {
  try {
    const p = JSON.parse(localStorage.getItem(PLAYERS_KEY) ?? 'null') as Players | null;
    if (p && p.version === 1 && Array.isArray(p.list)) {
      if (p.current >= p.list.length) p.current = p.list.length - 1;
      return p;
    }
    // Перенесення кар'єри без слотів.
    const legacy = JSON.parse(localStorage.getItem(LEGACY_CAREER_KEY) ?? 'null') as CareerState | null;
    const out = empty();
    if (legacy && legacy.version === 1) {
      out.list.push({ name: legacy.player || DEFAULT_PLAYER, picture: 0, career: legacy, factory: null });
      out.current = 0;
      savePlayers(out);
      localStorage.removeItem(LEGACY_CAREER_KEY);
    }
    return out;
  } catch {
    return empty();
  }
}

export function savePlayers(p: Players): void {
  try {
    localStorage.setItem(PLAYERS_KEY, JSON.stringify(p));
  } catch {
    /* приватний режим */
  }
}

export function currentProfile(p: Players = loadPlayers()): Profile | null {
  return p.list[p.current] ?? null;
}

/** Ім'я вибраного гравця (для рекордів трас і текстів з `%s`). */
export function currentPlayerName(): string {
  return currentProfile()?.name ?? DEFAULT_PLAYER;
}

/** Чому не можна створити гравця з таким ім'ям (null — можна). */
export function nameProblem(p: Players, name: string): 'empty' | 'taken' | 'full' | null {
  const n = name.trim();
  if (!n) return 'empty';
  if (p.list.some((x) => x.name.toLowerCase() === n.toLowerCase())) return 'taken';
  if (p.list.length >= MAX_PLAYERS) return 'full';
  return null;
}

export function createPlayer(p: Players, name: string, picture: number): Profile | null {
  if (nameProblem(p, name)) return null;
  const prof: Profile = { name: name.trim().slice(0, NAME_MAX), picture, career: null, factory: null };
  p.list.push(prof);
  p.current = p.list.length - 1;
  return prof;
}

export function removePlayer(p: Players, i: number): void {
  if (i < 0 || i >= p.list.length) return;
  p.list.splice(i, 1);
  if (p.current >= p.list.length || p.current === i) p.current = p.list.length ? 0 : -1;
  else if (p.current > i) p.current--;
}

/** Змінити вибраного гравця й зберегти (якщо гравця немає — створити типового). */
export function updateProfile(fn: (prof: Profile) => void): void {
  const p = loadPlayers();
  let prof = currentProfile(p);
  if (!prof) prof = createPlayer(p, DEFAULT_PLAYER, 0) ?? p.list[0];
  fn(prof);
  savePlayers(p);
}
