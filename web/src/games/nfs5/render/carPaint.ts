/**
 * Фарба машини NFS5, як в оригіналі (реверс `Porsche.exe` 0x443760, 0x443db0, 0x444130, 0x444880;
 * re/notes/nfs5/look.md §6о). Оригінал фарбує на CPU, коли збирає сторінки текстур машини.
 *
 * - **Альфа пікселя — номер смуги** 0…17: q = ⌊(α+1)·20/256⌋; q ∈ {0, 10, 20} (α 0…11, 127…139, 255) — піксель як є
 *   (прозоре, скло, хром); q 11…19 → смуга 19 − q, q 1…9 → 18 − q. Рівні в даних: 204 — смуга 3 (кузов), 230 — 1
 *   (широкі смуги), 153 — 7, 179 — 5, 77 — 12, 166 — 6 (бічна), салон 50/51 — 14/15.
 * - **Колір смуги** — один із чотирьох кольорів машини: 0 кузов, 1 S1, 2 S2, 3 салон. Який — пакет смуг
 *   `CarModel/packages.ini` (`[packageN] bandK=1|2`; номер пакета машини з 0 → секція N+1); без пакета всі смуги —
 *   кузов, крім 14 і 15 — салон. `[styleN] stripe=1` у `.tpg` — смуга 6 кольором S1.
 * - **Піксель** = колір смуги × R текстури / 256 (текстура — сіра маска), альфа 255.
 * - **Номери**: картинка `[fileN.xxxx] license=1` (номерний знак, `license.ffn`, чорний текст по центру) і
 *   `racedecal=1` (гоночний номер, `RaceDecal.ffn`: «0N» для N < 10; кузов світлий (V ≥ 190) — заливка чорна з білим
 *   контуром, інакше навпаки).
 *
 * Кольори — з `.clr` (color1…4 = кузов, S1, S2, салон; збігаються з палітрою `nfs5.car`) чи задані прямо.
 * ГІПОТЕЗИ: `stripepackage` у `.clr` — номер пакета з 0; фарбуються лише `exterior`, `interior`, `extint` (оригінал —
 * кожну картинку з `tint` ≠ 0, але тоді вбудовані тіні трафіку стали б непрозорими); ваги перехідних індексів
 * `RaceDecal.ffn` — лінійні.
 */
import type { FileSource } from '@shared/source';
import { parseClr, type ClrSection } from '../formats/clr';
import { parseFfn, type Ffn } from '../formats/ffn';
import { parseIni, type Ini } from '../formats/ini';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Спільні файли фарби (`CarModel/packages.ini`, `license.ffn`, `RaceDecal.ffn`) — `loadPaintKit` один раз. */
export interface PaintKit {
  /** Пакети смуг: [номер пакета з 0][смуга 0…17] → колір 0…3. */
  packages: Uint8Array[];
  license: Ffn | null;
  raceDecal: Ffn | null;
}

export interface CarPaint {
  /** Секція `.clr`: кольори color1…4 і `stripepackage` (номер пакета, гіпотеза). */
  section?: ClrSection | null;
  /** Кольори прямо (кузов, S1, S2, салон) — замість секції `.clr` (напр. палітра `nfs5.car`). */
  colors?: Rgb[];
  /** Номер пакета смуг з 0 (0 — без смуг); без нього — `section.stripePackage`. */
  package?: number;
  /** Номерний знак (в оригіналі — ім'я профілю гравця); null — порожній. */
  license?: string | null;
  /** Гоночний номер; null чи < 0 — без номера. Картинки `racedecal` видно лише з `CarLook.race`. */
  raceNumber?: number | null;
  /** Спільні файли; без них — `loadPaintKit` раніше (кеш модуля), інакше пакетів і номерів немає. */
  kit?: PaintKit | null;
}

/** Кількість смуг. */
export const BANDS = 18;
/** Смуги салону без пакета (типове значення 3 для band14/15, 0x443760). */
const INTERIOR_BANDS = [14, 15];
/** Межа яскравості кузова (V) для кольорів гоночного номера. */
const DECAL_LIGHT_V = 190;

let cachedKit: PaintKit | null = null;

/** Пакети смуг з `packages.ini`: `[header] count`, `[packageN] bandK=…` (K 0…17). */
export function parsePackages(ini: Ini): Uint8Array[] {
  const count = Number(ini.get('header')?.get('count') ?? 0);
  const out: Uint8Array[] = [];
  for (let n = 1; n <= count; n++) {
    const sec = ini.get(`package${n}`);
    const bands = new Uint8Array(BANDS);
    for (const b of INTERIOR_BANDS) bands[b] = 3;
    for (let k = 0; k < BANDS; k++) {
      const v = sec?.get(`band${k}`);
      if (v !== undefined) bands[k] = Math.max(0, Math.min(3, Number(v) | 0));
    }
    out.push(bands);
  }
  return out;
}

/** Завантажити спільні файли фарби (і запам'ятати як типові для `buildCar`). */
export async function loadPaintKit(source: FileSource): Promise<PaintKit> {
  const read = (p: string) => source.read(`CarModel/${p}`).catch(() => null);
  const [pk, lic, rd] = await Promise.all([read('packages.ini'), read('license.ffn'), read('RaceDecal.ffn')]);
  const safe = (d: Uint8Array | null) => {
    try {
      return d ? parseFfn(d) : null;
    } catch {
      return null;
    }
  };
  cachedKit = { packages: pk ? parsePackages(parseIni(pk)) : [], license: safe(lic), raceDecal: safe(rd) };
  return cachedKit;
}

/** Спільні файли, завантажені раніше (`loadPaintKit`), чи null. */
export function paintKit(): PaintKit | null {
  return cachedKit;
}

/**
 * Фарба машини `crp` секції `color` (з 0) з `CarModel/<crp>.clr` — для `buildCar(…, { paint })`; завантажує й
 * спільні файли. Немає файлу (16 машин без `.clr`) чи секції — null: текстура як є.
 */
export async function loadCarPaint(
  source: FileSource,
  crp: string,
  color = 0,
  extra: Omit<CarPaint, 'section' | 'kit'> = {},
): Promise<CarPaint | null> {
  const [raw, kit] = await Promise.all([source.read(`CarModel/${crp}.clr`).catch(() => null), cachedKit ?? loadPaintKit(source)]);
  if (!raw) return null;
  const sections = parseClr(raw);
  const section = sections[Math.max(0, Math.min(color, sections.length - 1))];
  return section ? { ...extra, section, kit } : null;
}

/** Кольори машини: кузов, S1, S2, салон (бракує — кузов). */
export function paintColors(paint: CarPaint): Rgb[] {
  const src: Rgb[] = paint.colors ?? paint.section?.colors ?? [];
  const body = src[0] ?? { r: 255, g: 255, b: 255 };
  return [0, 1, 2, 3].map((i) => src[i] ?? body);
}

/**
 * Колір кожної смуги (18 × RGB) для машини: пакет (`package` чи `stripepackage`) з `kit.packages`, `stripe` —
 * `[styleN] stripe=1` у `.tpg` (смуга 6 — S1).
 */
export function bandColors(paint: CarPaint, stripe = false): Uint8Array {
  const kit = paint.kit ?? cachedKit;
  const num = paint.package ?? paint.section?.stripePackage ?? 0;
  let bands = kit?.packages[num];
  if (!bands) {
    bands = new Uint8Array(BANDS);
    for (const b of INTERIOR_BANDS) bands[b] = 3;
  }
  const colors = paintColors(paint);
  const out = new Uint8Array(BANDS * 3);
  for (let k = 0; k < BANDS; k++) {
    const c = colors[stripe && k === 6 ? 1 : bands[k]];
    out.set([c.r, c.g, c.b], k * 3);
  }
  return out;
}

/** Смуга за альфою (0…17) чи null — піксель не фарбується. */
export function bandOf(alpha: number): number | null {
  const q = Math.floor(((alpha + 1) * 20) / 256);
  if (q === 0 || q === 10 || q >= 20) return null;
  return q >= 11 ? 19 - q : 18 - q;
}

/** Пофарбувати пікселі RGBA на місці (0x444130): колір смуги × R / 256, альфа 255. */
export function paintPixels(px: Uint8ClampedArray, bands: Uint8Array): void {
  for (let i = 0; i < px.length; i += 4) {
    const b = bandOf(px[i + 3]);
    if (b === null) continue;
    const red = px[i];
    px[i] = (bands[b * 3] * red) >> 8;
    px[i + 1] = (bands[b * 3 + 1] * red) >> 8;
    px[i + 2] = (bands[b * 3 + 2] * red) >> 8;
    px[i + 3] = 255;
  }
}

/** Код символу шрифту: латиниця як є, кирилиця — cp1251 (0xC0–0xFF). */
function glyphCode(ch: string): number {
  const c = ch.charCodeAt(0);
  if (c >= 0x410 && c <= 0x44f) return c - 0x350;
  if (c === 0x401) return 0xa8;
  if (c === 0x451) return 0xb8;
  return c;
}

/**
 * Текст шрифтом `font` по центру прямокутника (x, y, w, h) у пікселях `px` шириною `stride` (0x444880). `color(v)` —
 * колір RGBA для 4-бітного значення пікселя шрифту v 1…15 (0 — не малюється); накладається поверх (source-over).
 */
export function drawFfnText(
  px: Uint8ClampedArray,
  stride: number,
  rect: { x: number; y: number; w: number; h: number },
  font: Ffn,
  text: string,
  color: (v: number) => [number, number, number, number] | null,
): void {
  const glyphs = [...text].map((ch) => font.glyphs.get(glyphCode(ch))).filter((g) => !!g);
  const width = glyphs.reduce((s, g) => s + g.advance, 0);
  let pen = rect.x + Math.floor((rect.w - width) * 0.5);
  const top = rect.y + Math.floor((rect.h - font.lineHeight) * 0.5);
  const height = px.length / 4 / stride;
  for (const g of glyphs) {
    for (let j = 0; j < g.h; j++) {
      for (let i = 0; i < g.w; i++) {
        const v = Math.round(font.alpha[(g.y + j) * font.width + g.x + i] / 17);
        if (!v) continue;
        const c = color(v);
        if (!c || !c[3]) continue;
        const x = pen + g.dx + i;
        const y = top + g.dy + j;
        if (x < rect.x || y < rect.y || x >= rect.x + rect.w || y >= rect.y + rect.h || x >= stride || y >= height) continue;
        const o = (y * stride + x) * 4;
        const a = c[3] / 255;
        px[o] = c[0] * a + px[o] * (1 - a);
        px[o + 1] = c[1] * a + px[o + 1] * (1 - a);
        px[o + 2] = c[2] * a + px[o + 2] * (1 - a);
        px[o + 3] = Math.max(px[o + 3], c[3]);
      }
    }
    pen += g.advance;
  }
}

/** Номерний знак: чорний, 4 біти шрифту — альфа (прапорці 0x09). */
export function licenseColor(v: number): [number, number, number, number] {
  return [0, 0, 0, Math.round((v * 255) / 15)];
}

/**
 * Гоночний номер: 4 біти `RaceDecal.ffn` — індекси (0x594b50): 1 контур, 2–4 контур → тло, 5–8 тло → заливка,
 * 9 заливка, 10–13 заливка → контур, 0 і 14–15 — тло (прозоре). ГІПОТЕЗА: ваги переходів лінійні.
 */
export function raceDecalColor(paint: CarPaint): (v: number) => [number, number, number, number] | null {
  const body = paintColors(paint)[0];
  const light = Math.max(body.r, body.g, body.b) >= DECAL_LIGHT_V;
  const fill: [number, number, number, number] = light ? [0, 0, 0, 255] : [255, 255, 255, 255];
  const edge: [number, number, number, number] = light ? [255, 255, 255, 255] : [0, 0, 0, 255];
  const bg: [number, number, number, number] = [0, 0, 0, 0];
  const mix = (a: number[], b: number[], t: number): [number, number, number, number] => {
    // Колір — від непрозорого кінця (тло прозоре), альфа — лінійно.
    const ca = a[3] ? a : b;
    const cb = b[3] ? b : a;
    return [0, 1, 2, 3].map((k) => (k === 3 ? a[3] + (b[3] - a[3]) * t : ca[k] + (cb[k] - ca[k]) * t)) as [number, number, number, number];
  };
  return (v) => {
    if (v === 1) return edge;
    if (v >= 2 && v <= 4) return mix(edge, bg, (v - 1) / 4);
    if (v >= 5 && v <= 8) return mix(bg, fill, (v - 4) / 5);
    if (v === 9) return fill;
    if (v >= 10 && v <= 13) return mix(fill, edge, (v - 9) / 5);
    return null;
  };
}

/** Текст гоночного номера: «0N» для N < 10. */
export function raceNumberText(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}
