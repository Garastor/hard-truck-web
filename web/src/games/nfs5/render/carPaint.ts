/**
 * Фарба кузова NFS5. Текстури кузова (exterior.fsh у CRP машини) світло-сірі (≈ 220) з тінями й лініями панелей, а
 * **альфа кодує зону фарби** (на всіх машинах ті самі рівні):
 * - 204 — основний колір (color1 `.clr`);
 * - смуги (маски однакові в усіх машин): центр капота й даху — 153 (проміжок між смугами), 230 (дві широкі смуги),
 *   179 і 77 (тонкі облямівки); боки — 166 (смуга) і 77 (поріг);
 * - 255 — не фарбується (хром, фари, ґрати); 0 — прозоре (колісні арки).
 * Зона фарбується множенням текстури на колір (як Direct3D MODULATE): біла фарба лишає текстуру як є.
 *
 * ГІПОТЕЗА (реверс `Porsche.exe` ще не підтвердив): яка смуга якого кольору при `stripepackage`. Зараз: без смуг
 * (stripepackage 0) усі зони — color1; зі смугами (2) — широкі смуги 230 і бічна 166 — color2, тонкі облямівки
 * 179/77 — color3, проміжок 153 — color1. Таблиця `STRIPE_ZONES` — єдине місце, яке правити.
 */
import type { FileSource } from '@shared/source';
import { parseClr, type ClrSection } from '../formats/clr';

export interface CarPaint {
  section: ClrSection;
}

/**
 * Фарба машини `crp` секції `color` (з 0) з `CarModel/<crp>.clr` — для `buildCar(…, { paint })`. Немає файлу (16
 * машин без `.clr`) чи секції — null: текстура як є.
 */
export async function loadCarPaint(source: FileSource, crp: string, color = 0): Promise<CarPaint | null> {
  const raw = await source.read(`CarModel/${crp}.clr`).catch(() => null);
  if (!raw) return null;
  const sections = parseClr(raw);
  const section = sections[Math.max(0, Math.min(color, sections.length - 1))];
  return section ? { section } : null;
}

/** Альфа → номер кольору `.clr` (з 0) для машин зі смугами. */
export const STRIPE_ZONES: Record<number, number> = { 204: 0, 153: 0, 230: 1, 166: 1, 179: 2, 77: 2 };

/** Найближча зона: альфа в текстурах буває ±2 від рівня (згладжування країв). */
function zoneOf(a: number): number | null {
  if (a < 40 || a > 250) return null;
  let best: number | null = null;
  let dist = 4;
  for (const k of Object.keys(STRIPE_ZONES)) {
    const d = Math.abs(Number(k) - a);
    if (d < dist) {
      dist = d;
      best = Number(k);
    }
  }
  return best;
}

/** Пофарбувати пікселі RGBA на місці; альфу пофарбованих ставимо 255 (вона була маскою, не прозорістю). */
export function paintPixels(px: Uint8ClampedArray, paint: CarPaint): void {
  const { colors, stripePackage } = paint.section;
  if (!colors.length) return;
  for (let i = 0; i < px.length; i += 4) {
    const zone = zoneOf(px[i + 3]);
    if (zone === null) continue;
    const c = colors[stripePackage ? Math.min(STRIPE_ZONES[zone], colors.length - 1) : 0];
    px[i] = (px[i] * c.r) / 255;
    px[i + 1] = (px[i + 1] * c.g) / 255;
    px[i + 2] = (px[i + 2] * c.b) / 255;
    px[i + 3] = 255;
  }
}
