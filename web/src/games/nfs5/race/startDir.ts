/**
 * Напрям руху зі старту заїзду (у координатах файлів траси: x, y, z як у зрізах і `.scn`).
 *
 * Уздовж дороги — вісь `forward` найближчого до лінії старту зрізу, щоб машина ніколи не ставала поперек. Знак —
 * з тригера старту: вектор напряму, якщо тригер його має (`TrackStart.heading`, як є і в `_bstart`), інакше рядок 0
 * матриці, розвернутий для зворотного заїзду (`_bstart` — рядок 0 дивиться за прямим напрямком). Без тригера (кола
 * Монако, skidpad) — нульовий зріз.
 *
 * Чому так: на автобані рядок 0 матриці тригера дивиться поперек дороги (89°), а в зворотних автобані й Coastal —
 * назад (175°), тож машина у вільній їзді ставала поперек чи задом, а маршрут гонки вибирав напрям навмання.
 */
import type { TrackSlice, TrackStart, Vec3 } from '../formats/trackData';

export function startDirection(start: TrackStart | null, slices: readonly TrackSlice[], reverse: boolean): Vec3 | null {
  const rev = reverse ? -1 : 1;
  if (!start) {
    const f = slices[0]?.forward;
    return f ? { x: f.x * rev, y: f.y * rev, z: f.z * rev } : null;
  }
  const hint: Vec3 = start.heading ?? { x: start.forward.x * rev, y: start.forward.y * rev, z: start.forward.z * rev };
  let best = -1;
  let bd = Infinity;
  slices.forEach((s, i) => {
    const d = (s.pos.x - start.pos.x) ** 2 + 4 * (s.pos.y - start.pos.y) ** 2 + (s.pos.z - start.pos.z) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  // Зріз далі ніж 30 м — тригер не на дорозі: лишаємо підказку тригера як є.
  if (best < 0 || bd > 900) return hint;
  const f = slices[best].forward;
  const sign = f.x * hint.x + f.z * hint.z < 0 ? -1 : 1;
  return { x: f.x * sign, y: f.y * sign, z: f.z * sign };
}
