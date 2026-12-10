/**
 * Кольори фарби машини `CarModel/<машина>.clr` (INI): `[sectionN]` з 1 — варіант фарби; у секції `stripepackage`
 * (0 — без смуг, 2 — зі смугами; гіпотеза) і чотири кольори `colorK` двома способами: `.h/.s/.v` (0–255) і
 * `.r/.g/.b`. color1 — основний колір кузова, color2 — смуги (зазвичай червоний), color3 і color4 — додаткові
 * (у більшості машин чорний і сірий 98,99,100). Docs/nfs5/formats.md.
 */
import { iniNum, parseIni } from './ini';

export interface ClrColor {
  h: number;
  s: number;
  v: number;
  r: number;
  g: number;
  b: number;
}

export interface ClrSection {
  stripePackage: number;
  /** color1…color4 (індекс з 0). */
  colors: ClrColor[];
}

export function parseClr(data: Uint8Array | string): ClrSection[] {
  const ini = parseIni(data);
  const out: ClrSection[] = [];
  for (let i = 1; ini.has(`section${i}`); i++) {
    const s = `section${i}`;
    const colors: ClrColor[] = [];
    const sec = ini.get(s)!;
    for (let k = 1; sec.has(`color${k}.r`) || sec.has(`color${k}.h`); k++) {
      const c = (f: string) => iniNum(ini, s, `color${k}.${f}`, 0);
      const hsv = { h: c('h'), s: c('s'), v: c('v') };
      // Без RGB (postship.clr) — з HSV: у файлах RGB збігається з HSV, де тон 0–255 = 0–360°.
      const rgb = sec.has(`color${k}.r`) ? { r: c('r'), g: c('g'), b: c('b') } : hsvToRgb(hsv.h, hsv.s, hsv.v);
      colors.push({ ...hsv, ...rgb });
    }
    out.push({ stripePackage: iniNum(ini, s, 'stripepackage', 0), colors });
  }
  return out;
}

/** HSV (усе 0–255) → RGB 0–255. */
export function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const hh = ((h / 255) * 6) % 6;
  const ss = s / 255;
  const vv = v / 255;
  const c = vv * ss;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = vv - c;
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  const to = (u: number) => Math.round((u + m) * 255);
  return { r: to(r), g: to(g), b: to(b) };
}
