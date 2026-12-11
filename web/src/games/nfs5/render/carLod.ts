import * as THREE from 'three';

/**
 * Рівень деталізації машини в грі, як в оригіналі (re/notes/nfs5/look.md §2б, реверс 0x439f90): не за метрами, а за
 * розміром машини на екрані S — сума довжин двох ребер габариту (3·півширини поперек і 2·півдовжини вздовж; ×3 — так
 * в оригіналі) у пікселях, зведених до ширини 640.
 *
 * - S ≤ 3 — машина не малюється (`null`).
 * - База b = {3, 3, 2}[CarDetail]; трафік (моделі з ≤ 3 рівнями, прапорець 0x10 — гіпотеза) — b = 0.
 * - t = max(0, 1 − √S·0,09765625) (≈ 1 − √(S/120)), y = t·(N − b − 1), не трафік — y = y(y+1)/2;
 *   lod = b + round(y − 0,5) (до парного), ≤ 6 (CarDetail ≤ 1) / ≤ 5 (CarDetail 2), ≤ N − 1.
 * - N — кількість рівнів у `.crp` + 1 (звичайні машини 7, трафік 4).
 *
 * lod — індекс меша: рівень `.crp` = lod + 1.
 */
export function carLodIndex(s: number, detail: 0 | 1 | 2, n: number): number | null {
  if (s <= 3) return null;
  const traffic = n < 7;
  const b = traffic ? 0 : detail === 2 ? 2 : 3;
  const t = Math.max(0, 1 - Math.sqrt(s) * 0.09765625);
  let y = t * (n - b - 1);
  if (!traffic) y = (y * (y + 1)) / 2;
  let lod = b + roundEven(y - 0.5);
  lod = Math.min(lod, detail === 2 ? 5 : 6, n - 1);
  return Math.max(0, lod);
}

/** Округлення до найближчого, половина — до парного (FISTP). */
function roundEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/**
 * S машини з габаритом `box` (в осях машини) у камері: P0 = (a, y, c), P1 = (−2a, y, c), P2 = (a, y, −c) від
 * центру габариту. Камера всередині габариту — `Infinity` (вид з кабіни), точка позаду камери — теж.
 */
export function carScreenSize(camera: THREE.Camera, matrixWorld: THREE.Matrix4, box: THREE.Box3): number {
  const c = box.getCenter(P[0]);
  const a = (box.max.x - box.min.x) / 2;
  const l = (box.max.z - box.min.z) / 2;
  const cx = c.x;
  const cy = c.y;
  const cz = c.z;
  P[0].set(cx + a, cy, cz + l);
  P[1].set(cx - 2 * a, cy, cz + l);
  P[2].set(cx + a, cy, cz - l);
  const aspect = (camera as THREE.PerspectiveCamera).aspect ?? 1;
  for (const p of P) {
    p.applyMatrix4(matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    if (p.z > -0.05) return Infinity;
    p.applyMatrix4(camera.projectionMatrix);
    p.set(p.x * 320, (p.y * 320) / aspect, 0);
  }
  return P[1].distanceTo(P[0]) + P[2].distanceTo(P[0]);
}
