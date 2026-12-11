/**
 * Небо й атмосфера траси NFS5 — як `Porsche.exe` (реверс: re/notes/nfs5/look.md §1–4):
 *
 * - **Окремий прохід неба** перед світом: камера лише з поворотом (без зсуву), ближня/дальня 0,15/700, туман
 *   **неба**; потім глибина очищається й малюється світ із туманом **світу** і дальністю виду 400 м.
 * - **Купол** — сітка 16×16 вершин (квадрат зі стороною `size`, центр під камерою), повернута на `rotation`
 *   обертів, y = height − curvature·(a² + b²), усе × scale. Шари з `Sky/<Траса>.txt`: кольори (і альфа) вершин —
 *   пікселі 16×16 карт `st*`/`sc*` (по пікселю на вершину; регіони погоди A і B змішуються вагою w доріжки A/B),
 *   текстура шару — `cc*` (32×32, повторюється: u = i/X + зсуви) чи `flat` (лише кольори).
 * - **Горизонт** — циліндр із 16 сегментів радіуса 400 від `bottom` до `bottom + height`, повернутий на
 *   `rotation`; сегмент i — тайл `horz` (сітка cols × rows), кольори вершин — `hzcl` (рядок 0 — верх, 1 — низ).
 * - **Туман** — Direct3D EXP: f = exp(−ρ·d) (three.js має лише EXP2 — `useExpFog` міняє формулу шейдера), колір і
 *   ρ — з доріжки атмосфери `.bin` за слайсом камери. Без туману густина 0 (не прибираємо туман — інакше three.js
 *   перекомпільовує шейдери).
 * - **Рух хмар**: вітер (сила > 0,25) зсуває UV на speed·0,00025 за тік уздовж кута −dir/360 оберта; паралакс за
 *   позицією камери (move ratio > 1).
 *
 * - **Блискавки** (`lightning.ts`): за «грозою» доріжки атмосфери — спалахи в кольорах вершин купола кожного шару.
 *
 * Гіпотези (не перевірено реверсом): відповідність пікселя карти (стовпець, рядок) вершині (a, b); напрям
 * обертання кутів; тік = 1/60 с; warp (викривлення UV) і дзеркальний купол у воді (`*water`) не відтворено.
 */
import * as THREE from 'three';
import type { Fsh, FshImage } from '../formats/fsh';
import { atmosphereAt, weatherAt, type Atmosphere, type SkyBin } from '../formats/skyBin';
import { skyLevel, type SkyLevel, type SkyRegion } from '../formats/skyTxt';
import { nearestSlice } from '../formats/slices';
import { fshTexture } from './crpScene';
import { LIGHTNING_CALLS, LightningPainter, Storm, ltmpLimits } from './lightning';

/**
 * Дальня площина основного виду, як в оригіналі: усі види створюються з n = 0,15, f = 700 (0x4672f0, типові 0x4677e0).
 * Світ обрізає дальність огляду D з `.key` (≤ 600, crpScene `update`), не ця площина. Поле `+0x120` виду (400,
 * дзеркало — 200) дальньою площиною не є.
 */
export const VIEW_DISTANCE = 700;
const SKY_NEAR = 0.15;
const SKY_FAR = 700;
const HORIZON_RADIUS = 400;
const GRID = 16;
/** Тіків гри за секунду (гіпотеза); у коді неба dt = тіки / 2. */
const TICKS = 60;
const TURN = Math.PI * 2;

let expFog = false;
/** Туман EXP замість EXP2 для `THREE.FogExp2` (глобально: сторінка NFS5 — лише ця гра). */
export function useExpFog(): void {
  if (expFog) return;
  expFog = true;
  THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
    'float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );',
    'float fogFactor = 1.0 - exp( - fogDensity * vFogDepth );',
  );
}

export interface SkyFiles {
  /** Розібраний `Sky/<Траса>.txt`. */
  levels: SkyLevel[];
  fsh: Fsh;
  bin: SkyBin;
  /** Центри слайсів траси (formats/slices.ts), у системі гри. */
  slices: Float32Array;
}

export interface TrackAtmosphere {
  /** Дальність виду світу, м (для camera.far). */
  viewDistance: number;
  /** Туман світу — призначити сцені траси (`scene.fog`). */
  fog: THREE.FogExp2;
  /** Стан у поточному кадрі (налагодження). */
  state: { slice: number; w: number; atmosphere: Atmosphere; background: THREE.Color };
  /**
   * Щокадру перед `render`: слайс камери, туман, кольори неба, рух хмар; `lightning` (типово true) — блискавки за
   * «грозою» доріжки атмосфери (false — без них).
   */
  update(camera: THREE.PerspectiveCamera, dt: number, lightning?: boolean): void;
  /** Гроза (налагодження: `storm.flash`, рівень, точка удару). */
  storm: Storm;
  /** Повний кадр: тло, прохід неба, очищення глибини, світ. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
}

interface Layer {
  mesh: THREE.Mesh;
  colors: THREE.BufferAttribute;
  uvs: THREE.BufferAttribute;
  mapA: FshImage | null;
  mapB: FshImage | null;
  index: number;
  wind: THREE.Vector2;
  painter: LightningPainter;
  /** Кольори вершин 0…255 (змішані A/B, з блискавкою). */
  raw: Float32Array;
}

const rgb = (c: [number, number, number]) => new THREE.Color(c[0] / 255, c[1] / 255, c[2] / 255);

/** Позиція вершини купола (i, j) у системі three.js (z дзеркально). */
function domeVertex(bin: SkyBin, i: number, j: number, out: THREE.Vector3): THREE.Vector3 {
  const { size, rotation, curvature, height, scale } = bin.dome;
  const a = -size / 2 + (i * size) / (GRID - 1);
  const b = -size / 2 + (j * size) / (GRID - 1);
  const c = Math.cos(rotation * TURN);
  const s = Math.sin(rotation * TURN);
  const x = a * c - b * s;
  const z = a * s + b * c;
  const y = height - curvature * (a * a + b * b);
  return out.set(x * scale, y * scale, -z * scale);
}

function domeGeometry(bin: SkyBin): THREE.BufferGeometry {
  const pos = new Float32Array(GRID * GRID * 3);
  const v = new THREE.Vector3();
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) domeVertex(bin, i, j, v).toArray(pos, (j * GRID + i) * 3);
  const idx: number[] = [];
  for (let j = 0; j < GRID - 1; j++)
    for (let i = 0; i < GRID - 1; i++) {
      const p = j * GRID + i;
      idx.push(p, p + 1, p + GRID, p + 1, p + GRID + 1, p + GRID);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function horizonMesh(bin: SkyBin, fsh: Fsh): THREE.Mesh | null {
  const tex = fsh.get('horz') ?? fsh.get('hor0');
  const hzcl = fsh.get('hzcl');
  if (!tex || !hzcl) return null;
  const h = bin.horizon;
  const cols = Math.max(1, h.cols);
  const rows = Math.max(1, h.rows);
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const hz = (column: number, row: number) => {
    const o = (row * hzcl.width + (((column % hzcl.width) + hzcl.width) % hzcl.width)) * 4;
    return [hzcl.rgba[o] / 255, hzcl.rgba[o + 1] / 255, hzcl.rgba[o + 2] / 255, hzcl.rgba[o + 3] / 255];
  };
  for (let i = 0; i < 16; i++) {
    const { tile, flip } = h.tiles[i];
    const c = tile % cols;
    const r = Math.floor(tile / cols);
    let u0 = c / cols;
    let u1 = (c + 1) / cols;
    if (flip) [u0, u1] = [u1, u0];
    const vTop = (r + 0.01) / rows;
    const vBot = (r + 0.98) / rows;
    const base = pos.length / 3;
    for (const [k, u] of [
      [i, u0],
      [i + 1, u1],
    ] as const) {
      const ang = (k / 16 + h.rotation) * TURN;
      const x = Math.sin(ang) * HORIZON_RADIUS;
      const z = Math.cos(ang) * HORIZON_RADIUS;
      pos.push(x, h.bottom + h.height, -z, x, h.bottom, -z);
      uv.push(u, vTop, u, vBot);
      col.push(...hz(k + h.colorOffset, 0), ...hz(k + h.colorOffset, 1));
    }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  const map = fshTexture(tex);
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  const m = new THREE.MeshBasicMaterial({
    map,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'горизонт';
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  return mesh;
}

const isNone = (n: string | undefined | null) => !n || /^none$/i.test(n);

export function buildAtmosphere(files: SkyFiles, quality = 'HIGH'): TrackAtmosphere {
  useExpFog();
  const { bin, fsh, slices } = files;
  const level = skyLevel(files.levels, quality);
  const sliceCount = Math.max(1, slices.length / 3);
  const skyScene = new THREE.Scene();
  const skyFog = new THREE.FogExp2(0x000000, 0);
  skyScene.fog = skyFog;
  const skyCamera = new THREE.PerspectiveCamera(60, 1, SKY_NEAR, SKY_FAR);
  const dome = domeGeometry(bin);
  const layers: Layer[] = [];
  const regions: SkyRegion[] = level?.regions ?? [];
  const nLayers = level ? Math.max(...regions.map((r) => r.maps.length), 0) : 0;
  const additive = level?.type === 'ADDITIVE';
  const limits = ltmpLimits(fsh.get('ltmp') ?? null);
  const storm = new Storm();
  let lightningAcc = 0;
  for (let k = 0; k < nLayers; k++) {
    const ra = regions[0];
    const rb = regions[1] ?? ra;
    const nameA = ra?.maps[k];
    const nameB = rb?.maps[k];
    const cloud = level!.type === 'MULTINORMAL' ? level!.clouds[k] : ra?.cloud;
    if (isNone(nameA) && isNone(nameB)) continue;
    if (level!.type === 'MULTINORMAL' && isNone(cloud)) continue;
    const mapA = isNone(nameA) ? null : fsh.get(nameA!);
    const mapB = isNone(nameB) ? mapA : fsh.get(nameB!) ?? mapA;
    const tex = !cloud || /^(flat|none)$/i.test(cloud) ? null : fsh.get(cloud);
    const g = dome.clone();
    const colors = new THREE.BufferAttribute(new Float32Array(GRID * GRID * 4), 4);
    const uvs = new THREE.BufferAttribute(new Float32Array(GRID * GRID * 2), 2);
    g.setAttribute('color', colors);
    g.setAttribute('uv', uvs);
    const map = tex ? fshTexture(tex) : null;
    const m = new THREE.MeshBasicMaterial({
      map,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      // Купол бачимо лише зсередини: без другого проходу three.js для прозорих двобічних (−1 виклик на шар).
      forceSinglePass: true,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.name = `небо ${k}: ${nameA}/${nameB} × ${cloud ?? 'flat'}`;
    mesh.renderOrder = k;
    mesh.frustumCulled = false;
    skyScene.add(mesh);
    layers.push({
      mesh, colors, uvs, mapA: mapA ?? mapB, mapB: mapB ?? mapA, index: k, wind: new THREE.Vector2(),
      painter: new LightningPainter(limits), raw: new Float32Array(GRID * GRID * 4),
    });
  }
  const horizon = horizonMesh(bin, fsh);
  if (horizon) skyScene.add(horizon);

  const fog = new THREE.FogExp2(0x000000, 0);
  // Тло: найвищий заданий рівень, не вищий за «high» (2).
  const bgLevel = [2, 1, 0].map((l) => bin.backgrounds[l]).find((b) => b) ?? null;
  const state = {
    slice: 0,
    w: 0,
    atmosphere: atmosphereAt(bin, 0, sliceCount),
    background: new THREE.Color(0, 0, 0),
  };
  const lerpRegion = (key: 'windSpeed' | 'windDir' | 'scaleX' | 'scaleY', k: number, w: number) => {
    const a = regions[0]?.[key][k] ?? 0;
    const b = (regions[1] ?? regions[0])?.[key][k] ?? a;
    return a + (b - a) * w;
  };
  const moveRatio = (w: number) => {
    const a = regions[0]?.moveRatio ?? 0;
    const b = (regions[1] ?? regions[0])?.moveRatio ?? a;
    return a + (b - a) * w;
  };

  const update = (camera: THREE.PerspectiveCamera, dt: number, lightning = true) => {
    const p = camera.getWorldPosition(new THREE.Vector3());
    // Система гри: z дзеркально.
    const gx = p.x;
    const gz = -p.z;
    state.slice = slices.length ? nearestSlice(slices, gx, p.y, gz) : 0;
    const w = (state.w = weatherAt(bin, state.slice, sliceCount));
    const atm = (state.atmosphere = atmosphereAt(bin, state.slice, sliceCount));
    skyFog.color.copy(rgb(atm.skyFogColor));
    skyFog.density = atm.skyFog > 3e-6 ? atm.skyFog : 0;
    fog.color.copy(rgb(atm.worldFogColor));
    fog.density = atm.worldFog > 3e-6 ? atm.worldFog : 0;
    if (bgLevel?.useSkyFog) state.background.copy(skyFog.color);
    else if (bgLevel) state.background.setRGB(...(bgLevel.a.map((a, i) => (a + (bgLevel.b[i] - a) * w) / 255) as [number, number, number]));
    const ticks = Math.min((dt * TICKS) / 2, 64);
    const M = moveRatio(w);
    const rot = bin.dome.rotation * TURN;
    // Блискавки: виклики з частотою LIGHTNING_CALLS, крок = тіки/2 за виклик.
    let calls = 0;
    if (lightning) {
      lightningAcc = Math.min(lightningAcc + dt * LIGHTNING_CALLS, 4);
      calls = Math.floor(lightningAcc);
      lightningAcc -= calls;
    }
    const callDt = TICKS / 2 / LIGHTNING_CALLS;
    for (let c = 0; c < calls; c++) storm.step(callDt, atm.storm);
    for (const L of layers) {
      // Кольори вершин: пікселі карт A і B (стовпець i, рядок j — гіпотеза), змішані вагою w.
      const raw = L.raw;
      const blend = () => {
        for (let n = 0; n < GRID * GRID; n++) {
          const a = L.mapA;
          const b = L.mapB;
          for (let c = 0; c < 4; c++) {
            const va = a ? a.rgba[n * 4 + c] : 0;
            const vb = b ? b.rgba[n * 4 + c] : va;
            raw[n * 4 + c] = va + (vb - va) * w;
          }
        }
      };
      // Під час спалаху карта береться зі знімка малювальника (змішування погоди заморожене).
      if (!L.painter.active) blend();
      for (let c = 0; c < calls; c++) L.painter.call(storm, raw, callDt);
      const ca = L.colors.array as Float32Array;
      for (let n = 0; n < ca.length; n++) ca[n] = raw[n] / 255;
      L.colors.needsUpdate = true;
      const Xs = lerpRegion('scaleX', L.index, w) || 1;
      const Ys = lerpRegion('scaleY', L.index, w) || 1;
      const speed = lerpRegion('windSpeed', L.index, w);
      if (speed > 0.25) {
        const alpha = (-lerpRegion('windDir', L.index, w) / 360) * TURN;
        const V = speed * 0.00025 * ticks;
        L.wind.x = (L.wind.x + Math.sin(alpha) * V) % 1;
        L.wind.y = (L.wind.y + Math.cos(alpha) * V) % 1;
      }
      let pu = 0;
      let pv = 0;
      if (M > 1) {
        const c = Math.cos(-rot);
        const s = Math.sin(-rot);
        const rx = gx * c - gz * s;
        const rz = gx * s + gz * c;
        const frac = (x: number) => x - Math.floor(x);
        pu = -frac(rx / (Xs * M));
        pv = frac(rz / (Ys * M));
      }
      const ua = L.uvs.array as Float32Array;
      for (let j = 0; j < GRID; j++)
        for (let i = 0; i < GRID; i++) {
          const n = j * GRID + i;
          ua[n * 2] = i / Xs + L.wind.x + pu;
          ua[n * 2 + 1] = j / Ys + L.wind.y + pv;
        }
      L.uvs.needsUpdate = true;
    }
  };

  const render = (renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) => {
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(state.background, 1);
    renderer.clear();
    skyCamera.fov = camera.fov;
    skyCamera.aspect = camera.aspect;
    skyCamera.updateProjectionMatrix();
    camera.getWorldQuaternion(skyCamera.quaternion);
    skyCamera.position.set(0, 0, 0);
    skyCamera.updateMatrixWorld();
    renderer.render(skyScene, skyCamera);
    renderer.clearDepth();
    renderer.render(scene, camera);
    renderer.autoClear = auto;
  };

  return { viewDistance: VIEW_DISTANCE, fog, state, update, render, storm };
}
