import * as THREE from 'three';
import type { Fsh } from '../formats/fsh';
import type { ParticleSystem } from '../formats/particles';
import { PARTICLE_TICK, ParticleEmitter, particleScale, particleTextures } from './particleSystem';
import type { TrackEmitterPoint } from './trackParticles';

/**
 * Одноразові частинки предметів траси від події (ящик BBOX розлітається: `BEXO` — спалах, `BEXP` — пил і тріски).
 * Реверс (re/notes/nfs5/look.md §6д-1, re/notes/nfs5/drive.md «Анімовані предмети»): точки — частини `ef` типу 3
 * самої статті предмета; `0x450980` малює їх у матриці предмета й запускає (vtable+0xC) з прапорцем події об'єкта;
 * фабрика `0x455030` — без прогріву. Системи з flags 2 — одноразові: народжують periodOn тіків (BBOX — 5) і більше
 * не вмикаються; емітер зникає, коли догорить остання частинка. Тік — 32 Гц, як у частинок траси.
 * ГІПОТЕЗА: прапорець події — той самий запуск анімації, що й уламки (`0x476380`).
 */
export class BurstFx {
  readonly root = new THREE.Group();
  private readonly bySys: Map<string, ParticleSystem>;
  private readonly tex: (name: string) => THREE.Texture | null;
  private readonly list: { e: ParticleEmitter; ticks: number }[] = [];
  private acc = 0;

  constructor(systems: ParticleSystem[], fsh: Fsh, private readonly detail = 1) {
    this.bySys = new Map(systems.map((s) => [s.tag, s] as const));
    this.tex = particleTextures(fsh);
    this.root.name = 'burst-fx';
  }

  /** Запустити емітери в точках (система порту); повертає, скільки запущено. */
  burst(points: TrackEmitterPoint[]): number {
    let n = 0;
    for (const p of points) {
      const sys = this.bySys.get(p.tag);
      if (!sys || !sys.inUse) continue;
      const e = new ParticleEmitter(sys, this.tex(sys.material), this.detail);
      if (e.max === 0) continue;
      e.origin.copy(p.pos);
      e.axis.copy(p.axisB);
      e.sideX.copy(p.axisA);
      e.sideZ.crossVectors(p.axisA, p.axisB);
      e.intensity = 1;
      e.points.frustumCulled = false;
      this.root.add(e.points);
      this.list.push({ e, ticks: 0 });
      n++;
    }
    return n;
  }

  /** Щокадру: крок dt (с), висота полотна в пікселях. */
  update(camera: THREE.PerspectiveCamera, dt: number, heightPx: number): void {
    if (!this.list.length) return;
    this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= PARTICLE_TICK) {
      this.acc -= PARTICLE_TICK;
      for (let i = this.list.length - 1; i >= 0; i--) {
        const it = this.list[i];
        it.e.tick();
        if (++it.ticks >= it.e.sys.periodOn && it.e.sys.flags & 2) it.e.intensity = 0;
        if (it.e.intensity === 0 && it.e.alive === 0) {
          this.root.remove(it.e.points);
          it.e.dispose();
          this.list.splice(i, 1);
        }
      }
    }
    const scale = particleScale(camera, heightPx);
    for (const { e } of this.list) {
      e.sync();
      (e.points.material as THREE.ShaderMaterial).uniforms.scale.value = scale;
    }
  }

  /** Живих емітерів і частинок (для перевірки). */
  stats(): { emitters: number; particles: number } {
    return { emitters: this.list.length, particles: this.list.reduce((k, it) => k + it.e.alive, 0) };
  }

  dispose(): void {
    for (const { e } of this.list) e.dispose();
    this.list.length = 0;
  }
}
