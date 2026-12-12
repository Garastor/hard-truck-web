import * as THREE from 'three';
import type { Crp, CrpArticle } from '../formats/crp';
import type { Fsh } from '../formats/fsh';
import { fshTexture, type CarJoint } from './crpScene';

/**
 * Відблиски ламп машини — записи `ef` статей `Glare*` CRP машини (re/notes/nfs5/look.md §6г, реверс 0x43d800,
 * 0x43cdd0, 0x439360). Кожен запис — два квади лицем до камери з `Render/common.fsh`: `CARG` (пляма, колір C1) і
 * `SPIK` (промені, C2); сила f = −dot(нормаль лампи, напрям погляду камери) × інтенсивність лампи, ≤ 0,1 — не
 * малюється; розмір — |U|·f; альфа-тест 10/255. Кожен запис має дзеркальну копію (x → −x) з іншою лампою.
 *
 * Лампи (0…13): 0/1 фари (лівa/права), 2/3 стопи, 4/5 передні поворотники, 6/7 задні, 8 задній хід, 9 «блиск
 * хрому» (колеса, дзеркала, вихлоп — лише в меню; не відтворено), 10/11 задні «стоп + поворотник», 12/13 — завжди 1.
 *
 * Мигалка міліції (`GlareSiren1/2` моделей `cop*`, лампи 12/13 — завжди 1): відблиски на даху (матриця `tr` статті),
 * нормаль крутиться навколо вертикалі 1 оберт/с (суглоб 22, 0x438440), усі чотири — в один бік.
 * Таблиця видів 0x5cd73c (по 24 байти на вид, два шари по 12: прапорець, ім'я текстури): вид 4 (блиск хрому) і 5 —
 * «гострі»: f = (f − 0,95)·20 перед множенням на лампу (0x43d17b, видно лише ~18° від нормалі); другий шар виду 4 —
 * `GLNT` (зірочка блиску), решти — `SPIK`. Змішування SRCALPHA/ONE (0x43cdd0 → 0x537a50(1)), §6ч; текстурний етап —
 * MODULATE для кольору й альфи (THRASH 0x29 = 8), тож внесок — колір·f·g² (у `CARG` RGB = альфа = g).
 *
 * Форма квада (0x43cf68…0x43d470, §6ч): квад — в екранних осях камери, але витягнутий уздовж екранної проєкції V:
 * висота F·|U|, ширина F·(|U| + |V⊥|·k), k = |V|/|U| − 1, |V⊥| — довжина V, спроєктованого на площину екрана на глибині
 * лампи. З ребра (V уздовж погляду) пляма кругла, радіус F·|U|; прямо — смужка за формою лампи (центральний стоп 996:
 * |U| 0,05, |V| 0,13 — ≈ 5 : 1). Кути квада: поворот на θP − θV, масштаб, поворот на θV (θV — екранний кут V, θP —
 * полярний кут лампи відносно центру екрана; від нього лише візерунок променів `SPIK`).
 * ГІПОТЕЗИ: знак |V⊥|·k (у коді оригіналу — мінус з невідомим знаком глибини проєкції; плюс — за кадрами 996:
 * смужка стопа ≈ 0,4 м на ширину машини, мінус дав би ≈ 0,2 м); напрям обертань (у порту z дзеркалено).
 */
export interface GlareRecord {
  name: string;
  /** Позиція в системі машини порту (z уже дзеркалено). */
  pos: THREE.Vector3;
  /** Нормаль лампи (куди світить) у системі машини порту. */
  normal: THREE.Vector3;
  /** Базовий розмір (|U|), м. */
  size: number;
  /** Вектор V (уздовж лампи; |V| — `width`) у системі машини порту. */
  axis: THREE.Vector3;
  color1: THREE.Color;
  color2: THREE.Color;
  /** Вид: 0 фара/габарит/протитуманка, 1 стоп, 2 задній хід, 3 поворотник, 4 блиск хрому. */
  kind: number;
  lamp: number;
  /** Конус променя (GlareHeadLight). */
  cone: boolean;
  /** Ширина (|V|) — для конуса. */
  width: number;
  /** Вектор U (|U| — `size`) у системі машини порту — для конуса променя. */
  up: THREE.Vector3;
  /** Суглоб 22 (`ef`+0x55, `Base`+0x4B; мигалка міліції): нормаль обертається навколо вертикалі, 1 оберт/с (0x438440). */
  spin: boolean;
  /** Суглоб статті (`ef`+0x55): 0x11 — фари, що піднімаються, 8 — ручка капота, 6/7 — дзеркала на дверцятах. */
  joint: number;
}

const EF_LENGTH = 88;

/** Записи `ef` машини разом із дзеркальними копіями. Блиск хрому (вид 4) — лише якщо `chrome`. */
export function carGlareRecords(crp: Crp, chrome = false, keep: (a: CrpArticle) => boolean = () => true): GlareRecord[] {
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const out: GlareRecord[] = [];
  const seen = new Set<string>();
  for (const a of crp.articles) {
    const ef = a.parts.find((p) => p.tag === 'ef' && p.length === EF_LENGTH);
    if (!ef || v.getUint32(ef.offset, true) !== 5) continue;
    // Відблиски окремих кузовів (`GlareBrakeCoupe`/`GlareBrakeCabrio` у 356 A) — лише свого стилю (`keep`).
    if (!keep(a)) continue;
    const o = ef.offset;
    const kind = crp.data[o + 0x54];
    if (kind === 4 && !chrome) continue;
    // Статті повторюються для різних LOD-наборів — беремо кожну лише раз.
    const key = Array.from(crp.data.subarray(o, o + EF_LENGTH)).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const f = (k: number) => v.getFloat32(o + k, true);
    const p = new THREE.Vector3(f(0x08), f(0x0c), f(0x10));
    const u = new THREE.Vector3(f(0x18), f(0x1c), f(0x20));
    const w = new THREE.Vector3(f(0x28), f(0x2c), f(0x30));
    // Статті з власною матрицею `tr` (мигалка міліції `GlareSiren*` — на даху): запис у системі статті. Матриця —
    // рядками, перенесення в четвертому рядку (Direct3D): fromArray дає ту саму дію на вектор-стовпець.
    const tr = a.parts.find((q) => q.tag === 'tr' && q.length === 64);
    if (tr) {
      const m = new THREE.Matrix4().fromArray(Array.from({ length: 16 }, (_, i) => v.getFloat32(tr.offset + i * 4, true)));
      p.applyMatrix4(m);
      // Дзеркальна копія — від дзеркаленого перенесення (−tx, ty, tz): x → −x нижче дає саме це.
      u.transformDirection(m).multiplyScalar(new THREE.Vector3(f(0x18), f(0x1c), f(0x20)).length());
      w.transformDirection(m).multiplyScalar(new THREE.Vector3(f(0x28), f(0x2c), f(0x30)).length());
    }
    const argb = (k: number) => {
      const c = v.getUint32(o + k, true);
      return new THREE.Color(((c >>> 16) & 0xff) / 255, ((c >>> 8) & 0xff) / 255, (c & 0xff) / 255);
    };
    const mirrorLamp = crp.data[o + 0x56];
    const cone = crp.data[o + 0x57] === 1;
    const push = (pp: THREE.Vector3, uu: THREE.Vector3, ww: THREE.Vector3, lamp: number) => {
      const n = ww.clone().cross(uu).normalize();
      out.push({
        name: a.name.trim(),
        pos: new THREE.Vector3(pp.x, pp.y, -pp.z),
        normal: new THREE.Vector3(n.x, n.y, -n.z),
        size: uu.length(),
        axis: new THREE.Vector3(ww.x, ww.y, -ww.z),
        width: ww.length(),
        up: new THREE.Vector3(uu.x, uu.y, -uu.z),
        color1: argb(0x48),
        color2: argb(0x4c),
        kind,
        lamp,
        cone,
        // ef+0x55 — суглоб статті (2 передні колеса, 6/7 дзеркала, 8 ручка капота); крутиться лише мигалка (22).
        spin: crp.data[o + 0x55] === SIREN_JOINT,
        joint: crp.data[o + 0x55],
      });
    };
    // Лампа оригінального запису — з дескриптора статті (`Base`+0x50, 0x43d800), копії — `ef`+0x56.
    const base = a.parts.find((q) => q.tag === 'Base' && q.length > 0x50);
    push(p, u, w, base ? crp.data[base.offset + 0x50] : Math.max(0, mirrorLamp - 1));
    if (v.getUint32(o + 0x50, true) & 8) {
      push(new THREE.Vector3(-p.x, p.y, p.z), u.clone().negate(), new THREE.Vector3(-w.x, w.y, w.z), mirrorLamp);
    }
  }
  return out;
}

/** Стан ламп машини (керує «Їзда»). */
export interface LampInput {
  headlights: boolean;
  brake: boolean;
  reverse: boolean;
  left: boolean;
  right: boolean;
  hazard: boolean;
  /** Час, с — для блимання (0,5 с горить, 0,5 с ні). */
  time: number;
}

/** Інтенсивності 14 ламп за правилами 0x439360 (без пошкоджень і плавного вмикання фар). */
export function lampIntensities(s: LampInput, out = new Float32Array(14)): Float32Array {
  out.fill(0);
  const blink = Math.floor(s.time * 2) % 2 === 0;
  const head = s.headlights ? 1 : 0;
  out[0] = out[1] = head;
  const stop = s.brake ? 1 : s.headlights ? 0.6 : 0;
  out[2] = out[3] = stop;
  const left = s.left || s.hazard;
  const right = s.right || s.hazard;
  out[4] = left && blink ? 1 : 0;
  out[5] = right && blink ? 1 : 0;
  out[6] = left && !blink ? 1 : 0;
  out[7] = right && !blink ? 1 : 0;
  out[8] = s.reverse ? 1 : 0;
  out[10] = Math.max(stop, out[6]);
  out[11] = Math.max(stop, out[7]);
  out[12] = out[13] = 1;
  return out;
}

/**
 * Лампи машини в меню (0x4c0a90, re/notes/nfs5/look.md §6г): фари 0,8, стопи 0,6, блиск хрому (лампа 9: колеса
 * `GlareWheelF/B`, ручка капота `GlareHoodHandle`) — 1; 12/13 — завжди.
 */
export const MENU_CAR_LAMPS: Float32Array = (() => {
  const l = new Float32Array(14);
  l[0] = l[1] = 0.8;
  l[2] = l[3] = 0.6;
  l[9] = 1;
  l[12] = l[13] = 1;
  return l;
})();

export interface CarGlares {
  /** Додати до групи машини. */
  object: THREE.Object3D;
  records: GlareRecord[];
  /** Сила відблиску кожного запису за останнім `update` (0 — не малюється). */
  strength: Float32Array;
  /**
   * Рухомі суглоби моделі (`CarScene.joints`): відблиск статті із суглобом (фари-«віка» 0x11, ручка капота) рухається
   * разом із нею — як в оригіналі, де відблиск — частина статті. Суглоби мають бути дітьми тієї ж групи, що й `object`.
   */
  joints: CarJoint[] | null;
  /**
   * Конуси променя фар (`ef`+0x57 = 1, 0x43d4f0): лише вночі й не в меню (заїзд ставить `true` на нічній трасі).
   * Горять, коли увімкнена їхня лампа; сила лампи й кут погляду на конус не впливають.
   */
  beams: boolean;
  /** Щокадру після руху машини й камери. */
  update(camera: THREE.Camera, lamps: ArrayLike<number>, time?: number): void;
}

/** Коло конуса: 8 сегментів по 45°, радіус 0,3 (таблиця 0x5cd918, перша точка повторена). */
const BEAM_RADIUS = 0.3;
/** Зовнішнє кільце конуса: ×5 і 8 м уперед машини (0x5b2400, 0x5b2608; одиниці — ГІПОТЕЗА, метри). */
const BEAM_SPREAD = 5;
const BEAM_LENGTH = 8;
/** Альфа внутрішнього кільця 16/255, зовнішнього 0. */
const BEAM_ALPHA = 16 / 255;

/**
 * Конуси променя фар (0x43d4f0): на кожен запис із «конусом» — смуга з 18 вершин: внутрішнє кільце P + c·V + s·U,
 * зовнішнє P + 5·(c·V + s·U) + 8·уперед машини (не нормаль лампи); колір C1, альфа 16/255 → 0, звичайне змішування
 * SRCALPHA/INVSRCALPHA, без відсікання граней. Геометрія стала в системі машини; поворот фар-«вік» не враховано (ГІПОТЕЗА).
 */
function buildBeams(records: GlareRecord[]): { mesh: THREE.Mesh; update(lamps: ArrayLike<number>): boolean } | null {
  const cones = records.filter((r) => r.cone);
  if (!cones.length) return null;
  const pos = new Float32Array(cones.length * 18 * 3);
  const col = new Float32Array(cones.length * 18 * 4);
  const index: number[] = [];
  const fwd = new THREE.Vector3(0, 0, 1);
  const p = new THREE.Vector3();
  cones.forEach((r, ci) => {
    for (let k = 0; k < 9; k++) {
      const a = (k % 8) * (Math.PI / 4);
      const c = BEAM_RADIUS * Math.cos(a);
      const s = BEAM_RADIUS * Math.sin(a);
      const base = ci * 18 + k * 2;
      p.copy(r.pos).addScaledVector(r.axis, c).addScaledVector(r.up, s);
      pos.set([p.x, p.y, p.z], base * 3);
      p.copy(r.pos).addScaledVector(r.axis, BEAM_SPREAD * c).addScaledVector(r.up, BEAM_SPREAD * s).addScaledVector(fwd, BEAM_LENGTH);
      pos.set([p.x, p.y, p.z], (base + 1) * 3);
      col.set([r.color1.r, r.color1.g, r.color1.b, 0, r.color1.r, r.color1.g, r.color1.b, 0], base * 4);
      if (k < 8) index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  const shown = new Uint8Array(cones.length);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'beams';
  mesh.renderOrder = 2;
  mesh.raycast = () => {};
  return {
    mesh,
    update(lamps) {
      let any = false;
      let changed = false;
      cones.forEach((r, ci) => {
        const on = (lamps[r.lamp] ?? 0) > 0 ? 1 : 0;
        any ||= on === 1;
        if (shown[ci] === on) return;
        shown[ci] = on;
        changed = true;
        for (let k = 0; k < 9; k++) col[(ci * 18 + k * 2) * 4 + 3] = on * BEAM_ALPHA;
      });
      if (changed) (geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
      return any;
    },
  };
}

/** Обертання мигалки: 1 оберт за секунду (тік 128 Гц × 1/128 оберту, 0x438440). */
const SPIN = 2 * Math.PI;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** Мінімальна сила відблиску (0x43cdd0). */
const MIN_STRENGTH = 0.1;
/** Суглоб мигалки міліції (ef+0x55, Base+0x4B; 0x438440). */
const SIREN_JOINT = 22;
/**
 * Зсув квада до камери, м на одиницю f·лампа. Оригінал зсуває глибину шару на round(−20000·f·лампа·[view+0xc]/d²)
 * (0x537a60, §6ч): у буфері глибини ∝ 1/d² — це стала відстань у світі. Площина `GlareHeadLight` лежить за склом
 * фари, яке виступає вперед; без зсуву скло ховало половину відблиску. ГІПОТЕЗА: значення — за кадрами оригіналу
 * (одиниці [view+0xc] не з'ясовано). Квад стоїть у площині екрана, а зад машини покатий: нижня половина ореолу
 * стопів заходила під кузов (993 при гальмуванні, кадр 84 — при 5 мм). 0,15 м — ореол цілий ззаду й зблизька, а збоку
 * й під кутом (996) пляма поверх кузова не з'являється; вибрано за порівнянням разом із користувачем.
 */
const DEPTH_PULL = 0.15;
/** Види з «гострим» блиском (таблиця 0x5cd73c, прапорець шару 0): f = (f − 0,95)·20. */
const SHARP_KINDS = new Set([4, 5]);
/** Види, у яких другий шар — `GLNT`, а не `SPIK` (таблиця 0x5cd740). */
const GLINT_KINDS = new Set([4]);

/**
 * Атлас `CARG` | `SPIK` (поруч, з прозорою щілиною 2 пікселі від просочування фільтра): усі відблиски машини — одна
 * сітка й один виклик малювання (раніше — по спрайту на квад, 8–50 викликів на машину).
 */
function glareAtlas(common: Fsh): { texture: THREE.DataTexture; rects: [number, number, number, number][] } | null {
  const ims = ['CARG', 'SPIK', 'GLNT'].map((n) => common.images.find((i) => i.name.trim() === n) ?? null);
  if (!ims[0] && !ims[1]) return null;
  const GAP = 2;
  const W = ims.reduce((s, im) => s + (im ? im.width + GAP : 0), 0);
  const H = Math.max(...ims.map((im) => im?.height ?? 0));
  const rgba = new Uint8Array(W * H * 4);
  const rects: [number, number, number, number][] = [];
  let x0 = 0;
  for (const im of ims) {
    if (!im) {
      rects.push([0, 0, 0, 0]);
      continue;
    }
    for (let y = 0; y < im.height; y++) rgba.set(im.rgba.subarray(y * im.width * 4, (y + 1) * im.width * 4), (y * W + x0) * 4);
    rects.push([x0 / W, 0, (x0 + im.width) / W, im.height / H]);
    x0 += im.width + GAP;
  }
  const texture = fshTexture({ ...ims.find((i) => i)!, rgba, width: W, height: H });
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return { texture, rects };
}

export function buildCarGlares(crp: Crp, common: Fsh, chrome = false, keep?: (a: CrpArticle) => boolean): CarGlares {
  const records = carGlareRecords(crp, chrome, keep);
  const atlas = glareAtlas(common);
  // Квади: на запис — пляма (CARG, C1) і промені (SPIK, C2); вершини лицем до камери рахуються щокадру.
  const quads = atlas ? records.length * 2 : 0;
  const pos = new Float32Array(quads * 4 * 3);
  const uv = new Float32Array(quads * 4 * 2);
  const col = new Float32Array(quads * 4 * 4);
  const index = new Uint16Array(quads * 6);
  for (let q = 0; q < quads; q++) {
    // Шар 0 — CARG; шар 1 — GLNT для блиску хрому (якщо є в common.fsh), інакше SPIK.
    const second = GLINT_KINDS.has(records[q >> 1].kind) && atlas!.rects[2][2] > 0 ? 2 : 1;
    const [u0, v0, u1, v1] = atlas!.rects[q & 1 ? second : 0];
    uv.set([u0, v0, u1, v0, u1, v1, u0, v1], q * 8);
    index.set([0, 1, 2, 0, 2, 3].map((k) => q * 4 + k), q * 6);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.setDrawRange(0, 0);
  // Межа для відсікання: усі лампи з найбільшим квадом.
  const box = new THREE.Box3();
  for (const r of records) box.expandByPoint(r.pos);
  const maxSize = records.reduce((m, r) => Math.max(m, Math.min(2, r.size + r.width * Math.max(0, r.width / Math.max(r.size, 1e-6) - 1))), 0);
  geo.boundingSphere = box.isEmpty() ? new THREE.Sphere() : box.getBoundingSphere(new THREE.Sphere());
  geo.boundingSphere.radius += 2 * maxSize;
  const material = new THREE.MeshBasicMaterial({
    map: atlas?.texture ?? null, vertexColors: true, alphaTest: 10 / 255, depthWrite: false, transparent: true, fog: false,
    // Змішування оригіналу (0x43cdd0 → 0x537a50(1)): SRCALPHA/ONE — колір C1/C2 додається з вагою f·лампа·альфа.
    blending: THREE.AdditiveBlending,
  });
  const object = new THREE.Mesh(geo, material);
  object.name = 'glares';
  object.renderOrder = 2;
  object.visible = false;
  // Промені (пошук дороги, колізії) відблисків не бачать.
  object.raycast = () => {};
  const beam = buildBeams(records);
  if (beam) object.add(beam.mesh);
  const n = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const pe = new THREE.Vector3();
  const toView = new THREE.Matrix4();
  const look = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const toCam = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const qi = new THREE.Quaternion();
  const spinQ = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const strength = new Float32Array(records.length);
  // Поворот суглоба відносно його спокою (у системі машини): node.matrix · base⁻¹.
  const moved = new Map<number, THREE.Matrix4>();
  const inv = new THREE.Matrix4();
  const jointRot = new THREE.Quaternion();
  const rp = new THREE.Vector3();
  const rn = new THREE.Vector3();
  const ra = new THREE.Vector3();
  const glares: CarGlares = {
    object,
    records,
    strength,
    joints: null,
    beams: false,
    update(camera, lamps, time = performance.now() / 1000) {
      const beamOn = !!beam && glares.beams && beam.update(lamps);
      if (beam) beam.mesh.visible = beamOn;
      moved.clear();
      for (const j of glares.joints ?? []) {
        if (moved.has(j.joint) || !records.some((r) => r.joint === j.joint) || (object.parent && j.node.parent !== object.parent)) continue;
        if (j.node.matrix.equals(j.base)) continue;
        moved.set(j.joint, new THREE.Matrix4().multiplyMatrices(j.node.matrix, inv.copy(j.base).invert()));
      }
      camera.getWorldDirection(look);
      object.updateWorldMatrix(true, false);
      object.matrixWorld.decompose(right, q, scale);
      qi.copy(q).invert();
      // Осі екрана камери в осях машини (як у спрайта: квад у площині екрана).
      right.setFromMatrixColumn(camera.matrixWorld, 0).applyQuaternion(qi).divide(scale);
      up.setFromMatrixColumn(camera.matrixWorld, 1).applyQuaternion(qi).divide(scale);
      // До камери в осях машини.
      toCam.copy(look).applyQuaternion(qi).divide(scale).normalize().negate();
      spinQ.setFromAxisAngle(Y_AXIS, SPIN * time);
      // Машина → простір камери (x праворуч, y вгору, глибина — −z).
      toView.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld);
      let k = 0;
      if (atlas) {
        records.forEach((r0, i) => {
          const m = moved.get(r0.joint);
          let r = r0;
          if (m) {
            jointRot.setFromRotationMatrix(m);
            r = { ...r0, pos: rp.copy(r0.pos).applyMatrix4(m), normal: rn.copy(r0.normal).applyQuaternion(jointRot), axis: ra.copy(r0.axis).applyQuaternion(jointRot) };
          }
          n.copy(r.normal);
          if (r.spin) n.applyQuaternion(spinQ);
          n.applyQuaternion(q);
          let d = Math.min(1, -n.dot(look));
          if (SHARP_KINDS.has(r.kind)) d = (d - 0.95) * 20;
          const f = d * (lamps[r.lamp] ?? 0);
          strength[i] = f > MIN_STRENGTH ? f : 0;
          if (f <= MIN_STRENGTH) return;
          // Екранні точки P і P + V (x/глибина, y/глибина).
          axis.copy(r.axis);
          if (r.spin) axis.applyQuaternion(spinQ);
          pe.copy(r.pos).applyMatrix4(toView);
          pv.copy(r.pos).add(axis).applyMatrix4(toView);
          const zp = Math.max(-pe.z, 1e-3);
          const zv = Math.max(-pv.z, 1e-3);
          const px = pe.x / zp, py = pe.y / zp;
          const dx = pv.x / zv - px, dy = pv.y / zv - py;
          const across = Math.hypot(dx, dy) * zp;
          const kk = r.size > 1e-6 ? r.width / r.size - 1 : 0;
          const sy = f * r.size;
          const sx = f * (r.size + across * kk);
          const tv = Math.atan2(dy, dx);
          const tp = Math.atan2(py, px);
          const a1 = tp - tv;
          const c1 = Math.cos(a1), s1 = Math.sin(a1), c2 = Math.cos(tv), s2 = Math.sin(tv);
          const pull = DEPTH_PULL * f;
          const cx = r.pos.x + toCam.x * pull, cy = r.pos.y + toCam.y * pull, cz = r.pos.z + toCam.z * pull;
          for (const c of [r.color1, r.color2]) {
            const p = k * 12;
            for (let v = 0; v < 4; v++) {
              const qx = v === 0 || v === 3 ? -1 : 1;
              const qy = v < 2 ? -1 : 1;
              // Кут квада: поворот на θP − θV, масштаб (sx, sy), поворот на θV.
              const rx = (qx * c1 - qy * s1) * sx;
              const ry = (qx * s1 + qy * c1) * sy;
              const ox = rx * c2 - ry * s2;
              const oy = rx * s2 + ry * c2;
              pos[p + v * 3] = cx + right.x * ox + up.x * oy;
              pos[p + v * 3 + 1] = cy + right.y * ox + up.y * oy;
              pos[p + v * 3 + 2] = cz + right.z * ox + up.z * oy;
              col.set([c.r, c.g, c.b, f], k * 16 + v * 4);
            }
            k++;
          }
        });
      }
      object.visible = k > 0 || beamOn;
      geo.setDrawRange(0, k * 6);
      if (k) {
        (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        (geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
      }
    },
  };
  return glares;
}
