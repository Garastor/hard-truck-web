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
import { DRAPE_OFFSET, drapeTile, isFlatTile } from './drape';
import { createCarLight, litCarMaterial, type CarLight } from './carLight';
import { articleMeshes, articleTransform, meshLod, type Crp, type CrpArticle, type CrpMaterial, type CrpMesh } from '../formats/crp';
import { parseFsh, type Fsh, type FshImage } from '../formats/fsh';
import type { Tpg, TpgStyle } from '../formats/tpg';
import { bandColors, drawFfnText, licenseColor, paintColors, paintKit, paintPixels, raceDecalColor, raceNumberText, type CarPaint } from './carPaint';
import { carLodIndex, carScreenSize } from './carLod';
import { buildCarDriver, driverTypes, type CarDriver, type DriverMode } from './carDriver';
import type { CarGlares } from './carGlares';
import { attachRoadLights, createRoadLights, type RoadLights } from './roadLights';
import { articleCenter, buildTrackFlares, trackFlarePoints, trackOccluders, type TrackFlarePoint } from './trackFlares';
import { trackEmitterPoints, type TrackEmitterPoint } from './trackParticles';
import { articleVisibility, type ArticleVisibility } from './trackOcclusion';
import { articleSort } from './trackSort';
import type { FlareDef } from '../formats/flareDat';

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
export function trackMaterialMode(name: string, alpha: { cut: boolean; blend: boolean } | null, cull?: number) {
  const fullAmbient = /^(FullAmb|FA_)/.test(name);
  const uvAnim = /UVAn/.test(name);
  const opaque = name === 'Opaque' || !alpha;
  const blend = !opaque && (name === 'FakeSort' || alpha!.blend);
  const cut = !opaque && !blend && alpha!.cut;
  // Обидва боки: блок стану матеріалу каже «не відсікати» (`cull` = 0) — навіть з непрозорою текстурою (маркізи Монако
  // `awn*`, NormMatState), або шар з альфою (без блоку — ГІПОТЕЗА, див. `trackSide`).
  const twoSided = cull === 0 || cut || blend;
  return { fullAmbient, uvAnim, blend, cut, opaque, twoSided };
}

/**
 * Чи всі UV сіток у межах [0, 1] (з допуском) — текстура не повторюється, і її краї не треба зшивати повтором.
 * Таким матеріалам — обрізання на краю (ClampToEdge): з повтором mip-рівні й білінійна вибірка змішують верхній
 * прозорий ряд з нижнім непрозорим, і над верхівками хрестових дерев (`fhpt`, FakeSort) виникали темні «хрестики» —
 * верхні краї двох площин (скарга 2026-12-11). В оригіналі mip немає (нотатки §6т), тож слід там не ширший за піксель.
 */
export function uvInUnit(meshes: CrpMesh[]): boolean {
  const [u, v] = uvAxesInUnit(meshes);
  return u && v;
}

/**
 * Те саме окремо для u та v: смуги скель і схилів Alps (шари `bv`) мають u 0…2 (текстура повторюється вздовж), а v
 * у межах 0…1. Із повтором по v білінійна вибірка на верхньому краї смуги підтягувала нижній ряд текстури — над
 * горами тяглась тонка темна ламана, схожа на дріт (серпантин Alps, кадр 89). Тож обрізання на краю — для кожної
 * осі окремо (у Direct3D адресація задається окремо для U і V; що оригінал ставить саме так — ГІПОТЕЗА, у
 * декомпіляції не шукали, але дроту там немає).
 */
export function uvAxesInUnit(meshes: CrpMesh[]): [boolean, boolean] {
  let u = true;
  let v = true;
  for (const m of meshes) {
    const a = m.uvs;
    for (let i = 0; i + 1 < a.length; i += 2) {
      if (a[i] < -0.01 || a[i] > 1.01) u = false;
      if (a[i + 1] < -0.01 || a[i + 1] > 1.01) v = false;
    }
    if (!u && !v) break;
  }
  return [u, v];
}

/**
 * Бік граней траси. Матеріали з блоком стану (`*MatState`, `FakeSort`; `CrpMaterial.cull` = 0 на всіх трасах) —
 * обидва боки, як велить блок (0x53f780: +0x110 → D3DRS_CULLMODE): маркізи Монако `awn*` з непрозорою текстурою
 * знизу були прозорі (скарга 2026-12-21). Решта непрозорих — лише лицьовий (зворотні копії стін, де треба, є в даних).
 * Вирізання й змішування без блоку (`Normal`, `FullAmbient`, `UVAnimate` з альфою) — теж обидва: у даних зворотних
 * копій у них немає, а в оригіналі кущ видно з будь-якого боку (кадр 20261211-225954, Alps). ГІПОТЕЗА для цих
 * (відсікання для матеріалів без блоку) — у коді не знайдено.
 */
function trackSide(mode: { twoSided: boolean }): THREE.Side {
  return mode.twoSided ? THREE.DoubleSide : THREE.FrontSide;
}

/**
 * Змішування на трасі (кущі, дерева `FakeSort`, наліпки, вода). Оригінал (0x466660) малює ці списки з тестом
 * «альфа > поріг» (10 — від ближнього й `ef`, 160 — від дальнього) разом зі змішуванням і з записом глибини; ZWRITE
 * вимикає лише `LayerFalseSort` близько (0x449aa0) — у списках, відсортованих за відстанню. У порту геометрія злита
 * в сітки, які three.js не впорядковує між собою, і без запису глибини дальній ліс лягав поверх ближніх ялин
 * (скарга 2026-12-12, forest). Тому два проходи: серцевина (альфа > 160) — з непрозорими, з записом глибини;
 * краї (альфа > 10) — змішуванням після непрозорих, без запису глибини, статті в сітці — від дальньої
 * (render/trackSort.ts). Результат — як у відсортованих списках оригіналу, але без залежності від порядку сіток.
 */
const BLEND_ALPHA_REF = 10 / 255;
const CORE_ALPHA_REF = 160 / 255;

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
  const lin = matrix ? new THREE.Matrix3().setFromMatrix4(matrix) : null;
  const dent = meshes.some((m) => m.damaged && m.zones)
    ? { base: new Float32Array(n * 3), delta: new Float32Array(n * 3), zone: new Uint8Array(n).fill(255) }
    : null;
  let k = 0;
  for (const m of meshes) {
    const c = m.positions.length / 3;
    for (let i = 0; i < c; i++) {
      const src = i;
      p.set(m.positions[src * 3], m.positions[src * 3 + 1], m.positions[src * 3 + 2]);
      if (matrix) p.applyMatrix4(matrix);
      pos.set([p.x, p.y, -p.z], k * 3);
      if (dent && m.damaged && m.zones) {
        // Різниця — вектор: лише лінійна частина матриці.
        p.set(m.damaged[src * 3], m.damaged[src * 3 + 1], m.damaged[src * 3 + 2]);
        if (lin) p.applyMatrix3(lin);
        dent.delta.set([p.x, p.y, -p.z], k * 3);
        dent.zone[k] = m.zones[src];
      }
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
  if (dent) {
    dent.base.set(pos);
    g.userData.dent = dent;
  }
  return g;
}

/** Атрибут `trackArt` злитої сітки траси: номер статті + 1 на вершину (0 — шаблони сцен, завжди видно). */
function setTrackArt(g: THREE.BufferGeometry, list: CrpMesh[], artOf: Map<CrpMesh, number>): void {
  const out = new Float32Array(g.getAttribute('position').count);
  let k = 0;
  for (const m of list) {
    const c = m.positions.length / 3;
    out.fill((artOf.get(m) ?? -1) + 1, k, k + c);
    k += c;
  }
  g.setAttribute('trackArt', new THREE.BufferAttribute(out, 1));
}

/** Зім'ята сітка машини: базові позиції, повна різниця вм'ятини й зона на вершину. */
interface Dent {
  base: Float32Array;
  delta: Float32Array;
  zone: Uint8Array;
}

/**
 * Пошкодження моделі (0x43e390): вершина зони z = база + min(1, z·0,02)·різниця (`vt` | 0x8000); z — 0…100 з
 * `Damage.zones` (physics/damage.ts). Перераховує лише сітки, у яких змінилася хоч одна зона.
 */
export interface CarDamage {
  update(zones: ArrayLike<number>): void;
  /** Кількість сіток, що мнуться (0 — модель без даних пошкоджень). */
  readonly meshes: number;
}

function carDamage(group: THREE.Object3D, scratch: ((zones: ArrayLike<number>) => void) | null): CarDamage {
  const list: { geometry: THREE.BufferGeometry; dent: Dent }[] = [];
  group.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (g?.userData.dent) list.push({ geometry: g, dent: g.userData.dent as Dent });
  });
  const last = new Float32Array(10);
  // Подряпини залежать від цілої зони (альфа round(z·3,5) — до 73), вм'ятини — до 50: кеш на цілих значеннях.
  const lastRaw = new Int16Array(10);
  return {
    meshes: list.length,
    update(zones) {
      const k = new Float32Array(10);
      let changed = false;
      for (let i = 0; i < 10; i++) {
        const raw = Math.round(Math.min(100, Math.max(0, zones[i] ?? 0)));
        k[i] = Math.min(1, raw * 0.02);
        if (raw !== lastRaw[i]) changed = true;
        lastRaw[i] = raw;
      }
      if (!changed) return;
      scratch?.(lastRaw);
      for (const { geometry, dent } of list) {
        let touched = false;
        for (let v = 0; v < dent.zone.length; v++) {
          const z = dent.zone[v];
          if (z < 10 && k[z] !== last[z]) {
            touched = true;
            break;
          }
        }
        if (!touched) continue;
        const attr = geometry.getAttribute('position') as THREE.BufferAttribute;
        const pos = attr.array as Float32Array;
        for (let v = 0; v < dent.zone.length; v++) {
          const z = dent.zone[v];
          const f = z < 10 ? k[z] : 0;
          for (let c = 0; c < 3; c++) pos[v * 3 + c] = dent.base[v * 3 + c] + f * dent.delta[v * 3 + c];
        }
        attr.needsUpdate = true;
        geometry.computeBoundingSphere();
      }
      last.set(k);
    },
  };
}

export interface TrackScene {
  group: THREE.Group;
  /** Центри дорожніх ділянок (`RD…`) по порядку статей — точки огляду. */
  road: THREE.Vector3[];
  triangles: number;
  /** Анімація в кадрі (вода, згодом — небо за камерою): викликати щокадру з часом кадру в секундах. */
  /**
   * Щокадру: прокрутка UV; `viewDistance`, м (formats/viewKey.ts) — об'єкти траси, у яких (відстань до камери −
   * радіус) ≥ дальності, не малюються (як оригінал; без неї — усі).
   */
  update: (camera: THREE.Camera, dt: number, viewDistance?: number) => void;
  /**
   * Світло фар гравця на дорозі вночі: `roadLights.setMap(parseNightMap(Render/night.psh))` один раз, далі щокадру
   * `roadLights.update(початок машини, уперед, угору, фари горять && нічна траса)`.
   */
  roadLights: RoadLights;
  /**
   * Відблиски ліхтарів траси (render/trackFlares.ts): `flares.setArt(parseFlareDat(Render/flare.dat), common.fsh)`
   * один раз — далі малюються самі (група вже в `group`).
   */
  flares: { points: TrackFlarePoint[]; setArt(defs: FlareDef[], common: Fsh): void; quads(): number; hidden(): number };
  /** Відсікання статей оклюдерами `Vis ` (render/trackOcclusion.ts); null — у траси стін немає. */
  occlusion: ArticleVisibility | null;
  /** Емітери частинок траси (`ef` типу 3; render/trackParticles.ts `buildTrackParticles`). */
  emitters: TrackEmitterPoint[];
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

/**
 * Траса: статті LOD 0, злиті за матеріалами й клітинками 300 м (40–55 викликів малювання за кадр, відсікання за дальністю виду). Розставлені об'єкти
 * (`OBJ1706L (1 70k_Rigid1_SGN)` — знаки, відстані, заправки) — матрицею `tr` статті; їхні шаблони (`Box02`,
 * `100k_Rigid1_SGN`, машини, люди — тип у Base, без зсуву) лежать у нулі й не показуються: їх розставляють інші
 * дані траси (наступні етапи).
 */
/**
 * 4-символьний тип статті (частина `Base`, +0x44): у шаблонів-«смекаблів» — `CONE`, `ARW1`…`ARW4`, `ENDW`, `FNSH`,
 * `BX01`…`BX15` (уламки ExplodingBox)…; ці ж коди стоять у `GEOM_ELEMENT` сцен `*.scn`. У розставлених об'єктів
 * (`STRE`, `BUSH`, `PILR`, `SIGN`…) — їхній клас. null — коду немає.
 */
export function articleTypeCode(crp: Crp, a: CrpArticle): string | null {
  const b = a.parts.find((p) => p.tag === 'Base');
  if (!b || b.length < 0x48) return null;
  const cc = String.fromCharCode(...crp.data.subarray(b.offset + 0x44, b.offset + 0x48)).replace(/[\0 ]+$/, '');
  return /^[A-Z0-9][A-Z0-9?]{1,3}$/.test(cc) ? cc : null;
}

/**
 * Шаблон бібліотеки (69–70 у кожній трасі): має тип у `Base` і стоїть ближче 20 м від нуля **по горизонталі** (стрілки —
 * на висоті 9–13 м, FinishLine — у (3, 0, 3), уламки ящика — ±1 м, робітник `Sawdude1_Rigid2` (SAW1) — на висоті
 * 68 м: за повною відстанню він не впізнавався й висів над трасою велетнем 84×141 м). Розставлені об'єкти — не ближче
 * 58,7 м від нуля по горизонталі (Monaco 1/3; перевірено на всіх 15 трасах).
 */
export function isTemplate(crp: Crp, a: CrpArticle, matrix: THREE.Matrix4 | null): boolean {
  if (!matrix) return false;
  const p = new THREE.Vector3().setFromMatrixPosition(matrix);
  return Math.hypot(p.x, p.z) < 20 && articleTypeCode(crp, a) !== null;
}

/**
 * Об'єкт сцени траси (`GEOM_ELEMENT` у `*.scn`, у системі гри — як `ScnElement` formats/trackData.ts). Перший рядок
 * чисел елемента: `? <тип> ? ? -1 ? ? sx sy sz` — тип шаблону (u32, молодший байт — перший символ: CONE, ARW1, ENDW,
 * FNSH…) і масштаб у відсотках за осями шаблону (FNSH — 61,5: квадрат 6 м стає 3,7 м — рівно відстанню між двома
 * елементами фінішу); решта чисел (прапорці «смекабла»?) — невідомі.
 */
export interface TrackObject {
  code: string;
  scale: [number, number, number];
  pos: { x: number; y: number; z: number };
  rows: [{ x: number; y: number; z: number }, { x: number; y: number; z: number }, { x: number; y: number; z: number }];
}

/** Об'єкти `GEOM_ELEMENT` сцени (elements — `parseScn(...)` з formats/trackData.ts). */
export function sceneObjects(elements: { kind: string; pos: TrackObject['pos']; rows: TrackObject['rows']; lines: number[][] }[]): TrackObject[] {
  const out: TrackObject[] = [];
  for (const e of elements) {
    if (e.kind !== 'GEOM') continue;
    const v = (e.lines[0]?.[1] ?? 0) >>> 0;
    let code = '';
    for (let i = 0; i < 4; i++) code += String.fromCharCode((v >>> (8 * i)) & 0xff);
    const l = e.lines[0] ?? [];
    const pct = (k: number) => (Number.isFinite(l[k]) && l[k] > 0 ? l[k] / 100 : 1);
    out.push({ code: code.replace(/[\0 ]+$/, ''), scale: [pct(7), pct(8), pct(9)], pos: e.pos, rows: e.rows });
  }
  return out;
}

/** Матриця екземпляра об'єкта сцени (система гри): вершини шаблону → світ, без зсуву на центр шаблону. */
export function objectMatrix(o: TrackObject): THREE.Matrix4 {
  const [f, u, sd] = o.rows;
  return new THREE.Matrix4()
    .fromArray([f.x, f.y, f.z, 0, u.x, u.y, u.z, 0, sd.x, sd.y, sd.z, 0, o.pos.x, o.pos.y, o.pos.z, 1])
    .multiply(new THREE.Matrix4().makeScale(...o.scale));
}

/** Розмір клітинки злиття сіток траси, м (див. buildTrack): компроміс викликів малювання й відсікання. */
const TRACK_CELL = 500;
/** Матеріали з меншою кількістю трикутників не ділимо: клітинки лише додали б викликів (Monaco). */
const TRACK_CELL_MIN_TRIS = 1000;

/** Підсітки за клітинками TRACK_CELL (за центром), дрібні набори — одна клітинка. */
function cellsOf(meshes: CrpMesh[]): CrpMesh[][] {
  const cells = new Map<string, CrpMesh[]>();
  const tris = meshes.reduce((sum, m) => sum + m.positions.length / 9, 0);
  for (const m of meshes) {
    let key = 'all';
    if (tris >= TRACK_CELL_MIN_TRIS) {
      let x = 0;
      let z = 0;
      const n = m.positions.length / 3;
      for (let i = 0; i < m.positions.length; i += 3) {
        x += m.positions[i];
        z += m.positions[i + 2];
      }
      key = `${Math.floor(x / n / TRACK_CELL)},${Math.floor(z / n / TRACK_CELL)}`;
    }
    const list = cells.get(key);
    if (list) list.push(m);
    else cells.set(key, [m]);
  }
  return [...cells.values()];
}

/**
 * Масиви текстур траси (див. TrackBuildOptions.layers): забирає з byMaterial матеріали, що зливаються, і додає в group
 * їхні сітки. Шейдер — MeshBasicMaterial з підміною вибірки карти (`map_fragment`) на `texture(layers, (uv, шар))`.
 */
function layeredMaterials(crp: Crp, fsh: Fsh, byMaterial: Map<number, CrpMesh[]>, group: THREE.Group, artOf: Map<CrpMesh, number>): void {
  type Bucket = { key: string; mode: ReturnType<typeof trackMaterialMode>; oneSided: boolean; colors: boolean; clampS: boolean; clampT: boolean; w: number; h: number; images: FshImage[]; keys: Set<number>; meshes: { m: CrpMesh; layer: number }[] };
  const buckets = new Map<string, Bucket>();
  const alpha = new Map<string, { cut: boolean; blend: boolean }>();
  for (const [mi, meshes] of byMaterial) {
    if (mi & DRAPED) continue;
    const mat = crp.materials[mi & MATERIAL_MASK];
    const oneSided = (mi & ONE_SIDED) !== 0;
    const im = mat ? fsh.get(mat.texture) : null;
    if (!mat || !im) continue;
    let a = alpha.get(mat.texture);
    if (!a) alpha.set(mat.texture, (a = alphaKind(im)));
    const mode = trackMaterialMode(mat.name, a, mat.cull);
    if (mode.uvAnim) continue;
    const colors = !mode.fullAmbient && meshes.every((m) => m.colors);
    const [clampS, clampT] = mode.opaque ? [false, false] : uvAxesInUnit(meshes);
    const key = `${mode.blend ? 'b' : mode.cut ? 'c' : 'o'}${mode.twoSided ? 'd' : ''}${colors ? 'v' : ''}${clampS ? 'k' : ''}${clampT ? 'q' : ''}${oneSided ? '1' : ''} ${im.width}x${im.height}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { key, mode, oneSided, colors, clampS, clampT, w: im.width, h: im.height, images: [], keys: new Set(), meshes: [] }));
    b.keys.add(mi);
    let layer = b.images.indexOf(im);
    if (layer < 0) layer = b.images.push(im) - 1;
    for (const m of meshes) b.meshes.push({ m, layer });
  }
  for (const b of buckets.values()) {
    // Один матеріал — нема чого зливати: лишаємо звичайний шлях.
    if (b.keys.size < 2) continue;
    for (const mi of b.keys) byMaterial.delete(mi);
    const data = new Uint8Array(b.w * b.h * 4 * b.images.length);
    b.images.forEach((im, i) => data.set(im.rgba, i * b.w * b.h * 4));
    const tex = new THREE.DataArrayTexture(data, b.w, b.h, b.images.length);
    tex.format = THREE.RGBAFormat;
    tex.wrapS = b.clampS ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = b.clampT ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    // Шари з альфою — без mip: mip усереднює колір прозорих текселів (блакитний фон текстур) у листя, і дальні
    // ялини біліли; в оригіналі mip для траси немає (нотатки §6т).
    tex.minFilter = b.mode.opaque ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    tex.generateMipmaps = b.mode.opaque;
    tex.needsUpdate = true;
    // Заглушка карти: вмикає USE_MAP (uv, vMapUv) у шейдері; вибірку підмінюємо.
    const dummy = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    dummy.needsUpdate = true;
    const material = new THREE.MeshBasicMaterial({
      map: dummy,
      vertexColors: b.colors,
      alphaTest: b.mode.cut ? 0.5 : b.mode.blend ? BLEND_ALPHA_REF : 0,
      transparent: b.mode.blend,
      depthWrite: !b.mode.blend,
      side: b.oneSided ? THREE.FrontSide : trackSide(b.mode),
    });
    material.name = `шари ${b.key} (${b.images.length})`;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.layers = { value: tex };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float layer;\nvarying float vLayer;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvLayer = layer;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform highp sampler2DArray layers;\nvarying float vLayer;')
        .replace('#include <map_fragment>', 'diffuseColor *= texture(layers, vec3(vMapUv, floor(vLayer + 0.5)));');
    };
    material.customProgramCacheKey = () => 'nfs5-layers';
    const layerOf = new Map<CrpMesh, number>(b.meshes.map((x) => [x.m, x.layer]));
    for (const list of cellsOf(b.meshes.map((x) => x.m))) {
      const g = mergeGeometry(list, null);
      const layers = new Float32Array(g.getAttribute('position').count);
      let k = 0;
      for (const m of list) {
        const n = m.positions.length / 3;
        layers.fill(layerOf.get(m)!, k, k + n);
        k += n;
      }
      g.setAttribute('layer', new THREE.BufferAttribute(layers, 1));
      setTrackArt(g, list, artOf);
      const mesh = new THREE.Mesh(g, material);
      mesh.name = material.name;
      if (b.mode.blend) mesh.renderOrder = 1;
      group.add(mesh);
    }
  }
}

export interface TrackBuildOptions {
  /**
   * Злиття матеріалів у масиви текстур (WebGL2 `DataArrayTexture`): матеріали з однаковим режимом (непрозорий /
   * вирізання / змішування, кольори вершин) і розміром текстури — одна сітка на клітинку, шар текстури — атрибут
   * вершини. Повтор UV зберігається (кожен шар — окрема текстура з повтором). Прокрутка UV — окремо, як раніше.
   */
  layers?: boolean;
}

/**
 * Ключ `byMaterial` для трикутників з альфою, що мають у своїй статті зворотну пару (ті самі вершини, обхід навпаки):
 * номер матеріалу | ONE_SIDED. Такі малюються лише лицьовим боком — зворот дає сама пара.
 */
const ONE_SIDED = 0x100000;
/** Додаток до назви матеріалу таких трикутників (render/smackModels.ts шукає за ним). */
export const ONE_SIDED_NAME = ' (1 бік)';
const MATERIAL_MASK = ONE_SIDED - 1;
/** Ключ `byMaterial` накладених на полотно плиток (render/drape.ts): номер матеріалу | DRAPED — свій зсув глибини. */
const DRAPED = 0x200000;

/**
 * Відокремити трикутники матеріалів з альфою, які мають зворотну пару в межах статті (та сама площина, протилежна
 * нормаль, ≥ 2 спільні вершини — зворот квада буває розбитий по іншій діагоналі). Знаки (Alps `*_SGN`: лице `sgn1`
 * і зворот `sgn2`; збивані — render/smackModels.ts), на трасі — `lite`, `chpr`: у двобічному матеріалі лице билося
 * глибиною з власним зворотом — знак мерехтів (скарга 2026-12-13). Кущі й листя зворотних пар не мають і лишаються
 * двобічними (`trackSide`). Повертає сітки статті; відокремлені — у `oneSided` (малювати лише лицьовим боком).
 */
export function splitOneSided(meshes: CrpMesh[], isAlpha: (mi: number) => boolean, oneSided: Set<CrpMesh>): CrpMesh[] {
  if (!meshes.some((m) => isAlpha(m.material))) return meshes;
  // Усі трикутники статті: нормаль, площина, ключі вершин (мм). Зворот квада буває розбитий по іншій діагоналі,
  // тож пара — трикутник у тій самій площині з протилежною нормаллю і щонайменше двома спільними вершинами.
  type Tri = { n: [number, number, number]; d: number; keys: string[] };
  const tris: Tri[] = [];
  const byVertex = new Map<string, number[]>();
  const q = (v: number) => Math.round(v * 1000);
  for (const m of meshes) {
    const P = m.positions;
    for (let i = 0; i < P.length; i += 9) {
      const e1 = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]];
      const e2 = [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]];
      const n: [number, number, number] = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const l = Math.hypot(...n) || 1;
      n[0] /= l;
      n[1] /= l;
      n[2] /= l;
      const keys = [0, 1, 2].map((k) => `${q(P[i + k * 3])},${q(P[i + k * 3 + 1])},${q(P[i + k * 3 + 2])}`);
      const t = tris.push({ n, d: n[0] * P[i] + n[1] * P[i + 1] + n[2] * P[i + 2], keys }) - 1;
      for (const k of keys) {
        const list = byVertex.get(k);
        if (list) list.push(t);
        else byVertex.set(k, [t]);
      }
    }
  }
  const hasPair = (t: number) => {
    const A = tris[t];
    const shared = new Map<number, number>();
    for (const k of A.keys) for (const u of byVertex.get(k)!) if (u !== t) shared.set(u, (shared.get(u) ?? 0) + 1);
    for (const [u, c] of shared) {
      if (c < 2) continue;
      const B = tris[u];
      if (A.n[0] * B.n[0] + A.n[1] * B.n[1] + A.n[2] * B.n[2] < -0.98 && Math.abs(A.d + B.d) < 0.02) return true;
    }
    return false;
  };
  let base = 0;
  const starts = new Map<CrpMesh, number>();
  for (const m of meshes) {
    starts.set(m, base);
    base += m.positions.length / 9;
  }
  const out: CrpMesh[] = [];
  for (const m of meshes) {
    if (!isAlpha(m.material)) {
      out.push(m);
      continue;
    }
    const pick: boolean[] = [];
    const t0 = starts.get(m)!;
    for (let i = 0; i < m.positions.length / 9; i++) pick.push(hasPair(t0 + i));
    if (!pick.some(Boolean)) {
      out.push(m);
      continue;
    }
    const part = (want: boolean): CrpMesh | null => {
      const idx = pick.flatMap((v, t) => (v === want ? [t] : []));
      if (!idx.length) return null;
      const take = (src: Float32Array | Uint8Array | null | undefined, per: number) => {
        if (!src) return null;
        const dst = new (src.constructor as Float32ArrayConstructor)(idx.length * per);
        idx.forEach((t, k) => dst.set(src.subarray(t * per, t * per + per), k * per));
        return dst;
      };
      return {
        material: m.material,
        positions: take(m.positions, 9)!,
        normals: take(m.normals, 9),
        uvs: take(m.uvs, 6)!,
        colors: take(m.colors, 12) as Uint8Array | null,
      };
    };
    const rest = part(false);
    const one = part(true);
    if (rest) out.push(rest);
    if (one) {
      oneSided.add(one);
      out.push(one);
    }
  }
  return out;
}

export function buildTrack(crp: Crp, fsh: Fsh, objects: TrackObject[] = [], opts: TrackBuildOptions = {}): TrackScene {
  // Матеріали з альфою (двобічні) і трикутники з зворотною парою — лише лицьовим боком (`splitOneSided`).
  const alphaOf = new Map<number, boolean>();
  const isAlpha = (mi: number) => {
    let v = alphaOf.get(mi);
    if (v === undefined) {
      const mat = crp.materials[mi];
      const im = mat ? fsh.get(mat.texture) : null;
      const mode = trackMaterialMode(mat?.name ?? '', im ? alphaKind(im) : null);
      alphaOf.set(mi, (v = mode.cut || mode.blend));
    }
    return v;
  };
  // Двобічні матеріали (альфа чи блок стану без відсікання) — трикутники зі зворотною парою лише лицьовим боком,
  // інакше лице б'ється глибиною з власним зворотом (`splitOneSided`, 53008e7).
  const isTwoSided = (mi: number) => isAlpha(mi) || crp.materials[mi]?.cull === 0;
  const oneSided = new Set<CrpMesh>();
  const addMesh = (m: CrpMesh, flag = 0) => {
    const key = m.material | flag | (oneSided.has(m) ? ONE_SIDED : 0);
    const list = byMaterial.get(key) ?? [];
    list.push(m);
    byMaterial.set(key, list);
    triangles += m.positions.length / 9;
  };
  const byMaterial = new Map<number, CrpMesh[]>();
  const road: THREE.Vector3[] = [];
  // Статті для відсікання оклюдерами (render/trackOcclusion.ts): номер статті сітки й центр сфери (x, z порту).
  const artOf = new Map<CrpMesh, number>();
  const centers: number[] = [];
  // Статті середнього плану (`Base` & 0x6000: гори, пагорби, лінії дерев) — інший набір стін (trackOcclusion.ts).
  const midArt: number[] = [];
  const baseView = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  let triangles = 0;
  // Шаблони за типом. Як в оригіналі (`0x46d1d0` → `0x482ea0`): екземпляр об'єкта сцени — вершини шаблону як є, матриця
  // елемента (рядки: уперед, угору, убік — як Direct3D, вектор-рядок × матриця) з масштабом і його позиція. `tr` шаблону
  // (його центр) гра сюди не підставляє: у FinishLine вершини — 0…6 м від КУТА, і позиція елемента — саме кут плитки.
  // Пласкі плитки (FNSH) оригінал так і лишає висіти над дорогою; порт кладе їх на полотно (render/drape.ts).
  const tiles: { mesh: CrpMesh; place: THREE.Matrix4; center: THREE.Vector3; radius: number; surfaces: CrpMesh[] }[] = [];
  if (objects.length) {
    const templates = new Map<string, CrpArticle>();
    for (const a of crp.articles) {
      const tr = articleTransform(crp, a, 0);
      const matrix = tr ? new THREE.Matrix4().fromArray(tr) : null;
      const code = isTemplate(crp, a, matrix) ? articleTypeCode(crp, a) : null;
      if (code && !templates.has(code)) templates.set(code, a);
    }
    for (const o of objects) {
      const template = templates.get(o.code);
      if (!template) continue;
      const place = objectMatrix(o);
      const placed = articleMeshes(crp, template, 0);
      if (isFlatTile(placed)) {
        for (const mesh of placed) {
          const s = new THREE.Box3().setFromArray(mesh.positions).getBoundingSphere(new THREE.Sphere()).applyMatrix4(place);
          tiles.push({ mesh, place, center: s.center, radius: s.radius, surfaces: [] });
        }
        continue;
      }
      for (const m of placed) bake(m, place);
      for (const m of splitOneSided(placed, isTwoSided, oneSided)) addMesh(m);
    }
  }
  for (const a of crp.articles) {
    const tr = articleTransform(crp, a, 0);
    const matrix = tr ? new THREE.Matrix4().fromArray(tr) : null;
    // Шаблони біля нуля (бібліотека «смекаблів»: конуси, стрілки, фініш, ящики, люди, машини — розставляють їх
    // `GEOM_ELEMENT` сцен `*.scn`) не показуємо; статті без `tr` (ліхтарі `PI` Монако, гелікоптер) — уже у світових
    // координатах.
    if (isTemplate(crp, a, matrix)) continue;
    const meshes = articleMeshes(crp, a, 0);
    const art = centers.length / 2;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const m of meshes) {
      if (matrix) bake(m, matrix);
      for (let i = 0; i < m.positions.length; i += 3) {
        x0 = Math.min(x0, m.positions[i]);
        x1 = Math.max(x1, m.positions[i]);
        z0 = Math.min(z0, m.positions[i + 2]);
        z1 = Math.max(z1, m.positions[i + 2]);
      }
    }
    for (const t of tiles)
      if (t.center.x + t.radius > x0 && t.center.x - t.radius < x1 && t.center.z + t.radius > z0 && t.center.z - t.radius < z1)
        t.surfaces.push(...meshes.filter((m) => !isAlpha(m.material)));
    for (const m of splitOneSided(meshes, isTwoSided, oneSided)) {
      artOf.set(m, art);
      addMesh(m);
    }
    if (meshes.length) {
      const c = articleCenter(crp, a, matrix);
      centers.push(c ? c.x : (x0 + x1) / 2, -(c ? c.z : (z0 + z1) / 2));
      const base = a.parts.find((p) => p.tag === 'Base');
      midArt.push(base && base.length >= 2 && baseView.getUint16(base.offset, true) & 0x6000 ? 1 : 0);
    }
    if (/^RD/.test(a.name) && meshes.length) {
      const b = new THREE.Box3();
      for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) b.expandByPoint(new THREE.Vector3(m.positions[i], m.positions[i + 1], -m.positions[i + 2]));
      road.push(b.getCenter(new THREE.Vector3()));
    }
  }
  for (const t of tiles) {
    const m = drapeTile(t.mesh, t.place, t.surfaces);
    if (m) addMesh(m, DRAPED);
    else {
      bake(t.mesh, t.place);
      addMesh(t.mesh);
    }
  }
  const textures = new Map<string, { tex: THREE.Texture; alpha: { cut: boolean; blend: boolean } }>();
  const group = new THREE.Group();
  const scrolling: THREE.Texture[] = [];
  if (opts.layers) layeredMaterials(crp, fsh, byMaterial, group, artOf);
  for (const [mi, meshes] of byMaterial) {
    const mat = crp.materials[mi & MATERIAL_MASK];
    const oneSidedMat = (mi & ONE_SIDED) !== 0;
    let t = mat ? textures.get(mat.texture) : undefined;
    const im = mat ? fsh.get(mat.texture) : null;
    if (!t && im && mat) {
      t = { tex: fshTexture(im), alpha: alphaKind(im) };
      textures.set(mat.texture, t);
    }
    const mode = trackMaterialMode(mat?.name ?? '', t?.alpha ?? null, mat?.cull);
    let map = t?.tex ?? null;
    if (map && mode.uvAnim) {
      map = map.clone();
      scrolling.push(map);
    } else if (map && !mode.opaque && uvAxesInUnit(meshes).some(Boolean)) {
      const [cs, ct] = uvAxesInUnit(meshes);
      const key = `${mat!.texture}|clamp${cs ? 'S' : ''}${ct ? 'T' : ''}`;
      let c = textures.get(key);
      if (!c) {
        c = { tex: map.clone(), alpha: t!.alpha };
        c.tex.wrapS = cs ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
        c.tex.wrapT = ct ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
        c.tex.needsUpdate = true;
        textures.set(key, c);
      }
      map = c.tex;
    }
    const material = new THREE.MeshBasicMaterial({
      map,
      color: t ? 0xffffff : 0xff00ff,
      vertexColors: !mode.fullAmbient && meshes.every((m) => m.colors),
      alphaTest: mode.cut ? 0.5 : mode.blend ? BLEND_ALPHA_REF : 0,
      transparent: mode.blend,
      depthWrite: !mode.blend,
      side: oneSidedMat ? THREE.FrontSide : trackSide(mode),
    });
    material.name = mat ? `${mat.name} ${mat.texture}${oneSidedMat ? ONE_SIDED_NAME : ''}${mi & DRAPED ? ' (на полотні)' : ''}` : `#${mi}`;
    if (mi & DRAPED) {
      material.polygonOffset = true;
      [material.polygonOffsetFactor, material.polygonOffsetUnits] = DRAPE_OFFSET;
    }
    // Злиття за матеріалом і клітинкою TRACK_CELL м (за центром підсітки — трикутники не ріжуться): злита на всю
    // трасу сітка не відсікається, і GPU обробляв 30–45 тис. трикутників замість ≈ 5 тис. у межах дальності виду
    // (Alps); викликів малювання — стільки ж (40–55).
    const cells = new Map<string, CrpMesh[]>();
    const tris = meshes.reduce((sum, m) => sum + m.positions.length / 9, 0);
    for (const m of meshes) {
      if (tris < TRACK_CELL_MIN_TRIS) {
        const all = cells.get('all');
        if (all) all.push(m);
        else cells.set('all', [m]);
        continue;
      }
      let x = 0;
      let z = 0;
      const n = m.positions.length / 3;
      for (let i = 0; i < m.positions.length; i += 3) {
        x += m.positions[i];
        z += m.positions[i + 2];
      }
      const key = `${Math.floor(x / n / TRACK_CELL)},${Math.floor(z / n / TRACK_CELL)}`;
      const list = cells.get(key);
      if (list) list.push(m);
      else cells.set(key, [m]);
    }
    for (const list of cells.values()) {
      const g = mergeGeometry(list, null);
      setTrackArt(g, list, artOf);
      const mesh = new THREE.Mesh(g, material);
      mesh.name = material.name;
      if (mode.blend) mesh.renderOrder = 1;
      group.add(mesh);
    }
  }
  // Сфери сіток для відсікання за дальністю огляду (група траси — у системі світу).
  const spheres: { mesh: THREE.Object3D; sphere: THREE.Sphere }[] = [];
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!(o as THREE.Mesh).isMesh || !g) return;
    if (!g.boundingSphere) g.computeBoundingSphere();
    spheres.push({ mesh: o, sphere: g.boundingSphere!.clone().applyMatrix4(o.matrixWorld) });
  });
  const camPos = new THREE.Vector3();
  const occluders = trackOccluders(crp);
  const blendMeshes: THREE.Mesh[] = [];
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !Array.isArray(m.material) && m.material.transparent) blendMeshes.push(m);
  });
  const sorter = articleSort(blendMeshes);
  const visibility = occluders.length ? articleVisibility(new Float32Array(centers), occluders, Uint8Array.from(midArt), trackOccluders(crp, true)) : null;
  const update = (camera: THREE.Camera, dt: number, viewDistance?: number) => {
    for (const tex of scrolling) tex.offset.addScaledVector(UV_SCROLL, dt);
    if (viewDistance === undefined) return;
    camera.getWorldPosition(camPos);
    visibility?.update(camPos.x, camPos.z);
    sorter.update(camPos);
    for (const s of spheres) s.mesh.visible = camPos.distanceTo(s.sphere.center) - s.sphere.radius < viewDistance;
  };
  // Світло фар на дорозі вночі (render/roadLights.ts) — у всіх матеріалах із запеченими кольорами вершин.
  const roadLights = createRoadLights();
  const lit = new Set<THREE.Material>();
  group.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
    if (m && !Array.isArray(m) && m.vertexColors && !lit.has(m)) {
      lit.add(m);
      attachRoadLights(m, roadLights);
    }
  });
  // Відсікання статей оклюдерами — у всіх матеріалах траси (після світла фар: ланцюжок onBeforeCompile).
  if (visibility) {
    const seen = new Set<THREE.Material>();
    group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if ((o as THREE.Mesh).isMesh && m && !Array.isArray(m) && !seen.has(m)) {
        seen.add(m);
        visibility.attach(m);
      }
    });
  }
  // Серцевина змішуваних шарів (BLEND_ALPHA_REF): та сама сітка й шейдер, непрозорий прохід з записом глибини.
  const cores = new Map<THREE.Material, THREE.Material>();
  for (const mesh of blendMeshes) {
    const blend = mesh.material as THREE.Material;
    let core = cores.get(blend);
    if (!core) {
      core = blend.clone();
      core.onBeforeCompile = blend.onBeforeCompile;
      core.customProgramCacheKey = blend.customProgramCacheKey;
      core.transparent = false;
      core.depthWrite = true;
      core.alphaTest = CORE_ALPHA_REF;
      core.name = `${blend.name} (серцевина)`;
      cores.set(blend, core);
    }
    const twin = new THREE.Mesh(mesh.geometry, core);
    twin.name = core.name;
    twin.visible = mesh.visible;
    mesh.add(twin);
  }
  // Ліхтарі траси — після сфер відсікання (квади рахує шейдер, згасання за відстанню — теж).
  const flareSet = buildTrackFlares(
    trackFlarePoints(crp, crp.articles.filter((a) => {
      const tr = articleTransform(crp, a, 0);
      return !isTemplate(crp, a, tr ? new THREE.Matrix4().fromArray(tr) : null);
    }), (a) => {
      const tr = articleTransform(crp, a, 0);
      return tr ? new THREE.Matrix4().fromArray(tr) : null;
    }),
    occluders,
  );
  group.add(flareSet.object);
  const flares: TrackScene['flares'] = {
    points: flareSet.points,
    quads: flareSet.quads,
    hidden: flareSet.hidden,
    setArt(defs, common) {
      const made = new Map<string, THREE.Texture | null>();
      flareSet.setArt(defs, (name) => {
        if (!made.has(name)) {
          const im = common.images.find((i) => i.name.trim() === name);
          const t = im ? fshTexture(im) : null;
          if (t) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
          made.set(name, t);
        }
        return made.get(name)!;
      });
    },
  };
  // Частинки траси (пара з решіток, димарі, водоспади) — статті без коду типу (емітери «смекаблів» — від зіткнень).
  const emitters = trackEmitterPoints(crp, crp.articles.filter((a) => {
    const tr = articleTransform(crp, a, 0);
    return articleTypeCode(crp, a) === null && !isTemplate(crp, a, tr ? new THREE.Matrix4().fromArray(tr) : null);
  }), (a) => {
    const tr = articleTransform(crp, a, 0);
    return tr ? new THREE.Matrix4().fromArray(tr) : null;
  });
  return { group, road, triangles, update, roadLights, flares, occlusion: visibility, emitters };
}

/** Як показувати машину: де (меню, тест-драйв, перегони), фарба, вибрані варіанти деталей. */
export interface CarLook {
  /** Машина в меню оригіналу (`frontend=1` у секціях `.tpg`); у грі — false. */
  frontend?: boolean;
  /** Заїзд: дах кабріолета складено (`Car.Roof` гравця, `.CABRIODOWN`; суперники — піднятий). */
  roofDown?: boolean;
  /** Тест-драйв (`testdrive=1`). */
  testdrive?: boolean;
  /** Перегони — показувати номер (`racedecal=1`). */
  race?: boolean;
  /** Вибраний варіант для «слотів» `textureN=<слот>` секцій `.tpg` (13 — диски коліс…); без запису — 0. */
  options?: Map<number, number>;
  /** Фарба: секція `.clr` (render/carPaint.ts). */
  paint?: CarPaint | null;
  /** Подряпини: `CarModel/<crp><scratchVariant(paint)>.fsh` — накладаються на сторінки кузова в `damage.update`. */
  scratches?: Fsh | null;
  /** Зливати нерухомі статті в сітку на матеріал (типово так; false чи `&carMerge=0` в адресі — сітка на
   * статтю, для порівняння). */
  merge?: boolean;
  /**
   * Кімната меню (`FEData/Models`, render/feRoom.ts): `joints` — рухомі суглоби замість салонних (вентилятори,
   * поворотний стіл, планки щита), `blendPages` — сторінки з напівпрозорими текстурами (конуси світла, скло,
   * підлога салону) — змішування без запису глибини.
   */
  room?: { joints: ReadonlySet<number>; blendPages: ReadonlySet<number> };
  /** Ще рухомі суглоби, крім салонних (машина в гаражі меню: дверцята 6/7, капот 8, багажник 9 — render/carDoors.ts). */
  extraJoints?: ReadonlySet<number>;
  /**
   * Рівні деталізації за розміром на екрані, як в оригіналі (render/carLod.ts): true — CarDetail 2, число — CarDetail
   * 0…2. Лише для злитої моделі в грі (не меню). Для перевірки — `&carLod=2` в адресі.
   */
  lod?: boolean | 0 | 1 | 2;
  /**
   * Водій (render/carDriver.ts): портрет k 0…8 вибирає варіант тіла, рук і кистей, як в оригіналі (0x43ae50): гравцю —
   * `picture` профілю меню (8 — не вибрано, водій у шоломі), суперникам — `randomDriver()`; null — без водія (трафік).
   */
  driver?: number | null;
  /** Режим водія (`driverTypes`): `factory` — кар'єра Factory Driver (шоломи), інакше `normal`. */
  driverMode?: DriverMode;
}

/**
 * Чи малювати зображення `name` файлу `file` (з 0) на сторінці. Секція `.tpg` `[file<N>.<ім'я>]` описує умови:
 * `frontend`/`testdrive` — лише в меню чи тест-драйві (0 — лише поза ними), `racedecal=1` — лише в перегонах,
 * `geometryK`+`typeK` — деталь цього стилю (купе: дах `top`, кабріолет: `top1`), `textureK`+`typeK` — варіант
 * «слота» (13 — диски коліс `whg`…`whg4`). Зображення без секції — завжди. Кілька зображень на тому самому місці
 * сторінки (дах купе й кабріолета) розводять саме ці умови — інакше останнє перекривало попереднє.
 */
export function imageShown(tpg: Tpg, file: number, name: string, style: TpgStyle | null, look: CarLook = {}): boolean {
  const sec = tpg.ini.get(`file${file + 1}.${name.trim().toLowerCase()}`);
  if (!sec) return true;
  const flag = (k: string) => (sec.has(k) ? Number(sec.get(k)) : null);
  const fe = flag('frontend');
  if (fe !== null && fe !== (look.frontend ? 1 : 0)) return false;
  const td = flag('testdrive');
  if (td !== null && td !== (look.testdrive ? 1 : 0)) return false;
  if (flag('racedecal') === 1 && !look.race) return false;
  const count = flag('count') ?? 0;
  if (!count) return true;
  for (let j = 1; j <= count; j++) {
    const type = flag(`type${j}`) ?? 0;
    const geometry = flag(`geometry${j}`);
    const slot = flag(`texture${j}`);
    if (geometry !== null && (style?.types.get(geometry) ?? 0) === type) return true;
    if (slot !== null && (look.options?.get(slot) ?? 0) === type) return true;
  }
  return false;
}

/**
 * Сторінки текстур машини: шматки вбудованих FSH (чи спільних — `global` у `.tpg`, за іменем файлу) на своїх місцях
 * (лише зображення, які показує `imageShown`), пофарбовані за `look.paint`; дзеркальні сторінки — копії джерела.
 */
export function carPages(crp: Crp, tpg: Tpg, shared: Map<string, Fsh>, style: TpgStyle | null = null, look: CarLook = {}): (THREE.Texture | null)[] {
  return pageCanvases(crp, tpg, shared, style, look).textures;
}

/**
 * Запасний варіант «слота» текстур (`textureK`, напр. 13 — диски коліс). Звичайно `CarLook.options` заповнює
 * render/carParts.ts: спершу `[styleN]` `.tpg` (`textureK`/`typeK` стилю), потім встановлені деталі тюнінгу — як
 * таблиця оригіналу (0x437b00). Тут — лише на випадок, коли для вибраного варіанта картинки немає зовсім (чи
 * `options` не передали: переглядач, старі виклики): тоді береться найменший наявний. Без цього в 944 (диски лише
 * 1…5, `whf1…5`, `whg1…5`) на місці коліс лишались шини й арки. ГІПОТЕЗА: що оригінал робить у такому разі — не
 * з'ясовано (у даних гри стилі, схоже, завжди задають наявний варіант).
 */
function slotFallback(tpg: Tpg, files: (Fsh | undefined)[], look: CarLook): CarLook {
  const have = new Map<number, Set<number>>();
  files.forEach((fsh, i) => {
    for (const im of fsh?.images ?? []) {
      const sec = tpg.ini.get(`file${i + 1}.${im.name.trim().toLowerCase()}`);
      const count = Number(sec?.get('count') ?? 0);
      for (let j = 1; j <= count; j++) {
        const slot = sec!.get(`texture${j}`);
        if (slot === undefined) continue;
        const set = have.get(Number(slot)) ?? new Set<number>();
        set.add(Number(sec!.get(`type${j}`) ?? 0));
        have.set(Number(slot), set);
      }
    }
  });
  let options: Map<number, number> | null = null;
  for (const [slot, types] of have) {
    const cur = look.options?.get(slot) ?? 0;
    if (types.has(cur)) continue;
    options ??= new Map(look.options ?? []);
    options.set(slot, Math.min(...types));
  }
  return options ? { ...look, options } : look;
}

/**
 * Сторінки текстур машини — байти RGBA без премноження. Канва зберігає колір премноженим, і прозорі пікселі
 * втрачали колір (ставали чорними): у файлах гри під прозорими краями ліхтарів, ручок, наліпок — світло-сірий
 * колір хрому (200…230), фільтр текстури змішував край із чорним — грубі темні контури по всій машині.
 * `canvases` — лише для кімнат меню (туди малюють картинки трас і ролик), у машин — null.
 */
interface PageCanvases {
  data: (Uint8Array | null)[];
  sizes: { width: number; height: number }[];
  canvases: (HTMLCanvasElement | null)[];
  textures: (THREE.Texture | null)[];
  /**
   * Сторінки нефарбованих файлів із напівпрозорою альфою — змішування: м'яке заднє скло тенту кабріолетів (`sgla` у
   * спільному `cabrio.fsh`, альфа ≈ 0,5 рівно; статті `Cabrio*` — матеріал `CarExtEnv`, не `CarWindow`). У файлах
   * кузова (`exterior`/`interior`/`extint`) альфа — маска фарби, не прозорість.
   */
  blend: Set<number>;
}

/** Записати RGBA w×h у сторінку (x, y) — як putImageData (без змішування), з обрізанням. */
/**
 * Місце картинки FSH на сторінці машини. Поля позиції знакові: −1 у файлі — 0xFFFF (eas3 `fro` — задня стінка автобуса,
 * `whe`), 0x0FFF (550), −6…−15 (928, 959, eas4/6/7, подряпини `*D.fsh`) — картинка трохи вилазить за край сторінки.
 * `fsh.ts` лишає 10 молодших біт (у меню й трасах старші біти — інше), тож тут 512…1023 — від'ємні: сторінки машин не
 * більші за 256. Без цього такі картинки лягали за межі сторінки, і на їхньому місці лишалась прозора пустка (скарга
 * 2026-12-13: «автобус трафіку має прозорі панелі»).
 */
export function pagePos(v: number): number {
  return v >= 0x200 ? v - 0x400 : v;
}

function putPixels(page: Uint8Array, pw: number, ph: number, px: ArrayLike<number>, w: number, h: number, x: number, y: number): void {
  for (let r = 0; r < h; r++) {
    const yy = y + r;
    if (yy < 0 || yy >= ph) continue;
    const x0 = Math.max(0, x), x1 = Math.min(pw, x + w);
    if (x1 <= x0) continue;
    const src = (r * w + (x0 - x)) * 4;
    page.set(Array.prototype.slice.call(px, src, src + (x1 - x0) * 4) as number[], (yy * pw + x0) * 4);
  }
}

/** Прочитати прямокутник сторінки. */
function getPixels(page: Uint8Array, pw: number, x: number, y: number, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) {
    // Картинка може вилазити за край сторінки (pagePos): за краєм — прозоро.
    const yy = y + r, x0 = Math.max(0, x), x1 = Math.min(pw, x + w);
    if (yy < 0 || yy * pw * 4 >= page.length || x1 <= x0) continue;
    out.set(page.subarray((yy * pw + x0) * 4, (yy * pw + x1) * 4), (r * w + x0 - x) * 4);
  }
  return out;
}

/** Накласти RGBA поверх сторінки з силою a (source-over без премноження). */
function blendPixels(page: Uint8Array, pw: number, ph: number, px: ArrayLike<number>, w: number, h: number, x: number, y: number, a: number): void {
  for (let r = 0; r < h; r++) {
    const yy = y + r;
    if (yy < 0 || yy >= ph) continue;
    for (let c = 0; c < w; c++) {
      const xx = x + c;
      if (xx < 0 || xx >= pw) continue;
      const s = (r * w + c) * 4;
      const d = (yy * pw + xx) * 4;
      const sa = (px[s + 3] / 255) * a;
      if (sa <= 0) continue;
      const da = page[d + 3] / 255;
      const oa = sa + da * (1 - sa);
      for (let k = 0; k < 3; k++) page[d + k] = Math.round((px[s + k] * sa + page[d + k] * da * (1 - sa)) / oa);
      page[d + 3] = Math.round(oa * 255);
    }
  }
}

function pageTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  t.flipY = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * Дзеркальна сторінка (`sourcetpage`, у джерела `mirrortpage`; файл із `mirror=1`) — **копія** джерела на тих самих
 * місцях (+ `mirroroffsetx/y` файлу), не віддзеркалена: дзеркалять UV геометрії (0x442d50 малює картинки ще раз зі
 * зсувом). Перевернута ціла сторінка давала чужі шматки на місці бампера 993 (там у джерелі — наліпка `decr`).
 */
function mirrorPage(tpg: Tpg, pages: PageCanvases, i: number): void {
  const p = tpg.pages[i];
  const src = p.mirrorOf!;
  const file = tpg.files.findIndex((f, k) => f.page === src && tpg.ini.get(`file${k + 1}.details`)?.get('mirror') === '1');
  const det = file >= 0 ? tpg.ini.get(`file${file + 1}.details`) : undefined;
  const dst = pages.data[i]!;
  const from = pages.data[src]!;
  const sz = pages.sizes[src];
  dst.fill(0);
  putPixels(dst, p.width, p.height, from, sz.width, sz.height, Number(det?.get('mirroroffsetx') ?? 0), Number(det?.get('mirroroffsety') ?? 0));
}

function pageCanvases(crp: Crp, tpg: Tpg, shared: Map<string, Fsh>, style: TpgStyle | null, look: CarLook): PageCanvases {
  const sizes = tpg.pages.map((p) => ({ width: p.width, height: p.height }));
  const data: (Uint8Array | null)[] = sizes.map((p) => new Uint8Array(p.width * p.height * 4));
  const pages: PageCanvases = { data, sizes, canvases: data.map(() => null), textures: [], blend: new Set() };
  const filled = data.map(() => false);
  // Фарба (render/carPaint.ts): кольори смуг один раз на машину; `[styleN] stripe=1` — смуга 6 кольором S1.
  const paint = look.paint ?? null;
  const styleIni = style ? [...tpg.ini].find(([k, v]) => /^style\d+$/.test(k) && v.get('name') === style.name)?.[1] : undefined;
  const bands = paint ? bandColors(paint, styleIni?.get('stripe') === '1') : null;
  const kit = paint ? paint.kit ?? paintKit() : null;
  const PAINTED = /^(exterior|interior|extint)\.fsh$/i;
  // Номери — текстом поверх своїх картинок (0x444880), перед копіюванням дзеркальних сторінок.
  const decals: { page: number; x: number; y: number; w: number; h: number; draw: (px: Uint8ClampedArray, w: number) => void }[] = [];
  const parsed = tpg.files.map((f, i) => {
    const raw = crp.fsh.get(i);
    return f.global !== null ? shared.get(f.name.toLowerCase()) : raw ? parseFsh(raw) : undefined;
  });
  look = slotFallback(tpg, parsed, look);
  tpg.files.forEach((f, i) => {
    const fsh = parsed[i];
    const page = data[f.page];
    if (!fsh || !page) return;
    const { width: pw, height: ph } = sizes[f.page];
    if (!PAINTED.test(f.name.trim()) && fsh.images.some((im) => imageShown(tpg, i, im.name, style, look) && alphaKind(im).blend)) pages.blend.add(f.page);
    // Фарбуються кузов і салон (смуги в альфі); спільні й інші файли — як є (ГІПОТЕЗА, render/carPaint.ts).
    const paintable = bands && f.global === null && PAINTED.test(f.name.trim());
    for (const im of fsh.images) {
      if (!imageShown(tpg, i, im.name, style, look)) continue;
      // Фарбування бачить 8-бітні картинки з палітрою як u32 (fsh.ts `tintRgba`): фон наліпки gt3 — прозорий.
      const px = new Uint8ClampedArray(paintable && im.tintRgba ? im.tintRgba : im.rgba);
      if (paintable) paintPixels(px, bands);
      // Номери (0x444880): номерний знак і гоночний номер — текстом по центру картинки.
      const sec = paint ? tpg.ini.get(`file${i + 1}.${im.name.trim().toLowerCase()}`) : undefined;
      const at = { page: f.page, x: pagePos(im.x), y: pagePos(im.y), w: im.width, h: im.height };
      const rect = { x: 0, y: 0, w: im.width, h: im.height };
      if (sec?.get('license') === '1' && paint?.license && kit?.license) {
        const [font, text] = [kit.license, paint.license];
        decals.push({ ...at, draw: (d, w) => drawFfnText(d, w, rect, font, text, licenseColor) });
      }
      if (sec?.get('racedecal') === '1' && paint && (paint.raceNumber ?? -1) >= 0 && kit?.raceDecal) {
        const [font, text, color] = [kit.raceDecal, raceNumberText(paint.raceNumber!), raceDecalColor(paint)];
        decals.push({ ...at, draw: (d, w) => drawFfnText(d, w, rect, font, text, color) });
      }
      putPixels(page, pw, ph, px, im.width, im.height, at.x, at.y);
    }
    filled[f.page] = true;
  });
  for (const d of decals) {
    const page = data[d.page];
    if (!page) continue;
    const pw = sizes[d.page].width;
    const img = getPixels(page, pw, d.x, d.y, d.w, d.h);
    d.draw(img, d.w);
    putPixels(page, pw, sizes[d.page].height, img, d.w, d.h, d.x, d.y);
  }
  tpg.pages.forEach((p, i) => {
    if (p.mirrorOf === null || !filled[p.mirrorOf]) return;
    mirrorPage(tpg, pages, i);
    filled[i] = true;
  });
  pages.textures = data.map((d, i) => {
    if (!filled[i] || !d) return null;
    const { width, height } = sizes[i];
    if (!look.room) return pageTexture(d, width, height);
    // Кімнати меню малюють у сторінки (картинки трас, ролик) — їм канва (прозорі краї там не помітні).
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(d), width, height), 0, 0);
    pages.canvases[i] = c;
    const t = new THREE.CanvasTexture(c);
    t.flipY = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  });
  return pages;
}

/**
 * Котрий файл подряпин брати (0x441a10, 0x443db0): яскравість V = max(R, G, B) першого кольору фарби > 80 — світлий
 * (`<car>L.fsh`), інакше темний (`<car>D.fsh`). Без фарби (текстура світло-сіра) — світлий.
 */
export function scratchVariant(paint: CarPaint | null | undefined): 'D' | 'L' {
  const c = paint ? paintColors(paint)[0] : null;
  if (!c || !(paint?.colors ?? paint?.section?.colors)?.length) return 'L';
  return Math.max(c.r, c.g, c.b) > 80 ? 'L' : 'D';
}

/**
 * Подряпини (0x448010 → 0x448110): сторінку кузова відновлюють із чистої копії й накладають шматки
 * `<car>D|L.fsh`. Ім'я шматка `PPVZ`: показувати, коли варіант слота PP = V (`CarLook.options`), Z — зона 0…9.
 * Поле +8 — сторінка з 0, +10 — поріг: 0 — накладати з альфою round(зона·3,5) (≤ 255), коли зона > 0; > 0 —
 * непрозоро, коли зона > порогу. Дзеркальні сторінки (`sourcetpage`) перемальовуються з оновленої.
 */
function scratchComposer(tpg: Tpg, pages: PageCanvases, fsh: Fsh, look: CarLook): ((zones: ArrayLike<number>) => void) | null {
  const byPage = new Map<number, { im: FshImage; x: number; y: number; zone: number; threshold: number }[]>();
  for (const im of fsh.images) {
    const slot = Number(im.name.slice(0, 2));
    const variant = Number(im.name[2]);
    const zone = Number(im.name[3]);
    if (!Number.isFinite(slot) || !Number.isFinite(variant) || !(zone >= 0 && zone < 10)) continue;
    if ((look.options?.get(slot) ?? 0) !== variant) continue;
    const page = im.extra[0];
    if (!pages.data[page] || !pages.textures[page]) continue;
    const list = byPage.get(page) ?? [];
    list.push({ im, x: pagePos(im.x), y: pagePos(im.y), zone, threshold: im.extra[1] });
    byPage.set(page, list);
  }
  if (!byPage.size) return null;
  const clean = new Map<number, Uint8Array>();
  for (const page of byPage.keys()) clean.set(page, pages.data[page]!.slice());
  return (zones) => {
    for (const [page, list] of byPage) {
      const dst = pages.data[page]!;
      const { width: pw, height: ph } = pages.sizes[page];
      dst.set(clean.get(page)!);
      for (const s of list) {
        const d = zones[s.zone] ?? 0;
        const a = s.threshold > 0 ? (d > s.threshold ? 1 : 0) : d > 0 ? Math.min(255, Math.round(d * 3.5)) / 255 : 0;
        if (a <= 0) continue;
        blendPixels(dst, pw, ph, s.im.rgba, s.im.width, s.im.height, s.x, s.y, a);
      }
      pages.textures[page]!.needsUpdate = true;
      tpg.pages.forEach((p, i) => {
        if (p.mirrorOf === page && pages.textures[i]) {
          mirrorPage(tpg, pages, i);
          pages.textures[i]!.needsUpdate = true;
        }
      });
    }
  };
}

/** Чи показувати деталь у стилі кузова: тип деталі — як у стилі для її геометрії, інакше типовий (0). */
export function inStyle(a: CrpArticle, style: TpgStyle | null): boolean {
  if (!a.base) return true;
  return a.base.type === (style?.types.get(a.base.geometry) ?? 0);
}

/** Геометрія морфового даху (`Cabrio`) і нерухомого (`CabrioUp` / `CabrioDown`). */
const ROOF_MORPH = 0x25;
const ROOF_STATIC = 0x29;

/** Морф статті: дах кабріолета в меню (render/carDoors.ts, зона 0) чи швидкісне антикрило в заїзді. */
export interface CarRoof {
  node: THREE.Object3D;
  frames: number;
  /** Стан 0…1 (0 — піднятий, 1 — складений). */
  set(state: number): void;
}

/**
 * Дах із кадрами морфінгу: кадр x = кадрів·стан (0x4d1990), A = округлення(x − 0,5) до парного, частка x − A, кадр B = A + 1;
 * немає B — кадр A (0x4380d0, 0x43e120). Стан 1 → останній кадр (складений). Нормалі — з кадру 0, як у водія.
 */
function morphRoof(
  crp: Crp,
  a: CrpArticle,
  lod: number,
  matrix: THREE.Matrix4 | null,
  node: THREE.Object3D,
  frames: number,
  merge: (meshes: CrpMesh[], matrix: THREE.Matrix4 | null) => THREE.BufferGeometry,
): CarRoof | null {
  const meshes = node.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh);
  const byFrame: Float32Array[][] = [];
  for (let f = 0; f < frames; f++) {
    const list = articleMeshes(crp, a, lod, f);
    const byMat = new Map<number, CrpMesh[]>();
    for (const m of list) byMat.set(m.material, [...(byMat.get(m.material) ?? []), m]);
    const mats = [...byMat.values()];
    if (mats.length !== meshes.length) return null;
    byFrame.push(mats.map((l) => merge(l, matrix).getAttribute('position').array as Float32Array));
  }
  for (let k = 0; k < meshes.length; k++) if (byFrame.some((fr) => fr[k].length !== byFrame[0][k].length)) return null;
  const even = (v: number) => {
    const r = Math.round(v);
    return Math.abs(v - Math.trunc(v)) === 0.5 && r % 2 ? r - 1 : r;
  };
  return {
    node,
    frames,
    set(state) {
      const x = frames * Math.min(1, Math.max(0, state));
      const A = Math.min(frames - 1, Math.max(0, even(x - 0.5)));
      const B = A + 1 < frames ? A + 1 : A;
      const t = B === A ? 0 : Math.min(1, Math.max(0, x - A));
      meshes.forEach((mesh, k) => {
        const pa = byFrame[A][k];
        const pb = byFrame[B][k];
        const attr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        const out = attr.array as Float32Array;
        for (let i = 0; i < out.length; i++) out[i] = pa[i] + (pb[i] - pa[i]) * t;
        attr.needsUpdate = true;
        mesh.geometry.computeBoundingSphere();
      });
    },
  };
}

/**
 * Половини габариту машини для тіні гаража `FESH` (car+0x3a8 / +0x3b0, 0x445090): min/max вершин меша рівня 5 (з матрицею
 * `tr` статті) — від нуля, тож коробка охоплює початок моделі; тінь — симетрична відносно початку. null — рівня 5 немає.
 */
export function shadowHalf(crp: Crp, style: TpgStyle | null): { w: number; l: number } | null {
  const lo = [0, 0, 0];
  const hi = [0, 0, 0];
  let any = false;
  const v = new THREE.Vector3();
  for (const a of crp.articles) {
    if (!inStyle(a, style) || !a.parts.some((p) => p.tag === 'pr' && meshLod(p) === 5)) continue;
    const tr = articleTransform(crp, a, 5);
    const m = tr ? new THREE.Matrix4().fromArray(tr) : null;
    for (const mesh of articleMeshes(crp, a, 5))
      for (let i = 0; i < mesh.positions.length; i += 3) {
        v.set(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]);
        if (m) v.applyMatrix4(m);
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], v.getComponent(k));
          hi[k] = Math.max(hi[k], v.getComponent(k));
        }
        any = true;
      }
  }
  return any ? { w: (hi[0] - lo[0]) / 2, l: (hi[2] - lo[2]) / 2 } : null;
}

export interface CarScene {
  /** Половини габариту для тіні гаража (`shadowHalf`; задає fe/car3d.ts). */
  shadowHalf?: { w: number; l: number } | null;
  /** Морфовий дах кабріолета (лише в меню; гараж — render/carDoors.ts). */
  roof?: CarRoof | null;
  /** Швидкісне антикрило — морф каналу 2 (`SpoilerW*`, лише в заїзді; render/carDoors.ts `SpeedWing`). */
  wing?: CarRoof | null;
  /** `movespoilerextent` з `.tpg` (оберти): кришка відсіку даху, суглоб 0x10 (лише меню; задає fe/car3d.ts). */
  hatchExtent?: number;
  group: THREE.Group;
  /**
   * Світло машини (render/carLight.ts): машину освітлюють ці кольори, а не світла сцени. На трасі — щокадру
   * `trackCarLight(...).update(car.light, позиція)`; без траси — типове світло.
   */
  light: CarLight;
  triangles: number;
  /** Статті, що потрапили в модель (для налагодження). */
  shown: string[];
  /**
   * Рухомі деталі салону (вид з кабіни): кермо (суглоб 5) і стрілки приладів (суглоби 11, 12) — вузли з власною
   * точкою обертання (`tr` статті). Повернути — `setCockpit(car, { steer, needles })`, кути в радіанах навколо осі
   * статті (кермо — колонка, стрілка — нормаль шкали). Яка стрілка що показує й кути шкал — re/notes/nfs5/look.md.
   */
  joints: CarJoint[];
  /**
   * Водій (тіло, руки, ноги, кисті, `LODDriver*`): для виду з кабіни сховати — на скріншотах оригіналу з кабіни
   * водія не видно (гіпотеза щодо механізму: камера 0/1 не малює статей водія).
   */
  driver: THREE.Object3D[];
  /** Пошкодження моделі: `damage.update(zones)` — 10 зон 0…100 (`Damage.zones`). */
  damage: CarDamage;
  /**
   * Водій з анімацією (render/carDriver.ts): щокадру `driverRig.update({ steer, lateral, accel, reverse, horn }, dt,
   * 'outside' | 'cockpit' | 'none')`, на початку перемикання — `driverRig.shift(с)`. Тіло — вузол `DriverBody`
   * (у `driver`), кисті — окремий вузол, видно лише з кабіни. null — у кімнаті меню.
   */
  driverRig: CarDriver | null;
  /** Відблиски ламп машини в меню (fe/car3d.ts: `buildCarGlares(…, chrome = true)`; кімната кличе `update`). */
  glares?: CarGlares | null;
  /** Кути відчиненого капота й багажника, оберти (`hoodextent`/`trunkextent` `.tpg`; гараж меню — render/carDoors.ts). */
  doorExtents?: { hood: number; trunk: number };
  /** Вісь дверей `dooraxis` `.tpg` (осі оригіналу; gt1 — двері-«крила»), null — типова y. */
  doorAxis?: [number, number, number] | null;
  /**
   * Кут, на який кисті водія ходять по ободу між крайніми кадрами (`CarDriver.wheelTurn`, радіани; 993 — 57,8°,
   * 356a — 59°) — для перевірки; кермо крутиться на `STEER_TURN`, як оригінал. null — кистей чи керма немає.
   */
  steerTurn: number | null;
}

/**
 * Кут керма салону при повному повороті (кермо гри ±1 = крайні кадри кистей 0/9), радіани: суглоб 5 = clamp(сума
 * поворотів передніх коліс, ±4,5/23) **обертів** навколо локальної z статті (0x438440, 0x43c830 → 0x5326c0: кут ×2π)
 * → ±70,43°. Кисті в даних ходять по ободу на ≈ 58–59° — у оригіналі кермо випереджає їх на ≈ 11° на краю.
 */
export const STEER_TURN = (4.5 / 23) * 2 * Math.PI;

/** Матеріали машини зі сферичною картою відблисків (шар 0x8100; 356_1: `CarExtEnv`, `CarExtEnvNS`, `CarWindow`). */
const SPHERE_MATERIALS = new Set(['CarExtEnv', 'CarExtEnvNS', 'CarWindow']);

/** Рівень сферичної карти матеріалу (0x8100, пороги 0x5b38b0/b4): 0 — немає, 1 — `FE  `/SPC2, 2 — `FESH`/SPC3. */
function sphereLevel(def: CrpMaterial | undefined): number {
  if (!def || !SPHERE_MATERIALS.has(def.name)) return 0;
  const f = def.specular ?? 0.5;
  return f < 0.05 ? 0 : f < 0.95 ? 1 : 2;
}

export interface CarJoint {
  /** Номер суглоба з `Base` (+0x4B): 5 — кермо, 11/12 — стрілки. */
  joint: number;
  name: string;
  node: THREE.Object3D;
  /** Матриця без повороту. */
  base: THREE.Matrix4;
}

/** polygonOffset на одиницю зсуву статті `Base+0x4A` (ГІПОТЕЗА: підібрано, щоб −3 перемагало площину кузова). */
const BIAS_FACTOR = 0.5;
const BIAS_UNITS = 2;

/** Суглоби салону, які порт показує рухомими. */
const COCKPIT_JOINTS = new Set([5, 11, 12]);
const DRIVER = /^(DriverBody|LODDriver|LeftArm|RightArm|Legs|LeftHand|RightHand)/;
const FLIP_Z = new THREE.Matrix4().makeScale(1, 1, -1);
const jointRot = new THREE.Matrix4();

/**
 * Повернути суглоби салону: кермо й стрілки (за номером суглоба), кути — радіани. `steerInput` (−1…1, як
 * `steerUnits / 127`; ±1 — крайні кадри кистей водія) — кермо на ±`STEER_TURN`, як оригінал; `steer` — кут напряму.
 */
export function setCockpit(car: CarScene, angles: { steer?: number; steerInput?: number; needles?: Partial<Record<11 | 12, number>> }): void {
  const steer = angles.steerInput !== undefined ? angles.steerInput * STEER_TURN : angles.steer;
  for (const j of car.joints) {
    const a = j.joint === 5 ? steer : angles.needles?.[j.joint as 11 | 12];
    if (a === undefined) continue;
    // Поворот навколо локальної осі z гри; дзеркалення z порту міняє знак кута.
    j.node.matrix.multiplyMatrices(j.base, jointRot.makeRotationZ(-a));
    j.node.matrixWorldNeedsUpdate = true;
  }
}

/**
 * Рухомі деталі машини — одна сітка на матеріал (оптимізація для телефона, не механізм оригіналу): вершини всіх
 * деталей в одному буфері, «кістка» кожної — її вузол (`SkinnedMesh`, вага 1). Вузли й їхні сітки лишаються в групі
 * (сітки сховані): «Їзда» крутить і ховає вузли як і раніше (колеса, кермо, стрілки, водій), шукає габарити за ними
 * й навіть зсуває геометрію коліс у центр (`carGeometry` у drive.ts) — зсув видно з першої вершини, кістка його
 * повторює. Схований вузол (чи його предок у групі) — кістка нульова. Вм'ятини (кермо) переходять у спільну сітку.
 */
function skinMovingParts(group: THREE.Object3D, nodes: THREE.Object3D[], gate: (node: THREE.Object3D) => boolean = () => true): void {
  const v = new THREE.Vector3();
  interface Part { node: THREE.Object3D; mesh: THREE.Mesh; v0: THREE.Vector3 | null }
  const buckets = new Map<THREE.Material, Part[]>();
  for (const node of new Set(nodes)) {
    if (node.parent !== group) continue;
    for (const m of node.children) {
      if (!(m instanceof THREE.Mesh) || !m.visible || !m.matrix.equals(IDENTITY)) continue;
      const g = m.geometry as THREE.BufferGeometry;
      if (g.getAttribute('position').count < 3 || Array.isArray(m.material)) continue;
      const list = buckets.get(m.material) ?? [];
      // Перша вершина — щоб помітити зсув геометрії «Їздою»; у деталей із вм'ятинами вершини рухає пошкодження.
      const v0 = g.userData.dent ? null : new THREE.Vector3().fromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute, 0);
      list.push({ node, mesh: m, v0 });
      buckets.set(m.material, list);
    }
  }
  const off = new THREE.Matrix4();
  for (const [mat, parts] of buckets) {
    if (parts.length < 2) continue;
    // Вершини — у просторі групи (матриця вузла на момент злиття), кістка повертає їх від тієї пози до поточної.
    // Вм'ятини (кермо) переходять у спільну сітку (повернуті матрицею вузла), сховані сітки їх втрачають.
    const geos = parts.map((p) => {
      const src = p.mesh.geometry as THREE.BufferGeometry;
      const dent = src.userData.dent as Dent | undefined;
      delete src.userData.dent;
      const g = src.clone().applyMatrix4(p.node.matrix);
      if (dent) {
        const delta = dent.delta.slice();
        const m3 = new THREE.Matrix3().setFromMatrix4(p.node.matrix);
        for (let i = 0; i < delta.length; i += 3) v.fromArray(delta, i).applyMatrix3(m3).toArray(delta, i);
        g.userData.dent = { base: dent.base, delta, zone: dent.zone };
      }
      return g;
    });
    const geo = concatGeometry(geos, geos.map(() => null));
    const n = geo.getAttribute('position').count;
    const index = new Uint16Array(n * 4);
    const weight = new Float32Array(n * 4);
    let k = 0;
    parts.forEach((_, i) => {
      for (let c = geos[i].getAttribute('position').count; c > 0; c--, k++) {
        index[k * 4] = i;
        weight[k * 4] = 1;
      }
    });
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(index, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
    const bind = parts.map((p) => p.node.matrix.clone().invert());
    const skeleton = new THREE.Skeleton(parts.map((p) => p.node) as THREE.Bone[], bind);
    const shown = (p: Part) => {
      for (let o: THREE.Object3D | null = p.node; o && o !== group; o = o.parent) if (!o.visible) return false;
      return gate(p.node);
    };
    skeleton.update = function (this: THREE.Skeleton) {
      const out = this.boneMatrices!;
      parts.forEach((p, i) => {
        if (!shown(p)) {
          out.fill(0, i * 16, i * 16 + 16);
          return;
        }
        // Зсув геометрії після злиття (колеса «Їзда» переносить у центр): T(перша вершина зараз − тоді).
        if (p.v0) {
          v.fromBufferAttribute((p.mesh.geometry as THREE.BufferGeometry).getAttribute('position') as THREE.BufferAttribute, 0).sub(p.v0);
          off.makeTranslation(v.x, v.y, v.z);
        } else off.identity();
        off.premultiply(p.node.matrix).multiply(bind[i]);
        off.toArray(out, i * 16);
      });
      if (this.boneTexture) this.boneTexture.needsUpdate = true;
    };
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.name = '#moving';
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.bind(skeleton, new THREE.Matrix4());
    geo.computeBoundingSphere();
    mesh.boundingSphere = geo.boundingSphere!.clone();
    mesh.boundingSphere.radius += 0.5;
    mesh.raycast = () => {};
    // Усі деталі сховані (стрілки суперників, водій у виді з кабіни) — сітка не малюється зовсім.
    Object.defineProperty(mesh, 'visible', { get: () => parts.some(shown), set: () => {} });
    group.add(mesh);
    for (const p of parts) p.mesh.visible = false;
  }
}

function lodOption(v: CarLook['lod']): 0 | 1 | 2 | null {
  if (v === true) return 2;
  if (v === 0 || v === 1 || v === 2) return v;
  if (v === false) return null;
  const m = /[?&]carLod=([012])/.exec(globalThis.location?.search ?? '');
  return m ? (Number(m[1]) as 0 | 1 | 2) : null;
}

/**
 * Рівні деталізації машини (render/carLod.ts, як в оригіналі): ближній рівень — уже зібрана модель (рівень 1, вид з
 * кабіни й меню), далі — кузов рівня lod + 1 (одна сітка на матеріал атласа). Водій — з ближньої моделі при lod < 4
 * (в оригіналі рівень 1/2), колеса — з ближньої (крутяться) до lod 4, на lod ≥ 5 — нерухомі з рівня кузова; трафік —
 * водій і колеса завжди з ближньої. Відступи (ГІПОТЕЗИ порту): колеса lod 4 і водій lod 3 — рівня 1 замість 2.
 * Рівень обирає об'єкт-перемикач на початку групи — його `update(camera)` кличе рендерер перед малюванням машини.
 */
function addCarLod(
  group: THREE.Group,
  merged: THREE.Object3D,
  detail: 0 | 1 | 2,
  state: { near: boolean; wheels: boolean; driver: boolean },
  levels: number,
  levelNodes: (level: number, take: (mask: number, name: string) => boolean) => THREE.Object3D[],
  target: MergeTarget,
): void {
  // Ближні сітки поза злитою й рухомими (незлиті статті) — ховаються разом із нею.
  const extras: THREE.Object3D[] = [];
  group.traverse((o) => {
    if (o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh) && o.visible && (o.geometry as THREE.BufferGeometry).getAttribute('position').count > 2) {
      let x: THREE.Object3D | null = o;
      // Водій (render/carDriver.ts) видимість за рівнем деталізації веде сам (lod < 4).
      while (x && x !== merged && x !== group && !x.userData.ownLod) x = x.parent;
      if (x !== merged && !x?.userData.ownLod) extras.push(o);
    }
  });
  const box = new THREE.Box3().setFromObject(merged);
  if (box.isEmpty()) return;
  // N — номер першого порожнього меша + 1, без порожніх — 7 (звичайні машини 7, трафік із 3 рівнями — 4).
  const n = Math.min(levels + 1, 7);
  const traffic = n < 7;
  const far = new Map<number, THREE.Group>();
  for (let lod = 1; lod < levels; lod++) {
    const staticWheels = !traffic && lod >= 5;
    const nodes = levelNodes(lod + 1, (mask, name) => !DRIVER.test(name) && (staticWheels || !SEPARATE.test(name)) && (mask & 0x50 || !mask || /^WheelShadow/i.test(name) || (staticWheels && mask & 0x20) ? true : false));
    if (!nodes.length) continue;
    const g = new THREE.Group();
    g.name = `#lod${lod}`;
    mergeNodes(nodes, g, target);
    g.visible = false;
    group.add(g);
    far.set(lod, g);
  }
  const inside = box.clone().expandByScalar(0.05);
  const local = new THREE.Vector3();
  const set = (lod: number | null) => {
    // null — не малюється, −1 — вид з кабіни (ближня модель).
    const near = lod !== null && (lod <= 0 || !far.has(lod));
    state.near = near;
    state.wheels = lod !== null && (traffic || near || lod < 5);
    state.driver = lod !== null && (traffic || near || lod < 4);
    merged.visible = near;
    for (const e of extras) e.visible = near;
    for (const [k, g] of far) g.visible = !near && k === lod;
    // Машина не малюється — і відблиски її ламп (render/carGlares.ts, «Їзда» додає їх у групу й щокадру вмикає в
    // `update`, тож тут лише гасимо на цей кадр). ГІПОТЕЗА: в оригіналі спільний виклик 0x437ab0 не малює й їх.
    if (lod === null) for (const c of group.children) if (c.name === 'glares') c.visible = false;
  };
  class Switch extends THREE.LOD {
    update(camera: THREE.Camera): void {
      local.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv.copy(this.matrixWorld).invert());
      if (inside.containsPoint(local)) return set(-1);
      set(carLodIndex(carScreenSize(camera, this.matrixWorld, box), detail, n));
    }
  }
  const inv = new THREE.Matrix4();
  const sw = new Switch();
  sw.name = '#lodSwitch';
  sw.autoUpdate = true;
  group.add(sw);
  // Перший серед дітей: рендерер обходить їх по черзі, перемикач має спрацювати раніше за сітки.
  group.children.unshift(group.children.pop()!);
}

/** Поріг альфи сіток машини в оригіналі (ALPHAREF 10, GREATER; 0x43c830). */
const CAR_ALPHA_REF = 10 / 255;

/** Статті, що рухаються чи ховаються окремо (колеса й протектор крутить «Їзда»). */
const SEPARATE = /^(Wheel(Front|Rear)|Tread(Front|Rear))$/;

/**
 * Ім'я вузла статті. Варіанти коліс за стилем (`WheelFront1`, `WheelRear2`, `TreadRear1` — широкі диски 901 2.0 LS…
 * carrera 2.7, 964/993 Turbo, GT2, F901, міліцейські 993: геометрія 13/14/52/55 = 1, 2) — під основним ім'ям: за ним
 * колеса крутить і ставить на дорогу «Їзда», окремо від кузова. Інакше колеса зливались із кузовом, фізика не
 * знаходила коліс, і кузов сідав на землю, а колеса — під дорогу (кадри 78/79).
 */
export function partName(name: string): string {
  const m = /^(Wheel(?:Front|Rear)|Tread(?:Front|Rear))\d+$/.exec(name.trim());
  return m ? m[1] : name;
}

/**
 * Злиття нерухомих статей машини (оптимізація для телефона, не механізм оригіналу): одна сітка на матеріал замість
 * сітки на статтю й матеріал. Колеса, протектор і рухомі суглоби (кермо, стрілки) лишаються окремими, водій
 * зливається сам у себе (вузол `DriverBody`). Вузли злитих статей лишаються в групі (за іменами їх шукає drive.ts: габарити кузова, капот,
 * кермо) — з невидимою сіткою-замісником, що має лише габарит (дві вершини). Вм'ятини (`userData.dent`)
 * зливаються разом із вершинами.
 */
interface MergeTarget {
  /** Місце сторінки в атласі (у частках атласа) чи null — сторінка поза атласом. */
  rect(page: number): AtlasRect | null;
  /** Матеріал атласа для виду матеріалу сторінки. */
  material(m: THREE.Material): THREE.Material;
}

function mergeNodes(nodes: THREE.Object3D[], into: THREE.Object3D, target: MergeTarget): void {
  const buckets = new Map<THREE.Material, { meshes: THREE.Mesh[]; rects: (AtlasRect | null)[] }>();
  for (const node of nodes) {
    for (const m of node.children) {
      if (!(m instanceof THREE.Mesh)) continue;
      let mat = m.material as THREE.Material;
      const page = mat.userData.page as number | undefined;
      const rect = page !== undefined && inUnit(m.geometry as THREE.BufferGeometry) ? target.rect(page) : null;
      if (rect) mat = target.material(mat);
      const b = buckets.get(mat) ?? { meshes: [], rects: [] };
      b.meshes.push(m);
      b.rects.push(rect);
      buckets.set(mat, b);
    }
  }
  for (const [mat, { meshes, rects }] of buckets) {
    const geos = meshes.map((m) => m.geometry as THREE.BufferGeometry);
    into.add(new THREE.Mesh(concatGeometry(geos, rects), mat));
    for (const m of meshes) {
      const g = m.geometry as THREE.BufferGeometry;
      g.computeBoundingBox();
      const b = g.boundingBox!;
      const proxy = new THREE.BufferGeometry();
      proxy.setAttribute('position', new THREE.Float32BufferAttribute([b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z], 3));
      g.dispose();
      m.geometry = proxy;
      m.visible = false;
    }
  }
}

const IDENTITY = new THREE.Matrix4();

/** Середина вузла за x (за вершинами сіток; бік колеса). */
function centerX(node: THREE.Object3D): number {
  const b = new THREE.Box3();
  for (const m of node.children) if (m instanceof THREE.Mesh) b.union(new THREE.Box3().setFromBufferAttribute(m.geometry.getAttribute('position') as THREE.BufferAttribute));
  return b.isEmpty() ? 0 : (b.min.x + b.max.x) / 2;
}

/** Чи всі UV у [0, 1] (тоді сторінку можна брати з атласа без повторення). */
function inUnit(g: THREE.BufferGeometry): boolean {
  const uv = g.getAttribute('uv')?.array as Float32Array | undefined;
  if (!uv) return false;
  for (let i = 0; i < uv.length; i++) if (uv[i] < -1e-4 || uv[i] > 1 + 1e-4) return false;
  return true;
}

interface AtlasRect {
  u: number;
  v: number;
  w: number;
  h: number;
}

/** Поле навколо сторінки в атласі (продовжені краї): mip-рівні не тягнуть сусідню сторінку. */
const ATLAS_GUTTER = 4;

/**
 * Атлас сторінок машини (для злитих сіток): сторінки — полицями за спаданням висоти в канву ширини 512 (чи ширшої
 * сторінки), висота — степінь двійки. `refresh()` — переписати сторінки (після подряпин).
 */
function carAtlas(pages: PageCanvases): { texture: THREE.DataTexture; rects: (AtlasRect | null)[]; refresh(): void } | null {
  const list = pages.sizes.map((c, i) => ({ c, i })).filter(({ i }) => pages.textures[i] && pages.data[i]);
  if (!list.length) return null;
  const g2 = ATLAS_GUTTER * 2;
  const W = Math.max(512, ...list.map(({ c }) => c.width + g2));
  const order = [...list].sort((a, b) => b.c.height - a.c.height || b.c.width - a.c.width);
  const at: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const { c, i } of order) {
    if (x + c.width + g2 > W) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    at[i] = { x: x + ATLAS_GUTTER, y: y + ATLAS_GUTTER };
    x += c.width + g2;
    shelf = Math.max(shelf, c.height + g2);
  }
  let H = 1;
  while (H < y + shelf) H *= 2;
  const atlas = new Uint8Array(W * H * 4);
  const rects: (AtlasRect | null)[] = pages.sizes.map((c, i) =>
    at[i] ? { u: at[i].x / W, v: at[i].y / H, w: c.width / W, h: c.height / H } : null,
  );
  const draw = () => {
    atlas.fill(0);
    for (const { c, i } of list) {
      const { x: px, y: py } = at[i];
      const src = pages.data[i]!;
      const w = c.width;
      const h = c.height;
      const e = ATLAS_GUTTER;
      // Сторінка з полем: край продовжено (найближчий піксель краю), щоб mip-рівні не тягнули сусідню сторінку.
      for (let y = -e; y < h + e; y++) {
        const sy = Math.min(h - 1, Math.max(0, y));
        for (let x = -e; x < w + e; x++) {
          const sx = Math.min(w - 1, Math.max(0, x));
          const s = (sy * w + sx) * 4;
          const d = ((py + y) * W + px + x) * 4;
          atlas[d] = src[s];
          atlas[d + 1] = src[s + 1];
          atlas[d + 2] = src[s + 2];
          atlas[d + 3] = src[s + 3];
        }
      }
    }
  };
  draw();

  const texture = new THREE.DataTexture(atlas, W, H, THREE.RGBAFormat);
  texture.flipY = false;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return {
    texture,
    rects,
    refresh() {
      draw();
      texture.needsUpdate = true;
    },
  };
}

/** Склеїти неіндексовані геометрії машини (position, uv, normal; кольорів вершин машина не вживає) з вм'ятинами. */
function concatGeometry(geos: THREE.BufferGeometry[], rects: (AtlasRect | null)[]): THREE.BufferGeometry {
  const n = geos.reduce((s, g) => s + g.getAttribute('position').count, 0);
  const pos = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const nor = new Float32Array(n * 3);
  const withDent = geos.some((g) => g.userData.dent);
  const dent: Dent | null = withDent ? { base: new Float32Array(n * 3), delta: new Float32Array(n * 3), zone: new Uint8Array(n).fill(255) } : null;
  let k = 0;
  let gi = 0;
  for (const g of geos) {
    const c = g.getAttribute('position').count;
    pos.set(g.getAttribute('position').array as Float32Array, k * 3);
    const src = g.getAttribute('uv').array as Float32Array;
    const r = rects[gi++];
    if (r) for (let i = 0; i < c; i++) {
      uv[(k + i) * 2] = r.u + src[i * 2] * r.w;
      uv[(k + i) * 2 + 1] = r.v + src[i * 2 + 1] * r.h;
    }
    else uv.set(src, k * 2);
    nor.set(g.getAttribute('normal').array as Float32Array, k * 3);
    const d = g.userData.dent as Dent | undefined;
    if (dent && d) {
      dent.delta.set(d.delta, k * 3);
      dent.zone.set(d.zone, k);
    }
    k += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.computeBoundingSphere();
  if (dent) {
    dent.base.set(pos);
    out.userData.dent = dent;
  }
  return out;
}

/** Текстури сферичної карти з `carcmn.fsh` — по одній на файл і режим (спільні для всіх машин). */
const sphereCache = new WeakMap<Fsh, Map<boolean, [THREE.Texture, THREE.Texture] | null>>();
function sphereTextures(cmn: Fsh | undefined, frontend: boolean): [THREE.Texture, THREE.Texture] | null {
  if (!cmn) return null;
  let byMode = sphereCache.get(cmn);
  if (!byMode) sphereCache.set(cmn, (byMode = new Map()));
  if (byMode.has(frontend)) return byMode.get(frontend)!;
  const tex = (name: string) => {
    const im = cmn.images.find((i) => i.name === name);
    const t = im ? fshTexture(im) : null;
    if (t) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  const [a, b] = frontend ? [tex('FE  '), tex('FESH')] : [tex('SPC2'), tex('SPC3')];
  const out: [THREE.Texture, THREE.Texture] | null = a ? [a, b ?? a] : null;
  byMode.set(frontend, out);
  return out;
}

/** Машина: статті з найдокладнішим LOD (1, інакше найменший наявний), лише деталі вибраного стилю. */
export function buildCar(crp: Crp, tpg: Tpg, style: TpgStyle | null, shared: Map<string, Fsh>, look: CarLook = {}): CarScene {
  // Наліпки гоночного номера (`Decal*`, геометрія 10) — тип 1, коли номер є (0x437b00, 0x4d1160: тип = номер ≥ 0).
  const decal = (look.paint?.raceNumber ?? -1) >= 0 ? 1 : 0;
  if ((style?.types.get(10) ?? 0) !== decal) style = { ...(style ?? { name: '' }), types: new Map(style?.types ?? []).set(10, decal) };
  // Дах кабріолетів (0x43ae50, re/notes/nfs5/look.md §6ю): морфовий `Cabrio` — геометрія 0x25, нерухомі `CabrioUp` /
  // `CabrioDown` — 0x29. У меню — лише морфовий (стиль[0x29] = 0); у заїзді морфовий вимкнено, а стиль[0x29] =
  // 2·стиль[0x25] − (дах складено ? 0 : 1).
  const cabrio = style?.types.get(ROOF_MORPH) ?? 0;
  if (cabrio > 0) {
    const types = new Map(style!.types);
    if (look.frontend) types.set(ROOF_STATIC, 0);
    else types.set(ROOF_MORPH, 0).set(ROOF_STATIC, 2 * cabrio - (look.roofDown ? 0 : 1));
    style = { ...style!, types };
  }
  // Водій: варіант тіла (9), рук і ніг (43), кистей (56) — за індексом водія, поверх стилю (0x43ae50).
  const rigOn = !look.room;
  if (rigOn) {
    const types = look.driver === null ? new Map([[9, 0], [43, 0], [56, 0]]) : driverTypes(look.driver ?? 8, look.driverMode);
    style = { ...(style ?? { name: '' }), types: new Map([...(style?.types ?? []), ...types]) };
  }
  const pageSet = pageCanvases(crp, tpg, shared, style, look);
  const pages = pageSet.textures;
  const group = new THREE.Group();
  const materials = new Map<string, THREE.Material>();
  const light = createCarLight();
  // Сферична карта (`R3DSpecularTextureLayer`, 0x441aa1, §6ш): рівні 1/2 — меню `FE  `/`FESH`, траса `SPC2`/`SPC3`
  // (рівень 0 — `FEDU`/`SPC1`, порожні). Однаково для гравця й суперників.
  const sphere = sphereTextures(shared.get('carcmn.fsh'), !!look.frontend);
  if (sphere) {
    light.sphereMap.value = sphere[0];
    light.sphereMap2.value = sphere[1];
    light.sphereOn.value = 1;
  }
  // Матеріали — за тим, що їх розрізняє (сторінка, скло/тінь, салон, env), а не за номером у .crp: у машини
  // ≈30 номерів на ≈6 різних матеріалів, і злиття статей (mergeNodes) дає одну сітку на матеріал.
  const byKey = new Map<string, THREE.Material>();
  const materialFor = (mi: number, shade = false, bias = 0, wheel = false) => {
    const own = `${shade ? -1 - mi : mi}|${bias}|${wheel}`;
    let m = materials.get(own);
    if (!m) {
      const def = crp.materials[mi];
      const key = def
        ? `${def.page}|${def.name === 'CarWindow' || shade}|${shade}|${def.name === 'CarInt'}|${def.name === 'CarExtEnv'}|${sphereLevel(def)}|${bias}|${def.cull === 0}|${look.room ? `${def.blendMode}|${def.lightMul?.join('/')}` : ''}|${wheel}`
        : `#${mi}|${bias}`;
      const same = byKey.get(key);
      if (same) {
        materials.set(own, same);
        return same;
      }
      m = makeMaterial(def ? pages[def.page] ?? null : null, def, shade, bias, wheel);
      m.name = def ? `${def.name} p${def.page}` : `#${mi}`;
      if (shade) m.name += ' shadow';
      if (bias) m.name += ` z${bias}`;
      materials.set(own, m);
      byKey.set(key, m);
    }
    return m;
  };
  /** Матеріал за описом .crp з довільною текстурою (сторінка чи атлас). */
  function makeMaterial(tex: THREE.Texture | null, def: CrpMaterial | undefined, shade: boolean, bias = 0, wheelPart = false): THREE.Material {
    // Альфа текстур кузова — маска фарби (77…230), не прозорість: вирізаємо лише нульову. Скло (`CarWindow`) —
    // напівпрозоре змішування. Тіні коліс (`WheelShadow*`, текстура `Shadow.fsh`: сіра, альфа — півкруг) —
    // теж змішування (ГІПОТЕЗА: режим задає опис матеріалу, не з'ясовано), інакше — сіра непрозора пляма.
    const glass = def?.name === 'CarWindow' || shade || (!!def && (!!look.room?.blendPages.has(def.page) || (!look.room && pageSet.blend.has(def.page))));
    // Адитивне змішування блоку стану (`mt`+0x10C = 1, SRCALPHA/ONE): плями й смуги світла гаража (`GarageSpot`,
    // `Lightcast`). Запис глибини вимкнено (ВІДСТУП: оригінал, імовірно, пише глибину; адитивне не залежить від порядку).
    const additive = !!look.room && def?.blendMode === 1 && !!tex;
    // Колеса (статті `WheelFront`/`WheelRear`): круги диска й задньої боковини шини вирізані двозначною альфою
    // (на внутрішньому боці колеса — квад з кругом ≈ 31 текселя). Оригінал малює всі сітки машини з ALPHAREF 10 разом зі змішуванням SRCALPHA/INVSRCALPHA і
    // білінійною вибіркою (0x43c830) — край круга м'який. Лише вирізання давало зубчастий «шести-восьмикутник»
    // (скарга 2026-12-20). Кузову змішування не вмикаємо: альфа його сторінок — маска фарби.
    const wheel = wheelPart && !shade && !!tex;
    const basic = new THREE.MeshBasicMaterial({
      map: tex,
      color: tex ? 0xffffff : 0x888888,
      alphaTest: glass || additive ? 0 : wheel ? CAR_ALPHA_REF : 0.03,
      transparent: glass || additive || wheel,
      // Скло (`CarWindow`) пише глибину: блок стану оригіналу запису глибини не вимикає, а без нього всі вікна (одна злита
      // сітка) змішувались у довільному порядку — непрозора рамка дальнього вікна лягала поверх ближнього скла (кадр 75).
      depthWrite: def?.name === 'CarWindow' || wheel || (!glass && !additive),
      // Обидва боки — за блоком стану матеріалу (`cull` = 0): скло, рамки й салон кабріолета видно й зсередини, зокрема
      // з опущеним дахом (скарга 2026-12-13, 356 Speedster).
      side: def?.cull === 0 ? THREE.DoubleSide : THREE.FrontSide,
      ...(additive ? { blending: THREE.AdditiveBlending } : {}),
    });
    // Наліпки й деталі на кузові (зсув глибини < 0: фари, ліхтарі, хром, ручки) — без mip, як оригінал: інакше збоку
    // видно весь квад картинки (сіре тло сторінки під альфа-тестом), а краї рвуться сходинками.
    litCarMaterial(basic, light, def?.name === 'CarInt', def?.name === 'CarExtEnv', sphereLevel(def), bias < 0 && !glass && !!tex, (look.room && def?.lightMul) || [1, 1], def?.name === 'CarWindow');
    basic.userData.page = def && tex ? def.page : undefined;
    basic.userData.kind = `${glass}|${shade}|${def?.name === 'CarInt'}|${def?.name === 'CarExtEnv'}|${sphereLevel(def)}|${bias}|${def?.cull === 0}|${additive}|${look.room ? def?.lightMul?.join('/') : ''}|${wheel}`;
    basic.userData.def = def;
    basic.userData.shade = shade;
    basic.userData.wheel = wheel;
    basic.userData.bias = bias;
    // Зсув глибини статті (`Base+0x4A`): фари, наліпки й номер (−3) лежать у площині кузова і мають бути перед
    // ним, ручки (−10) — ще ближче, салон (+3) — за кузовом. Одиниця зсуву — ГІПОТЕЗА (у D3D — ZBIAS).
    if (bias) {
      basic.polygonOffset = true;
      basic.polygonOffsetFactor = bias * BIAS_FACTOR;
      basic.polygonOffsetUnits = bias * BIAS_UNITS;
    }
    return basic;
  }
  let triangles = 0;
  const shown: string[] = [];
  const joints: CarJoint[] = [];
  const dv = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  /** Найвищий рівень `.crp` серед статей стилю (рівні йдуть підряд від 1). */
  const maxLevel = () => {
    let m = 1;
    for (const a of crp.articles) if (inStyle(a, style)) for (const p of a.parts) if (p.tag === 'pr') m = Math.max(m, meshLod(p));
    return m;
  };
  /** Статті рівня `level` (геометрія з запеченою матрицею), що проходять `take(маска Base+0x4E, ім'я)`. */
  const levelNodes = (level: number, take: (mask: number, name: string) => boolean): THREE.Object3D[] => {
    const out: THREE.Object3D[] = [];
    for (const a of crp.articles) {
      if (!inStyle(a, style) || !a.parts.some((p) => p.tag === 'pr' && meshLod(p) === level)) continue;
      const basePart = a.parts.find((p) => p.tag === 'Base');
      const mask = basePart && basePart.length > 0x4e ? dv.getUint8(basePart.offset + 0x4e) & 0xf0 : 0;
      if (!take(mask, partName(a.name).trim())) continue;
      const bias = basePart && basePart.length > 0x4a ? dv.getInt8(basePart.offset + 0x4a) : 0;
      const meshes = articleMeshes(crp, a, level);
      if (!meshes.length) continue;
      const tr = articleTransform(crp, a, level);
      const matrix = tr ? new THREE.Matrix4().fromArray(tr) : null;
      const byMat = new Map<number, CrpMesh[]>();
      for (const m of meshes) byMat.set(m.material, [...(byMat.get(m.material) ?? []), m]);
      const node = new THREE.Group();
      for (const [mi, list] of byMat) node.add(new THREE.Mesh(mergeGeometry(list, matrix), materialFor(mi, /^WheelShadow/i.test(a.name), bias, /^Wheel(Front|Rear)/i.test(a.name))));
      out.push(node);
    }
    return out;
  };
  const driverArticles: CrpArticle[] = [];
  /** Морфовий дах (канал 1 `Base+0x4D`, кадрів `Base+0x4C` > 1) — лише в меню. */
  let roof: CarRoof | null = null;
  /** Швидкісне антикрило (морф каналу 2) — лише в заїзді (render/carDoors.ts `SpeedWing`). */
  let wing: CarRoof | null = null;
  for (const a of crp.articles) {
    if (!inStyle(a, style)) continue;
    // Водій — окремо, з кадрами морфінгу (`LODDriver*` оригінал не малює).
    if (rigOn && DRIVER.test(a.name.trim())) {
      driverArticles.push(a);
      continue;
    }
    const lods = a.parts.filter((p) => p.tag === 'pr').map(meshLod);
    if (!lods.length) continue;
    // Меш рівня L — лише статті з записом рівня L у таблиці `Base` (0x43c1b0, re/notes/nfs5/look.md §6ю); основна модель
    // (гараж — завжди меш 0 = рівень 1) — рівень 1. Статті лише дальніх рівнів (`Ant` 3–4, `SpoilerDown` Boxster 5–6 —
    // квадрат над багажником, `SideMirrorLeft` при `SideMirror`, протектори рівнів 4–5) — у `#lodN` (addCarLod).
    if (!lods.includes(1) && Math.min(...lods) > 0) continue;
    const lod = lods.includes(1) ? 1 : Math.min(...lods);
    const meshes = articleMeshes(crp, a, lod);
    if (!meshes.length) continue;
    const tr = articleTransform(crp, a, lod);
    // Матриця в даних — рядками, з перенесенням у четвертому рядку (Direct3D).
    const matrix = tr ? new THREE.Matrix4().fromArray(tr) : null;
    const byMat = new Map<number, CrpMesh[]>();
    for (const m of meshes) byMat.set(m.material, [...(byMat.get(m.material) ?? []), m]);
    const node = new THREE.Group();
    node.name = partName(a.name);
    const basePart = a.parts.find((p) => p.tag === 'Base');
    const joint = basePart && basePart.length > 0x4b ? dv.getUint8(basePart.offset + 0x4b) : 0;
    const bias = basePart && basePart.length > 0x4a ? dv.getInt8(basePart.offset + 0x4a) : 0;
    // Рухомі деталі салону: геометрія в осях статті, матриця — на вузлі (F·M·F, F — дзеркалення z).
    const movable = matrix && ((look.room?.joints ?? COCKPIT_JOINTS).has(joint) || !!look.extraJoints?.has(joint));
    if (movable) {
      const base = FLIP_Z.clone().multiply(matrix).multiply(FLIP_Z);
      node.matrixAutoUpdate = false;
      node.matrix.copy(base);
      joints.push({ joint, name: a.name.trim(), node, base });
    }
    for (const [mi, list] of byMat) {
      const mesh = new THREE.Mesh(mergeGeometry(list, movable ? null : matrix), materialFor(mi, /^WheelShadow/i.test(a.name), bias, /^Wheel(Front|Rear)/i.test(a.name)));
      node.add(mesh);
      triangles += list.reduce((s, m) => s + m.positions.length / 9, 0);
    }
    group.add(node);
    shown.push(a.name);
    const frames = basePart && basePart.length > 0x4d ? dv.getUint8(basePart.offset + 0x4c) : 0;
    const channel = frames > 1 ? dv.getUint8(basePart!.offset + 0x4d) : 0;
    // Морфи (0x438440): канал 1 — дах (лише меню), канал 2 — швидкісне антикрило `SpoilerW*` (лише заїзд; у меню всі
    // канали — кадр 0, 0x43ae50).
    if (look.frontend && channel === 1) roof = morphRoof(crp, a, lod, movable ? null : matrix, node, frames, mergeGeometry);
    if (!look.frontend && channel === 2 && !wing) wing = morphRoof(crp, a, lod, movable ? null : matrix, node, frames, mergeGeometry);
  }
  const rig = rigOn ? buildCarDriver(crp, driverArticles, mergeGeometry, (mi) => materialFor(mi)) : null;
  if (rig) {
    group.add(rig.body, rig.hands);
    rig.body.userData.ownLod = rig.hands.userData.ownLod = true;
    for (const a of driverArticles) if (!/^LODDriver/.test(a.name.trim())) shown.push(a.name);
  }
  const driver = rig ? [rig.body] : group.children.filter((o) => DRIVER.test(o.name.trim()));
  let driverLod = () => true;
  let pageRefresh: (() => void) | null = null;
  if (look.merge ?? !/[?&]carMerge=0/.test(globalThis.location?.search ?? '')) {
    const keep = new Set([...joints.map((j) => j.node), ...driver, ...(roof ? [roof.node] : []), ...(wing ? [wing.node] : [])]);
    const merged = new THREE.Group();
    merged.name = '#merged';
    const atlas = carAtlas(pageSet);
    const atlasMaterials = new Map<string, THREE.Material>();
    const target: MergeTarget = {
      rect: (page) => atlas?.rects[page] ?? null,
      material: (m) => {
        const kind = m.userData.kind as string;
        let a = atlasMaterials.get(kind);
        if (!a) {
          a = makeMaterial(atlas!.texture, m.userData.def as CrpMaterial | undefined, m.userData.shade as boolean, (m.userData.bias as number) ?? 0, !!m.userData.wheel);
          a.name = `атлас ${(m.userData.def as CrpMaterial | undefined)?.name ?? ''}${m.userData.shade ? ' shadow' : ''}`;
          atlasMaterials.set(kind, a);
        }
        return a;
      },
    };
    mergeNodes(group.children.filter((n) => !keep.has(n) && !SEPARATE.test(n.name.trim()) && n.matrix.equals(IDENTITY)), merged, target);
    pageRefresh = atlas ? () => atlas.refresh() : null;
    group.add(merged);
    // Водія «Їзда» ховає цілим (вид з кабіни) — його статті в один вузол, `DriverBody`.
    const body = driver.find((n) => /^DriverBody/.test(n.name.trim())) ?? driver[0];
    if (body && !rig) mergeNodes(driver.filter((n) => n.matrix.equals(IDENTITY)), body, target);
    // Колесо разом із протектором свого боку — одна сітка з атласа (центр і обертання ті самі; габарит протектора —
    // усередині колеса, тож радіус колеса для фізики не змінюється): 8–12 → 4 виклики на машину.
    const treads = group.children.filter((n) => /^Tread(Front|Rear)$/.test(n.name.trim()) && n.matrix.equals(IDENTITY));
    for (const wheel of group.children.filter((n) => /^Wheel(Front|Rear)$/.test(n.name.trim()) && n.matrix.equals(IDENTITY))) {
      const axle = wheel.name.trim().slice(5);
      const side = Math.sign(centerX(wheel));
      const tread = treads.find((t) => t.name.trim() === `Tread${axle}` && Math.sign(centerX(t)) === side);
      mergeNodes(tread ? [wheel, tread] : [wheel], wheel, target);
    }
    // Рухомі суглоби з кількома сторінками (кермо) — одна сітка з атласа у своєму вузлі.
    // У кімнаті меню суглоби (планки щита трас) лишаються з окремими сторінками: картинки на гранях міняються.
    if (!look.room) for (const j of joints) if (j.node.children.filter((m) => m instanceof THREE.Mesh).length > 1) mergeNodes([j.node], j.node, target);
    // Рухомі деталі (колеса, кермо, стрілки, водій) — одна сітка на матеріал із «кістками»-вузлами: 11 → 7 викликів.
    const lodDetail = look.room || look.frontend ? null : lodOption(look.lod);
    const lodState = { near: true, wheels: true, driver: true };
    driverLod = () => lodState.driver;
    const gate = (n: THREE.Object3D) => {
      const name = n.name.trim();
      return SEPARATE.test(name) ? lodState.wheels : DRIVER.test(name) ? lodState.driver : lodState.near;
    };
    if (!look.room) skinMovingParts(group, [...group.children.filter((n) => SEPARATE.test(n.name.trim())), ...joints.map((j) => j.node), ...(body && !rig ? [body] : [])], gate);
    if (lodDetail !== null) addCarLod(group, merged, lodDetail, lodState, maxLevel(), (level, take) => levelNodes(level, take), target);
  }
  const compose = look.scratches ? scratchComposer(tpg, pageSet, look.scratches, look) : null;
  // Подряпини малюються на сторінках — атлас злитих сіток переписується з них.
  const scratch = compose
    ? (zones: ArrayLike<number>) => {
        compose(zones);
        pageRefresh?.();
      }
    : null;
  // Водій ззовні — лише на ближніх рівнях деталізації (lod < 4, як оригінал).
  if (rig) {
    const update = rig.update;
    rig.update = (pose, dt, view) => update(pose, dt, view === 'outside' && !driverLod() ? 'none' : view);
  }
  const wheel = joints.find((j) => j.joint === 5);
  const steerTurn = rig && wheel ? rig.wheelTurn(new THREE.Vector3().setFromMatrixPosition(wheel.base), new THREE.Vector3(0, 0, 1).transformDirection(wheel.base)) : null;
  roof?.set(0);
  wing?.set(0);
  return { group, light, triangles, shown, joints, driver, damage: carDamage(group, scratch), driverRig: rig, steerTurn, roof, wing };
}
