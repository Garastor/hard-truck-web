/**
 * Текстові файли на кшталт INI (`.tpg`, `.clr`, `.lay`, `.ctr`): `[секція]`, `ключ=значення`, коментарі `;`.
 * Ключі й секції — малими літерами.
 */
export type Ini = Map<string, Map<string, string>>;

export function parseIni(data: Uint8Array | string): Ini {
  const text = typeof data === 'string' ? data : new TextDecoder('latin1').decode(data);
  const out: Ini = new Map();
  let cur = new Map<string, string>();
  out.set('', cur);
  for (const line of text.split(/\r?\n/)) {
    const s = line.replace(/;.*$/, '').trim();
    if (!s) continue;
    const sec = /^\[(.+)\]$/.exec(s);
    if (sec) {
      const name = sec[1].trim().toLowerCase();
      cur = out.get(name) ?? new Map();
      out.set(name, cur);
      continue;
    }
    const eq = s.indexOf('=');
    if (eq > 0) cur.set(s.slice(0, eq).trim().toLowerCase(), s.slice(eq + 1).trim());
  }
  return out;
}

/** Число з секції чи запасне значення. */
export function iniNum(ini: Ini, section: string, key: string, fallback: number): number {
  const s = ini.get(section)?.get(key);
  const n = s === undefined ? NaN : Number(s);
  return Number.isFinite(n) ? n : fallback;
}
