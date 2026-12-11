/**
 * Дальність огляду траси — `Track/<траса>_forward.key` / `_backwards.key` (re/notes/nfs5/look.md §2а; реверс 0x44fb40,
 * 0x44fcb0, 0x44f1a0): u32 версія 1, u32 N, далі N × {i32 зріз, f32 дальність, м}; файл — завжди 400 місць (3208 Б),
 * заповнено перші N, останній запис — зріз 100000 (зазвичай 600 м; industrial_backwards — 399). Дальність — східчаста за зрізом камери (без інтерполяції: запис i, де зріз_i ≤ s < зріз_{i+1}).
 * Опція меню «view distance» (`ADJUSTABLEVIEWDISTANCE`, рівні 0…3) множить її на 0,5 / 0,67 / 0,83 / 1,0, не менше
 * 50 м. Дальністю гра відсікає об'єкти траси ((відстань − радіус) ≥ D) і зважує частинки; туман і небо від неї не
 * залежать. Без файлу — 600.
 */
export interface ViewKey {
  slices: Int32Array;
  distances: Float32Array;
}

/** Множники дальності за рівнем опції (таблиця 0x5ce90c). */
export const VIEW_LEVELS = [0.5, 0.67, 0.83, 1.0];
/** Найменша дальність, м. */
export const VIEW_MIN = 50;
/** Дальність без файлу ключів, м. */
export const VIEW_DEFAULT = 600;

export function parseViewKey(d: Uint8Array): ViewKey {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const version = v.getUint32(0, true);
  if (version !== 1) throw new Error(`.key: версія ${version}`);
  const n = v.getUint32(4, true);
  if (8 + n * 8 > d.byteLength) throw new Error(`.key: ${n} записів не вміщаються в ${d.byteLength} Б`);
  const slices = new Int32Array(n);
  const distances = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    slices[i] = v.getInt32(8 + i * 8, true);
    distances[i] = v.getFloat32(12 + i * 8, true);
  }
  return { slices, distances };
}

/** Дальність огляду на зрізі `slice` за рівнем опції (0…3; типово 3 — повна). */
export function viewDistanceAt(key: ViewKey | null, slice: number, level = 3): number {
  let d = VIEW_DEFAULT;
  if (key && key.slices.length) {
    let i = 0;
    while (i + 1 < key.slices.length && key.slices[i + 1] <= slice) i++;
    d = key.distances[i];
  }
  return Math.max(VIEW_MIN, VIEW_LEVELS[Math.max(0, Math.min(3, level))] * d);
}

/** Файли ключів дальності в GameData (регістр — як у грі). */
export const VIEW_KEY_FILES = [
  'Alps_backwards', 'alps_forward', 'autobahn_backwards', 'autobahn_forward', 'canyon_backwards', 'canyon_forward',
  'castle_backwards', 'castle_forward', 'coastal_backwards', 'coastal_forward', 'farmland_backwards', 'farmland_forward',
  'foothills_backwards', 'foothills_forward', 'forest_backwards', 'forest_forward', 'industrial_backwards',
  'industrial_forward', 'Monaco1_backwards', 'Monaco1_forward', 'Monaco2_backwards', 'Monaco2_forward',
  'Monaco3_backwards', 'Monaco3_forward', 'Monaco4_backwards', 'Monaco4_forward', 'Monaco5_backwards', 'Monaco5_forward',
].map((n) => `Track/${n}.key`);
