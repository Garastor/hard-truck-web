/**
 * Порядок малювання напівпрозорих статей траси «від дальньої» (re/notes/nfs5/look.md §6т: списки `pr` оригіналу
 * відсортовані за відстанню). Геометрія злита за матеріалом і клітинкою, тож three.js сортує лише цілі сітки; тут —
 * статті всередині злитої сітки: індекси трикутників переставляються, коли камера зрушила далі за `STEP`.
 */
import * as THREE from 'three';

/** Перерахунок, коли камера зрушила далі, м. */
const STEP = 4;

interface Sorted {
  geometry: THREE.BufferGeometry;
  index: Uint32Array;
  /** Статті: центр (x, y, z), перший трикутник і їх кількість (трикутники статті в сітці підряд). */
  arts: { x: number; y: number; z: number; tris: number[]; d: number }[];
}

export interface ArticleSort {
  update(camera: THREE.Vector3): void;
}

/** Сітки з атрибутом `trackArt` (номер статті на вершину) — неіндексовані, як їх збирає mergeGeometry. */
export function articleSort(meshes: THREE.Mesh[]): ArticleSort {
  const list: Sorted[] = [];
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const art = g.getAttribute('trackArt');
    const pos = g.getAttribute('position');
    if (!art || g.index) continue;
    const byArt = new Map<number, Sorted['arts'][number] & { n: number }>();
    for (let v = 0; v < art.count; v += 3) {
      const a = art.getX(v);
      let e = byArt.get(a);
      if (!e) byArt.set(a, (e = { x: 0, y: 0, z: 0, tris: [], d: 0, n: 0 }));
      e.tris.push(v);
      e.x += pos.getX(v);
      e.y += pos.getY(v);
      e.z += pos.getZ(v);
      e.n++;
    }
    if (byArt.size < 2) continue;
    const arts = [...byArt.values()];
    for (const e of arts) {
      e.x /= e.n;
      e.y /= e.n;
      e.z /= e.n;
    }
    const index = new Uint32Array(art.count);
    for (let i = 0; i < index.length; i++) index[i] = i;
    g.setIndex(new THREE.BufferAttribute(index, 1));
    list.push({ geometry: g, index, arts });
  }
  let lastX = Infinity;
  let lastY = Infinity;
  let lastZ = Infinity;
  return {
    update(c) {
      if (Math.hypot(c.x - lastX, c.y - lastY, c.z - lastZ) < STEP) return;
      lastX = c.x;
      lastY = c.y;
      lastZ = c.z;
      for (const s of list) {
        for (const e of s.arts) e.d = (e.x - c.x) ** 2 + (e.y - c.y) ** 2 + (e.z - c.z) ** 2;
        s.arts.sort((a, b) => b.d - a.d);
        let k = 0;
        for (const e of s.arts) {
          for (const t of e.tris) {
            s.index[k++] = t;
            s.index[k++] = t + 1;
            s.index[k++] = t + 2;
          }
        }
        s.geometry.index!.needsUpdate = true;
      }
    },
  };
}
