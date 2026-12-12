/**
 * Світло машини NFS5 — як `Porsche.exe` (0x43a560, re/notes/nfs5/look.md §6): машину освітлює не світло сцени, а
 * власні кольори, які щокадру рахуються з `Track/<траса>.map`:
 * - **C** — запечений колір траси під машиною (кольори вершин полігона дороги, інтерпольовані в точці машини);
 * - кузов: розсіяне = C·ambient, сонце = C·tint; салон: розсіяне = C·ambient·interior, сонце = C·interiordiffuse;
 * - напрям сонця — глобальне світло гри (на відкритій дорозі), під навісом — строго згори.
 * Шейдер: колір = текстура · (розсіяне + сонце · max(0, N·L)) — як Direct3D-освітлення вершин без блиску.
 *
 * Без траси (меню, переглядач) — `NEUTRAL_LIGHT` (власне типове світло, не з оригіналу: там машина стоїть у
 * 3D-гаражі зі своїм освітленням, ще не відтворено).
 * Гіпотези: напрям сонця (з позиції сонця на куполі `Sky/*.bin`, див. `sunDirection`); «covered» (біти 0xC000
 * поверхні під машиною) не визначається — завжди відкрита дорога; наліпки (lightdecal) не виділено з кузова; блиск
 * (степінь 8 від відбитого світла, 0x446e80) не відтворено.
 *
 * **Env-відблиски** (`CarExtEnv`, 0x445b10): текстура секції `.map` з `<траса>.env` (лише на слайсах біля ліхтарів,
 * сонця), UV — проєкція згори в осях машини: q = p + 3,33·n; u = q.x/S + 0,1·a + 0,5; v = q.z·aspect/S + b + 0,5
 * (S — texturesize; a, b — зсув машини від центру слайса вздовж його осей / 6), тож відблиск «біжить» кузовом під час
 * руху. ГІПОТЕЗИ: з трьох текстур секції гра обирає одну за невідомим значенням (0,05/0,95) — беремо texture2;
 * змішування задає опис матеріалу (не з'ясовано) — додаємо колір текстури × її альфу.
 */
import * as THREE from 'three';
import { carLightSection, type CarLightMap, type CarLightSection } from '../formats/carLightMap';
import { nearestSlice } from '../formats/slices';
import type { Fsh } from '../formats/fsh';
import { fshTexture } from './crpScene';

/** Яку з трьох текстур секції брати для env (гра обирає за невідомим значенням; ГІПОТЕЗА — середню). */
const ENV_LEVEL = 1;

/** Спільні uniform-змінні всіх матеріалів однієї машини: змінювати значення на місці. */
export interface CarLight {
  ambient: { value: THREE.Color };
  diffuse: { value: THREE.Color };
  interiorAmbient: { value: THREE.Color };
  interiorDiffuse: { value: THREE.Color };
  /** Напрям НА джерело світла (світові координати, нормований). */
  toLight: { value: THREE.Vector3 };
  /** Env-відблиск: текстура (null — немає), (1/S, aspect/S, зсув u, зсув v). */
  envMap: { value: THREE.Texture | null };
  envOn: { value: number };
  envParams: { value: THREE.Vector4 };
  /**
   * Сферична карта відблисків (`R3DSpecularTextureLayer`, 0x8100, 0x445520) на `CarExtEnv`, `CarExtEnvNS`, `CarWindow`:
   * у меню — «FE  »/`FESH` з `CarModel/carcmn.fsh` (плями ламп), у заїзді — `SPC2`/`SPC3` (ставить `buildCar`). sphereOn 0 — вимкнено.
   */
  sphereMap: { value: THREE.Texture | null };
  /** Рівень 2 («хром», сила матеріалу ≥ 0,95): у меню — `FESH`. */
  sphereMap2: { value: THREE.Texture | null };
  sphereOn: { value: number };
}

/** Зсув вершини вздовж нормалі для env-проєкції (конструктор машини 0x440780). */
const ENV_NORMAL_PUSH = 3.33;

export const NEUTRAL_LIGHT = { ambient: 0.55, diffuse: 0.85, toLight: new THREE.Vector3(3, 5, 4).normalize() };

export function createCarLight(): CarLight {
  const a = new THREE.Color().setScalar(NEUTRAL_LIGHT.ambient);
  const d = new THREE.Color().setScalar(NEUTRAL_LIGHT.diffuse);
  return {
    ambient: { value: a },
    diffuse: { value: d },
    interiorAmbient: { value: a.clone() },
    interiorDiffuse: { value: d.clone() },
    toLight: { value: NEUTRAL_LIGHT.toLight.clone() },
    envMap: { value: null },
    envOn: { value: 0 },
    envParams: { value: new THREE.Vector4(1 / 6, 1 / 6, 0.5, 0.5) },
    sphereMap: { value: null },
    sphereMap2: { value: null },
    sphereOn: { value: 0 },
  };
}

/**
 * Освітлити `MeshBasicMaterial` машини світлом `light` (interior — салон). Нормаль — у просторі камери, як і
 * напрям світла (через viewMatrix у фрагментному шейдері). `flat` — брати лише рівень 0 текстури (білінійно, без mip):
 * оригінал mip не будує (MipMapping — мертвий параметр, нотатки §2а), а наліпкам з альфа-тестом усереднена альфа
 * дальніх рівнів на скісному куті відкривала весь квад картинки.
 */
export function litCarMaterial(
  m: THREE.MeshBasicMaterial,
  light: CarLight,
  interior: boolean,
  env = false,
  sphereLevel = 0,
  flat = false,
  lightMul: readonly [number, number] = [1, 1],
  /**
   * Сферична карта окремим проходом поверх напівпрозорого матеріалу (скло `CarWindow`: у записі `RM` шари 0x8100/0x8101
   * мають власні блоки стану `sR` — змішування SRCALPHA/INVSRCALPHA, а не етап мультитекстури, як у `CarExtEnv`).
   */
  spherePass = false,
): void {
  // Вершинне світло оригіналу (`R3DLightLayer` 0x446530): min(255, 255·(p0·фон + p1·сонце·d)) — множники матеріалу й
  // обрізання до 1 (трубки ламп гаража з p0 = p1 = 20 — білі за будь-якого світла). Обрізання — лише за множників ≠ 1:
  // за одиничних сумарне світло машини й кімнат не перевищує 1 (у заїзді не звірено).
  const mulA = lightMul[0].toFixed(3);
  const mulD = lightMul[1].toFixed(3);
  const unit = lightMul[0] === 1 && lightMul[1] === 1;
  const sphere = sphereLevel > 0;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.carAmbient = interior ? light.interiorAmbient : light.ambient;
    shader.uniforms.carDiffuse = interior ? light.interiorDiffuse : light.diffuse;
    shader.uniforms.carToLight = light.toLight;
    shader.uniforms.carEnvMap = light.envMap;
    shader.uniforms.carEnvOn = light.envOn;
    shader.uniforms.carEnvParams = light.envParams;
    shader.uniforms.carSphereMap = sphereLevel === 2 ? light.sphereMap2 : light.sphereMap;
    shader.uniforms.carSphereOn = light.sphereOn;
    // Сферична карта — координати для кожної вершини (шар 0x445520 рахує їх програмно, растеризатор лише інтерполює):
    // плями м'якші й ширші, ніж за нормаллю кожного пікселя (та давала дрібні різкі білі цятки на фарбі 944).
    const sphereVert = sphere ? '\nvCarSphereUv = 0.5 + 0.5 * vCarNormal.xy / sqrt( 1.0 + abs( vCarNormal.z ) );' : '';
    const envVert = env
      ? `\nvec3 envQ = transformed + ${ENV_NORMAL_PUSH.toFixed(2)} * carN;\nvCarEnvUv = vec2( envQ.x * carEnvParams.x + carEnvParams.z, envQ.z * carEnvParams.y + carEnvParams.w );`
      : '';
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `varying vec3 vCarNormal;\n${env ? 'uniform vec4 carEnvParams;\nvarying vec2 vCarEnvUv;\n' : ''}${sphere ? 'varying vec2 vCarSphereUv;\n' : ''}void main() {`)
      // Після скінінгу (рухомі деталі — SkinnedMesh): transformed і objectNormal уже повернуті кісткою.
      .replace(
        '#include <project_vertex>',
        `#ifdef USE_SKINNING\nvec3 carN = objectNormal;\n#else\nvec3 carN = normal;\n#endif\nvCarNormal = normalize( normalMatrix * carN );${envVert}${sphereVert}\n#include <project_vertex>`,
      );
    // Наліпки (flat): рівень 0 без mip і білінійна фільтрація, зважена альфою: колір прозорих текселів (у сторінках —
    // світле тло ≈ 145, 110, 110) не підмішується до країв лампи — без світлих ореолів довкола ліхтарів.
    if (flat)
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          `vec4 carTexelAW( sampler2D t, vec2 uv ) {
  ivec2 sz = textureSize( t, 0 );
  vec2 p = uv * vec2( sz ) - 0.5;
  vec2 f = fract( p );
  ivec2 i0 = ivec2( floor( p ) );
  vec4 acc = vec4( 0.0 );
  for ( int k = 0; k < 4; k++ ) {
    ivec2 o = ivec2( k & 1, k >> 1 );
    ivec2 q = ( ( i0 + o ) % sz + sz ) % sz;
    vec4 c = texelFetch( t, q, 0 );
    float w = ( o.x == 1 ? f.x : 1.0 - f.x ) * ( o.y == 1 ? f.y : 1.0 - f.y ) * c.a;
    acc += vec4( c.rgb * w, w );
  }
  return acc.a > 0.0 ? vec4( acc.rgb / acc.a, acc.a ) : vec4( 0.0 );
}
void main() {`,
        )
        .replace('#include <map_fragment>', 'diffuseColor *= carTexelAW( map, vMapUv );');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        `varying vec3 vCarNormal;\nuniform vec3 carAmbient;\nuniform vec3 carDiffuse;\nuniform vec3 carToLight;\n${
          env ? 'uniform sampler2D carEnvMap;\nuniform float carEnvOn;\nvarying vec2 vCarEnvUv;\n' : ''
        }${sphere ? 'uniform sampler2D carSphereMap;\nuniform float carSphereOn;\nvarying vec2 vCarSphereUv;\n' : ''}void main() {`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          vec3 n = normalize( vCarNormal ) * ( gl_FrontFacing ? 1.0 : -1.0 );
          vec3 l = normalize( ( viewMatrix * vec4( carToLight, 0.0 ) ).xyz );
          outgoingLight *= ${unit ? 'carAmbient + carDiffuse * max( dot( n, l ), 0.0 )' : `min( vec3( 1.0 ), ${mulA} * carAmbient + ${mulD} * carDiffuse * max( dot( n, l ), 0.0 ) )`};${
            env ? '\n          if ( carEnvOn > 0.5 ) { vec4 e = texture2D( carEnvMap, vCarEnvUv ); outgoingLight += e.rgb * e.a; }' : ''
          }${
            // Сферична карта: u, v = 0,5 + 0,5·n.xy/√(1+|n.z|), n — нормаль у просторі виду (0x445520); змішування за
            // альфою, mix(колір, s, a) (ГІПОТЕЗА: стани EAGL не розібрано; додавання давало вдвічі яскравіші плями, ніж на
            // кадрі оригіналу з сірою 356 — дах 163 на тлі ≈ 90 саме як змішування). v — як у Direct3D (рядки згори).
            // Етап 1 — BLENDTEXTUREALPHA(TEXTURE, CURRENT) (реверс §6ш): саме mix за альфою карти. Текстуру (рівень) обирає
            // сила матеріалу (`CrpMaterial.specular`): рівень 0 — карти немає (брезент, частина салону), 1 — FE, 2 — FESH.
            // Окремий прохід (скло) під текстурою скла: кадр = база·a + (1 − a)·mix(тло, s, s.a) — один вихід з альфою
            // A = 1 − (1 − a)(1 − s.a) і кольором (база·a + (1 − a)·s·s.a)/A дає те саме за звичайного змішування. Непрозора
            // гумка в текстурі скла (a = 1) лишається своєю, напівпрозоре скло світлішає наполовину (кадри оригіналу 73/74;
            // прохід поверх скла білив гумку й «запалював» скло — кадр порту 77). ГІПОТЕЗА: порядок проходів не з'ясовано.
            sphere && spherePass
              ? '\n          if ( carSphereOn > 0.5 ) { vec4 s = texture2D( carSphereMap, vCarSphereUv ); float a = diffuseColor.a; float A = 1.0 - ( 1.0 - a ) * ( 1.0 - s.a ); if ( A > 0.0 ) outgoingLight = ( outgoingLight * a + ( 1.0 - a ) * s.rgb * s.a ) / A; diffuseColor.a = A; }'
              : sphere
                ? '\n          if ( carSphereOn > 0.5 ) { vec4 s = texture2D( carSphereMap, vCarSphereUv ); outgoingLight = mix( outgoingLight, s.rgb, s.a ); }'
                : ''
          }
        }
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () =>
    (interior ? 'nfs5-car-int' : `nfs5-car${env ? '-env' : ''}${sphere ? `-sph${sphereLevel}${spherePass ? 'p' : ''}` : ''}`) + (flat ? '-flat' : '') + (unit ? '' : `-l${mulA}/${mulD}`);
}

/**
 * Напрям на сонце з його позиції на куполі неба (`SkyBin.dome.sun` = x, z, частки радіуса; ГІПОТЕЗА: y — решта
 * одиничного вектора, z дзеркально як світ). Без сонця — `NEUTRAL_LIGHT.toLight`.
 */
export function sunDirection(sun: [number, number] | null): THREE.Vector3 {
  if (!sun) return NEUTRAL_LIGHT.toLight.clone();
  const [x, z] = sun;
  const y = Math.sqrt(Math.max(0.05, 1 - x * x - z * z));
  return new THREE.Vector3(x, y, -z).normalize();
}

/** Трикутники траси з кольорами вершин у сітці клітинок XZ — швидкий пошук полігона під машиною. */
class ColorGrid {
  private cells = new Map<number, number[]>();
  private pos: number[] = [];
  private col: number[] = [];
  constructor(
    root: THREE.Object3D,
    private cell = 8,
  ) {
    root.updateWorldMatrix(true, true);
    const v = new THREE.Vector3();
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const m = o.material as THREE.Material;
      // Лише непрозорі поверхні з запеченими кольорами (дорога, земля), без самосвітних і напівпрозорих.
      if (m.transparent || !(m as THREE.MeshBasicMaterial).vertexColors) return;
      const g = o.geometry as THREE.BufferGeometry;
      const p = g.getAttribute('position');
      const c = g.getAttribute('color');
      if (!p || !c) return;
      const idx = g.getIndex();
      const count = idx ? idx.count : p.count;
      for (let t = 0; t + 2 < count; t += 3) {
        const base = this.pos.length / 9;
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (let k = 0; k < 3; k++) {
          const i = idx ? idx.getX(t + k) : t + k;
          v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
          this.pos.push(v.x, v.y, v.z);
          this.col.push(c.getX(i), c.getY(i), c.getZ(i));
          minX = Math.min(minX, v.x);
          maxX = Math.max(maxX, v.x);
          minZ = Math.min(minZ, v.z);
          maxZ = Math.max(maxZ, v.z);
        }
        // Вертикальні стіни (вироджені в плані) не можуть бути «під машиною».
        if (maxX - minX < 1e-3 && maxZ - minZ < 1e-3) continue;
        for (let cx = Math.floor(minX / cell); cx <= Math.floor(maxX / cell); cx++)
          for (let cz = Math.floor(minZ / cell); cz <= Math.floor(maxZ / cell); cz++) {
            const key = cx * 73856093 ^ cz * 19349663;
            let list = this.cells.get(key);
            if (!list) this.cells.set(key, (list = []));
            list.push(base);
          }
      }
    });
  }

  /** Колір найвищого полігона під точкою (не вище за y + 2 м), null — немає. */
  sample(x: number, y: number, z: number, out: THREE.Color): boolean {
    const list = this.cells.get(Math.floor(x / this.cell) * 73856093 ^ Math.floor(z / this.cell) * 19349663);
    if (!list) return false;
    const P = this.pos;
    let bestY = -Infinity;
    for (const t of list) {
      const o = t * 9;
      const ax = P[o], az = P[o + 2], bx = P[o + 3], bz = P[o + 5], cx = P[o + 6], cz = P[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-9) continue;
      const w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
      const py = w0 * P[o + 1] + w1 * P[o + 4] + w2 * P[o + 7];
      if (py > y + 2 || py <= bestY) continue;
      bestY = py;
      const C = this.col;
      const k = t * 9;
      out.setRGB(
        w0 * C[k] + w1 * C[k + 3] + w2 * C[k + 6],
        w0 * C[k + 1] + w1 * C[k + 4] + w2 * C[k + 7],
        w0 * C[k + 2] + w1 * C[k + 5] + w2 * C[k + 8],
      );
    }
    return bestY > -Infinity;
  }
}

export interface TrackCarLight {
  /** Поточний стан (налагодження). */
  state: { slice: number; section: CarLightSection | null; under: THREE.Color };
  /** Щокадру: перерахувати світло машини `light` у точці `pos` (світові координати порту). */
  update(light: CarLight, pos: THREE.Vector3): void;
}

/**
 * Світло машини на трасі: `map` — розібраний `<траса>.map`, `track` — група траси (`buildTrack(...).group`),
 * `slices` — `trackSlices(crp)`, `toLight` — напрям на сонце (`sunDirection`).
 */
export function trackCarLight(
  map: CarLightMap,
  track: THREE.Object3D,
  slices: Float32Array,
  toLight: THREE.Vector3,
  /** Env-відблиски: `<траса>.env` і осі слайсів (`trackSliceAxes`); без них — без відблисків. */
  envOpts: { env: Fsh; axes: Float32Array } | null = null,
): TrackCarLight {
  const grid = new ColorGrid(track);
  const envTextures = new Map<string, THREE.Texture | null>();
  const envTexture = (name: string) => {
    if (!envOpts || name === '1' || !name) return null;
    if (!envTextures.has(name)) {
      const im = envOpts.env.images.find((i) => i.name.trim() === name);
      const t = im ? fshTexture(im) : null;
      if (t) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      envTextures.set(name, t);
    }
    return envTextures.get(name)!;
  };
  const under = new THREE.Color(1, 1, 1);
  const state = { slice: 0, section: null as CarLightSection | null, under };
  const tmp = new THREE.Color();
  const mul = (out: THREE.Color, c: THREE.Color, k: [number, number, number], k2?: [number, number, number]) =>
    out.setRGB(c.r * k[0] * (k2?.[0] ?? 1), c.g * k[1] * (k2?.[1] ?? 1), c.b * k[2] * (k2?.[2] ?? 1));
  return {
    state,
    update(light, pos) {
      state.slice = slices.length ? nearestSlice(slices, pos.x, pos.y, -pos.z) : 0;
      state.section = carLightSection(map, state.slice);
      // Немає полігона під машиною (у повітрі, за межами) — лишається попередній колір.
      if (grid.sample(pos.x, pos.y, pos.z, tmp)) under.copy(tmp);
      mul(light.ambient.value, under, map.ambient);
      mul(light.diffuse.value, under, map.tint);
      mul(light.interiorAmbient.value, under, map.ambient, map.interior);
      mul(light.interiorDiffuse.value, under, map.interiorDiffuse);
      light.toLight.value.copy(toLight);
      // Env: текстура секції (texture2 — гіпотеза), зсуви за положенням машини відносно слайса.
      const sec = state.section;
      const tex = sec ? envTexture(sec.open[ENV_LEVEL]) : null;
      light.envMap.value = tex;
      light.envOn.value = tex ? 1 : 0;
      if (tex && sec && envOpts) {
        const k = state.slice;
        const ax = envOpts.axes;
        const dx = pos.x - slices[k * 3];
        const dy = pos.y - slices[k * 3 + 1];
        const dz = -pos.z - slices[k * 3 + 2];
        const along = (dx * ax[k * 6] + dy * ax[k * 6 + 1] + dz * ax[k * 6 + 2]) / 6;
        const across = (dx * ax[k * 6 + 3] + dy * ax[k * 6 + 4] + dz * ax[k * 6 + 5]) / 6;
        light.envParams.value.set(1 / sec.textureSize, sec.aspect / sec.textureSize, 0.1 * across + 0.5, along + 0.5);
      }
    },
  };
}
