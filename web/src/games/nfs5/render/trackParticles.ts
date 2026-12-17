import * as THREE from 'three';
import type { Crp, CrpArticle } from '../formats/crp';
import type { Fsh } from '../formats/fsh';
import type { ParticleSystem } from '../formats/particles';
import { fourCc } from '../formats/carLightMap';
import { PARTICLE_TICK, ParticleSim, particlePoints, particleScale, particleTextures } from './particleSystem';

/**
 * Частинки траси: пара з решіток, димарі, водоспади, фонтани (re/notes/nfs5/look.md §6д-1; реверс 0x450d10,
 * 0x455150, 0x455000 → 0x454250, 0x4551e0, 0x455260).
 * - Дані: частина `ef` типу 3 (56 Б) у статтях CRP траси: +8 позиція (система статті, матриця `tr`), +0x18 вісь A,
 *   +0x24 вісь B (напрям викиду), +0x30 ідентифікатор системи `Render/particle.ini` (u32, як `tag`).
 * - Коли стаття видна, гра бере емітер за адресою цієї точки або створює його (з прогрівом `primeTicks` тіків) і ставить
 *   йому лічильник 100. Кожні 2 базові тіки (32 Гц) лічильник −1, емітер рахує частинки; до 0 — знищується
 *   (≈ 3 с після того, як статтю востаннє бачили). Малюються лише емітери, чия стаття видна в цьому кадрі.
 * - Інтенсивність 1 × lod: lod = 1, поки відстань ≤ D·volumeScalePct (D — дальність огляду), далі лінійно до 0
 *   на D; у всіх систем volumeScalePct = 1 — за межею D не народжує.
 * - Швидкість частинки = B·(emit.y ± randemit.y) + A·(±randemit.x) + (A × B)·(±randemit.z).
 * - Емітери «смекаблів» (статті з кодом типу — гідранти, ящики, труби, урни) гра вмикає від зіткнення (0x450980,
 *   0x455030) — тут їх немає.
 * Відступи (ГІПОТЕЗИ): «стаття видна» — тут відстань від камери до точки емітера < D (без перевірки екрана й
 * оклюдерів `Vis `); усі емітери однієї текстури й змішування — один пакет і один виклик малювання (для телефона).
 */
export interface TrackEmitterPoint {
  tag: string;
  /** Позиція в системі порту (z дзеркалено). */
  pos: THREE.Vector3;
  /** Вісь A (`ef`+0x18) і вісь викиду B (`ef`+0x24), система порту. */
  axisA: THREE.Vector3;
  axisB: THREE.Vector3;
}

const EF_TYPE = 3;
const EF_LENGTH = 56;
/** Лічильник «живого» емітера (0x455150) — тіків після останньої видимості. */
const KEEP_TICKS = 100;

/** Точки емітерів зі статей траси (лише статті без коду типу; дублікати — один раз). */
export function trackEmitterPoints(
  crp: Crp,
  articles: Iterable<CrpArticle>,
  matrixOf: (a: CrpArticle) => THREE.Matrix4 | null,
): TrackEmitterPoint[] {
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const out: TrackEmitterPoint[] = [];
  const seen = new Set<string>();
  for (const a of articles) {
    let m: THREE.Matrix4 | null | undefined;
    for (const part of a.parts) {
      if (part.tag !== 'ef' || part.length !== EF_LENGTH || v.getUint32(part.offset, true) !== EF_TYPE) continue;
      if (m === undefined) m = matrixOf(a);
      const f = (k: number) => v.getFloat32(part.offset + k, true);
      const p = new THREE.Vector3(f(0x08), f(0x0c), f(0x10));
      const ax = new THREE.Vector3(f(0x18), f(0x1c), f(0x20));
      const ay = new THREE.Vector3(f(0x24), f(0x28), f(0x2c));
      if (m) {
        p.applyMatrix4(m);
        ax.transformDirection(m);
        ay.transformDirection(m);
      }
      const tag = fourCc(v.getUint32(part.offset + 0x30, true));
      const key = `${tag} ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ tag, pos: new THREE.Vector3(p.x, p.y, -p.z), axisA: new THREE.Vector3(ax.x, ax.y, -ax.z), axisB: new THREE.Vector3(ay.x, ay.y, -ay.z) });
    }
  }
  return out;
}

export interface TrackParticles {
  object: THREE.Group;
  /** Щокадру: камера, крок, дальність огляду D (м), висота полотна в пікселях. */
  update(camera: THREE.PerspectiveCamera, dt: number, viewDistance: number, heightPx: number): void;
  /** Живих емітерів і частинок (для перевірки). */
  stats(): { emitters: number; particles: number; batches: number };
  dispose(): void;
}

interface Slot {
  point: TrackEmitterPoint;
  sys: ParticleSystem;
  batch: Batch;
  sim: ParticleSim | null;
  keep: number;
  /** Видно в цьому кадрі (у межах D). */
  shown: boolean;
}

interface Batch {
  points: THREE.Points;
  pos: Float32Array;
  col: Float32Array;
  size: Float32Array;
  rot: Float32Array;
}

export function buildTrackParticles(points: TrackEmitterPoint[], systems: ParticleSystem[], fsh: Fsh, detail = 1): TrackParticles {
  const byTag = new Map(systems.map((s) => [s.tag, s] as const));
  const tex = particleTextures(fsh);
  const object = new THREE.Group();
  object.name = 'track-particles';
  // Пакет на (текстура, змішування); місткість — сума максимумів його емітерів.
  const need = new Map<string, number>();
  const usable = points.filter((p) => {
    const s = byTag.get(p.tag);
    if (!s || !s.inUse) return false;
    const k = `${s.material}|${s.blendMode}`;
    need.set(k, (need.get(k) ?? 0) + Math.max(0, Math.floor(s.count * detail)));
    return true;
  });
  const batches = new Map<string, Batch>();
  for (const [k, n] of need) {
    if (n === 0) continue;
    const [mat, blend] = k.split('|');
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 4), size = new Float32Array(n), rot = new Float32Array(n);
    const pts = particlePoints(pos, col, size, rot, tex(mat), Number(blend));
    pts.name = `track-particles ${mat}`;
    pts.visible = false;
    object.add(pts);
    batches.set(k, { points: pts, pos, col, size, rot });
  }
  const slots: Slot[] = [];
  for (const p of usable) {
    const sys = byTag.get(p.tag)!;
    const batch = batches.get(`${sys.material}|${sys.blendMode}`);
    if (batch) slots.push({ point: p, sys, batch, sim: null, keep: 0, shown: false });
  }
  const cam = new THREE.Vector3();
  let acc = 0;
  const lod = (s: Slot, d: number, D: number) => {
    const vs = s.sys.volumeScalePct;
    if (d <= D * vs) return 1;
    return vs >= 1 ? 0 : Math.max(0, (D - d) / ((1 - vs) * D));
  };
  return {
    object,
    update(camera, dt, D, heightPx) {
      if (!slots.length) return;
      camera.getWorldPosition(cam);
      for (const s of slots) {
        const d = cam.distanceTo(s.point.pos);
        s.shown = d < D;
        if (s.shown) {
          if (!s.sim) {
            const sim = new ParticleSim(s.sys, detail);
            sim.origin.copy(s.point.pos);
            sim.axis.copy(s.point.axisB);
            sim.sideX.copy(s.point.axisA);
            sim.sideZ.crossVectors(s.point.axisA, s.point.axisB);
            s.sim = sim;
            sim.intensity = lod(s, d, D);
            for (let i = 0; i < s.sys.primeTicks; i++) sim.tick();
          }
          s.keep = KEEP_TICKS;
        }
        if (s.sim) s.sim.intensity = lod(s, d, D);
      }
      acc = Math.min(acc + dt, 0.25);
      while (acc >= PARTICLE_TICK) {
        acc -= PARTICLE_TICK;
        for (const s of slots) {
          if (!s.sim) continue;
          if (--s.keep < 1) {
            s.sim = null;
            continue;
          }
          s.sim.tick();
        }
      }
      const fill = new Map<Batch, number>();
      for (const s of slots) {
        if (!s.sim || !s.shown || s.sim.alive === 0) continue;
        const at = fill.get(s.batch) ?? 0;
        fill.set(s.batch, at + s.sim.write(s.batch.pos, s.batch.col, s.batch.size, s.batch.rot, at));
      }
      const scale = particleScale(camera, heightPx);
      for (const b of batches.values()) {
        const n = fill.get(b) ?? 0;
        b.points.visible = n > 0;
        if (!n) continue;
        const g = b.points.geometry;
        g.setDrawRange(0, n);
        for (const k of ['position', 'pColor', 'pSize', 'pRot']) {
          const at = g.getAttribute(k) as THREE.BufferAttribute;
          at.clearUpdateRanges();
          at.addUpdateRange(0, n * at.itemSize);
          at.needsUpdate = true;
        }
        (b.points.material as THREE.ShaderMaterial).uniforms.scale.value = scale;
      }
    },
    stats() {
      let emitters = 0, particles = 0;
      for (const s of slots) if (s.sim) {
        emitters++;
        particles += s.sim.alive;
      }
      return { emitters, particles, batches: batches.size };
    },
    dispose() {
      for (const b of batches.values()) {
        b.points.geometry.dispose();
        (b.points.material as THREE.Material).dispose();
      }
    },
  };
}
