/**
 * Освітлення машини на трасі — `Track/<траса>.map` (INI; реверс `Porsche.exe` 0x4409d0, re/notes/nfs5/look.md §6).
 *
 * `[header]`: кольори з 4 компонент у порядку A,R,G,B — `tint` (множник сонця машини), `ambient` (розсіяного),
 * `interior` (розсіяного салону), `interiordiffuse` (сонця салону), `lightdecal` (наліпок). Типові: tint (1,1,1,1),
 * ambient (1,.3,.3,.3), решта (1,1,1,1).
 * `[sectionN]` (з 0): ділянка слайсів `startslice..endslice` і три текстури відблисків з `<траса>.env` — для
 * відкритої дороги (`textureK.open`) і під навісом (`textureK.covered`); u32 — 4 символи імені (молодший байт
 * перший, пробіли в кінці). `texturesize` (6) і `aspect` (1) — масштаб відблисків. Ключі `texture1`, `clamp*`,
 * `tint1/2`, `scroll*` гра цим кодом не читає (залишки старого формату).
 */
import { parseIni, type Ini } from './ini';

export type Rgb = [number, number, number];

export interface CarLightSection {
  start: number;
  end: number;
  /** Імена текстур `.env` для стадій 1..3 (порожні рядки й «1» — без текстури). */
  open: [string, string, string];
  covered: [string, string, string];
  textureSize: number;
  aspect: number;
}

export interface CarLightMap {
  tint: Rgb;
  ambient: Rgb;
  interior: Rgb;
  interiorDiffuse: Rgb;
  lightDecal: Rgb;
  sections: CarLightSection[];
}

/** 4-символьне ім'я з u32 (молодший байт — перший символ), без пробілів у кінці. */
export function fourCc(v: number): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += String.fromCharCode((v >>> (8 * i)) & 0xff);
  return s.replace(/[\s\0]+$/, '');
}

function argb(ini: Ini, key: string, def: Rgb): Rgb {
  const s = ini.get('header')?.get(key);
  if (!s) return def;
  const n = s.split(',').map(Number);
  return n.length >= 4 && n.every(Number.isFinite) ? [n[1], n[2], n[3]] : def;
}

export function parseCarLightMap(data: Uint8Array | string): CarLightMap {
  const ini = parseIni(data);
  const sections: CarLightSection[] = [];
  for (let i = 0; ini.has(`section${i}`); i++) {
    const s = ini.get(`section${i}`)!;
    const num = (k: string, d: number) => {
      const v = Number(s.get(k));
      return s.has(k) && Number.isFinite(v) ? v : d;
    };
    const tex = (k: string) => (s.has(k) ? fourCc(num(k, 0) >>> 0) : 'ENV0');
    sections.push({
      start: num('startslice', 0),
      end: num('endslice', 0),
      open: [tex('texture1.open'), tex('texture2.open'), tex('texture3.open')],
      covered: [tex('texture1.covered'), tex('texture2.covered'), tex('texture3.covered')],
      textureSize: num('texturesize', 6),
      aspect: num('aspect', 1),
    });
  }
  return {
    tint: argb(ini, 'tint', [1, 1, 1]),
    ambient: argb(ini, 'ambient', [0.3, 0.3, 0.3]),
    interior: argb(ini, 'interior', [1, 1, 1]),
    interiorDiffuse: argb(ini, 'interiordiffuse', [1, 1, 1]),
    lightDecal: argb(ini, 'lightdecal', [1, 1, 1]),
    sections,
  };
}

/** Перша секція, що містить слайс (як 0x441140), чи null. */
export function carLightSection(map: CarLightMap, slice: number): CarLightSection | null {
  return map.sections.find((s) => s.start <= slice && slice <= s.end) ?? null;
}
