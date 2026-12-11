/**
 * Кінець ери й кімната перемоги (`endofera.lay`, `VictoryRoom.lay`) — те, що малює exe, а не макет (реверс —
 * re/notes/nfs5/look.md §6п; рецепт — Docs/nfs5/look.md §10в).
 *
 * - **Призова машина ери** (`PrizeCars.Car`, 0x502500 / 0x5048d0): запис `nfs5.trn` з ерою @4 = рядок ери (521…523)
 *   і u16 @0xE4 = 2 — це призова гонка ери; машина — u16 @0x10C (номер `nfs5.car`); немає такого — @0x10C першого
 *   запису. Колір — перший запис палітри машини в `nfs5.car`: кузов @0x3EC, S1 @0x3F0, S2 @0x3F4, салон @0x530
 *   (u32 ARGB, байти — у порядку A R G B). Пакет смуг 0, номера немає (*гіпотеза*: accessor повертає 0 і −1).
 * - **Фони** (0x4ff1f0): `Art/C|G|M` + `1` — розмите фото ери, `2` — різке, 640×480 з 20 плиток. Спершу «1»
 *   непрозоро, потім «2» з альфою (таблиця `eraBackdrop`). `E1/E2` exe не вживає.
 * - **Блимання** (лише поки йде «флікбук»): фаза — кадр флікбука & 1. 12 чвертей дуг (`curves`, `curves2`) навколо
 *   (320, 250) і 8 ліній, колір 0xFFFFB400.
 * - **Ролик** 416×348 у (112, 78) — в овальній масці (`MovieOval`: `al00`, `al04`, `kill` у дзеркалах; *гіпотеза*:
 *   рамка лише пише глибину й маскує ролик), поверх — дуги `movieline` у 4 чвертях.
 */
import type { FileSource } from '@shared/source';
import { parseFsh, type Fsh } from '../formats/fsh';
import type { CarPaint, Rgb } from './carPaint';

// ---------------------------------------------------------------- призова машина

const TRN_RECORD = 3392;
const CAR_RECORD = 1648;
/** Рядок першої ери (класична; 522 золота, 523 сучасна). */
export const ERA_STRING0 = 521;

/** Номер призової машини ери 0…2 (`nfs5.car`), з байтів `FEData/Data/nfs5.trn`; null — подій немає. */
export function prizeCarId(trn: Uint8Array, era: number): number | null {
  const v = new DataView(trn.buffer, trn.byteOffset, trn.byteLength);
  const n = Math.floor(trn.length / TRN_RECORD);
  if (!n) return null;
  for (let i = 0; i < n; i++) {
    const o = i * TRN_RECORD;
    if (v.getUint32(o + 4, true) === ERA_STRING0 + era && v.getUint16(o + 0xe4, true) === 2) return v.getUint16(o + 0x10c, true);
  }
  return v.getUint16(0x10c, true);
}

/** Призова машина: номер, модель (`crp` з `nfs5.car`), стиль `.tpg` і фарба для `buildCar`. */
export interface PrizeCar {
  id: number;
  crp: string;
  style: number;
  paint: CarPaint;
}

/** Перший запис палітри машини `id` у `nfs5.car`: [кузов, S1, S2, салон]. */
export function carDbColors(carDb: Uint8Array, id: number): Rgb[] | null {
  for (let o = 0; o + CAR_RECORD <= carDb.length; o += CAR_RECORD) {
    if (carDb[o] + carDb[o + 1] * 256 !== id) continue;
    const rgb = (x: number): Rgb => ({ r: carDb[o + x + 1], g: carDb[o + x + 2], b: carDb[o + x + 3] });
    return [rgb(0x3ec), rgb(0x3f0), rgb(0x3f4), rgb(0x530)];
  }
  return null;
}

/** Призова машина ери 0…2 з байтів `nfs5.trn` і `nfs5.car` (null — немає). */
export function prizeCar(trn: Uint8Array, carDb: Uint8Array, era: number): PrizeCar | null {
  const id = prizeCarId(trn, era);
  if (id === null) return null;
  for (let o = 0; o + CAR_RECORD <= carDb.length; o += CAR_RECORD) {
    if (carDb[o] + carDb[o + 1] * 256 !== id) continue;
    let e = o + 0x7f;
    while (e < o + 0x7f + 50 && carDb[e]) e++;
    const crp = new TextDecoder('latin1').decode(carDb.subarray(o + 0x7f, e));
    const colors = carDbColors(carDb, id)!;
    return { id, crp, style: carDb[o + 0x1c0], paint: { colors, package: 0, license: null, raceNumber: null } };
  }
  return null;
}

// ---------------------------------------------------------------- фони ер

/** Картинки ер: [розмита, різка] для ери 0…2. */
export const ERA_ART: readonly [string, string][] = [['C1', 'C2'], ['G1', 'G2'], ['M1', 'M2']];

/** Шар фону: картинка (`C1`…`M2`) і альфа 0…1. */
export interface EraLayer {
  art: string;
  alpha: number;
}

/**
 * Шари фону кінця ери (0x4ff1f0): `f` — кадр «флікбука» (може бути дробовим), `n` — кадр, з якого йдуть роки нової
 * ери (у фіналі гри 0), `total` — усього кадрів; `f ≥ total` — флікбук скінчився (лише різка нова ера).
 */
export function eraBackdrop(oldEra: number, newEra: number, f: number, n: number, total: number): EraLayer[] {
  const [o1, o2] = ERA_ART[Math.max(0, Math.min(2, oldEra))];
  const [n1, n2] = ERA_ART[Math.max(0, Math.min(2, newEra))];
  const ramp = (a: number, b: number) => (f <= a ? 0 : f >= b ? 1 : (f - a) / (b - a));
  if (f >= total) return [{ art: n2, alpha: 1 }];
  if (f < 0.9 * n) return [{ art: o1, alpha: 1 }, { art: o2, alpha: ramp(0.1 * n, 0.3 * n) }];
  if (f < 1.1 * n) return [{ art: n1, alpha: 1 }, { art: o2, alpha: 1 - ramp(0.9 * n, 1.1 * n) }];
  return [{ art: n1, alpha: 1 }, { art: n2, alpha: ramp(1.1 * n, n + 0.4 * (total - n)) }];
}

// ---------------------------------------------------------------- блимання

/** Колір дуг і ліній (0xFFFFB400). */
export const ERA_FLASH_COLOR = '#ffb400';

/** Дуга: картинка 0 `curves`, 1 `curves2`[0], 2 `curves2`[1]; дзеркало 1 — по x, 2 — по y, 3 — обидва (*гіпотеза*). */
export interface EraArc {
  x: number;
  y: number;
  image: 0 | 1 | 2;
  mirror: 0 | 1 | 2 | 3;
}

/** 12 дуг (0x5b8268): чверті трьох кіл навколо (320, 250). */
export const ERA_ARCS: readonly EraArc[] = [
  { x: 113, y: 75, image: 0, mirror: 0 }, { x: 168, y: 120, image: 1, mirror: 0 }, { x: 213, y: 158, image: 2, mirror: 0 },
  { x: 320, y: 75, image: 0, mirror: 1 }, { x: 320, y: 120, image: 1, mirror: 1 }, { x: 320, y: 158, image: 2, mirror: 1 },
  { x: 113, y: 250, image: 0, mirror: 2 }, { x: 168, y: 250, image: 1, mirror: 2 }, { x: 213, y: 250, image: 2, mirror: 2 },
  { x: 320, y: 250, image: 0, mirror: 3 }, { x: 320, y: 250, image: 1, mirror: 3 }, { x: 320, y: 250, image: 2, mirror: 3 },
];

/** Які дуги видно у фазі 0 і 1 (0x5b8388). */
export const ERA_ARC_PHASES: readonly (readonly number[])[] = [
  [0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0],
  [1, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1],
];

/** 8 ліній {x0, y0, x1, y1} (0x5b8418), щонайменше 1 пкс; фаза 0 — перші 4, фаза 1 — останні 4 (0x5b8498). */
export const ERA_LINES: readonly [number, number, number, number][] = [
  [112, 250, 168, 250], [472, 250, 528, 250], [320, 120, 320, 382], [213, 250, 427, 250],
  [320, 75, 320, 120], [320, 380, 320, 427], [320, 158, 320, 343], [168, 250, 464, 250],
];

// ---------------------------------------------------------------- ролик

/** Віконце ролика (0x5b8238). */
export const ERA_MOVIE_RECT = { x: 112, y: 78, w: 416, h: 348 };
/** Тривалість ролика за закритою ерою, с (2560 / 2560 / 3840 тактів по 128/с); поява й згасання — по 5 с. */
export const ERA_MOVIE_SECONDS = [20, 20, 30];
export const ERA_MOVIE_FADE = 5;

/** Альфа ролика через `t` с від його початку для закритої ери `era`. */
export function eraMovieAlpha(t: number, era: number): number {
  const d = ERA_MOVIE_SECONDS[Math.max(0, Math.min(2, era))];
  if (t <= 0 || t >= d) return 0;
  return Math.min(1, t / ERA_MOVIE_FADE, (d - t) / ERA_MOVIE_FADE);
}

// ---------------------------------------------------------------- малювання

/** Шматки маски `MovieOval`: картинка за іменем (`al00`, `al04`, `kill` 128×128) і місця (x, y, дзеркало). */
const OVAL_PIECES: readonly { name: string; size: number; at: [number, number, number][] }[] = [
  { name: 'kill', size: 128, at: [[192, 136, 0], [320, 136, 0], [192, 252, 0], [320, 252, 0]] },
  { name: 'al00', size: 0, at: [[160, 72, 0], [320, 72, 1], [160, 368, 2], [320, 368, 3]] },
  { name: 'al04', size: 0, at: [[113, 136, 0], [448, 136, 1], [113, 252, 2], [448, 252, 3]] },
];
const MOVIELINE_AT: readonly [number, number, number][] = [[112, 76, 0], [320, 76, 1], [112, 252, 2], [320, 252, 3]];

function fshCanvas(f: Fsh, i: number): HTMLCanvasElement {
  const im = f.images[i];
  const c = document.createElement('canvas');
  c.width = im.width;
  c.height = im.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(im.rgba), im.width, im.height), 0, 0);
  return c;
}

function mirrored(g: CanvasRenderingContext2D, img: CanvasImageSource, x: number, y: number, w: number, h: number, mirror: number): void {
  g.save();
  g.translate(x + (mirror & 1 ? w : 0), y + (mirror & 2 ? h : 0));
  g.scale(mirror & 1 ? -1 : 1, mirror & 2 ? -1 : 1);
  g.drawImage(img, 0, 0, w, h);
  g.restore();
}

/** Тонування картинки кольором (дуги в даних білі з альфою). */
function tinted(src: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

/** Графіка кінця ери, готова до малювання на канві меню 640×480. */
export interface EndOfEraArt {
  /** Фон за шарами `eraBackdrop`. */
  drawBackdrop(g: CanvasRenderingContext2D, layers: EraLayer[]): void;
  /** Дуги й лінії, що блимають, для кадру флікбука `frame` (малювати лише поки він іде). */
  drawFlash(g: CanvasRenderingContext2D, frame: number): void;
  /** Ролик в овальній масці з альфою `alpha` і дуги `movieline` поверх. */
  drawMovie(g: CanvasRenderingContext2D, movie: CanvasImageSource | null, alpha: number): void;
}

/** Файли графіки кінця ери (шляхи джерела). */
export const END_OF_ERA_FILES = [
  ...ERA_ART.flat().map((n) => `FEData/Art/${n}.fsh`),
  'FEData/Art/MovieOval.fsh', 'FEData/Art/curves.fsh', 'FEData/Art/curves2.fsh', 'FEData/Art/movieline.fsh',
];

/** Завантажити графіку кінця ери (фони трьох ер, дуги, маску й рамку ролика). */
export async function loadEndOfEraArt(source: FileSource): Promise<EndOfEraArt> {
  const read = async (n: string) => parseFsh(await source.read(`FEData/Art/${n}.fsh`));
  const backdrops = new Map<string, HTMLCanvasElement>();
  await Promise.all(
    ERA_ART.flat().map(async (n) => {
      const f = await read(n);
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 480;
      const g = c.getContext('2d')!;
      f.images.forEach((im, i) => g.drawImage(fshCanvas(f, i), im.x, im.y));
      backdrops.set(n, c);
    }),
  );
  const [curves, curves2, oval, line] = await Promise.all(['curves', 'curves2', 'MovieOval', 'movieline'].map(read));
  const arcs = [tinted(fshCanvas(curves, 0), ERA_FLASH_COLOR), ...[0, 1].map((i) => tinted(fshCanvas(curves2, i), ERA_FLASH_COLOR))];
  const movieline = fshCanvas(line, 0);
  // Маска овалу: об'єднання шматків `MovieOval` на своїх місцях.
  const mask = document.createElement('canvas');
  mask.width = 640;
  mask.height = 480;
  const mg = mask.getContext('2d')!;
  for (const p of OVAL_PIECES) {
    const i = oval.images.findIndex((im) => im.name.trim() === p.name && (!p.size || im.width === p.size));
    if (i < 0) continue;
    const c = fshCanvas(oval, i);
    for (const [x, y, m] of p.at) mirrored(mg, c, x, y, c.width, c.height, m);
  }
  const work = document.createElement('canvas');
  work.width = 640;
  work.height = 480;
  const wg = work.getContext('2d')!;
  return {
    drawBackdrop(g, layers) {
      g.save();
      for (const l of layers) {
        const c = backdrops.get(l.art);
        if (!c || l.alpha <= 0) continue;
        g.globalAlpha = Math.min(1, l.alpha);
        g.drawImage(c, 0, 0);
      }
      g.restore();
    },
    drawFlash(g, frame) {
      const phase = Math.floor(frame) & 1;
      ERA_ARCS.forEach((a, i) => {
        if (!ERA_ARC_PHASES[phase][i]) return;
        const c = arcs[a.image];
        mirrored(g, c, a.x, a.y, c.width, c.height, a.mirror);
      });
      g.save();
      g.fillStyle = ERA_FLASH_COLOR;
      for (const [x0, y0, x1, y1] of ERA_LINES.slice(phase * 4, phase * 4 + 4))
        g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.max(1, Math.abs(x1 - x0)), Math.max(1, Math.abs(y1 - y0)));
      g.restore();
    },
    drawMovie(g, movie, alpha) {
      if (!movie || alpha <= 0) return;
      const r = ERA_MOVIE_RECT;
      wg.clearRect(0, 0, 640, 480);
      wg.globalCompositeOperation = 'source-over';
      wg.drawImage(movie, r.x, r.y, r.w, r.h);
      wg.globalCompositeOperation = 'destination-in';
      wg.drawImage(mask, 0, 0);
      wg.globalCompositeOperation = 'source-over';
      g.save();
      g.globalAlpha = Math.min(1, alpha);
      g.drawImage(work, 0, 0);
      g.restore();
      for (const [x, y, m] of MOVIELINE_AT) mirrored(g, movieline, x, y, movieline.width, movieline.height, m);
    },
  };
}
