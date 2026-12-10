/**
 * Сцени Three.js з моделей CRP: траса (освітлення запечене в кольори кутів, текстури з FSH траси за іменем) і машина
 * (сторінки текстур, складені з вбудованих FSH за `.tpg`; стилі кузова). Docs/nfs5/formats.md.
 *
 * Система координат гри — y угору (машини: днище 0,2 м, дах 1,2 м; знаки — стовп під табличкою); z дзеркалимо.
 * Лицьова грань у грі — та, чий векторний добуток (b−a)×(c−a) дивиться ПРОТИ зовнішньої нормалі (машини: 6363 з
 * 6572 трикутників проти нормалей з даних; дорога — усі трикутники «добутком униз»), тож після дзеркалення z порядок
 * кутів лишаємо як є — у Three.js лицьова якраз та, що проти годинникової.
 */
import * as THREE from 'three';
import { articleMeshes, articleTransform, meshLod, type Crp, type CrpArticle, type CrpMesh } from '../formats/crp';
import { parseFsh, type Fsh, type FshImage } from '../formats/fsh';
import type { Tpg, TpgStyle } from '../formats/tpg';

/** Текстура з зображення FSH (рядки згори — як v у Direct3D, тож без перевертання). */
export function fshTexture(im: FshImage): THREE.DataTexture {
  const t = new THREE.DataTexture(im.rgba, im.width, im.height, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Альфа текстури: `cut` — є повністю прозорі пікселі (вирізання), `blend` — помітна частка напівпрозорих. */
export function alphaKind(im: FshImage): { cut: boolean; blend: boolean } {
  let zero = 0;
  let mid = 0;
  for (let i = 3; i < im.rgba.length; i += 4) {
    const a = im.rgba[i];
    if (a < 16) zero++;
    else if (a < 240) mid++;
  }
  const n = im.rgba.length / 4;
  return { cut: zero > 0, blend: mid > n * 0.03 };
}

/**
 * Матеріал траси за описом `mt` (16 символів, як класи шарів `Porsche.exe`) і альфою текстури:
 * - `Opaque` — без альфи;
 * - `Normal`, `NormMatState`, `S_Normal` — вирізання за альфою (дерева, огорожі);
 * - `FakeSort` і напівпрозорі текстури будь-якого типу (тіні під кущами, наліпки, стрілки, вода) — змішування без
 *   запису глибини (у грі — «підроблене» сортування; у нас — після непрозорих);
 * - `FullAmbient`, `FullAmbMatState`, `FA_*` — самосвітні (нічні вікна Монако, ліхтарі): текстура без множення на
 *   запечене світло кутів (у грі `LayerFullAmbient`);
 * - `UVAnimate`, `S_UVAnimate`, `FA_UVAnim*` — текстура рухається (вода; швидкість — гіпотеза, див. `UV_SCROLL`).
 */
export function trackMaterialMode(name: string, alpha: { cut: boolean; blend: boolean } | null) {
  const fullAmbient = /^(FullAmb|FA_)/.test(name);
  const uvAnim = /UVAn/.test(name);
  const opaque = name === 'Opaque' || !alpha;
  const blend = !opaque && (name === 'FakeSort' || alpha!.blend);
  const cut = !opaque && !blend && alpha!.cut;
  return { fullAmbient, uvAnim, blend, cut };
}

/** Швидкість руху текстури матеріалів UVAnimate, повторів за секунду (гіпотеза: параметр шукати в `RM` CRP). */
export const UV_SCROLL = new THREE.Vector2(0, 0.05);

/** Сітки, зібрані в одну геометрію (z дзеркально, порядок кутів — як у даних). */
function mergeGeometry(meshes: CrpMesh[], matrix: THREE.Matrix4 | null): THREE.BufferGeometry {
  const n = meshes.reduce((s, m) => s + m.positions.length / 3, 0);
  const pos = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const withNormals = meshes.every((m) => m.normals);
  const withColors = meshes.every((m) => m.colors);
  const nor = withNormals ? new Float32Array(n * 3) : null;
  const col = withColors ? new Uint8Array(n * 4) : null;
  const p = new THREE.Vector3();
  const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
  let k = 0;
  for (const m of meshes) {
    const c = m.positions.length / 3;
    for (let i = 0; i < c; i++) {
      const src = i;
      p.set(m.positions[src * 3], m.positions[src * 3 + 1], m.positions[src * 3 + 2]);
      if (matrix) p.applyMatrix4(matrix);
      pos.set([p.x, p.y, -p.z], k * 3);
      uv.set([m.uvs[src * 2], m.uvs[src * 2 + 1]], k * 2);
      if (nor && m.normals) {
        p.set(m.normals[src * 3], m.normals[src * 3 + 1], m.normals[src * 3 + 2]);
        if (nm) p.applyMatrix3(nm).normalize();
        nor.set([p.x, p.y, -p.z], k * 3);
      }
      if (col && m.colors) col.set(m.colors.subarray(src * 4, src * 4 + 4), k * 4);
      k++;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (nor) g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  else g.computeVertexNormals();
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
  g.computeBoundingSphere();
  return g;
}

export interface TrackScene {
  group: THREE.Group;
  /** Центри дорожніх ділянок (`RD…`) по порядку статей — точки огляду. */
  road: THREE.Vector3[];
  triangles: number;
  /** Анімація в кадрі (вода, згодом — небо за камерою): викликати щокадру з часом кадру в секундах. */
  update: (camera: THREE.Camera, dt: number) => void;
}

/** Перенести сітку матрицею статті (у системі гри, до дзеркалення). */
function bake(m: CrpMesh, matrix: THREE.Matrix4): void {
  const p = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < m.positions.length; i += 3) {
    p.fromArray(m.positions, i).applyMatrix4(matrix).toArray(m.positions, i);
    if (m.normals) p.fromArray(m.normals, i).applyMatrix3(nm).normalize().toArray(m.normals, i);
  }
}

/** Тип об'єкта траси — 2 символи в Base (0x44): 0 — геометрія світу, `ST`/`BU` — дерева й будівлі на своїх місцях. */
const trackCode = (a: CrpArticle) => (a.base && a.base.geometry ? String.fromCharCode(a.base.geometry, a.base.type) : '');

/**
 * Траса: статті LOD 0, злиті за матеріалами (≈ 200 викликів малювання замість тисяч). Розставлені об'єкти
 * (`OBJ1706L (1 70k_Rigid1_SGN)` — знаки, відстані, заправки) — матрицею `tr` статті; їхні шаблони (`Box02`,
 * `100k_Rigid1_SGN`, машини, люди — тип у Base, без зсуву) лежать у нулі й не показуються: їх розставляють інші
 * дані траси (наступні етапи).
 */
export function buildTrack(crp: Crp, fsh: Fsh): TrackScene {
  const byMaterial = new Map<number, CrpMesh[]>();
  const road: THREE.Vector3[] = [];
  let triangles = 0;
  for (const a of crp.articles) {
    const tr = articleTransform(crp, a, 0);
    const matrix = tr ? new THREE.Matrix4().fromArray(tr) : null;
    const code = trackCode(a);
    const placed = !!matrix && new THREE.Vector3().setFromMatrixPosition(matrix).length() > 1;
    // Шаблони в нулі (бібліотека «смекаблів» подій: конуси, ящики, люди, машини — розставляють їх `*_st*.scn`) не
    // показуємо; статті без `tr` (ліхтарі `PI` Монако, гелікоптер) — уже у світових координатах.
    if (code && code !== 'ST' && code !== 'BU' && matrix && !placed) continue;
    const meshes = articleMeshes(crp, a, 0);
    for (const m of meshes) {
      if (matrix) bake(m, matrix);
      const list = byMaterial.get(m.material) ?? [];
      list.push(m);
      byMaterial.set(m.material, list);
      triangles += m.positions.length / 9;
    }
    if (/^RD/.test(a.name) && meshes.length) {
      const b = new THREE.Box3();
      for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) b.expandByPoint(new THREE.Vector3(m.positions[i], m.positions[i + 1], -m.positions[i + 2]));
      road.push(b.getCenter(new THREE.Vector3()));
    }
  }
  const textures = new Map<string, { tex: THREE.Texture; alpha: { cut: boolean; blend: boolean } }>();
  const group = new THREE.Group();
  const scrolling: THREE.Texture[] = [];
  for (const [mi, meshes] of byMaterial) {
    const mat = crp.materials[mi];
    let t = mat ? textures.get(mat.texture) : undefined;
    const im = mat ? fsh.get(mat.texture) : null;
    if (!t && im && mat) {
      t = { tex: fshTexture(im), alpha: alphaKind(im) };
      textures.set(mat.texture, t);
    }
    const mode = trackMaterialMode(mat?.name ?? '', t?.alpha ?? null);
    let map = t?.tex ?? null;
    if (map && mode.uvAnim) {
      map = map.clone();
      scrolling.push(map);
    }
    const material = new THREE.MeshBasicMaterial({
      map,
      color: t ? 0xffffff : 0xff00ff,
      vertexColors: !mode.fullAmbient && meshes.every((m) => m.colors),
      alphaTest: mode.cut ? 0.5 : mode.blend ? 0.02 : 0,
      transparent: mode.blend,
      depthWrite: !mode.blend,
      side: THREE.FrontSide,
    });
    material.name = mat ? `${mat.name} ${mat.texture}` : `#${mi}`;
    const mesh = new THREE.Mesh(mergeGeometry(meshes, null), material);
    mesh.name = material.name;
    if (mode.blend) mesh.renderOrder = 1;
    group.add(mesh);
  }
  const update = (_camera: THREE.Camera, dt: number) => {
    for (const tex of scrolling) tex.offset.addScaledVector(UV_SCROLL, dt);
  };
  return { group, road, triangles, update };
}

/**
 * Сторінки текстур машини: шматки вбудованих FSH (чи спільних — `global` у `.tpg`, за іменем файлу) на своїх місцях,
 * дзеркальні сторінки — віддзеркалені копії.
 */
export function carPages(crp: Crp, tpg: Tpg, shared: Map<string, Fsh>): (THREE.Texture | null)[] {
  const canvases = tpg.pages.map((p) => {
    const c = document.createElement('canvas');
    c.width = p.width;
    c.height = p.height;
    return c;
  });
  const filled = canvases.map(() => false);
  tpg.files.forEach((f, i) => {
    const raw = crp.fsh.get(i);
    const fsh = f.global !== null ? shared.get(f.name.toLowerCase()) : raw ? parseFsh(raw) : undefined;
    const page = canvases[f.page];
    if (!fsh || !page) return;
    const g = page.getContext('2d')!;
    for (const im of fsh.images) {
      g.putImageData(new ImageData(new Uint8ClampedArray(im.rgba), im.width, im.height), im.x, im.y);
    }
    filled[f.page] = true;
  });
  tpg.pages.forEach((p, i) => {
    if (p.mirrorOf === null || !filled[p.mirrorOf]) return;
    const g = canvases[i].getContext('2d')!;
    g.translate(p.width, 0);
    g.scale(-1, 1);
    g.drawImage(canvases[p.mirrorOf], 0, 0, p.width, p.height);
    filled[i] = true;
  });
  return canvases.map((c, i) => {
    if (!filled[i]) return null;
    const t = new THREE.CanvasTexture(c);
    t.flipY = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  });
}

/** Чи показувати деталь у стилі кузова: тип деталі — як у стилі для її геометрії, інакше типовий (0). */
export function inStyle(a: CrpArticle, style: TpgStyle | null): boolean {
  if (!a.base) return true;
  return a.base.type === (style?.types.get(a.base.geometry) ?? 0);
}

export interface CarScene {
  group: THREE.Group;
  triangles: number;
  /** Статті, що потрапили в модель (для налагодження). */
  shown: string[];
}

/** Машина: статті з найдокладнішим LOD (1, інакше найменший наявний), лише деталі вибраного стилю. */
export function buildCar(crp: Crp, tpg: Tpg, style: TpgStyle | null, shared: Map<string, Fsh>): CarScene {
  const pages = carPages(crp, tpg, shared);
  const group = new THREE.Group();
  const materials = new Map<number, THREE.Material>();
  const materialFor = (mi: number) => {
    let m = materials.get(mi);
    if (!m) {
      const def = crp.materials[mi];
      const tex = def ? pages[def.page] ?? null : null;
      m = new THREE.MeshLambertMaterial({ map: tex, color: tex ? 0xffffff : 0x888888, alphaTest: 0.5, side: THREE.FrontSide });
      m.name = def ? `${def.name} p${def.page}` : `#${mi}`;
      materials.set(mi, m);
    }
    return m;
  };
  let triangles = 0;
  const shown: string[] = [];
  for (const a of crp.articles) {
    if (!inStyle(a, style)) continue;
    const lods = a.parts.filter((p) => p.tag === 'pr').map(meshLod);
    if (!lods.length) continue;
    const lod = lods.includes(1) ? 1 : Math.min(...lods);
    const meshes = articleMeshes(crp, a, lod);
    if (!meshes.length) continue;
    const tr = articleTransform(crp, a, lod);
    // Матриця в даних — рядками, з перенесенням у четвертому рядку (Direct3D).
    const matrix = tr ? new THREE.Matrix4().fromArray(tr) : null;
    const byMat = new Map<number, CrpMesh[]>();
    for (const m of meshes) byMat.set(m.material, [...(byMat.get(m.material) ?? []), m]);
    const node = new THREE.Group();
    node.name = a.name;
    for (const [mi, list] of byMat) {
      const mesh = new THREE.Mesh(mergeGeometry(list, matrix), materialFor(mi));
      node.add(mesh);
      triangles += list.reduce((s, m) => s + m.positions.length / 9, 0);
    }
    group.add(node);
    shown.push(a.name);
  }
  return { group, triangles, shown };
}
