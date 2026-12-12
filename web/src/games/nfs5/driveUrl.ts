/**
 * Поля їзди, що йдуть через адресу й не є простими числами (app.ts: меню → `?mode=drive&…`): знос машини кар'єри
 * (`&wear=` — JSON) і списки номерів (`&opponentCars=`, `&opponentDrivers=` — через кому). Легкий модуль без
 * залежностей — його вантажить оболонка гри до коду їзди.
 */

/** Групи зносу (ключі меню, fe/repair.ts у нижньому регістрі). */
export const WEAR_KEYS = ['engine', 'brakes', 'transmission', 'suspension', 'shocks', 'bodywork', 'swaybars', 'tires', 'cosmetic'] as const;
export type WearKey = (typeof WEAR_KEYS)[number];
export type DriveWear = Partial<Record<WearKey, number>>;

/** Знос → значення параметра (JSON; `URLSearchParams` сам кодує символи). Порожній — null. */
export function wearParam(w: DriveWear | undefined): string | null {
  if (!w) return null;
  const out: DriveWear = {};
  for (const k of WEAR_KEYS) {
    const v = w[k];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.min(100, Math.round(v * 10) / 10);
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

/** Параметр `wear` → знос (лише відомі ключі, 0…100); зіпсований — undefined. */
export function parseWear(s: string | null): DriveWear | undefined {
  if (!s) return undefined;
  let o: unknown;
  try {
    o = JSON.parse(s);
  } catch {
    return undefined;
  }
  if (!o || typeof o !== 'object') return undefined;
  const out: DriveWear = {};
  for (const k of WEAR_KEYS) {
    const v = Number((o as Record<string, unknown>)[k]);
    if (Number.isFinite(v) && v > 0) out[k] = Math.min(100, v);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Сила суперників події (`TrnRace.skill`): 0,5…1,0; поза межами — до меж, не число — undefined. */
export function clampSkill(v: number | undefined): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0.5, v)) : undefined;
}

/** Список номерів через кому (`opponentCars`, `opponentDrivers`); порожній — undefined. */
export function parseIdList(s: string | null): number[] | undefined {
  if (!s) return undefined;
  const v = s.split(',').map((x) => (x.trim() === '' ? NaN : Number(x))).filter(Number.isFinite);
  return v.length ? v : undefined;
}

/** Налаштування гаража з адреси (`&tuning=<JSON>`): лише числові поля й масив `gears`; решта відкидається. */
export function parseTuning(s: string | null): Record<string, number | number[]> | undefined {
  if (!s) return undefined;
  let o: unknown;
  try {
    o = JSON.parse(s);
  } catch {
    return undefined;
  }
  if (!o || typeof o !== 'object') return undefined;
  const out: Record<string, number | number[]> = {};
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (k === 'gears' && Array.isArray(v)) out.gears = v.map(Number).map((x) => (Number.isFinite(x) ? x : 0));
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Тест-драйв: нова машина салону, вживана, своя з екрана налаштувань (типи гри 6, 7, 8). */
export type TestDriveKind = 'new' | 'used' | 'setup';
export const TEST_DRIVE_KINDS: TestDriveKind[] = ['new', 'used', 'setup'];
export function testDriveKind(s: string | null | undefined): TestDriveKind | undefined {
  return TEST_DRIVE_KINDS.find((k) => k === s);
}

/**
 * Адреса гри з параметрами `search`, завжди в теці-вході `/nfs5/`. Із головної сторінки (плитка вибору гри) NFS5
 * запускається на `/`, і перехід лише зміною параметрів вів назад у вибір гри (оболонка впізнає гру за теку,
 * `app/registry.ts` `gameFromLocation`). Основа сайту (GitHub Pages — `/hard-truck-web/`) зберігається.
 */
export function gameUrl(search: string, loc: Location = location): string {
  const url = new URL(loc.href);
  url.pathname = url.pathname.replace(/(nfs5\/)?(index\.html)?$/i, '') + 'nfs5/';
  url.search = search;
  url.hash = '';
  return url.toString();
}

/**
 * Фарба машини гравця з меню (fe/paint.ts; ключі заїзду оригіналу `.COLORCONFIG` — кузов, S1, S2, салон,
 * `.STRIPEPACKAGE`, `.RACENUMBER`): кольори 0…255 і пакет смуг 0…7 (0 — без смуг), номер 0…99 чи null — без номера.
 */
export interface DrivePaint {
  colors: { r: number; g: number; b: number }[];
  package: number;
  raceNumber: number | null;
}

const hex = (c: { r: number; g: number; b: number }) => ((((c.r & 255) << 16) | ((c.g & 255) << 8) | (c.b & 255)) >>> 0).toString(16).padStart(6, '0');

/** Фарба → параметр `paint`: `кузов.S1.S2.салон.пакет.номер` (кольори — 6 hex-цифр, номер −1 — без номера). */
export function paintParam(p: DrivePaint | undefined): string | null {
  if (!p || p.colors.length < 4) return null;
  return [...p.colors.slice(0, 4).map(hex), String(p.package | 0), String(p.raceNumber ?? -1)].join('.');
}

/** Параметр `paint` → фарба; зіпсований — undefined. */
export function parsePaint(s: string | null): DrivePaint | undefined {
  const m = /^([0-9a-f]{6})\.([0-9a-f]{6})\.([0-9a-f]{6})\.([0-9a-f]{6})\.(\d+)\.(-?\d+)$/i.exec(s ?? '');
  if (!m) return undefined;
  const colors = m.slice(1, 5).map((h) => {
    const v = parseInt(h, 16);
    return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
  });
  const num = Number(m[6]);
  return { colors, package: Math.min(7, Number(m[5])), raceNumber: num >= 0 && num <= 99 ? num : null };
}
