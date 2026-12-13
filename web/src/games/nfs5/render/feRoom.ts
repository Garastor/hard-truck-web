/**
 * 3D-кімнати меню за овалом (`room=ID_…` у макетах `FEData/Layouts/*.lay`) — моделі `FEData/Models/*.crp` (той самий
 * формат, що й машини, текстури вбудовані). Реверс — re/notes/nfs5/look.md §6н.
 *
 * Камера нерухома: у початку координат, дивиться вздовж +z оригіналу (у порту z дзеркальна — уздовж −z, як типова
 * камера three.js), FOV — свій у кожної кімнати. Рухається модель: кімната разом із машиною стоїть у (X, Y, Z) і
 * обертається навколо Y раз на `spin` секунд — виходить облет машини. Світло — фонове + одне напрямлене за нормалями,
 * у кімнати свої числа, у машини — спільні (фон 0,3, сонце 0,7 згори й від камери). Тло — чорне (колір очищення
 * меню). Час — такти по 1/128 с, кути — в обертах, як в оригіналі.
 *
 * - ID_GARAGE (`garage`), ID_FACTORY (`factory`), ID_VICTORY (`victory`) — кімната й машина обертаються разом;
 *   вентилятори — суглоби 1 і 2.
 * - ID_DEALER — три бокси салону в ряд (`dealer2a/b/c` — слоти −1/0/+1, бокс i у (X + i·10,53; Y; Z − i·2,1);
 *   оригінал повертає їх на пів оберта, у порту з дзеркальною z — без повороту); машина — у центральному, разом із поворотним столом (суглоб 1). Зміна машини
 *   (`setCar(..., напрям)`) — переїзд сцени на бокс за 2 с: до наступної — спершу z (40 %), потім x (60 %); назад — навпаки (0x4e8c70).
 * - ID_TRACK — зала з чотирьох стін `trackwall` навколо `track`: на вході камера наїжджає за 300 тактів; `turn(±1)` —
 *   поворот зали на чверть; щит із 12 тригранних планок кожні 4 с за 0,5 с повертається на третину оберта, на
 *   грань, що відкривається, — наступна картинка траси з `FEData/TrackArt/<траса>Sp.fsh` (`setTrackArt`).
 * - ID_NONE — кімнати немає (`buildRoom` → null).
 *
 * Не відтворено (гіпотези реверсу): відбиття в підлозі салону (оригінал малює салон двічі, підлога напівпрозора),
 * тінь машини в гаражі (шар 'FESH'), білборди `Glare*`, ролик на екрані кімнати перемоги (сторінка 5 — `screen`).
 */
import * as THREE from 'three';
import type { FileSource } from '@shared/source';
import { parseCrp, type Crp } from '../formats/crp';
import { parseFsh, type Fsh, type FshImage } from '../formats/fsh';
import { parseTpg, type Tpg } from '../formats/tpg';
import type { CarLight } from './carLight';
import { buildCarGlares, MENU_CAR_LAMPS, type CarGlares } from './carGlares';
import { buildCarShadow, shadowTexture } from './carShadow';
import { GARAGE_SFX, GarageCar, garageZone, type DoorCursor } from './carDoors';
import { alphaKind, buildCar, type CarJoint, type CarScene } from './crpScene';

export type RoomId = 'ID_GARAGE' | 'ID_FACTORY' | 'ID_VICTORY' | 'ID_DEALER' | 'ID_TRACK' | 'ID_NONE';

/** Такти таймера оригіналу за секунду. */
export const TICKS = 128;

interface RoomParams {
  /** Позиція моделі в осях оригіналу (z — від камери). */
  pos: [number, number, number];
  /** Нахил кімнати навколо x, обертів. */
  xRot: number;
  /**
   * V_A — горизонтальний **пів**кут поля зору, градуси (проєкція 0x466f30 → 0x5391b0: P00 = 1/tan V_A, P11 =
   * aspect/tan V_A, aspect сталий 640/480): гараж 37,5° → 75° по горизонталі, 59,8° по вертикалі.
   */
  fov: number;
  /** Секунд на оберт. */
  spin: number;
  ambient: [number, number, number];
  sun: number;
  /** Напрям світла (куди світить), осі оригіналу. */
  sunDir: [number, number, number];
}

/** Числа кімнат з конструкторів 0x4e8980…0x4eb1c0 (поля X/Y/Z, XRot, V_A, Spin, AR/AG/AB, SR, SDir). */
export const ROOMS: Record<Exclude<RoomId, 'ID_NONE'>, RoomParams> = {
  ID_GARAGE: { pos: [0, -1.1, 4.8], xRot: 0, fov: 37.5, spin: 30, ambient: [55, 65, 55], sun: 120, sunDir: [-0.14, -0.98, 0.114] },
  ID_FACTORY: { pos: [0, -1.1, 4.8], xRot: 0, fov: 37.5, spin: 30, ambient: [110, 120, 110], sun: 50, sunDir: [0, -0.99, 0.1] },
  ID_DEALER: { pos: [0, -1.1, 4.8], xRot: 0, fov: 37.5, spin: 30, ambient: [110, 110, 110], sun: 110, sunDir: [0, -0.99, 0.15] },
  ID_VICTORY: { pos: [0, -1.1, 5.2], xRot: 0, fov: 32, spin: 30, ambient: [75, 75, 75], sun: 110, sunDir: [0, -0.98, 0.2] },
  ID_TRACK: { pos: [0, -3.2, 1.9], xRot: 0, fov: 25, spin: 20, ambient: [55, 65, 76], sun: 115, sunDir: [-0.29, -1.5, 0.29] },
};

/** Моделі кімнат (`FEData/Models/<ім'я>.crp` + `.tpg`). */
const MODELS: Record<Exclude<RoomId, 'ID_NONE'>, string[]> = {
  ID_GARAGE: ['garage'],
  ID_FACTORY: ['factory'],
  ID_VICTORY: ['victory'],
  ID_DEALER: ['dealer2a', 'dealer2b', 'dealer2c'],
  ID_TRACK: ['track', 'trackwall'],
};

/** Рухомі суглоби кімнат: 1, 2 — вентилятори (у салоні 1 — поворотний стіл), 0x14…0x1F — планки щита трас. */
const ROOM_JOINTS = new Set([1, 2, ...Array.from({ length: 12 }, (_, i) => 0x14 + i)]);

/** Погляд із салону (0x4e9ff0): модель лінійно за 64 такти їде з (X, Y, Z) кімнати в (0; −0,8; 0,3) — камера на місці водія. */
const CABIN_POS: [number, number, number] = [0, -0.8, 0.3];
/** Ширина віджета 3D-машини в макеті (ГІПОТЕЗА: увесь макет 640). */
const WIDGET_W = 640;
const WIDGET_H = 480;
/** Перетягування камери (ВІДСТУП): обертів на ширину макета, обертів нахилу на висоту макета. */
const DRAG_TURNS = 0.5;
const DRAG_PITCH = 0.25;
/** Межі кута камери від горизонту, обертів (2° — не під підлогу, 75° — як просив користувач). */
const MIN_ELEV = 2 / 360;
const MAX_ELEV = 75 / 360;
/** Швидкість вирівнювання висоти після відпускання, 1/с (за 1 с лишається ≈2 %). */
const PITCH_RETURN = 4;

/** Світло машини в кімнаті (0x4e84c0): фон 0,3, сонце 0,7, напрям (0, −0,7071, 0,7071) — униз і від камери. */
export const ROOM_CAR_LIGHT = { ambient: 0.3, sun: 0.7, dir: [0, -0.7071, 0.7071] as [number, number, number] };

/** Салон: крок між боксами (XOff, ZOff) і тривалість переїзду, тактів. */
const DEALER_STEP: [number, number] = [10.53, -2.1];
const DEALER_SHIFT_TICKS = 256;
/** Салон: найменший свайп (пікселі макета 640×480), що гортає машину. */
const DEALER_SWIPE = 60;
/** Зала трас: вступ камери (тактів), звідки, швидкість повороту стін (обертів за такт). */
const TRACK_INTRO_TICKS = 300;
const TRACK_INTRO_FROM = { pos: [0, -4.8, 6.2] as [number, number, number], xRot: -0.04 };
const TRACK_TURN_SPEED = 0.002857;
/** Щит трас: період і тривалість повороту планок, тактів; грань → сторінка (img1, img3, img2). */
const PANEL_PERIOD = 512;
const PANEL_FLIP = 64;
const FACE_PAGE = [1, 3, 2];
/** Стіна зали ховається, коли камера ближче за цю відстань до її внутрішньої грані чи за нею (ближня площина 0,1). */
const WALL_CAMERA_GAP = 0.3;

export interface FeRoom {
  id: RoomId;
  /** Сцена кімнати (з машиною), тло — чорне. */
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Згасання 0…1 (при зміні екрана оригінал гасить кімнату за 512 одиниць). */
  fade: number;
  /** Час, с. */
  update(dt: number): void;
  /**
   * Поставити машину (група `buildCar`; null — прибрати) і її світло. Салон: `index` — номер машини в ряду (бокси
   * лівіше нульової не малюються), `dir` ±1 — переїзд від попередньої.
   */
  setCar(car: CarScene | null, opts?: { index?: number; dir?: -1 | 0 | 1 }): void;
  /** Зала трас: повернути на чверть (±1) — нова траса. */
  turn(dir: -1 | 1): void;
  /** Зала трас: картинки траси (`FEData/TrackArt/<траса>Sp.fsh`, 5 картинок 256×192 + прапорці); null — без них. */
  setTrackArt(fsh: Fsh | null): void;
  /** Кадр у вʼюпорт рендерера (уже виставлений викликачем). */
  render(renderer: THREE.WebGLRenderer): void;
  /**
   * Гараж: курсор над точкою макета (x, y — 640×480; межі зон — поле `widget`) — дверцята, кришка, лупа;
   * null — нічого (інші кімнати — завжди null).
   */
  hover(x: number, y: number): DoorCursor | null;
  /** Гараж: натискання в точці макета — відчинити/зачинити деталь, у салон чи назовні. */
  tap(x: number, y: number): void;
  /**
   * Перетягування (ВІДСТУП від оригіналу, на прохання користувача): зсув у пікселях макета 640×480 — по горизонталі
   * повертає кімнату з машиною, по вертикалі змінює висоту камери (кут від горизонту 2…75°). Поки тримають,
   * самообертання стоїть.
   */
  drag(dx: number, dy: number): void;
  /** Відпустили: обертання йде далі з того ж кута, висота плавно (≈1 с) вертається до звичайної. */
  release(): void;
  /** Звук події (слот `fesfx.bnk`): дах, дверцята, капот, багажник. */
  onSound: ((slot: number) => void) | null;
  /**
   * Салон: свайп уздовж ряду боксів (ВІДСТУП: у ПК-оригіналі лише стрілки й список; для телефона) — +1 наступна
   * машина (палець ліворуч), −1 попередня.
   */
  onSwipe: ((dir: -1 | 1) => void) | null;
  /** Параметр меню `Car.Roof` (дах кабріолета складено): стан на старті й перемикання кліком по даху. */
  /** Поле 3D-машини в макеті 640×480 (`NFS5.3DCAR`, гараж — 110,230 420×180); null — увесь макет. */
  widget: { x: number; y: number; w: number; h: number } | null;
  roof: { get(): boolean; set(down: boolean): void } | null;
  dispose(): void;
}

/** Сторінки, де текстури мають проміжну альфу (конуси світла, скло, підлога салону). */
export function blendPages(crp: Crp, tpg: Tpg): Set<number> {
  const out = new Set<number>();
  tpg.files.forEach((f, i) => {
    const raw = crp.fsh.get(i);
    if (!raw) return;
    if (parseFsh(raw).images.some((im) => alphaKind(im).blend)) out.add(f.page);
  });
  return out;
}

/** Сила ламп кімнати: усі 20 — 1,0, не змінюються (0x4d1160 режим 2, 0x4414c0; 0x439360 для кімнат не кличеться). */
const ROOM_LAMPS = new Float32Array(20).fill(1);
const IDENTITY = new THREE.Matrix4();

/** Сила тіні `FESH` (ГІПОТЕЗА, звірено з кадром оригіналу: рейка в тіні — 0,52 від незатіненої, 187/255·0,65 ≈ 0,48). */
const FESH_STRENGTH = 0.65;

/**
 * Тінь машини в гаражі (0x4e9ce0): другий шар матеріалу `CarIntShd` (`R3DShadowMapTextureLayer`, 0x446130) — лише
 * `GaragePit` і `GarageSpot`. Текстура `FESH` (`common.fsh`: чорна, альфа 187 усередині, 34 у рамці), проєкція згори:
 * u = x/(2·півширина) + 0,5, v = z/(2·півдовжина) + 0,5 у осях машини (тут вона в початку кімнати без повороту).
 * ГІПОТЕЗИ: змішування — колір × (1 − альфа·FESH_STRENGTH) (альфа-змішування чорного); поза прямокутником — нічого
 * (рамка прозорого пікселя довкола; адресацію не з'ясовано).
 * Шар оригіналу — другий шар матеріалу, тож пляма затіняє кожен піксель один раз, хоч сітки `GarageSpot` (світлова
 * пляма, напівпрозора) і `GaragePit` лежать на рейках одна на одній. Тому й у порту тінь — не накладки, а множник у
 * шейдері самих матеріалів `CarIntShd`: окремі прозорі накладки подвоювали тінь там, де пляма над ямою, а порядок
 * сортування прозорих мінявся з кутом обертання — тінь «дихала» (× 0,27 і × 0,52 на різних кутах). Пляма, змішана за альфою
 * поверх ями, затінена тим самим множником, тож результат — (яма·(1 − a) + пляма·a)·тінь. Краї м'якшають mip-рівні.
 */
function garageShadow(model: THREE.Object3D, common: Fsh): { update(half: { w: number; l: number } | null): void } {
  const im = common.images.find((i) => i.name.trim() === 'FESH');
  if (!im) return { update() {} };
  // Текстура з прозорою рамкою в 1 піксель (адресація — до краю): поза прямокутником машини тіні немає.
  const W = im.width + 2;
  const H = im.height + 2;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < im.height; y++) data.set(im.rgba.subarray(y * im.width * 4, (y + 1) * im.width * 4), ((y + 1) * W + 1) * 4);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  // u = x/(2·півширина) + 0,5 → піксель рамкової текстури: (u·w + 1)/W; так само v за z.
  const scale = { value: new THREE.Vector4(0, 0, 0, 0) };
  const on = { value: 0 };
  model.updateMatrixWorld(true);
  const toModel = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const done = new Map<THREE.Material, THREE.Matrix4>();
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    const mat = m.material as THREE.MeshBasicMaterial | undefined;
    if (!m.isMesh || Array.isArray(mat) || (mat?.userData?.def as { name?: string } | undefined)?.name !== 'CarIntShd') return;
    // Заступники злитих сіток (mergeNodes: дві вершини габариту, сховані) — не геометрія.
    if (m.geometry.attributes.position.count < 3) return;
    // Сітка → модель (кімната й машина обертаються разом, тож зв'язок сталий).
    const rel = new THREE.Matrix4().multiplyMatrices(toModel, m.matrixWorld);
    const seen = done.get(mat!);
    if (seen) {
      if (!seen.equals(rel)) console.warn('NFS5: спільний матеріал CarIntShd з різним розташуванням — тінь зсунута', m.name);
      return;
    }
    done.set(mat!, rel);
    const prev = mat!.onBeforeCompile;
    const prevKey = mat!.customProgramCacheKey;
    const relU = { value: rel };
    mat!.onBeforeCompile = (shader, renderer) => {
      prev.call(mat, shader, renderer);
      shader.uniforms.feshMap = { value: tex };
      shader.uniforms.feshOn = on;
      shader.uniforms.feshScale = scale;
      shader.uniforms.feshRel = relU;
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'uniform mat4 feshRel;\nvarying vec3 vFeshPos;\nvoid main() {')
        .replace('#include <project_vertex>', 'vFeshPos = ( feshRel * vec4( transformed, 1.0 ) ).xyz;\n#include <project_vertex>');
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform sampler2D feshMap;\nuniform float feshOn;\nuniform vec4 feshScale;\nvarying vec3 vFeshPos;\nvoid main() {')
        .replace(
          '#include <opaque_fragment>',
          `if ( feshOn > 0.5 ) outgoingLight *= 1.0 - ${FESH_STRENGTH.toFixed(2)} * texture2D( feshMap, vec2( vFeshPos.x * feshScale.x + feshScale.z, vFeshPos.z * feshScale.y + feshScale.w ) ).a;\n#include <opaque_fragment>`,
        );
    };
    mat!.customProgramCacheKey = () => `${prevKey.call(mat)}-fesh`;
    mat!.needsUpdate = true;
  });
  return {
    update(half) {
      on.value = half ? 1 : 0;
      if (!half) return;
      // (x/(2w) + 0,5)·w_im/W + 1/W
      scale.value.set(im.width / (2 * half.w * W), im.height / (2 * half.l * H), (0.5 * im.width + 1) / W, (0.5 * im.height + 1) / H);
    },
  };
}

/**
 * Габарит машини за видимими сітками (без відблисків фар); рухомі деталі — за вершинами геометрії, не за кістками.
 */
export function carBox(group: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  const visit = (o: THREE.Object3D) => {
    // Відблиски фар (`glares`) — білборди, що повертаються до камери: після іншої кімнати їхні вершини стоять
    // деінде й роздували габарит (машина ставала вбік від центру).
    if (!o.visible || o.name === 'glares') return;
    if (o instanceof THREE.SkinnedMesh) {
      // Рухомі деталі (`#moving`): Box3 рахує їх за кістками, а до першого кадру кістки в початку моделі (машина
      // висіла на 0,36 м). Вершини геометрії вже на місці, тож габарит — за ними. Пропускати не можна: у 550 Spider
      // колеса лише серед рухомих, і низ кузова (0,15 м) садив машину в рейки підйомника.
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b = o.geometry.boundingBox;
      if (b && !b.isEmpty()) box.union(b.clone().applyMatrix4(o.matrixWorld));
      return;
    }
    if (o instanceof THREE.Mesh) box.expandByObject(o, false);
    else for (const ch of o.children) visit(ch);
  };
  visit(group);
  return box.isEmpty() ? new THREE.Box3().setFromObject(group) : box;
}

/**
 * Поставити машину центром над початком, низом коліс на y = 0 (у власних осях); повертає її габарит (без відблисків
 * фар). Спершу від'єднує від батька: габарит міряється у світових осях, а машина ще може висіти в обертовому
 * утримувачі Car3d чи старої кімнати.
 */
export function seatOnFloor(group: THREE.Object3D): THREE.Box3 {
  group.removeFromParent();
  group.position.set(0, 0, 0);
  group.rotation.set(0, 0, 0);
  group.updateMatrixWorld(true);
  const box = carBox(group);
  const center = box.getCenter(new THREE.Vector3());
  group.position.set(-center.x, -box.min.y, -center.z);
  return box;
}

/** Осі оригіналу → three (z дзеркальна). */
const toThree = (v: [number, number, number]) => new THREE.Vector3(v[0], v[1], -v[2]);
const TURN = Math.PI * 2;

function setLight(light: CarLight, ambient: THREE.Color, sun: number, dir: [number, number, number]): void {
  const to = toThree(dir).multiplyScalar(-1).normalize();
  for (const a of [light.ambient, light.interiorAmbient]) a.value.copy(ambient);
  for (const d of [light.diffuse, light.interiorDiffuse]) d.value.setScalar(sun);
  light.toLight.value.copy(to);
}

/** Вертикальне поле зору three.js (градуси) з горизонтального півкута V_A кімнати при 4:3. */
export function roomFov(va: number): number {
  return (2 * Math.atan(Math.tan((va * Math.PI) / 180) * 0.75) * 180) / Math.PI;
}

/** Зібрати кімнату `id` з ресурсів гри; ID_NONE — null. */
export async function buildRoom(source: FileSource, id: RoomId): Promise<FeRoom | null> {
  if (id === 'ID_NONE') return null;
  const params = ROOMS[id];
  const models = await Promise.all(
    MODELS[id].map(async (name) => {
      const [raw, tpgRaw] = await Promise.all([
        source.read(`FEData/Models/${name}.crp`),
        source.read(`FEData/Models/${name}.tpg`),
      ]);
      const crp = parseCrp(raw);
      const tpg = parseTpg(tpgRaw);
      return { name, crp, tpg };
    }),
  );
  const common = parseFsh(await source.read('Render/common.fsh'));
  const glares: CarGlares[] = [];
  const build = (m: (typeof models)[number]) => {
    const built = buildCar(m.crp, m.tpg, null, new Map(), { frontend: true, room: { joints: ROOM_JOINTS, blendPages: blendPages(m.crp, m.tpg) } });
    // Відблиски ламп `Glare*` (салон, перемога) — той самий код, що в машин (0x43cdd0); лампи кімнати горять завжди.
    const g = buildCarGlares(m.crp, common);
    if (g.records.length) {
      built.group.add(g.object);
      glares.push(g);
    }
    return built;
  };
  // Тінь машини на підлозі `SHAD` (у гаражі вимкнена — там шар `FESH` на ямі й плямі).
  const shadow = id === 'ID_GARAGE' || id === 'ID_TRACK' ? null : buildCarShadow(shadowTexture(common, 'SHAD'));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(roomFov(params.fov), 4 / 3, 0.1, 200);
  // Корінь моделі: позиція, нахил і обертання кімнати (камера — у початку, не рухається).
  const root = new THREE.Group();
  scene.add(root);
  const carHolder = new THREE.Group();
  let car: CarScene | null = null;
  const lights: CarLight[] = [];
  const roomAmbient = new THREE.Color();
  const carAmbient = new THREE.Color();
  const sunDir = params.sunDir;
  let ticks = 0;
  const room: FeRoom = {
    id,
    scene,
    camera,
    fade: 1,
    update: () => {},
    setCar: () => {},
    turn: () => {},
    setTrackArt: () => {},
    hover: () => null,
    tap: () => {},
    drag: () => {},
    release: () => {},
    onSound: null,
    onSwipe: null,
    roof: null,
    widget: null,
    render(renderer) {
      roomAmbient.setRGB(params.ambient[0] / 255, params.ambient[1] / 255, params.ambient[2] / 255).multiplyScalar(room.fade);
      for (const l of lights) setLight(l, roomAmbient, (room.fade * params.sun) / 255, sunDir);
      if (car) setLight(car.light, carAmbient.setScalar(ROOM_CAR_LIGHT.ambient * room.fade), ROOM_CAR_LIGHT.sun * room.fade, ROOM_CAR_LIGHT.dir);
      // Згасання кімнати відблиски не читають (гіпотеза агента реверсу).
      scene.updateMatrixWorld();
      for (const g of glares) g.update(camera, ROOM_LAMPS);
      car?.glares?.update(camera, MENU_CAR_LAMPS);
      renderer.render(scene, camera);
    },
    dispose() {
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
          (mat as THREE.MeshBasicMaterial).map?.dispose();
          mat.dispose();
        }
      });
    },
  };
  const place = (pos: [number, number, number], xRot: number, yRot: number) => {
    root.position.copy(toThree(pos));
    root.rotation.set(xRot * TURN, -yRot * TURN, 0, 'XYZ');
  };
  const spinJoint = (joints: CarJoint[], joint: number, axis: 'x' | 'y' | 'z', turns: number) => {
    const rot = new THREE.Matrix4();
    for (const j of joints) {
      if (j.joint !== joint) continue;
      // Вісь z оригіналу дзеркальна: кут навколо x і y — з протилежним знаком, навколо z — той самий.
      if (axis === 'x') rot.makeRotationX(-turns * TURN);
      else if (axis === 'y') rot.makeRotationY(-turns * TURN);
      else rot.makeRotationZ(turns * TURN);
      j.node.matrix.copy(j.base).multiply(rot);
    }
  };
  /**
   * Машина: центр — над початком моделі, низ коліс на y = 0 — це верх рейок підйомника гаража (як на кадрах оригіналу;
   * оригінал додає висоту car+0x3ac — точного збігу з нею не перевірено).
   */
  const seat = (c: CarScene, holder: THREE.Object3D) => {
    const box = seatOnFloor(c.group);
    // Габарит (ГІПОТЕЗА: півширина/півдовжина car+0x3a8/+0x3b0 ≈ видимий габарит).
    const half = { w: (box.max.x - box.min.x) / 2, l: (box.max.z - box.min.z) / 2 };
    holder.add(c.group);
    if (shadow) {
      holder.add(shadow.object);
      shadow.update({ matrix: IDENTITY, halfWidth: half.w, halfLength: half.l });
    }
    return half;
  };

  if (id === 'ID_DEALER') {
    // Три бокси (слоти −1, 0, +1); машина — у центральному.
    const boxes = models.map((m, k) => {
      const built = build(m);
      lights.push(built.light);
      const holder = new THREE.Group();
      holder.add(built.group);
      // Оригінал повертає бокси на пів оберта (0x4e8c70); у порту з дзеркальною z задня стіна стає до камери без
      // повороту (перевірено на знімку: логотип Porsche — за машиною). ГІПОТЕЗА щодо причини.
      root.add(holder);
      return { slot: k - 1, holder, built };
    });
    const oldHolder = new THREE.Group();
    root.add(carHolder, oldHolder);
    let oldCar: CarScene | null = null;
    let index = 0;
    let dir = 0;
    let shift = 1;
    const layout = () => {
      // Зсув усього ряду боксів (камера стоїть, 0x4e8c70): до наступної машини (+1) — спершу z за перші 40 %, потім x
      // за решту 60 %; до попередньої (−1) — спершу x (60 %), потім z (40 %). Ряд діагональний (крок і по x, і по z), тож
      // на півдорозі бокси далі від камери — звідси «відступ» на кадрах оригіналу.
      const p = Math.min(1, shift);
      const fx = dir > 0 ? Math.max(0, p - 0.4) / 0.6 : Math.min(p, 0.6) / 0.6;
      const fz = dir > 0 ? Math.min(p, 0.4) / 0.4 : Math.max(0, p - 0.6) / 0.4;
      const ox = dir * DEALER_STEP[0] * (1 - fx);
      const oz = dir * DEALER_STEP[1] * (1 - fz);
      for (const b of boxes) {
        b.holder.position.copy(toThree([b.slot * DEALER_STEP[0] + ox, 0, b.slot * DEALER_STEP[1] + oz]));
        b.holder.visible = index + b.slot >= 0;
      }
      carHolder.position.copy(toThree([ox, 0, oz]));
      oldHolder.position.copy(toThree([ox - dir * DEALER_STEP[0], 0, oz - dir * DEALER_STEP[1]]));
      oldHolder.visible = p < 1 && !!oldCar;
    };
    room.setCar = (c, opts = {}) => {
      oldHolder.clear();
      oldCar = car;
      if (oldCar && opts.dir) oldHolder.add(oldCar.group);
      carHolder.clear();
      car = c;
      if (c) seat(c, carHolder);
      index = opts.index ?? 0;
      dir = opts.dir ?? 0;
      shift = dir ? 0 : 1;
      layout();
    };
    room.update = (dt) => {
      ticks += dt * TICKS;
      if (shift < 1) shift = Math.min(1, shift + (dt * TICKS) / DEALER_SHIFT_TICKS);
      const turns = ticks / (TICKS * params.spin);
      carHolder.rotation.y = -turns * TURN;
      for (const b of boxes) spinJoint(b.built.joints, 1, 'y', turns);
      layout();
    };
    // Свайп: горизонтальний зсув за перетягування; на відпусканні понад DEALER_SWIPE пікселів макета — інша машина.
    let swipe = 0;
    room.drag = (dx) => {
      swipe += dx;
    };
    room.release = () => {
      if (Math.abs(swipe) >= DEALER_SWIPE) room.onSwipe?.(swipe < 0 ? 1 : -1);
      swipe = 0;
    };
    place(params.pos, params.xRot, 0);
    layout();
  } else if (id === 'ID_TRACK') {
    const [track, wall] = models;
    /** Внутрішня грань стіни (z у її осях: центр зали — 0, стіна — у мінус z). */
    let wallInner = -Infinity;
    const floor = build(track);
    lights.push(floor.light);
    root.add(floor.group);
    // Чотири стіни квадратної зали: trackwall з поворотом на 0 / ¼ / ½ / ¾ оберта.
    const walls = [0, 1, 2, 3].map((k) => {
      const built = build(wall);
      lights.push(built.light);
      if (k === 0) {
        built.group.updateMatrixWorld(true);
        wallInner = new THREE.Box3().setFromObject(built.group).max.z;
      }
      built.group.rotation.y = -k * 0.25 * TURN;
      root.add(built.group);
      return built;
    });
    // Сторінки щита (img1/img2/img3) — канви, у які малюємо картинки траси. Кожна з чотирьох стін збирається окремо
    // зі своїми текстурами: малювати треба на всі (інакше після повороту зали до іншої стіни щит показував картинки за
    // замовчуванням із моделі — чужої траси).
    const facePages = new Map<number, { canvas: HTMLCanvasElement; tex: THREE.Texture }[]>();
    for (const w of walls) {
      w.group.traverse((o) => {
        const m = o as THREE.Mesh;
        const mat = m.material as THREE.MeshBasicMaterial | undefined;
        const page = mat?.userData?.page as number | undefined;
        if (!m.isMesh || page === undefined || !FACE_PAGE.includes(page) || !mat?.map) return;
        const canvas = (mat.map as THREE.CanvasTexture).image as HTMLCanvasElement | undefined;
        if (!canvas || !('getContext' in canvas)) return;
        const list = facePages.get(page) ?? [];
        if (!list.some((x) => x.tex === mat.map)) list.push({ canvas, tex: mat.map });
        facePages.set(page, list);
      });
    }
    let art: FshImage[] = [];
    let artNext = 0;
    let face = 0;
    let lastFlip = 0;
    const paint = (page: number) => {
      const targets = facePages.get(page);
      const im = art.length ? art[artNext % art.length] : null;
      if (!targets?.length || !im) return;
      artNext++;
      const tmp = document.createElement('canvas');
      tmp.width = im.width;
      tmp.height = im.height;
      tmp.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(im.rgba), im.width, im.height), 0, 0);
      for (const target of targets) {
        target.canvas.getContext('2d')!.drawImage(tmp, 0, 0, target.canvas.width, target.canvas.height);
        target.tex.needsUpdate = true;
      }
    };
    room.setTrackArt = (fsh) => {
      // П'ять картинок 256×192 (решта — прапорці; накладення прапорця на першу картинку не відтворено).
      art = fsh ? fsh.images.filter((im) => im.width === 256 && im.height === 192).slice(0, 5) : [];
      artNext = 0;
      // Усі три грані планок — картинками цієї траси (інакше видимі грані показували картинки за замовчуванням із
      // самої моделі trackwall — чужої траси, доки щит не перевернеться). Поточна грань — перша картинка.
      for (let k = 0; k < 3; k++) paint(FACE_PAGE[(face + k) % 3]);
    };
    let wallIndex = 0;
    let yRot = 0;
    room.turn = (d) => {
      wallIndex += d;
    };
    room.setCar = () => {};
    room.update = (dt) => {
      ticks += dt * TICKS;
      // Вступ: камера наїжджає (насправді — модель від'їжджає) за 300 тактів.
      const t = Math.min(1, ticks / TRACK_INTRO_TICKS);
      const from = TRACK_INTRO_FROM.pos;
      const to = params.pos;
      const pos: [number, number, number] = [0, 1, 2].map((k) => from[k] + (to[k] - from[k]) * t) as [number, number, number];
      const xRot = TRACK_INTRO_FROM.xRot + (params.xRot - TRACK_INTRO_FROM.xRot) * t;
      const goal = wallIndex * 0.25;
      const step = TRACK_TURN_SPEED * dt * TICKS;
      yRot = Math.abs(goal - yRot) <= step ? goal : yRot + Math.sign(goal - yRot) * step;
      place(pos, xRot, yRot);
      // Щит: кожні 512 тактів планки за 64 такти повертаються на третину; на нову грань — наступна картинка.
      const cycle = Math.floor(ticks / PANEL_PERIOD);
      if (cycle !== lastFlip) {
        lastFlip = cycle;
        face++;
        paint(FACE_PAGE[face % 3]);
      }
      const p = Math.min(1, (ticks - cycle * PANEL_PERIOD) / PANEL_FLIP);
      const angle = (face - 1) * 0.3334 + p * 0.3334;
      for (const w of walls) for (let j = 0x14; j < 0x20; j++) spinJoint(w.joints, j, 'x', angle);
      // Вступ оригіналу починається за 6,2 від центру зали, а внутрішня грань стіни — за ~4,24: камера стоїть у
      // задній стіні й летіла крізь її щит. Стіну, за внутрішньою гранню якої камера, не малюємо (ВІДСТУП).
      root.updateMatrixWorld(true);
      for (const w of walls) {
        const cam = w.group.worldToLocal(new THREE.Vector3(0, 0, 0));
        w.group.visible = cam.z > wallInner + WALL_CAMERA_GAP;
      }
    };
    room.update(0);
  } else {
    // Гараж, завод, кімната перемоги: кімната й машина обертаються разом.
    const built = build(models[0]);
    lights.push(built.light);
    root.add(built.group, carHolder);
    const pit = id === 'ID_GARAGE' ? garageShadow(built.group, common) : null;
    // Гараж: дверцята, капот, багажник і погляд із салону (render/carDoors.ts, look.md §10ж). Обертання не
    // зупиняється ні з відчиненими дверцятами, ні в салоні — як в оригіналі.
    let garage: GarageCar | null = null;
    // Перетягування (ВІДСТУП, прохання користувача): поворот і висота камери поверх самообертання.
    let yawUser = 0;
    let pitchUser = 0;
    let holding = false;
    const baseElev = Math.atan2(-params.pos[1], params.pos[2]) / TURN;
    const yRot = () => ticks / (TICKS * params.spin) + yawUser;
    room.drag = (dx, dy) => {
      holding = true;
      yawUser -= (dx / WIDGET_W) * DRAG_TURNS;
      pitchUser = Math.min(MAX_ELEV - baseElev, Math.max(MIN_ELEV - baseElev, pitchUser + (dy / WIDGET_H) * DRAG_PITCH));
    };
    room.release = () => {
      holding = false;
    };
    room.setCar = (c) => {
      // Інша машина — усе зачинено, камера назовні; та сама (повторний показ) — стан лишається.
      if (c !== car) {
        garage = c && id === 'ID_GARAGE' ? new GarageCar(c, c.doorExtents, c.doorAxis ?? null, room.roof?.get() ?? false) : null;
        if (garage) {
          garage.onEvent = (e) => room.onSound?.(GARAGE_SFX[e]);
          garage.onRoof = (down) => room.roof?.set(down);
        }
      }
      carHolder.clear();
      car = c;
      const half = c ? seat(c, carHolder) : null;
      // Розмір тіні — габарит меша рівня 5 (0x445090), не видимий габарит (той довший: тінь виходила за звиси).
      pit?.update(c?.shadowHalf ?? half);
    };
    if (id === 'ID_GARAGE') {
      // Зона — за кутом повороту оригіналу: у порту (дзеркальна z) за тим самим кутом машина стоїть до камери іншим
      // кінцем, тож кут зсунуто на пів оберта (перевірено проєкцією суглобів: за f оригіналу 0 — багажник, 0,75 — суглоб 6).
      // Дах (зона 0, 0x4c0d10) — лише з морфом каналу 1 і y ≤ T + 5·(B − T)/16 віджета. Віджет — поле `NFS5.3DCAR`
      // макета (у гаражі 110,230 420×180): з віджетом на весь макет капот і багажник (крайні шості) лягали поза машиною,
      // а дах — лише високо над нею (y ≤ 150); тепер дах — уся смуга над машиною до верху тенту.
      const zone = (x: number, y: number) => {
        const w = room.widget ?? { x: 0, y: 0, w: WIDGET_W, h: WIDGET_H };
        return garage?.hasRoof && y <= w.y + (w.h * 5) / 16 ? 0 : garageZone(yRot() + 0.5, x, w.x, w.x + w.w);
      };
      room.hover = (x, y) => (garage ? garage.cursor(zone(x, y)) : null);
      room.tap = (x, y) => garage?.click(zone(x, y), ticks);
    }
    room.update = (dt) => {
      ticks += dt * TICKS;
      // Тримають — самообертання стоїть (зсув з'їдає приріст тактів); відпустили — висота згасає до звичайної.
      if (holding) yawUser -= dt / params.spin;
      else pitchUser *= Math.exp(-dt * PITCH_RETURN);
      garage?.update(ticks);
      const t = garage?.zoom ?? 0;
      const pos = [0, 1, 2].map((k) => params.pos[k] + (CABIN_POS[k] - params.pos[k]) * t) as [number, number, number];
      place(pos, params.xRot + pitchUser * (1 - t), yRot());
      // Вентилятори (0x4e9c40, 0x4e9990): 1 оберт/с і 1/1,5 оберта/с; у гаражі — навколо z, на заводі — навколо x.
      const axis = id === 'ID_FACTORY' ? 'x' : 'z';
      spinJoint(built.joints, 1, axis, ticks / 128);
      spinJoint(built.joints, 2, axis, ticks / 192);
    };
    room.update(0);
  }
  return room;
}
