/**
 * Краплі на лобовому склі — як `Porsche.exe` (re/notes/nfs5/look.md §6м; реверс 0x4577a0, 0x457920, 0x4582c0,
 * 0x458490, 0x4584f0, 0x4585d0, 0x458750, 0x457fd0), лише для виду з салону.
 *
 * - **Скло** — 4 точки запису `Wn` CRP машини (`Wndo`; u32 ×2, далі vec4 × count). Верх праворуч P0, верх ліворуч
 *   P1, низ ліворуч P2, низ праворуч P3; центр C; нормаль N = (P1−P0)×(P1−P2); «вгору по склу» U = N×(−1,0,0);
 *   ширина Wg = P0.x − P1.x (верх); висота Hg = |P1−P2| у yz; межі x ∈ C.x ± Wg/2, y ∈ C.y ± U.y·Hg/2; низ B =
 *   C − U·Hg/2; центр віяла F = C − U·Hg/4; коефіцієнт площі = min(1, Wg·Hg/1,3).
 * - **Кількість** N = trunc(round(min(1, дощ + сніг)·150)·площа), до 201; нових ≤ 5 за кадр. Народження — рівномірно
 *   по прямокутнику (B + U·r·Hg + (−1,0,0)·(r′·Wg − Wg/2)), вік 0, альфа = rand 0…255, напрям = цільовий; довжина й
 *   ширина **не скидаються** (успадковуються від попередньої краплі слоту — так в оригіналі).
 * - **Напрям**: віяло (не сніг і швидкість > 22,22 м/с) — від F; інакше вниз по склу (−U); сніг (дощ ≤ 0,5 і сніг ≥
 *   0,5) — без віяла. Щокадру d += (ціль − d)/60 (поки різниця ≥ 0,01). Краплі не їздять: вістря зсувається лише на
 *   −0,5·ΔL·d (трикутник росте симетрично).
 * - **Стадії за віком** (тіки 64 Гц, k — тіків за кадр): < 20 — ціль L = W = 0,025, швидкість 0,2; 20–40 — 0,0125,
 *   0,2; 40–60 — 0,0125, 0,03 (альфа → 255); 60–400 — 0,0125, 0,03, альфа → 0; ΔL = (ціль − L)·rate·k·0,5; альфа
 *   ±k за кадр. Зникає, коли вістря поза межами чи альфа < 15 (слот < N — нова крапля).
 * - **Малювання**: трикутник у площині скла — вістря P, основа P + d·L ± (d×N)·W; UV — половина `SPLT`
 *   (`Render/common.fsh`) по діагоналі, за парністю; колір білий з альфою краплі.
 * Змішування — адитивне SRCALPHA/ONE без запису глибини, текстура WRAP (реверс 0x5379f0, як опади). ГІПОТЕЗИ: швидкість — машини, а не зсуву камери.
 * Двірників в оригіналі немає.
 */
import * as THREE from 'three';
import type { Crp } from '../formats/crp';
import type { FshImage } from '../formats/fsh';
import { fshTexture } from './crpScene';

const TICK = 1 / 64;
const MAX = 201;
const FAN_SPEED = 22.22;
/** Стадії: [поріг віку, ціль L і W (вже ×0,5), rate, ціль альфи]. */
const STAGES: [number, number, number, number][] = [
  [0, 0.025, 0.2, 255],
  [20, 0.0125, 0.2, 255],
  [40, 0.0125, 0.03, 255],
  [60, 0.0125, 0.03, 0],
];
const FROZEN_AGE = 400;

/** Точки скла (`Wn`) у системі машини порту (z дзеркалено); null — немає. */
export function windshieldPoints(crp: Crp): THREE.Vector3[] | null {
  const m = crp.misc.find((x) => x.tag === 'Wn');
  if (!m || m.count < 4) return null;
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < m.count; i++) {
    const o = m.offset + 8 + i * 16;
    out.push(new THREE.Vector3(v.getFloat32(o, true), v.getFloat32(o + 4, true), -v.getFloat32(o + 8, true)));
  }
  return out;
}

export interface Glass {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  up: THREE.Vector3;
  width: number;
  height: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  bottom: THREE.Vector3;
  fan: THREE.Vector3;
  area: number;
}

/** Геометрія скла з 4 точок (0x457920). */
export function glassFrom(points: THREE.Vector3[]): Glass {
  const p = points.slice(0, 4).sort((a, b) => b.y - a.y);
  const top = p.slice(0, 2).sort((a, b) => b.x - a.x);
  const bot = p.slice(2, 4).sort((a, b) => b.x - a.x);
  const [P0, P1, P2] = [top[0], top[1], bot[1]];
  const center = new THREE.Vector3();
  for (const q of p) center.addScaledVector(q, 0.25);
  const normal = new THREE.Vector3().subVectors(P1, P0).cross(new THREE.Vector3().subVectors(P1, P2)).normalize();
  const up = new THREE.Vector3().crossVectors(normal, new THREE.Vector3(-1, 0, 0)).normalize();
  // Нормаль з дзеркаленим z має протилежний знак — «вгору» має дивитися вгору.
  if (up.y < 0) {
    up.negate();
    normal.negate();
  }
  const width = P0.x - P1.x;
  const height = Math.hypot(P1.y - P2.y, P1.z - P2.z);
  return {
    center,
    normal,
    up,
    width,
    height,
    xMin: center.x - width / 2,
    xMax: center.x + width / 2,
    yMin: center.y - (up.y * height) / 2,
    yMax: center.y + (up.y * height) / 2,
    bottom: center.clone().addScaledVector(up, -height / 2),
    fan: center.clone().addScaledVector(up, -height / 4),
    area: Math.min(1, (width * height) / 1.3),
  };
}

export interface RainDrops {
  /** Додати до групи машини (система машини). */
  object: THREE.Object3D;
  glass: Glass;
  /**
   * Щокадру: dt, с; дощ і сніг («опади 1/2» атмосфери); швидкість машини, м/с; `visible` — вид із салону
   * (оновлюються завжди, малюються лише в ньому).
   */
  update(dt: number, rain: number, snow: number, speed: number, visible: boolean): void;
  /** Активних крапель. */
  count(): number;
}

export function buildRainDrops(points: THREE.Vector3[], splt: FshImage | null, rand: () => number = Math.random): RainDrops {
  const glass = glassFrom(points);
  const tip = Array.from({ length: MAX }, () => new THREE.Vector3());
  const dir = Array.from({ length: MAX }, () => new THREE.Vector3());
  const len = new Float32Array(MAX);
  const wid = new Float32Array(MAX);
  const alpha = new Float32Array(MAX);
  const age = new Float32Array(MAX);
  const on = new Uint8Array(MAX);
  let n = 0;
  let target = 0;
  let ticks = 0;
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(MAX * 9), 3);
  const col = new THREE.BufferAttribute(new Float32Array(MAX * 12).fill(1), 4);
  pos.setUsage(THREE.DynamicDrawUsage);
  col.setUsage(THREE.DynamicDrawUsage);
  const uv = new Float32Array(MAX * 6);
  for (let i = 0; i < MAX; i++) uv.set(i % 2 ? [0, 1, 0, 0, 1, 1] : [1, 0, 1, 1, 0, 0], i * 6);
  geo.setAttribute('position', pos);
  geo.setAttribute('color', col);
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setDrawRange(0, 0);
  let map: THREE.Texture | null = null;
  if (splt) {
    map = fshTexture(splt);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
  }
  const mat = new THREE.MeshBasicMaterial({
    map,
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'краплі на склі';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.raycast = () => {};
  mesh.visible = false;

  const goal = new THREE.Vector3();
  const side = new THREE.Vector3();
  const goalOf = (i: number, fan: boolean, out: THREE.Vector3) =>
    fan ? out.subVectors(tip[i], glass.fan).normalize() : out.copy(glass.up).negate();
  const spawn = (i: number, fan: boolean) => {
    tip[i]
      .copy(glass.bottom)
      .addScaledVector(glass.up, rand() * glass.height)
      .add(new THREE.Vector3(-(rand() * glass.width - glass.width / 2), 0, 0));
    age[i] = 0;
    alpha[i] = Math.floor(rand() * 256);
    goalOf(i, fan, dir[i]);
    on[i] = 1;
  };
  let lastI = -1;

  return {
    object: mesh,
    glass,
    count: () => on.reduce((a, b) => a + b, 0),
    update(dt, rain, snow, speed, visible) {
      ticks += dt / TICK;
      const k = Math.min(10, Math.floor(ticks));
      ticks -= Math.floor(ticks);
      const I = Math.min(1, rain + snow);
      if (I !== lastI) {
        target = Math.min(MAX, Math.trunc(Math.round(I * 150) * glass.area));
        lastI = I;
      }
      const snowMode = rain <= 0.5 && snow >= 0.5;
      const fan = !snowMode && speed > FAN_SPEED;
      for (let add = 0; n < target && add < 5; add++) spawn(n++, fan);
      while (n > target && n > 0 && !on[n - 1]) n--;
      const a = pos.array as Float32Array;
      const c = col.array as Float32Array;
      let drawn = 0;
      for (let i = 0; i < n; i++) {
        if (!on[i]) continue;
        // Поворот напряму — раз за кадр.
        goalOf(i, fan, goal);
        const d = dir[i];
        if (Math.abs(goal.x - d.x) >= 0.01 || Math.abs(goal.y - d.y) >= 0.01 || Math.abs(goal.z - d.z) >= 0.01)
          d.addScaledVector(goal.sub(d), 1 / 60);
        else d.copy(goal);
        if (age[i] < FROZEN_AGE && k > 0) {
          let s = STAGES[0];
          for (const st of STAGES) if (age[i] >= st[0]) s = st;
          const dl = (s[1] - len[i]) * s[2] * k * 0.5;
          len[i] += dl;
          wid[i] += (s[1] - wid[i]) * s[2] * k * 0.5;
          tip[i].addScaledVector(d, -0.5 * dl);
          alpha[i] = s[3] > alpha[i] ? Math.min(s[3], alpha[i] + k) : Math.max(s[3], alpha[i] - k);
          age[i] += k;
        }
        const p = tip[i];
        if (p.x < glass.xMin || p.x > glass.xMax || p.y < glass.yMin || p.y > glass.yMax || alpha[i] < 15) {
          if (i < target) spawn(i, fan);
          else {
            on[i] = 0;
            continue;
          }
        }
        side.crossVectors(d, glass.normal).multiplyScalar(wid[i]);
        const o = drawn * 9;
        const bx = p.x + d.x * len[i];
        const by = p.y + d.y * len[i];
        const bz = p.z + d.z * len[i];
        a.set([p.x, p.y, p.z, bx + side.x, by + side.y, bz + side.z, bx - side.x, by - side.y, bz - side.z], o);
        const al = alpha[i] / 255;
        for (let v = 0; v < 3; v++) c[drawn * 12 + v * 4 + 3] = al;
        drawn++;
      }
      pos.needsUpdate = true;
      col.needsUpdate = true;
      geo.setDrawRange(0, drawn * 3);
      mesh.visible = visible && drawn > 0;
    },
  };
}
