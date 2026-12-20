import * as THREE from 'three';
import type { Crp, CrpArticle } from '../formats/crp';
import { flareTag, type FlareDef } from '../formats/flareDat';

/**
 * Відблиски ліхтарів траси — частини `ef` типу 2 у статтях CRP траси й описи `Render/flare.dat`
 * (re/notes/nfs5/look.md §6р; реверс 0x450d10, 0x451940, 0x44f6e0, 0x4515f0).
 * - Запис `ef` (44 Б): +0 тип 2, +8 позиція в системі статті (матриця `tr`), +0x18 «напрям» (майже завжди
 *   (0, 1, 0)), +0x24 ідентифікатор запису `flare.dat`, +0x28 випадкова фаза (діє лише з прапорцем 0x10 — у даних
 *   немає).
 * - Кожен шар — квад лицем до камери (осі екрана), сторона = розмір·0,1 одиниць траси, колір вершин — ARGB шару,
 *   текстура з `common.fsh`; обидва шари — в одній точці.
 * - Обертання (прапорець 4 — у всіх записах): кут, обертів = дробова частина (f·120 + d·3,6), f = −dot(напрям,
 *   погляд камери), d — відстань до камери: на ходу квад крутиться — «мерехтить».
 * - Змішування SRCALPHA/ONE (адитивне), без запису глибини, з перевіркою; туман світу на квадах вимкнено, натомість
 *   альфа × (1 − d/300), < 0,1 — шар не малюється.
 * - Блимання (`wrna`, біжучі стрілки `arw*`): t = фаза + тік; не малюється, коли t mod (горить + не горить) > горить.
 * - Перевірки дня/ночі в коді немає — ліхтарі горять завжди (помітно лише в сутінках).
 * - Оклюдери `Vis ` (0x488a64, 0x488b50 → 0x489cc0): вертикальні «стіни» в плані траси — відрізки A → B (запис 24 Б,
 *   y не враховується, стіна нескінченна вгору). Стаття, у якої відрізок «центр сфери → камера» перетинає стіну, не
 *   малюється зовсім — разом із відблисками (ліхтарі за пагорбом Autobahn). Тут — центр габариту статті.
 * ГІПОТЕЗИ: тік блимання 64 Гц; зсув глибини (round(cam[+0xC]·(−250000)/d²)) не відтворено; відблиски в шаблонах,
 * які розставляють сцени `*.scn` (стрілки `ARW*`), не показуються.
 */
export interface TrackFlarePoint {
  /** Позиція в системі порту (z уже дзеркалено). */
  pos: THREE.Vector3;
  /** Напрям (+0x18) у системі порту. */
  dir: THREE.Vector3;
  id: string;
  /** Центр габариту статті (система порту) — для перевірки оклюдерами. */
  center: THREE.Vector3;
}

/** Оклюдери траси `Vis ` (запис `misc` з тегом `Vi`): відрізки (ax, az, bx, bz) у системі порту (z дзеркалено). */
export function trackOccluders(crp: Crp, raisedOnly = false): Float32Array {
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const out: number[] = [];
  for (const m of crp.misc) {
    if (m.tag !== 'Vi') continue;
    for (let k = 0; k < m.count; k++) {
      const o = m.offset + k * 24;
      // Стіни з A.y ≠ 0 — ті, якими оригінал перевіряє й екземпляри середнього плану (0x400020, нотатки §6т).
      if (raisedOnly && v.getFloat32(o + 4, true) === 0) continue;
      out.push(v.getFloat32(o, true), -v.getFloat32(o + 8, true), v.getFloat32(o + 12, true), -v.getFloat32(o + 20, true));
    }
  }
  return new Float32Array(out);
}

/** Центр описаної сфери в `Base` статті: vec3 з +0x2C (радіус — +0x3C). */
const BASE_CENTER = 0x2c;

/**
 * Точка статті, за якою гра відсікає її оклюдерами, — центр сфери з `Base` (`0x477db0`, його кличе `0x47f890`); у системі
 * гри, `m` — матриця `tr` статті чи null. Це не центр габариту: у шматків зі спорудами сфера — біля землі, і за центром
 * габариту (на кілька метрів убік) стіна ховала цілий шматок дороги під машиною (Industrial, `CNK0512R`).
 */
export function articleCenter(crp: Crp, a: CrpArticle, m: THREE.Matrix4 | null): THREE.Vector3 | null {
  const base = a.parts.find((p) => p.tag === 'Base');
  if (!base || base.length < BASE_CENTER + 12) return null;
  const v = new DataView(crp.data.buffer, crp.data.byteOffset + base.offset + BASE_CENTER, 12);
  const c = new THREE.Vector3(v.getFloat32(0, true), v.getFloat32(4, true), v.getFloat32(8, true));
  return m ? c.applyMatrix4(m) : c;
}

/** Чи перетинає відрізок P → Q (план XZ) хоч один оклюдер. */
export function occluded(occ: Float32Array, px: number, pz: number, qx: number, qz: number): boolean {
  const rx = qx - px, rz = qz - pz;
  for (let i = 0; i < occ.length; i += 4) {
    const sx = occ[i + 2] - occ[i], sz = occ[i + 3] - occ[i + 1];
    const den = rx * sz - rz * sx;
    if (den === 0) continue;
    const ex = occ[i] - px, ez = occ[i + 1] - pz;
    const t = (ex * sz - ez * sx) / den;
    const u = (ex * rz - ez * rx) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return true;
  }
  return false;
}

const EF_TYPE = 2;
const EF_LENGTH = 44;
/** Відстань повного згасання за туману, одиниць траси (0x5b3d44). */
export const FLARE_FADE = 300;
/** Тік блимання, Гц (ГІПОТЕЗА). */
const TICK_HZ = 64;

/** Точки відблисків зі статей траси (`matrixOf` — матриця `tr` статті чи null; дублікати LOD-статей — один раз). */
export function trackFlarePoints(crp: Crp, articles: Iterable<CrpArticle>, matrixOf: (a: CrpArticle) => THREE.Matrix4 | null): TrackFlarePoint[] {
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const out: TrackFlarePoint[] = [];
  const seen = new Set<string>();
  const p = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (const a of articles) {
    let m: THREE.Matrix4 | null | undefined;
    let center: THREE.Vector3 | null = null;
    for (const part of a.parts) {
      if (part.tag !== 'ef' || part.length !== EF_LENGTH || v.getUint32(part.offset, true) !== EF_TYPE) continue;
      if (m === undefined) m = matrixOf(a);
      const f = (k: number) => v.getFloat32(part.offset + k, true);
      p.set(f(0x08), f(0x0c), f(0x10));
      d.set(f(0x18), f(0x1c), f(0x20));
      if (m) {
        p.applyMatrix4(m);
        d.transformDirection(m);
      }
      const id = flareTag(v, part.offset + 0x24);
      const key = `${id} ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!center) {
        const c = articleCenter(crp, a, m) ?? p;
        center = new THREE.Vector3(c.x, c.y, -c.z);
      }
      out.push({ pos: new THREE.Vector3(p.x, p.y, -p.z), dir: new THREE.Vector3(d.x, d.y, -d.z), id, center });
    }
  }
  return out;
}

export interface TrackFlares {
  object: THREE.Group;
  points: TrackFlarePoint[];
  /** Скільки точок зараз сховано оклюдерами (для перевірки). */
  hidden(): number;
  /** Описи з `flare.dat` і текстури (`texture(назва)` — картинка `common.fsh`); до виклику нічого не малюється. */
  setArt(defs: FlareDef[], texture: (name: string) => THREE.Texture | null): void;
  /** Скільки квадів (шарів) готово до малювання. */
  quads(): number;
}

const VERT = /* glsl */ `
  attribute vec3 center;
  attribute vec3 dir;
  attribute vec4 tint;
  attribute float side;
  attribute vec3 blink;
  attribute float shown;
  uniform vec3 camFwd;
  uniform float tick;
  uniform float fade;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    vUv = uv;
    vec4 c = modelViewMatrix * vec4(center, 1.0);
    float d = length(c.xyz);
    float a = tint.a;
    if (fade > 0.5) a *= 1.0 - d / ${FLARE_FADE.toFixed(1)};
    float period = blink.y + blink.z;
    bool hidden = shown < 0.5 || a < 0.1 || (period > 0.0 && mod(blink.x + tick, period) > blink.y);
    if (hidden) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vColor = vec4(tint.rgb, a);
    float f = -dot(normalize(dir), camFwd);
    float ang = fract(f * 120.0 + d * 3.6) * 6.2831853;
    float cs = cos(ang), sn = sin(ang);
    vec2 q = position.xy * side;
    c.xy += vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y);
    gl_Position = projectionMatrix * c;
  }
`;
const FRAG = /* glsl */ `
  uniform sampler2D map;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    vec4 col = vColor * texture2D(map, vUv);
    if (col.a < 1.0 / 255.0) discard;
    gl_FragColor = col;
  }
`;

export function buildTrackFlares(points: TrackFlarePoint[], occluders: Float32Array = new Float32Array(0)): TrackFlares {
  const object = new THREE.Group();
  object.name = 'ліхтарі';
  let quads = 0;
  // Видимість точок за оклюдерами — раз на кадр (за зсувом камери), лише ближче за згасання.
  const visible = new Uint8Array(points.length).fill(1);
  const index = new Map(points.map((p, i) => [p, i] as const));
  const shownAttrs: { attr: THREE.InstancedBufferAttribute; point: Int32Array }[] = [];
  const lastCam = new THREE.Vector3(Infinity, 0, 0);
  const camPos = new THREE.Vector3();
  let hiddenCount = 0;
  const refresh = (camera: THREE.Camera) => {
    camera.getWorldPosition(camPos);
    if (occluders.length === 0 || camPos.distanceToSquared(lastCam) < 0.25) return;
    lastCam.copy(camPos);
    hiddenCount = 0;
    points.forEach((p, i) => {
      const near = p.pos.distanceToSquared(camPos) < FLARE_FADE * FLARE_FADE;
      visible[i] = near && occluded(occluders, p.center.x, p.center.z, camPos.x, camPos.z) ? 0 : 1;
      hiddenCount += 1 - visible[i];
    });
    for (const s of shownAttrs) {
      const arr = s.attr.array as Float32Array;
      for (let k = 0; k < arr.length; k++) arr[k] = visible[s.point[k]];
      s.attr.needsUpdate = true;
    }
  };
  const camFwd = new THREE.Vector3();
  const start = performance.now();
  return {
    object,
    points,
    quads: () => quads,
    hidden: () => hiddenCount,
    setArt(defs, texture) {
      for (const c of [...object.children]) {
        object.remove(c);
        const m = c as THREE.Mesh;
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      quads = 0;
      shownAttrs.length = 0;
      lastCam.set(Infinity, 0, 0);
      const byId = new Map(defs.map((d) => [d.id, d] as const));
      // Шари за текстурою: один виклик малювання на текстуру.
      const groups = new Map<string, { p: TrackFlarePoint; def: FlareDef; layer: 0 | 1 }[]>();
      for (const p of points) {
        const def = byId.get(p.id);
        if (!def) continue;
        def.layers.forEach((l, k) => {
          if (!l || l.size <= 0) return;
          const list = groups.get(l.texture) ?? [];
          list.push({ p, def, layer: k as 0 | 1 });
          groups.set(l.texture, list);
        });
      }
      for (const [name, list] of groups) {
        const map = texture(name);
        if (!map) continue;
        const geo = new THREE.InstancedBufferGeometry();
        const base = new THREE.PlaneGeometry(1, 1);
        geo.index = base.index;
        geo.setAttribute('position', base.attributes.position);
        geo.setAttribute('uv', base.attributes.uv);
        const n = list.length;
        const center = new Float32Array(n * 3);
        const dir = new Float32Array(n * 3);
        const tint = new Float32Array(n * 4);
        const side = new Float32Array(n);
        const blink = new Float32Array(n * 3);
        list.forEach(({ p, def, layer }, i) => {
          const l = def.layers[layer]!;
          p.pos.toArray(center, i * 3);
          p.dir.toArray(dir, i * 3);
          const c = l.color >>> 0;
          tint.set([((c >>> 16) & 0xff) / 255, ((c >>> 8) & 0xff) / 255, (c & 0xff) / 255, (c >>> 24) / 255], i * 4);
          side[i] = l.size * 0.1;
          blink.set([def.phase, def.on, def.off], i * 3);
        });
        geo.setAttribute('center', new THREE.InstancedBufferAttribute(center, 3));
        geo.setAttribute('dir', new THREE.InstancedBufferAttribute(dir, 3));
        geo.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 4));
        geo.setAttribute('side', new THREE.InstancedBufferAttribute(side, 1));
        geo.setAttribute('blink', new THREE.InstancedBufferAttribute(blink, 3));
        const shown = new THREE.InstancedBufferAttribute(new Float32Array(n).fill(1), 1);
        shown.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('shown', shown);
        shownAttrs.push({ attr: shown, point: Int32Array.from(list, ({ p }) => index.get(p)!) });
        geo.instanceCount = n;
        const material = new THREE.ShaderMaterial({
          uniforms: { map: { value: map }, camFwd: { value: camFwd }, tick: { value: 0 }, fade: { value: 1 } },
          vertexShader: VERT,
          fragmentShader: FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          forceSinglePass: true,
        });
        const mesh = new THREE.Mesh(geo, material);
        mesh.name = `ліхтарі ${name}`;
        mesh.frustumCulled = false;
        mesh.renderOrder = 2;
        mesh.raycast = () => {};
        mesh.onBeforeRender = (_r, scene, camera) => {
          camera.getWorldDirection(camFwd);
          refresh(camera);
          material.uniforms.tick.value = Math.floor(((performance.now() - start) / 1000) * TICK_HZ);
          material.uniforms.fade.value = scene.fog ? 1 : 0;
        };
        object.add(mesh);
        quads += n;
      }
    },
  };
}
