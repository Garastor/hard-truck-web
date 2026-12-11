/**
 * Опади — дощ і сніг навколо камери, як `Porsche.exe` (re/notes/nfs5/look.md §6м; реверс 0x458c90, 0x4567d0,
 * 0x457040, 0x4565f0): дві незалежні системи частинок у рамці камери, кількість — від інтенсивності з доріжки
 * атмосфери («опади 1» — дощ, «опади 2» — сніг, `formats/skyBin.ts`), альфа від неї не залежить.
 * - Частинка — трикутник (половина квада): парна P, P+R+U, P+U (UV 0,0 / 1,1 / 0,1), непарна P, P+R, P+R+U
 *   (0,0 / 1,0 / 1,1); U — світове «униз» × 0,2 (сніг) / 0,5 (дощ), R — горизонталь ⟂ погляду, 0,2 м. Смуги
 *   завжди вертикальні у світі, від швидкості не тягнуться.
 * - Об'єм у системі камери (x праворуч, y угору, z уперед): x −15…15, y −3…10, z 1…30 (сніг) / 2,5…15 (дощ).
 *   Нижче y −3 — нагору (y 10 − 0,01) з новими x, z; за x чи z — з протилежного боку з новими іншими.
 *   Обгорнулося за кадр > половини (і > 20) — усі заново розкидаються (телепорт).
 * - Частинки нерухомі у світі й падають з вітром (тік 1/64 с): сніг (0,01, −0,04, 0), дощ (0, −0,8, 0) за тік;
 *   пориви: старт з імовірністю 0,0015 за тік, g += 0,004 до 1, далі −0,0015 до 0; швидкість = база·(1−g) +
 *   порив·g, порив — сніг (0,02, −0,02, 0,15), дощ (0, −0,32, 0).
 * - Кількість n = round(інтенсивність·max − 0,5), n < 3 — 0; max за деталізацією 60/140/220/300; нових ≤ 20 за кадр
 *   (нагорі, при швидкості камери > 45 м/с — на дальній межі z); зайві зникають лише при обгортанні (n = 0 і
 *   > 45 м/с — одразу всі).
 * - Текстури `Render/particle.fsh` `rain`/`snow` (16×16; `rai0..3`/`sno0..3` у файлі немає), колір вершин білий.
 * - Змішування (реверс 0x5379f0 → THRASH 0x38 = 1, 0x537870(0)): **адитивне** SRCALPHA/ONE, без запису глибини (з
 *   перевіркою), без відсікання граней, туман світу діє; текстура WRAP, білінійна, без mip-рівнів — на ребрі u = 0/1
 *   стовпці 0 і 15 зливаються в штрих ≈ 1,5 тексела (≈ 2 см).
 * Не відтворено: тріпотіння снігу (зсуви в
 * кілька сантиметрів), краплі на склі (`SPLT`), блискавки в текстурі хмар.
 */
import * as THREE from 'three';
import type { Fsh } from '../formats/fsh';
import { fshTexture } from './crpScene';

const TICK = 1 / 64;
/** Найбільша кількість частинок за деталізацією 0…3 (0x44ed10). */
export const PRECIP_MAX = [60, 140, 220, 300];
const FAST = 45;

interface Kind {
  name: 'rain' | 'snow';
  zMin: number;
  zMax: number;
  len: number;
  base: THREE.Vector3;
  gust: THREE.Vector3;
}
const KINDS: Kind[] = [
  { name: 'rain', zMin: 2.5, zMax: 15, len: 0.5, base: new THREE.Vector3(0, -0.8, 0), gust: new THREE.Vector3(0, -0.32, 0) },
  // Вітер снігу — уздовж x і z системи світу оригіналу (z у порту дзеркалено).
  { name: 'snow', zMin: 1, zMax: 30, len: 0.2, base: new THREE.Vector3(0.01, -0.04, 0), gust: new THREE.Vector3(0.02, -0.02, -0.15) },
];
const X_MIN = -15;
const X_MAX = 15;
const Y_MIN = -3;
const Y_MAX = 10;
const CAP = PRECIP_MAX[3];

class System {
  readonly mesh: THREE.Mesh;
  private readonly local: Float32Array = new Float32Array(CAP * 3);
  private n = 0;
  private g = 0;
  private rising = false;
  private ticks = 0;
  private readonly pos: THREE.BufferAttribute;
  private readonly vel = new THREE.Vector3();
  constructor(private readonly k: Kind, tex: THREE.Texture | null) {
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(CAP * 9), 3);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    const uv = new Float32Array(CAP * 6);
    for (let i = 0; i < CAP; i++) uv.set(i % 2 ? [0, 0, 1, 0, 1, 1] : [0, 0, 1, 1, 0, 1], i * 6);
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      // Порядок трикутників не важливий: без другого проходу для прозорих двобічних.
      forceSinglePass: true,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = `опади ${k.name}`;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.raycast = () => {};
  }
  private place(i: number, top: boolean, far: boolean): void {
    const l = this.local;
    l[i * 3] = X_MIN + Math.random() * (X_MAX - X_MIN);
    l[i * 3 + 1] = top ? Y_MAX - 0.01 : Y_MIN + Math.random() * (Y_MAX - Y_MIN);
    l[i * 3 + 2] = far ? this.k.zMax - 0.01 : this.k.zMin + Math.random() * (this.k.zMax - this.k.zMin);
  }
  /**
   * `delta` — зсув частинок у системі камери за кадр (рух світу відносно камери + вітер), `rot` — відносний
   * поворот камери (стара система → нова).
   */
  step(dt: number, intensity: number, max: number, speed: number, deltaWorld: THREE.Vector3, toCam: THREE.Matrix3, prevToNew: THREE.Matrix3): void {
    // Пориви й вітер (тік 1/64 с).
    this.ticks += dt / TICK;
    while (this.ticks >= 1) {
      this.ticks -= 1;
      if (!this.rising && this.g <= 0 && Math.random() < 0.0015) this.rising = true;
      if (this.rising) {
        this.g = Math.min(1, this.g + 0.004);
        if (this.g >= 1) this.rising = false;
      } else this.g = Math.max(0, this.g - 0.0015);
    }
    this.vel.copy(this.k.base).multiplyScalar(1 - this.g).addScaledVector(this.k.gust, this.g).multiplyScalar(dt / TICK);
    const move = this.vel.add(deltaWorld).applyMatrix3(toCam);
    let target = Math.round(intensity * max - 0.5);
    if (target < 3) target = 0;
    if (target === 0 && speed > FAST) this.n = 0;
    const l = this.local;
    const v = new THREE.Vector3();
    let wrapped = 0;
    for (let i = 0; i < this.n; i++) {
      v.fromArray(l, i * 3).applyMatrix3(prevToNew).add(move);
      let out = false;
      if (v.y < Y_MIN) {
        v.set(X_MIN + Math.random() * (X_MAX - X_MIN), Y_MAX - 0.01, this.k.zMin + Math.random() * (this.k.zMax - this.k.zMin));
        out = true;
      } else if (v.x < X_MIN || v.x > X_MAX) {
        v.x = v.x < X_MIN ? X_MAX - 0.01 : X_MIN + 0.01;
        v.y = Y_MIN + Math.random() * (Y_MAX - Y_MIN);
        v.z = this.k.zMin + Math.random() * (this.k.zMax - this.k.zMin);
        out = true;
      } else if (v.z < this.k.zMin || v.z > this.k.zMax) {
        v.z = v.z < this.k.zMin ? this.k.zMax - 0.01 : this.k.zMin + 0.01;
        v.x = X_MIN + Math.random() * (X_MAX - X_MIN);
        v.y = Y_MIN + Math.random() * (Y_MAX - Y_MIN);
        out = true;
      }
      if (out) {
        wrapped++;
        // Зайві зникають лише при обгортанні: на місце цієї — остання.
        if (this.n > target) {
          this.n--;
          l.copyWithin(i * 3, this.n * 3, this.n * 3 + 3);
          i--;
          continue;
        }
      }
      v.toArray(l, i * 3);
    }
    if (this.n > 20 && wrapped * 2 > this.n) for (let i = 0; i < this.n; i++) this.place(i, false, false);
    for (let add = 0; this.n < target && add < 20; add++) this.place(this.n++, true, speed > FAST);
  }
  /** Трикутники у світі для камери. */
  build(camera: THREE.Camera, right: THREE.Vector3, down: THREE.Vector3): void {
    const a = this.pos.array as Float32Array;
    const p = new THREE.Vector3();
    const r = right.clone().multiplyScalar(0.2);
    const u = down.clone().multiplyScalar(this.k.len);
    for (let i = 0; i < this.n; i++) {
      p.fromArray(this.local, i * 3);
      p.z = -p.z; // уперед камери three.js — −z
      p.applyMatrix4(camera.matrixWorld);
      const o = i * 9;
      const set = (k: number, x: number, y: number, z: number) => {
        a[o + k * 3] = x;
        a[o + k * 3 + 1] = y;
        a[o + k * 3 + 2] = z;
      };
      set(0, p.x, p.y, p.z);
      if (i % 2) {
        set(1, p.x + r.x, p.y + r.y, p.z + r.z);
        set(2, p.x + r.x + u.x, p.y + r.y + u.y, p.z + r.z + u.z);
      } else {
        set(1, p.x + r.x + u.x, p.y + r.y + u.y, p.z + r.z + u.z);
        set(2, p.x + u.x, p.y + u.y, p.z + u.z);
      }
    }
    this.pos.needsUpdate = true;
    this.pos.clearUpdateRanges();
    this.pos.addUpdateRange(0, this.n * 9);
    this.mesh.geometry.setDrawRange(0, this.n * 3);
    this.mesh.visible = this.n > 0;
  }
  get count(): number {
    return this.n;
  }
}

export interface Precipitation {
  /** Додати до сцени. */
  object: THREE.Object3D;
  /**
   * Щокадру після руху камери: інтенсивності дощу («опади 1») і снігу («опади 2») з доріжки атмосфери,
   * деталізація 0…3 (типово 3 — 300 частинок).
   */
  update(camera: THREE.Camera, dt: number, rain: number, snow: number, detail?: number): void;
  /** Кількість частинок [дощ, сніг] — для перевірки. */
  counts(): [number, number];
}

export function buildPrecipitation(particleFsh: Fsh): Precipitation {
  const tex = (name: string) => {
    const im = particleFsh.images.find((i) => i.name.trim() === name);
    if (!im) return null;
    const t = fshTexture(im);
    // WRAP, як оригінал: на ребрі білінійний фільтр зливає лівий і правий стовпці в штрих.
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    // Без mip-рівнів (у файлі їх немає): тонка смуга дощу (1 піксель із 16) у mip-рівнях розмивалася до невидимої.
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    return t;
  };
  const systems = KINDS.map((k) => new System(k, tex(k.name)));
  const object = new THREE.Group();
  object.name = 'опади';
  for (const s of systems) object.add(s.mesh);
  const prevPos = new THREE.Vector3();
  const prevRot = new THREE.Matrix3();
  let first = true;
  const camPos = new THREE.Vector3();
  const camQ = new THREE.Quaternion();
  const rot = new THREE.Matrix4();
  // Система камери оригіналу: x праворуч, y угору, z уперед (three.js — уперед −z).
  const flip = new THREE.Matrix3().set(1, 0, 0, 0, 1, 0, 0, 0, -1);
  const camToWorld = new THREE.Matrix3();
  const worldToCam = new THREE.Matrix3();
  const prevToNew = new THREE.Matrix3();
  const delta = new THREE.Vector3();
  const right = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);
  const fwd = new THREE.Vector3();
  return {
    object,
    counts: () => [systems[0].count, systems[1].count],
    update(camera, dt, rain, snow, detail = 3) {
      camera.updateMatrixWorld();
      camera.matrixWorld.decompose(camPos, camQ, delta);
      rot.makeRotationFromQuaternion(camQ);
      camToWorld.setFromMatrix4(rot).multiply(flip);
      worldToCam.copy(camToWorld).transpose();
      if (first) {
        prevPos.copy(camPos);
        prevRot.copy(camToWorld);
        first = false;
      }
      // Стара система камери → нова: світ = prevRot·l, нова l' = worldToCam·світ.
      prevToNew.copy(worldToCam).multiply(prevRot);
      delta.copy(prevPos).sub(camPos);
      const speed = dt > 0 ? delta.length() / dt : 0;
      const max = PRECIP_MAX[Math.max(0, Math.min(3, detail))];
      const intensities = [rain, snow];
      systems.forEach((s, i) => s.step(dt, intensities[i], max, speed, delta, worldToCam, prevToNew));
      prevPos.copy(camPos);
      prevRot.copy(camToWorld);
      // R — горизонталь ⟂ погляду.
      camera.getWorldDirection(fwd);
      right.set(-fwd.z, 0, fwd.x);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      right.normalize();
      for (const s of systems) s.build(camera, right, down);
    },
  };
}
