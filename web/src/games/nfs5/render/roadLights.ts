/**
 * Світло фар на дорозі вночі — як `Porsche.exe` (re/notes/nfs5/look.md §6г, реверс 0x4526c0, 0x452910, 0x453110):
 * гра щокадру додає до кольорів вершин траси світло з карти `Render/night.psh` (`nght` 128×128, байт —
 * інтенсивність) у системі машини, за якою камера:
 * - вершина → система машини (без зсуву й масштабу; x — убік, y — угору, z — уперед);
 * - iz = round(z·1,28), ix = round(x·3,62); лише 0 < iz < 127 і −63 < ix < 63 (≈ 0,8…98 м уперед, ±17 м);
 * - знач = nght[iz·128 + ix + 64] − |round(y·32)| (штраф за висоту над початком машини);
 * - колір += знач/2 на канал (колір світла 0x808080 × знач/256), з насиченням 255; знач ≤ 0 — без змін.
 * Не множиться ні на силу лампи, ні на пошкодження; світять лише фари машини з камерою (лампа 0 чи 1 горить).
 *
 * **Мигалка міліції** (0x4526c0 друга половина, 0x452a50) — та сама карта навколо найближчої машини в погоні
 * (car+0xecc & 2, відстань max(|dx|,|dz|) + 0,25·min < 180 до камери): система машини, повернута навколо вертикалі
 * на кут маячка; iz = round(z·3,5) у −126…126 (для z < 0 — ряд |iz|), ix = round(x·3,5) у −62…62, знач =
 * nght − |round(y·16)|; колір += 0xFF·знач/512 у синій канал (z ≥ 0) чи червоний (z < 0).
 *
 * У порту — у вершинному шейдері матеріалів траси з кольорами вершин (`attachRoadLights`), спільні uniform-змінні
 * (`RoadLights.update`, `RoadLights.siren`).
 */
import * as THREE from 'three';

/** Карта `nght` з `Render/night.psh` (SHPP: каталог з 0x10 — ім'я, зсув запису; запис — тип, розмір, ширина, висота, дані з +0x10). */
export function parseNightMap(d: Uint8Array): { width: number; height: number; data: Uint8Array } {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const tag = String.fromCharCode(d[0], d[1], d[2], d[3]);
  if (tag !== 'SHPP') throw new Error(`night.psh: заголовок ${tag}`);
  const at = v.getUint32(0x14, true);
  const width = v.getUint16(at + 4, true);
  const height = v.getUint16(at + 6, true);
  return { width, height, data: d.slice(at + 0x10, at + 0x10 + width * height) };
}

/** Кутова швидкість мигалки на дорозі, рад/с (0,02 оберту × 128 Гц). */
export const SIREN_SPIN = 0.02 * 128 * 2 * Math.PI;

const Z_SCALE = 1.28;
const X_SCALE = 3.62;
const Y_PENALTY = 32;

export interface RoadLights {
  /** Карта `nght` (null — світла немає). */
  setMap(map: { width: number; height: number; data: Uint8Array } | null): void;
  /**
   * Щокадру: початок машини, напрям уперед і вгору (світ), чи горять фари (лампа 0 чи 1) і чи нічна траса.
   * `on = false` — світла немає (вершини лишаються запеченими).
   */
  update(origin: THREE.Vector3, forward: THREE.Vector3, up: THREE.Vector3, on: boolean): void;
  /**
   * Мигалка міліції на дорозі: машина в погоні (null — немає), її напрям уперед і вгору, кут маячка, рад (обирає
   * «Їзда» — найближча в погоні ближче 180 м до камери; кут = `SIREN_SPIN` × час, 2,56 оберта/с — 0,02 оберту за
   * тік 128 Гц, 0x5564a0).
   */
  siren(origin: THREE.Vector3 | null, forward: THREE.Vector3, up: THREE.Vector3, angle: number): void;
  readonly uniforms: {
    roadLightOn: { value: number };
    roadLightMat: { value: THREE.Matrix4 };
    roadLightMap: { value: THREE.Texture | null };
    roadSirenOn: { value: number };
    roadSirenMat: { value: THREE.Matrix4 };
  };
}

/** Світ → система машини (x убік, y угору, z уперед), повернута навколо y на `angle`. */
function toLocal(out: THREE.Matrix4, origin: THREE.Vector3, forward: THREE.Vector3, up: THREE.Vector3, angle = 0): void {
  const z = new THREE.Vector3().copy(forward).normalize();
  const x = new THREE.Vector3().crossVectors(up, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  if (angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const x2 = x.clone().multiplyScalar(c).addScaledVector(z, -s);
    z.multiplyScalar(c).addScaledVector(x, s);
    x.copy(x2);
  }
  out.makeBasis(x, y, z).setPosition(origin).invert();
}

export function createRoadLights(): RoadLights {
  const uniforms = {
    roadLightOn: { value: 0 },
    roadLightMat: { value: new THREE.Matrix4() },
    roadLightMap: { value: null as THREE.Texture | null },
    roadSirenOn: { value: 0 },
    roadSirenMat: { value: new THREE.Matrix4() },
  };
  return {
    uniforms,
    setMap(map) {
      uniforms.roadLightMap.value?.dispose();
      if (!map) {
        uniforms.roadLightMap.value = null;
        return;
      }
      // RGBA: однаково працює у WebGL1 і WebGL2 (вибірка у вершинному шейдері).
      const rgba = new Uint8Array(map.width * map.height * 4);
      for (let i = 0; i < map.data.length; i++) rgba[i * 4] = map.data[i];
      const t = new THREE.DataTexture(rgba, map.width, map.height);
      t.magFilter = t.minFilter = THREE.NearestFilter;
      t.flipY = false;
      t.needsUpdate = true;
      uniforms.roadLightMap.value = t;
    },
    update(origin, forward, up, on) {
      uniforms.roadLightOn.value = on && uniforms.roadLightMap.value ? 1 : 0;
      if (uniforms.roadLightOn.value) toLocal(uniforms.roadLightMat.value, origin, forward, up);
    },
    siren(origin, forward, up, angle) {
      uniforms.roadSirenOn.value = origin && uniforms.roadLightMap.value ? 1 : 0;
      if (origin && uniforms.roadSirenOn.value) toLocal(uniforms.roadSirenMat.value, origin, forward, up, angle);
    },
  };
}

/** Додати світло фар до шейдера матеріалу траси з кольорами вершин (зберігає попередній onBeforeCompile). */
export function attachRoadLights(material: THREE.Material, lights: RoadLights): void {
  const prev = material.onBeforeCompile;
  // Ключ програми: усі обгортки мають однаковий текст — без власного ключа різні матеріали ділили б шейдер.
  material.userData.roadLights = lights;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}|nfs5-road-lights`;
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    Object.assign(shader.uniforms, lights.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float roadLightOn;
uniform mat4 roadLightMat;
uniform sampler2D roadLightMap;
uniform float roadSirenOn;
uniform mat4 roadSirenMat;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
#ifdef USE_COLOR
if (roadLightOn > 0.5) {
  vec3 rl = (roadLightMat * modelMatrix * vec4(position, 1.0)).xyz;
  float iz = floor(rl.z * ${Z_SCALE.toFixed(2)} + 0.5);
  float ix = floor(rl.x * ${X_SCALE.toFixed(2)} + 0.5);
  if (iz > 0.0 && iz < 127.0 && ix > -63.0 && ix < 63.0) {
    float v = texture2D(roadLightMap, vec2((ix + 64.5) / 128.0, (iz + 0.5) / 128.0)).r * 255.0 - abs(floor(rl.y * ${Y_PENALTY.toFixed(1)} + 0.5));
    if (v > 0.0) vColor.rgb = min(vColor.rgb + floor(v * 0.5 + 0.5) / 255.0, vec3(1.0));
  }
}
if (roadSirenOn > 0.5) {
  vec3 sl = (roadSirenMat * modelMatrix * vec4(position, 1.0)).xyz;
  float jz = floor(sl.z * 3.5 + 0.5);
  float jx = floor(sl.x * 3.5 + 0.5);
  if (abs(jz) < 127.0 && jx > -63.0 && jx < 63.0) {
    float w = texture2D(roadLightMap, vec2((jx + 64.5) / 128.0, (abs(jz) + 0.5) / 128.0)).r * 255.0 - abs(floor(sl.y * 16.0 + 0.5));
    if (w > 0.0) {
      float add = floor(w * 255.0 / 512.0 + 0.5) / 255.0;
      if (sl.z >= 0.0) vColor.b = min(vColor.b + add, 1.0);
      else vColor.r = min(vColor.r + add, 1.0);
    }
  }
}
#endif`,
      );
  };
}
