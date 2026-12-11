/**
 * Слайси траси — точки вздовж дороги (додатковий запис `Si` CRP траси, записи по 80 Б; Alps — 2105 штук, крок
 * ≈ 3 м). Номер слайса камери — ключ доріжок атмосфери неба (`Sky/*.bin`) і освітлення машини (`<траса>.map`).
 * Запис: +0x00 u32 (0), +0x04 f32 x, y, z — центр (підтверджено реверсом, re/notes/nfs5/look.md); далі (гіпотеза за
 * даними) +0x10 9 × f32 — напрямки (угору, уперед, убік); +0x34 прапорці; +0x40 4 × f32 (ширини?).
 */
import type { Crp } from './crp';

const RECORD = 80;

/** Центри слайсів у системі гри (до дзеркалення z), [x0, y0, z0, x1, …]. */
export function trackSlices(crp: Crp): Float32Array {
  const si = crp.misc.filter((m) => m.tag === 'Si' && m.length % RECORD === 0 && m.count * RECORD === m.length);
  const rec = si.sort((a, b) => b.count - a.count)[0];
  if (!rec) return new Float32Array(0);
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const out = new Float32Array(rec.count * 3);
  for (let k = 0; k < rec.count; k++) {
    const o = rec.offset + k * RECORD;
    out[k * 3] = v.getFloat32(o + 4, true);
    out[k * 3 + 1] = v.getFloat32(o + 8, true);
    out[k * 3 + 2] = v.getFloat32(o + 12, true);
  }
  return out;
}

/** Найближчий слайс до точки (у системі гри) — як `Porsche.exe` (0x481400): у площині XZ, без висоти. */
export function nearestSlice(slices: Float32Array, x: number, _y: number, z: number): number {
  let best = 0;
  let bd = Infinity;
  for (let k = 0; k < slices.length; k += 3) {
    const dx = slices[k] - x;
    const dz = slices[k + 2] - z;
    const d = dx * dx + dz * dz;
    if (d < bd) {
      bd = d;
      best = k / 3;
    }
  }
  return best;
}

/**
 * Вектори слайсів у системі гри, по 6 на слайс: уперед (+0x1C) і вбік (+0x28). За ними гра зсуває env-відблиски
 * машини: a = (P − центр)·вбік / 6, b = (P − центр)·уперед / 6 (re/notes/nfs5/look.md §6).
 */
export function trackSliceAxes(crp: Crp): Float32Array {
  const si = crp.misc.filter((m) => m.tag === 'Si' && m.length % RECORD === 0 && m.count * RECORD === m.length);
  const rec = si.sort((a, b) => b.count - a.count)[0];
  if (!rec) return new Float32Array(0);
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const out = new Float32Array(rec.count * 6);
  for (let k = 0; k < rec.count; k++) {
    const o = rec.offset + k * RECORD;
    for (let i = 0; i < 3; i++) {
      out[k * 6 + i] = v.getFloat32(o + 0x1c + i * 4, true);
      out[k * 6 + 3 + i] = v.getFloat32(o + 0x28 + i * 4, true);
    }
  }
  return out;
}
