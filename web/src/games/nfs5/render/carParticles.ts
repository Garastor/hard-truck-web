import * as THREE from 'three';
import type { ParticleSystem } from '../formats/particles';
import type { Fsh } from '../formats/fsh';
import { PARTICLE_TICK, ParticleEmitter, particleScale, particleTextures } from './particleSystem';

/**
 * Частинки з-під коліс машини (re/notes/nfs5/look.md §6д, реверс 0x43ee10, 0x43ef80). На машину — 4 емітери диму
 * ковзання `SMRT` (усі колеса), 4 «з дороги» (тег за поверхнею: бруд `RDDT`, трава `RDGR`, вода `WTSP`, сніг
 * `RDSN`), 2 бризки `WTSP` (задні колеса, мокра дорога). Іскри `CSPK` від стін і
 * землі — окремо, одним мешем на всі машини (render/sparkFx.ts). Дим передніх шин `SMFT`, вихлоп `SMTP`, дим пошкодження `SMDG` гра не вживає.
 */
export interface WheelInput {
  /** Точка контакту колеса (світ). */
  pos: THREE.Vector3;
  /** Ковзання шини 0…1. */
  slip: number;
  /** Код поверхні гри (0…15); невідомо — 1 (асфальт, ГІПОТЕЗА). */
  surface?: number;
}

export interface CarParticleInput {
  /** Колеса в порядку FL, FR, RL, RR. */
  wheels: WheelInput[];
  /** Швидкість машини, м/с (світ). */
  velocity: THREE.Vector3;
  /** Напрям уперед (світ, одиничний). */
  forward: THREE.Vector3;
  /** Швидкість уперед, м/с. */
  speed: number;
  /** Мокра дорога («опади 1» доріжки неба > 0,1). */
  wet: boolean;
}

/** Тверде покриття (таблиця 0x5cd964). */
const HARD = new Set([1, 4, 7, 10, 11, 12]);
/** Тег частинок «з дороги» за поверхнею (0x5b3750). */
function roadTag(surface: number): string | null {
  if (surface === 2 || surface === 5 || surface === 13) return 'RDDT';
  if (surface === 3) return 'RDGR';
  if (surface === 6) return 'WTSP';
  if (surface === 9 || surface === 15) return 'RDSN';
  return null;
}

export interface CarParticles {
  /** Додати в сцену (координати — світові, не в групу машини). */
  object: THREE.Object3D;
  /** Щокадру: стан машини, камера, висота полотна в пікселях. */
  update(input: CarParticleInput, dt: number, camera: THREE.PerspectiveCamera, heightPx: number): void;
  /** Скільки частинок живе (для налагодження). */
  alive(): number;
  dispose(): void;
}

export function buildCarParticles(systems: ParticleSystem[], fsh: Fsh, detail = 1): CarParticles {
  const byTag = new Map(systems.map((s) => [s.tag, s] as const));
  const tex = particleTextures(fsh);
  const object = new THREE.Group();
  object.name = 'car-particles';
  const make = (tag: string) => {
    const s = byTag.get(tag);
    if (!s) return null;
    const e = new ParticleEmitter(s, tex(s.material), detail);
    // До першої частинки емітер не малюється (інакше — 22 порожні виклики на машину до першого update).
    e.points.visible = false;
    object.add(e.points);
    return e;
  };
  const smoke = [0, 1, 2, 3].map(() => make('SMRT'));
  const spray = [2, 3].map(() => make('WTSP'));
  // «З дороги»: для кожного колеса — по емітеру на кожен тег; горить той, що відповідає поверхні.
  const road = [0, 1, 2, 3].map(() => new Map(['RDDT', 'RDGR', 'WTSP', 'RDSN'].map((t) => [t, make(t)] as const)));
  const all = [...smoke, ...spray, ...road.flatMap((m) => [...m.values()])].filter((e): e is ParticleEmitter => !!e);
  let acc = 0;
  return {
    object,
    update(input, dt, camera, heightPx) {
      const { velocity: vel, forward: fwd, speed, wet } = input;
      for (const e of all) e.intensity = 0;
      input.wheels.forEach((w, i) => {
        const surface = w.surface ?? 1;
        const hard = HARD.has(surface);
        const sm = smoke[i];
        if (sm && !wet && hard && w.slip >= 0.5) {
          sm.intensity = w.slip;
          sm.origin.copy(w.pos);
          sm.axis.set(vel.x, vel.y + 0.8, vel.z);
        }
        const tag = roadTag(surface);
        const rd = tag ? road[i].get(tag) : null;
        if (rd && w.slip >= 0.3 && speed > 0) {
          rd.intensity = w.slip;
          const lift = tag === 'RDDT' ? 0.8 : 6.32;
          rd.origin.copy(w.pos);
          if (tag !== 'RDDT') rd.origin.addScaledVector(fwd, -1);
          rd.axis.set(vel.x - 3.66 * fwd.x, vel.y + lift, vel.z - 3.66 * fwd.z);
        }
        const sp = i >= 2 ? spray[i - 2] : null;
        if (sp && wet && hard && speed > 7.5) {
          sp.intensity = Math.min(speed - 7.5, 15) / 15;
          sp.origin.copy(w.pos).addScaledVector(fwd, -1.14);
          sp.axis.set(vel.x - 2 * fwd.x, vel.y + 4.35 + 0.05 * speed, vel.z - 2 * fwd.z);
        }
      });
      acc = Math.min(acc + dt, 0.25);
      while (acc >= PARTICLE_TICK) {
        acc -= PARTICLE_TICK;
        for (const e of all) e.tick();
      }
      const scale = particleScale(camera, heightPx);
      for (const e of all) {
        e.sync();
        (e.points.material as THREE.ShaderMaterial).uniforms.scale.value = scale;
        e.points.visible = e.alive > 0;
      }
    },
    alive: () => all.reduce((n, e) => n + e.alive, 0),
    dispose() {
      for (const e of all) e.dispose();
    },
  };
}
