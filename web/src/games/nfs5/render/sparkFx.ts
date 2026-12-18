import * as THREE from 'three';
import type { ParticleSystem } from '../formats/particles';
import { ParticleSim } from './particleSystem';

/**
 * Іскри машин — система `CSPK` («CAR: Sparks», `Render/carpart.ini`); re/notes/nfs5/look.md §6д-2.
 * - Коли (`0x40f740`, щотіку 32 Гц, кожна машина гонки): запис удару виду 0x40000 (стіна `.edg` — і лобовий удар, і
 *   тертя) або 0x30000 (кузов перекинутої чи нахиленої машини об землю) із силою понад 1,5. Удари об машини й предмети
 *   (вид 0x50000) дають лише звук. Від поверхні й матеріалу стіни іскри не залежать.
 * - Де й куди (`0x43f4c0`): точка контакту; вісь швидкості — −0,1·швидкість машини, розкид — уздовж однієї осі,
 *   перпендикулярної до руху (обидві осі розкиду однакові). Частинки живуть відносно машини (їдуть разом із нею).
 * - Скільки: одноразова система (flags 2) народжує 2 тіки по ≈ 4,3; кожен новий контакт запускає її знову, тож
 *   тертя дає безперервний потік, не більше 40 на машину.
 * - Вигляд (`0x454ec0`, flags 4): не білборд, а тонкий трикутник P + (0; 0,025; 0) → P − 3·v → P без текстури,
 *   адитивно; глибина зсунута до камери на −zbias/32768 = 1,22 м (`0x454430` → `0x537a60`: зсув ∝ 1/d², тобто сталий у
 *   метрах; ГІПОТЕЗА — множник 1/32768, див. §6ч) — дорога й край кузова іскор не ховають.
 * Усі машини — один меш і один виклик малювання; без живих іскор меш схований.
 */

/** Поріг сили удару (`0x5b246c`). */
export const SPARK_FORCE = 1.5;
/** Частка швидкості машини у швидкості іскор (`0x5b2444`). */
const BACK = -0.1;
/** Довжина штриха в тіках (`0x5b2600`) і висота його початку, м (`0x5b26dc`). */
const TRAIL = 3;
const THICK = 0.025;

/** Останній контакт машини за тік фізики (`car+0x430…0x448`). */
export interface SparkContact {
  x: number;
  y: number;
  z: number;
  force: number;
}

/** Машина для іскор: центр і швидкість фізики, контакт цього тіку, вузол моделі (де малювати). */
export interface SparkCar {
  pos: ArrayLike<number>;
  vel: ArrayLike<number>;
  spark?: SparkContact | null;
}

const UP = new THREE.Vector3(0, 1, 0);
const vel = new THREE.Vector3();
const side = new THREE.Vector3();

/** Іскри однієї машини: координати частинок — відносно її центру, осі — світові. */
export class SparkSim extends ParticleSim {
  /** Запуск від контакту (`0x43f4c0` + скидання лічильника `0x454420`); слабкий контакт — нічого. */
  hit(c: SparkContact, pos: ArrayLike<number>, v: ArrayLike<number>): boolean {
    if (!(c.force > SPARK_FORCE)) return false;
    this.origin.set(c.x - pos[0], c.y - pos[1], c.z - pos[2]);
    vel.set(v[0], v[1], v[2]);
    this.axis.copy(vel).multiplyScalar(BACK);
    side.copy(UP);
    if (Math.abs(vel.x) < 0.01 && Math.abs(vel.z) < 0.01) side.x = 0.015;
    side.cross(vel).cross(vel).normalize();
    this.sideX.copy(side);
    this.sideZ.copy(side);
    this.restart();
    return true;
  }

  /** Тік гри; одноразова система гасне після periodOn (0x454c30: flags 2), далі вмикає лише новий контакт. */
  override tick(): void {
    super.tick();
    if (this.phase > this.sys.periodOn) this.intensity = 0;
  }

  /** Записати штрихи (3 вершини на іскру) з вершини `at`; центр машини — `base`. Повертає число іскор. */
  writeStreaks(pos: Float32Array, col: Float32Array, at: number, base: THREE.Vector3): number {
    const n = Math.min(this.parts.length, Math.floor(pos.length / 3 - at) / 3);
    let o = at * 3;
    for (let k = 0; k < n; k++) {
      const p = this.parts[k];
      const x = base.x + p.x, y = base.y + p.y, z = base.z + p.z;
      pos[o] = x;
      pos[o + 1] = y + THICK;
      pos[o + 2] = z;
      pos[o + 3] = x - TRAIL * p.vx;
      pos[o + 4] = y - TRAIL * p.vy;
      pos[o + 5] = z - TRAIL * p.vz;
      pos[o + 6] = x;
      pos[o + 7] = y;
      pos[o + 8] = z;
      o += 9;
      const c = (at + k * 3) * 4;
      this.color(p.age, col, c);
      col.copyWithin(c + 4, c, c + 4);
      col.copyWithin(c + 8, c, c + 4);
    }
    return n;
  }
}

export class SparkFx {
  readonly object: THREE.Mesh;
  private readonly sims: SparkSim[];
  private readonly pos: Float32Array;
  private readonly col: Float32Array;

  /** `cars` — машини з іскрами; `roots` — вузли їхніх моделей (згладжене положення кадру). */
  constructor(sys: ParticleSystem, private readonly cars: SparkCar[], private readonly roots: THREE.Object3D[], detail = 1) {
    this.sims = cars.map(() => new SparkSim(sys, detail));
    const verts = 3 * this.sims.reduce((n, s) => n + s.max, 0);
    this.pos = new Float32Array(verts * 3);
    this.col = new Float32Array(verts * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('pColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.object = new THREE.Mesh(g, streakMaterial(-sys.zBias / 32768));
    this.object.name = 'sparks';
    this.object.frustumCulled = false;
    this.object.renderOrder = 3;
    this.object.visible = false;
    this.object.raycast = () => {};
  }

  /** Тік фізики (32 Гц), після руху машин. */
  step(): void {
    for (let i = 0; i < this.sims.length; i++) {
      const s = this.sims[i], c = this.cars[i];
      if (c.spark) s.hit(c.spark, c.pos, c.vel);
      if (s.intensity > 0 || s.alive > 0) s.tick();
    }
  }

  /** Щокадру: буфер малювання (нічого не робить, коли іскор немає). */
  update(): void {
    const n = this.alive();
    this.object.visible = n > 0;
    if (!n) return;
    let k = 0;
    this.sims.forEach((s, i) => {
      if (s.alive) k += s.writeStreaks(this.pos, this.col, k * 3, this.roots[i].position);
    });
    const g = this.object.geometry;
    g.setDrawRange(0, k * 3);
    for (const [name, size] of [['position', 3], ['pColor', 4]] as const) {
      const a = g.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, k * 3 * size);
      a.needsUpdate = true;
    }
  }

  alive(): number {
    let n = 0;
    for (const s of this.sims) n += s.alive;
    return n;
  }

  dispose(): void {
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
  }
}

/** Штрихи: колір вершин; `pull` — зсув глибини до камери, м (на екрані положення не міняється). */
function streakMaterial(pull: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { pull: { value: pull } },
    vertexShader: `
      attribute vec4 pColor;
      uniform float pull;
      varying vec4 vColor;
      void main() {
        vColor = pColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // Глибина — як у точки, ближчої на pull (не ближче половини відстані: інакше різала б ближня площина).
        if (mv.z < 0.0) {
          vec4 near = projectionMatrix * vec4(mv.xy, min(mv.z + pull, mv.z * 0.5), 1.0);
          gl_Position.z = near.z / near.w * gl_Position.w;
        }
      }`,
    fragmentShader: `
      varying vec4 vColor;
      void main() { gl_FragColor = vColor; }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneFactor,
  });
}
