import * as THREE from 'three';
import { articleMeshes, articleTransform, meshLod, type Crp, type CrpArticle, type CrpMesh } from '../formats/crp';

/**
 * Водій машини: тіло, руки, ноги (ззовні) і кисті на кермі (з кабіни) — статті CRP машини з морфінгом вершин
 * (re/notes/nfs5/look.md §6с; реверс 0x43ae50, 0x438440, 0x4380d0, 0x43e120, 0x444e00).
 * - Варіант — тип статті під геометрією: тіло 9 (`DriverBody*`), руки й ноги 43 (`LeftArm*`/`RightArm*`/`Legs*`),
 *   кисті 56 (`LeftHand*`/`RightHand*`); тип вибирає індекс водія k (`driverTypes`). `LODDriver*` оригінал не малює.
 * - Кадр f рівня L — частина `vt` з інфо L | f << 4; позиція = кадр A + (кадр B − кадр A)·частка, нормалі — з кадру 0.
 * - Канал статті — `Base+0x4D`: 5 — ліва рука й кисть (кермо, 10 кадрів), 4 — права (кермо, перемикання 10–15,
 *   сигнал 16–19), 6 — тіло (бокове прискорення 0–4, гальмування 5, задній хід 6–7), 0 — без руху (ноги).
 * - Ззовні — тіло, руки, ноги; з кабіни — лише кисті (тіла, рук і ніг з кабіни оригінал не малює).
 */
export interface DriverPose {
  /** Кермо −1…1, додатне — ліворуч (як `steerUnits` порту). */
  steer: number;
  /** Бокове прискорення машини, м/с² (додатне — ліворуч; одиниці оригіналу — ГІПОТЕЗА). */
  lateral?: number;
  /** Поздовжнє прискорення, м/с² (від'ємне — гальмування). */
  accel?: number;
  /** Увімкнено задню передачу. */
  reverse?: boolean;
  /** Натиснуто сигнал. */
  horn?: boolean;
}

export type DriverView = 'outside' | 'cockpit' | 'none';

export interface CarDriver {
  /** Тіло, руки й ноги (видно ззовні); ім'я вузла `DriverBody` — за ним «Їзда» шукає голову для камери з кабіни. */
  body: THREE.Group;
  /** Кисті на кермі (видно лише з кабіни). */
  hands: THREE.Group;
  /** Почати рух правої руки до важеля: `seconds` — тривалість перемикання гри (анімація — удвічі довша). */
  shift(seconds: number): void;
  /** Щокадру: поза за керуванням, `dt` — с, `view` — що видно (ззовні тіло, з кабіни кисті). */
  update(pose: DriverPose, dt: number, view: DriverView): void;
  /** Поточні значення каналів (для перевірки): кермо, права рука, тіло. */
  channels(): { steer: number; right: number; body: number };
  /**
   * Кут, на який кисті «повертають» кермо при повному повороті (кермо = +1, кадр 0), радіани навколо осі `axis`
   * через `origin` (система групи машини) — середній зсув кистей по ободу від середнього кадру (4,5). Додатний —
   * у бік, у який `setCockpit` крутить кермо додатним кутом. null — кистей немає.
   */
  wheelTurn(origin: THREE.Vector3, axis: THREE.Vector3): number | null;
}

/**
 * Режим водія: `factory` — кар'єра Factory Driver (тип гри 9, `FEGAME_TYPE`): водії в шоломі (тіла 1/6) у гравця й
 * суперників; `normal` — решта режимів (швидкі перегони, нокаут, «Еволюція», тест-драйви, мережева гра).
 */
export type DriverMode = 'factory' | 'normal';

/**
 * Типи статей водія (0x43ae50, таблиця тіл 0x5cd5c4): геометрія → тип. k — портрет водія (cfg+0x150, ключ `.DRIVER`):
 * гравця — вибраний у профілі (`ALLdrivr.fsh`: 0–3 чоловіки M01–M04, 4–7 жінки F01–F04, 8 — не вибрано), суперника —
 * випадковий 0…7. Звичайні режими: k 0–3 → тіла 2–5, руки й ноги 2, кисті 1; 4–7 → тіла 10/8/9/7, 4, 2. Factory
 * Driver: k 0–3 → 1/1/2, 4–7 → 6/3/1. k = 8 — 1/1/1 у будь-якому режимі. Тіла 1 і 6 — у шоломі (геометрія: кругла
 * голова без обличчя; лише в режимі 9 і без портрета).
 */
export function driverTypes(k: number, mode: DriverMode = 'normal'): Map<number, number> {
  const i = Math.max(0, Math.min(8, Math.trunc(k)));
  if (mode === 'factory' && i < 8) return new Map(i < 4 ? [[9, 1], [43, 1], [56, 2]] : [[9, 6], [43, 3], [56, 1]]);
  const body = [2, 3, 4, 5, 10, 8, 9, 7, 1][i];
  const arms = i < 4 ? 2 : i < 8 ? 4 : 1;
  const hands = i < 4 ? 1 : i < 8 ? 2 : 1;
  return new Map([[9, body], [43, arms], [56, hands]]);
}

/** Випадковий портрет суперника (0x4eeda0: `rand() & 7`). */
export function randomDriver(): number {
  return Math.floor(Math.random() * 8);
}

/** Статті водія, які малюються (без `LODDriver*`). */
export const DRIVER_PART = /^(DriverBody|LeftArm|RightArm|Legs|LeftHand|RightHand)/;
const HAND = /^(LeftHand|RightHand)/;

/** Тік оригіналу для згладжування, Гц (ГІПОТЕЗА, як решта ефектів). */
const TICK_HZ = 64;

interface Morph {
  attr: THREE.BufferAttribute;
  hand: boolean;
  frames: Float32Array[];
  channel: number;
}

type Key = [a: number, b: number, f: number];

/** Послідовність ключових кадрів за час T: значення в момент t. */
class Sequence {
  t = 0;
  constructor(readonly keys: number[], readonly T: number, readonly hold: boolean) {}
  get done(): boolean {
    return this.t >= this.T;
  }
  key(): Key {
    const n = this.keys.length;
    const p = Math.min(1, this.t / this.T) * (n - 1);
    const i = Math.min(n - 1, Math.floor(p));
    return [this.keys[i], this.keys[Math.min(n - 1, i + 1)], p - i];
  }
}

const split = (x: number, max: number): Key => {
  const v = Math.max(0, Math.min(max, x));
  const a = Math.floor(v);
  return [a, a + 1, v - a];
};

/** Рука до важеля й назад за кошиком b = ⌊кермо⌋ (0x5cd2bc…): кадр 15 — на важелі. */
function shiftKeys(b: number): number[] {
  if (b <= 1) return [b, 10, 11, 12, 14, 15, 14, 12, 11, 10, b];
  if (b <= 3) return [b, 11, 12, 14, 15, 14, 12, 11, b];
  if (b <= 5) return [b, 12, 14, 15, 14, 12, b];
  return [b, 13, 15, 13, b];
}

/** Задній хід — поворот корпусу назад (0x5cd568): за кошиком нахилу 0…4. */
function reverseKeys(b: number): number[] {
  return [[0, 1, 2, 6, 7], [1, 2, 6, 7], [2, 6, 7], [3, 6, 7], [4, 6, 7]][Math.max(0, Math.min(4, b))];
}

/**
 * Зібрати водія зі статей `articles` (уже вибраних за стилем і `driverTypes`). `merge` — злиття сіток статті в одну
 * геометрію з матрицею (як у решти машини), `material` — матеріал за номером із `.crp`.
 */
export function buildCarDriver(
  crp: Crp,
  articles: CrpArticle[],
  merge: (meshes: CrpMesh[], matrix: THREE.Matrix4 | null) => THREE.BufferGeometry,
  material: (index: number) => THREE.Material,
): CarDriver {
  const body = new THREE.Group();
  body.name = 'DriverBody';
  const hands = new THREE.Group();
  hands.name = 'кисті водія';
  hands.visible = false;
  const morphs: Morph[] = [];
  const dv = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  for (const a of articles) {
    const name = a.name.trim();
    if (!DRIVER_PART.test(name)) continue;
    const lods = a.parts.filter((p) => p.tag === 'pr').map(meshLod);
    if (!lods.length) continue;
    const lod = lods.includes(1) ? 1 : Math.min(...lods);
    const base = a.parts.find((p) => p.tag === 'Base');
    const channel = base && base.length > 0x4d ? dv.getUint8(base.offset + 0x4d) : 0;
    const tr = articleTransform(crp, a, lod);
    const matrix = tr ? new THREE.Matrix4().fromArray(tr) : null;
    const frame0 = articleMeshes(crp, a, lod, 0);
    if (!frame0.length) continue;
    // Кадри — підряд до першого відсутнього (кількість примітивів і вершин та сама).
    const frames: CrpMesh[][] = [frame0];
    for (let f = 1; f < 32; f++) {
      const list = articleMeshes(crp, a, lod, f);
      if (list.length !== frame0.length || list.some((m, i) => m.positions.length !== frame0[i].positions.length)) break;
      frames.push(list);
    }
    const byMat = new Map<number, number[]>();
    frame0.forEach((m, i) => byMat.set(m.material, [...(byMat.get(m.material) ?? []), i]));
    const node = new THREE.Group();
    node.name = name;
    for (const [mi, idx] of byMat) {
      const geo = merge(idx.map((i) => frame0[i]), matrix);
      const mesh = new THREE.Mesh(geo, material(mi));
      node.add(mesh);
      if (frames.length < 2 || channel === 0) continue;
      const attr = geo.getAttribute('position') as THREE.BufferAttribute;
      attr.setUsage(THREE.DynamicDrawUsage);
      const list = frames.map((fr) => merge(idx.map((i) => fr[i]), matrix).getAttribute('position').array as Float32Array);
      morphs.push({ attr, hand: HAND.test(name), frames: list, channel });
      // Межі — з усіх кадрів (інакше рука на важелі «зникає» за відсіканням).
      const box = new THREE.Box3();
      for (const arr of list) box.union(new THREE.Box3().setFromArray(arr));
      geo.boundingBox = box;
      geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    }
    (HAND.test(name) ? hands : body).add(node);
  }

  // Стан каналів.
  let steerC = 4.5;
  let lat = 0;
  let lon = 0;
  let right: Sequence | null = null;
  let hornOn = false;
  let back: Sequence | null = null;
  let reverseOn = false;
  const maxFrame = (ch: number) => morphs.reduce((m, x) => (x.channel === ch ? Math.max(m, x.frames.length - 1) : m), 0);
  const maxSteer = Math.min(9, Math.max(maxFrame(5), 1));
  const maxBody = Math.min(4, Math.max(maxFrame(6), 1));
  const keys = new Map<number, Key>();

  const apply = () => {
    for (const m of morphs) {
      const k = keys.get(m.channel);
      if (!k) continue;
      const n = m.frames.length;
      const A = m.frames[Math.max(0, Math.min(n - 1, k[0]))];
      const B = k[1] < n ? m.frames[k[1]] : A;
      const out = m.attr.array as Float32Array;
      const f = k[2];
      for (let i = 0; i < out.length; i++) out[i] = A[i] + (B[i] - A[i]) * f;
      m.attr.needsUpdate = true;
    }
  };

  const driver: CarDriver = {
    body,
    hands,
    shift(seconds) {
      if (right && !right.done) return;
      right = new Sequence(shiftKeys(Math.floor(steerC)), Math.max(0.2, seconds * 2), false);
    },
    update(pose, dt, view) {
      body.visible = view === 'outside';
      hands.visible = view === 'cockpit';
      if (view === 'none') return;
      // Кадр 0 — кермо до кінця ліворуч (права рука вгорі), 9 — праворуч (звірено на 993).
      steerC = 4.5 - 4.5 * Math.max(-1, Math.min(1, pose.steer));
      // Згладжування прискорень за тіками (0x49f160): бокове 0,75/0,25, поздовжнє 0,9/0,1.
      const ticks = Math.min(16, dt * TICK_HZ);
      const ka = Math.pow(0.75, ticks);
      const kb = Math.pow(0.9, ticks);
      lat = lat * ka + (pose.lateral ?? 0) * (1 - ka);
      lon = lon * kb + (pose.accel ?? 0) * (1 - kb);
      // Сигнал: рука до центра керма за 0,125 с, далі тримає кадр 19.
      const b = Math.floor(steerC);
      const mid = b <= 4 ? 16 : b <= 6 ? 17 : 18;
      if (!!pose.horn !== hornOn) {
        hornOn = !!pose.horn;
        right = new Sequence(hornOn ? [b, mid, 19] : [19, mid, b], 0.125, hornOn);
      }
      if (right) right.t += dt;
      if (right && right.done && !right.hold) right = null;
      // Тіло: нахил від бокового прискорення (2 — рівно), гальмування — до кадру 5, задній хід — 6–7.
      const c6 = 2 - 0.1 * (Math.abs(lat) < 0.1 ? 0 : lat);
      if (!!pose.reverse !== reverseOn) {
        reverseOn = !!pose.reverse;
        const keysB = reverseKeys(Math.trunc(Math.max(0, Math.min(maxBody, c6))));
        back = new Sequence(reverseOn ? keysB : [...keysB].reverse(), 0.25, reverseOn);
      }
      if (back) back.t += dt;
      if (back && back.done && !back.hold) back = null;
      keys.set(5, split(steerC, maxSteer));
      keys.set(4, right ? right.key() : split(steerC, maxSteer));
      if (back) keys.set(6, back.key());
      else if (lon < -0.1) keys.set(6, [Math.floor(Math.max(0, Math.min(maxBody, c6))), 5, Math.min(1, 0.1 * -lon)]);
      else keys.set(6, split(c6, maxBody));
      apply();
    },
    wheelTurn(origin, axis) {
      const n = axis.clone().normalize();
      const ref = new THREE.Vector3(0, 1, 0).projectOnPlane(n);
      if (ref.lengthSq() < 1e-6) ref.set(1, 0, 0).projectOnPlane(n);
      ref.normalize();
      const side = new THREE.Vector3().crossVectors(n, ref);
      const centroid = (arr: Float32Array) => {
        const c = new THREE.Vector3();
        for (let i = 0; i < arr.length; i += 3) c.x += arr[i], c.y += arr[i + 1], c.z += arr[i + 2];
        return c.divideScalar(arr.length / 3).sub(origin);
      };
      const angle = (v: THREE.Vector3) => Math.atan2(v.dot(side), v.dot(ref));
      let sum = 0;
      let count = 0;
      for (const m of morphs) {
        if (!m.hand || m.frames.length < 10) continue;
        const mid = centroid(m.frames[4]).add(centroid(m.frames[5])).multiplyScalar(0.5);
        let d = angle(centroid(m.frames[0])) - angle(mid);
        d = Math.atan2(Math.sin(d), Math.cos(d));
        sum += d;
        count++;
      }
      // Обертання вузла керма кутом a — поворот на −a навколо осі (setCockpit: makeRotationZ(−a)).
      return count ? -sum / count : null;
    },
    channels: () => ({ steer: steerC, right: (keys.get(4) ?? [0, 0, 0])[0] + (keys.get(4) ?? [0, 0, 0])[2], body: (keys.get(6) ?? [0, 0, 0])[0] }),
  };
  // Початкова поза: кермо прямо, тіло рівно.
  driver.update({ steer: 0 }, 0, 'outside');
  return driver;
}
