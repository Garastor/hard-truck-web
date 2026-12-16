/**
 * Короткі назви машин для табло (підсумок заїзду, рекорди траси): клітинка «АВТО» вузька, і повна назва запису
 * `nfs5.car` (`'93 911 Turbo 3.6 Coupé (964)`) обрізалася до «911 Turbo 3.6» — два різні 911 Turbo 3.6 (964 і 993)
 * ставали однаковими. Тут назва — основа без року, кузова й покоління («911 Turbo 3.6»), а якщо таку саму основу мають
 * інші машини гри, у дужках — найкоротша відмінність: кузов, покоління, рік («911 Turbo 3.6 (964)»,
 * «356 A 1600 (Speedster)», «911 Carrera (Coupé, '94)»): однакова для всієї групи, рік — лише тим, кого кузов і покоління не
 * розрізнили. Власне правило порту — оригінал показує повну назву.
 */
import type { CarRecord } from '../formats/carDb';

/** Слова кузова в кінці назви (перед поколінням у дужках). */
const BODY = /\s+(Cabriolet|Coupé Ferdinand|Coupé|Coupe|Targa|Speedster|Roadster|Hardtop|Convertible D)$/;
const GEN = /\s*\(([^)]+)\)$/;
const YEAR = /^'?(\d{2})\s+/;

export interface CarNameParts {
  /** `'93` (порожньо — назва без року, як у рекордах). */
  year: string;
  base: string;
  body: string;
  gen: string;
}

export function parseCarName(name: string): CarNameParts {
  let s = name.trim();
  const y = YEAR.exec(s);
  const year = y ? `'${y[1]}` : '';
  if (y) s = s.slice(y[0].length);
  const g = GEN.exec(s);
  const gen = g ? g[1] : '';
  if (g) s = s.slice(0, g.index);
  const b = BODY.exec(s);
  const body = b ? b[1] : '';
  if (b) s = s.slice(0, b.index);
  return { year, base: s.trim(), body, gen };
}

type Field = 'body' | 'gen' | 'year';
/** Відмінність групи (однакова для всіх її машин): кузов, покоління, обидва — що першим розрізняє. */
const TRIES: Field[][] = [['body'], ['gen'], ['body', 'gen']];

const keyOf = (p: CarNameParts, f: Field[]) => f.map((k) => p[k]).join('|');
const unique = (ps: CarNameParts[], f: Field[]) => new Set(ps.map((p) => keyOf(p, f))).size === ps.length;
const withFields = (p: CarNameParts, f: Field[]) => {
  const extra = f.map((k) => p[k]).filter(Boolean);
  return extra.length ? `${p.base} (${extra.join(', ')})` : p.base;
};

/** Машини, між якими треба розрізняти: усі машини гравця (без трафіку й міліції), кожна назва — раз. */
function playerNames(cars: readonly CarRecord[]): string[] {
  return [...new Set(cars.filter((c) => c.kind === 0 && c.name.startsWith("'")).map((c) => c.name.trim()))];
}

/**
 * Функція назви для табло за базою `nfs5.car`. Приймає повну назву (`'93 …`), назву без апострофа (`93 …`, рекорди
 * порту) чи без року (рекорди оригіналу): без року однакові машини різних років розрізнити нема чим — тоді без року.
 */
export function carLabeler(cars: readonly CarRecord[]): (name: string) => string {
  const names = playerNames(cars);
  const parts = names.map(parseCarName);
  const label = new Map<string, string>();
  const byBase = new Map<string, number[]>();
  parts.forEach((p, i) => byBase.set(p.base, [...(byBase.get(p.base) ?? []), i]));
  for (const group of byBase.values()) {
    const ps = group.map((i) => parts[i]);
    // Нічого не розрізняє одразу — усі поля, що в групі різні; хто й тоді збігається — ще й рік.
    const f = ps.length < 2 ? [] : TRIES.find((t) => unique(ps, t))
      ?? (['body', 'gen'] as Field[]).filter((k) => new Set(ps.map((p) => p[k])).size > 1);
    group.forEach((i, n) => {
      const same = ps.some((o, m) => m !== n && keyOf(o, f) === keyOf(ps[n], f));
      label.set(names[i], withFields(parts[i], same ? [...f, 'year'] : f));
    });
  }
  return (name: string) => {
    const p = parseCarName(name);
    const full = p.year ? `${p.year} ${name.trim().replace(YEAR, '')}` : '';
    const exact = full ? label.get(full) : undefined;
    if (exact) return exact;
    // Без року: перша машина з такою самою назвою — її відмінність без року.
    const rest = name.trim().replace(YEAR, '');
    const i = names.findIndex((n) => n.replace(YEAR, '') === rest);
    if (i >= 0) {
      const l = label.get(names[i])!;
      const y = parts[i].year;
      return l.replace(new RegExp(`(, )?${y}\\)$`), ')').replace(/ \(\)$/, '');
    }
    return rest;
  };
}
