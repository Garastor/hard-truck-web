/**
 * Пласкі плитки сцен `*.scn` (шахова смуга `FNSH`) — на саме полотно. В оригіналі вершини шаблону підняті на 0,182 м, а
 * гра (`0x482ea0`) ставить їх як є: смуга висить над дорогою на 0,11–0,45 м. ВІДСТУП на прохання користувача: плитку
 * проєктуємо на трикутники дороги під нею й ріжемо за її краєм — лежить і на ухилах, і на зламах полотна. Від
 * мерехтіння — зсув глибини матеріалу (DRAPE_OFFSET), висота точно дорожня.
 */
import * as THREE from 'three';
import type { CrpMesh } from '../formats/crp';

/** polygonOffset матеріалу накладених плиток (factor, units). */
export const DRAPE_OFFSET: [number, number] = [-1, -4];
/** Найбільша відстань полотна від площини плитки, м: далі — інша поверхня (міст, схил, стіна). */
const REACH = 0.6;
/**
 * Найменший cos нахилу трикутника до площини плитки: крутіші (борти, стіни) не фарбуємо. Зворотний бік — теж
 * ні: лицьовий бік дороги в системі гри — векторним добутком униз.
 */
const MIN_UP = 0.7;

/** Чи шаблон — пласка горизонтальна плитка (усі вершини на одній висоті). */
export function isFlatTile(meshes: CrpMesh[]): boolean {
  let y: number | null = null;
  for (const m of meshes)
    for (let i = 1; i < m.positions.length; i += 3) {
      y ??= m.positions[i];
      if (Math.abs(m.positions[i] - y) > 1e-3) return false;
    }
  return y !== null;
}

/** Відрізати від опуклого багатокутника (трійки чисел) частину з sign·p[axis] > sign·limit. */
function clip(poly: number[][], axis: number, limit: number, sign: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = sign * (limit - a[axis]);
    const db = sign * (limit - b[axis]);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push(a.map((v, k) => v + (b[k] - v) * t));
    }
  }
  return out;
}

/**
 * Плитка tile (сітка шаблону в його просторі) з матрицею екземпляра place, накладена на поверхні surfaces (у системі
 * гри, як і результат). null — під плиткою немає полотна.
 */
export function drapeTile(tile: CrpMesh, place: THREE.Matrix4, surfaces: CrpMesh[]): CrpMesh | null {
  const T = tile.positions;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < T.length; i += 3) {
    x0 = Math.min(x0, T[i]);
    x1 = Math.max(x1, T[i]);
    z0 = Math.min(z0, T[i + 2]);
    z1 = Math.max(z1, T[i + 2]);
  }
  // UV — лінійна функція (x, z) плитки: з першого її трикутника.
  const U = tile.uvs;
  const ax = T[3] - T[0], az = T[5] - T[2], bx = T[6] - T[0], bz = T[8] - T[2];
  const det = ax * bz - az * bx;
  if (!det) return null;
  const uv = (x: number, z: number, k: number) => {
    const s = ((x - T[0]) * bz - (z - T[2]) * bx) / det;
    const t = (ax * (z - T[2]) - az * (x - T[0])) / det;
    return U[k] + (U[2 + k] - U[k]) * s + (U[4 + k] - U[k]) * t;
  };
  const inv = place.clone().invert();
  const facing = Math.sign(place.determinant());
  const reach = REACH / new THREE.Vector3().setFromMatrixColumn(place, 1).length();
  const positions: number[] = [];
  const uvs: number[] = [];
  // Узбіччя Autobahn у даних — двома однаковими статтями: удруге те саме не накладаємо (матеріал напівпрозорий).
  const seen = new Set<string>();
  const v = new THREE.Vector3();
  for (const m of surfaces) {
    const P = m.positions;
    for (let i = 0; i < P.length; i += 9) {
      let poly: number[][] = [];
      for (let k = 0; k < 9; k += 3) poly.push(v.set(P[i + k], P[i + k + 1], P[i + k + 2]).applyMatrix4(inv).toArray());
      if (poly.every((p) => p[0] <= x0) || poly.every((p) => p[0] >= x1) || poly.every((p) => p[2] <= z0) || poly.every((p) => p[2] >= z1)) continue;
      const key = poly.map((p) => p.map((q) => Math.round(q * 500)).join()).sort().join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      const [a, b, c] = poly;
      const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      if (-n[1] * facing < MIN_UP * Math.hypot(n[0], n[1], n[2])) continue;
      poly = clip(clip(clip(clip(poly, 0, x1, 1), 0, x0, -1), 2, z1, 1), 2, z0, -1);
      if (poly.length < 3 || poly.some((p) => Math.abs(p[1]) > reach)) continue;
      for (let k = 1; k + 1 < poly.length; k++)
        for (const p of [poly[0], poly[k], poly[k + 1]]) {
          positions.push(...v.set(p[0], p[1], p[2]).applyMatrix4(place).toArray());
          uvs.push(uv(p[0], p[2], 0), uv(p[0], p[2], 1));
        }
    }
  }
  if (!positions.length) return null;
  const corners = positions.length / 3;
  let colors: Uint8Array | null = null;
  if (tile.colors) {
    colors = new Uint8Array(corners * 4);
    for (let i = 0; i < colors.length; i++) colors[i] = tile.colors[i & 3];
  }
  return { material: tile.material, positions: new Float32Array(positions), normals: null, uvs: new Float32Array(uvs), colors };
}
