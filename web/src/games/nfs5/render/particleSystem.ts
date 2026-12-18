import * as THREE from 'three';
import type { ParticleSystem } from '../formats/particles';
import type { Fsh } from '../formats/fsh';
import { fshTexture } from './crpScene';

/**
 * Частинки за `Render/*.ini` (re/notes/nfs5/look.md §6д, реверс 0x454250, 0x454430, 0x454860, 0x454c30).
 * Емітер живе в тіках (машина — 32 Гц): частинок за тік = numparticles / lifetime × інтенсивність; народжена —
 * у точці емітера ± emit.x/z, швидкість (м/тік) = вісь × (emit.y ± randemit.y) ± randemit.x/z; за тік pos += v,
 * v.y −= (weight ± randweight)·0,005, v.x/z ×= airFriction. Колір — ключі color за життям (numstates), розмір —
 * лінійно startsize → endsize (сторона, м), обертання — t·(±randrotation) обертів. Білборди без запису глибини,
 * без сортування; blendmode 0 — альфа, 1 — адитивно, 2 — затемнення dst·(1 − α); альфа-тест 1/255.
 */
export const PARTICLE_TICK = 1 / 32;
const GRAVITY = 0.005;

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  g: number;
  rot: number;
}

const rnd = (a: number) => (Math.random() * 2 - 1) * a;

/**
 * Симуляція одного емітера (0x454250, 0x454860, 0x454c30) без малювання: частинки машини малює `ParticleEmitter`
 * (свій буфер), частинки траси — спільні пакети (render/trackParticles.ts).
 */
export class ParticleSim {
  /** Точка народження (світ). */
  readonly origin = new THREE.Vector3();
  /** Вісь початкової швидкості (типово вгору). */
  readonly axis = new THREE.Vector3(0, 1, 0);
  /** Осі розкиду randemit.x і randemit.z (0x454860: вісь `ef`+0x18 і добуток осей; у машини — x і z світу). */
  readonly sideX = new THREE.Vector3(1, 0, 0);
  readonly sideZ = new THREE.Vector3(0, 0, 1);
  /** Інтенсивність народження (0 — не народжує; наявні частинки доживають). */
  intensity = 0;
  protected parts: Particle[] = [];
  private acc = 0;
  /** Лічильник тіків для periodOn/periodOff (+0xC емітера). */
  protected phase = 0;
  readonly max: number;
  private readonly rate: number;

  constructor(
    readonly sys: ParticleSystem,
    /** Частка частинок за якістю (гра: 0, 100/256, 200/256, 1). */
    detail = 1,
  ) {
    this.max = Math.max(0, Math.floor(sys.count * detail));
    // Частинок за тік (0x454250): з паузами periodOn/periodOff — на час горіння припадає більше.
    const life = Math.max(1, sys.lifetime), on = sys.periodOn, off = sys.periodOff;
    if (off === 0 || life < on) this.rate = this.max / life;
    else if (on + off < life) this.rate = this.max / ((life / (on + off)) * Math.max(1, on));
    else this.rate = this.max / Math.max(1, on);
  }

  /** Запуск одноразової системи наново (vtable+0xC, 0x454420): лічильник фази — з нуля. */
  restart(): void {
    this.phase = 0;
    this.intensity = 1;
  }

  /** Колір частинки віком `age` тіків (RGBA 0…1) у `out` з `o`. */
  protected color(age: number, out: Float32Array, o: number): void {
    colorAt(this.sys, age / Math.max(1, this.sys.lifetime), out, o);
  }

  get alive(): number {
    return this.parts.length;
  }

  /** Один тік гри. */
  tick(): void {
    const s = this.sys;
    const life = Math.max(1, s.lifetime);
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      if (++p.age > life) {
        this.parts.splice(i, 1);
        continue;
      }
      p.x += p.vx;
      p.y += p.vy;
      p.z += p.vz;
      p.vy -= p.g;
      if (s.airFriction < 1) {
        p.vx *= s.airFriction;
        p.vz *= s.airFriction;
      }
    }
    // Пауза periodOff (0x454c30): народжує, поки лічильник ≤ periodOn; після on + off — новий цикл.
    if (s.periodOff > 0 && this.phase > s.periodOn) {
      if (this.phase > s.periodOn + s.periodOff) this.phase -= s.periodOn + s.periodOff;
      else this.phase++;
      return;
    }
    this.phase++;
    if (this.intensity <= 0 || this.max === 0) {
      this.acc = 0;
      return;
    }
    this.acc += this.rate * this.intensity;
    while (this.acc >= 1) {
      this.acc -= 1;
      if (this.parts.length >= this.max) continue;
      const sp = s.emit[1] + rnd(s.randEmit[1]);
      const rx = rnd(s.randEmit[0]), rz = rnd(s.randEmit[2]);
      const a = this.axis, sx = this.sideX, sz = this.sideZ;
      this.parts.unshift({
        x: this.origin.x + rnd(s.emit[0]),
        y: this.origin.y,
        z: this.origin.z + rnd(s.emit[2]),
        vx: a.x * sp + sx.x * rx + sz.x * rz,
        vy: a.y * sp + sx.y * rx + sz.y * rz,
        vz: a.z * sp + sx.z * rx + sz.z * rz,
        age: 0,
        g: (s.weight + rnd(s.randWeight)) * GRAVITY,
        rot: rnd(s.randRotation),
      });
    }
  }

  /** Записати живі частинки в буфери з позиції `at`; повертає, скільки записано. */
  write(pos: Float32Array, col: Float32Array, size: Float32Array, rot: Float32Array, at: number): number {
    const s = this.sys;
    const life = Math.max(1, s.lifetime);
    const n = Math.min(this.parts.length, size.length - at);
    for (let k = 0; k < n; k++) {
      const p = this.parts[k];
      const i = at + k;
      const t = p.age / life;
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z;
      colorAt(s, t, col, i * 4);
      size[i] = s.startSize + t * (s.endSize - s.startSize);
      rot[i] = ((t * p.rot) % 1) * Math.PI * 2;
    }
    return n;
  }
}

/** Емітер зі своїм буфером і викликом малювання (частинки машини). */
export class ParticleEmitter extends ParticleSim {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly rot: Float32Array;

  constructor(sys: ParticleSystem, texture: THREE.Texture | null, detail = 1) {
    super(sys, detail);
    const n = Math.max(1, this.max);
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 4);
    this.size = new Float32Array(n);
    this.rot = new Float32Array(n);
    this.points = particlePoints(this.pos, this.col, this.size, this.rot, texture, sys.blendMode);
    this.points.name = sys.tag;
  }

  /** Оновити буфери для малювання (раз на кадр). */
  sync(): void {
    const n = this.write(this.pos, this.col, this.size, this.rot, 0);
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    for (const k of ['position', 'pColor', 'pSize', 'pRot']) (g.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

/** Білборди частинок на готових буферах (точки, без відсікання й raycast). */
export function particlePoints(pos: Float32Array, col: Float32Array, size: Float32Array, rot: Float32Array, texture: THREE.Texture | null, blend: number): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('pColor', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('pSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('pRot', new THREE.BufferAttribute(rot, 1).setUsage(THREE.DynamicDrawUsage));
  g.setDrawRange(0, 0);
  const points = new THREE.Points(g, particleMaterial(texture, blend));
  points.frustumCulled = false;
  points.renderOrder = 3;
  points.raycast = () => {};
  return points;
}

function channel(c: number, shift: number): number {
  return ((c >>> shift) & 0xff) / 255;
}

/** Колір ARGB за життям: 2 ключі — lerp; 3–4 — відрізками; інакше — перший (0x454430). */
function colorAt(s: ParticleSystem, t: number, out: Float32Array, o: number): void {
  const c = s.colors;
  let a = c[0] ?? 0xffffffff;
  let b = a;
  let f = 0;
  if (s.states === 2) {
    b = c[1] ?? a;
    f = t;
  } else if (s.states === 3 || s.states === 4) {
    const x = (s.states - 1) * Math.min(t, 0.9999);
    const i = Math.floor(x);
    a = c[i] ?? a;
    b = c[i + 1] ?? a;
    f = x - i;
  }
  out[o] = channel(a, 16) + (channel(b, 16) - channel(a, 16)) * f;
  out[o + 1] = channel(a, 8) + (channel(b, 8) - channel(a, 8)) * f;
  out[o + 2] = channel(a, 0) + (channel(b, 0) - channel(a, 0)) * f;
  out[o + 3] = channel(a, 24) + (channel(b, 24) - channel(a, 24)) * f;
}

function particleMaterial(map: THREE.Texture | null, blend: number): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, scale: { value: 400 } },
    vertexShader: `
      attribute vec4 pColor;
      attribute float pSize;
      attribute float pRot;
      uniform float scale;
      varying vec4 vColor;
      varying float vRot;
      void main() {
        vColor = pColor;
        vRot = pRot;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = pSize * scale / max(-mv.z, 0.1);
      }`,
    fragmentShader: `
      uniform sampler2D map;
      varying vec4 vColor;
      varying float vRot;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float cs = cos(vRot), sn = sin(vRot);
        vec2 uv = vec2(cs * c.x - sn * c.y, sn * c.x + cs * c.y) + 0.5;
        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) discard;
        vec4 col = vColor * texture2D(map, uv);
        if (col.a < 1.0 / 255.0) discard;
        gl_FragColor = col;
      }`,
    transparent: true,
    depthWrite: false,
  });
  if (blend === 1) {
    m.blending = THREE.CustomBlending;
    m.blendSrc = THREE.SrcAlphaFactor;
    m.blendDst = THREE.OneFactor;
  } else if (blend === 2) {
    m.blending = THREE.CustomBlending;
    m.blendSrc = THREE.ZeroFactor;
    m.blendDst = THREE.OneMinusSrcAlphaFactor;
  }
  // Розмір точки в пікселях: сторона (м) × висота вікна / (2·tan(fov/2)) / відстань — ставить `setViewport`.
  return m;
}

/** Масштаб розміру точок під камеру й висоту полотна (викликати при зміні розміру). */
export function particleScale(camera: THREE.PerspectiveCamera, heightPx: number): number {
  return heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
}

/** Текстура частинок `particle.fsh` за іменем матеріалу (кеш на набір). */
export function particleTextures(fsh: Fsh): (name: string) => THREE.Texture | null {
  const cache = new Map<string, THREE.Texture | null>();
  return (name) => {
    if (!cache.has(name)) {
      const im = fsh.images.find((i) => i.name.trim() === name);
      const t = im ? fshTexture(im) : null;
      if (t) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      cache.set(name, t);
    }
    return cache.get(name)!;
  };
}
