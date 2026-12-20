/**
 * Моделі збиваних предметів траси (знаки, конуси, столи — physics/smack.ts) і матеріали для них. Матеріали беруться з
 * окремої збірки `buildTrack` цих статей — ті самі налаштування, що в трасі.
 *
 * `buildTrack` малює трикутники з альфою, що мають зворотну пару (`splitOneSided`: лице й зворот знака), окремим
 * матеріалом «… (1 бік)». Якщо ТАКІ всі трикутники текстури, двобічного матеріалу з основним іменем немає зовсім —
 * шукати треба обидва імені: з 53008e7 до 2026-12-20 щит за цією текстурою мовчки не малювався, лишалась сама палка.
 */
import * as THREE from 'three';
import { articleMeshes, type Crp, type CrpArticle, type CrpMesh } from '../formats/crp';
import { ONE_SIDED_NAME, splitOneSided } from './crpScene';

export interface TrackMaterials {
  /** Матеріал траси за номером; `front` — для трикутників зі зворотною парою (лише лицьовий бік). */
  get(mi: number, front?: boolean): THREE.Material | undefined;
  /** Чи має матеріал альфу (двобічний у трасі) — для `splitOneSided`. */
  alpha(mi: number): boolean;
}

/** Матеріали окремої збірки `buildTrack`; її злиті сітки звільняються. */
export function trackMaterials(crp: Crp, group: THREE.Object3D): TrackMaterials {
  const mats = new Map<string, THREE.Material>();
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.material && !Array.isArray(mesh.material) && !mats.has(mesh.material.name)) mats.set(mesh.material.name, mesh.material);
    mesh.geometry.dispose();
  });
  const name = (mi: number) => { const m = crp.materials[mi]; return m ? `${m.name} ${m.texture}` : ''; };
  return {
    get(mi, front = false) {
      const both = mats.get(name(mi)), one = mats.get(name(mi) + ONE_SIDED_NAME);
      return front ? one ?? both : both ?? one;
    },
    alpha: (mi) => mats.has(name(mi) + ONE_SIDED_NAME) || mats.get(name(mi))?.side === THREE.DoubleSide,
  };
}

/** Сітки статті, з яких збирається предмет: трикутники зі зворотною парою — окремо (`oneSided`). */
export function smackMeshes(crp: Crp, a: CrpArticle, materials: TrackMaterials): { meshes: CrpMesh[]; oneSided: Set<CrpMesh> } {
  const oneSided = new Set<CrpMesh>();
  return { meshes: splitOneSided(articleMeshes(crp, a, 0), materials.alpha, oneSided), oneSided };
}

/** Модель предмета: сітки статті у світі порту відносно `center`, по одній на матеріал і бік. */
export function smackModel(parts: ReturnType<typeof smackMeshes>, tr: Float32Array, center: THREE.Vector3, materials: TrackMaterials): THREE.Group {
  const M = new THREE.Matrix4().fromArray(tr);
  const nm = new THREE.Matrix3().getNormalMatrix(M);
  const v = new THREE.Vector3();
  const byMat = new Map<THREE.Material, CrpMesh[]>();
  for (const m of parts.meshes) {
    const material = materials.get(m.material, parts.oneSided.has(m));
    if (!material) continue;
    const list = byMat.get(material);
    if (list) list.push(m);
    else byMat.set(material, [m]);
  }
  const root = new THREE.Group();
  for (const [material, list] of byMat) {
    const n = list.reduce((k, m) => k + m.positions.length / 3, 0);
    const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    const nor = list.every((m) => m.normals) ? new Float32Array(n * 3) : null;
    const col = list.every((m) => m.colors) ? new Uint8Array(n * 4) : null;
    let k = 0;
    for (const m of list)
      for (let i = 0; i < m.positions.length / 3; i++, k++) {
        v.fromArray(m.positions, i * 3).applyMatrix4(M);
        pos.set([v.x - center.x, v.y - center.y, -v.z - center.z], k * 3);
        uv.set([m.uvs[i * 2], m.uvs[i * 2 + 1]], k * 2);
        if (nor && m.normals) {
          v.fromArray(m.normals, i * 3).applyMatrix3(nm).normalize();
          nor.set([v.x, v.y, -v.z], k * 3);
        }
        if (col && m.colors) col.set(m.colors.subarray(i * 4, i * 4 + 4), k * 4);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (nor) g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    if (material.transparent) mesh.renderOrder = 1;
    root.add(mesh);
  }
  return root;
}
