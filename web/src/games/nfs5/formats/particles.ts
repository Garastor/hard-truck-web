import { parseIni } from './ini';
import { fourCc } from './carLightMap';

/**
 * Системи частинок `Render/particle.ini` (світ: іскри, вогонь, дим заводів…) і `Render/carpart.ini` (машина: дим
 * з-під шин, бризки бруду, трави, снігу, дим пошкодження, вихлоп, іскри). Секція `[system#NNN]` — одна система.
 * Значення полів (одиниці, режими змішування) — див. re/notes/nfs5/look.md; що не підтверджено реверсом — гіпотеза.
 */
export interface ParticleSystem {
  /** Номер секції `system#NNN`. */
  index: number;
  /** Ідентифікатор системи (u32 → 4 символи). */
  tag: string;
  name: string;
  inUse: boolean;
  count: number;
  emit: [number, number, number];
  randEmit: [number, number, number];
  /** Текстура `particle.fsh` (u32 → 4 символи, старший байт — перший: 0x7373746B → 'sstk'). */
  material: string;
  blendMode: number;
  frames: number;
  frameSpeed: number;
  /** Скільки ключів кольору з `colors` діють. */
  states: number;
  overallSize: number;
  overallSpeed: number;
  startSize: number;
  endSize: number;
  lifetime: number;
  randLifetime: number;
  weight: number;
  randWeight: number;
  startRotation: number;
  endRotation: number;
  randRotation: number;
  /** Ключі кольору ARGB (u32). */
  colors: number[];
  flags: number;
  airFriction: number;
  zBias: number;
  periodOn: number;
  periodOff: number;
  primeTicks: number;
  volumeScalePct: number;
}

function swap32(v: number): number {
  return (((v & 0xff) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)) >>> 0;
}

export function parseParticleIni(data: Uint8Array | string): ParticleSystem[] {
  const ini = parseIni(data);
  const out: ParticleSystem[] = [];
  for (const [section, s] of ini) {
    const m = /^system#(\d+)$/.exec(section);
    if (!m) continue;
    const n = (k: string, d = 0) => {
      const v = Number(s.get(k));
      return Number.isFinite(v) ? v : d;
    };
    const v3 = (k: string): [number, number, number] => [n(`${k}.x`), n(`${k}.y`), n(`${k}.z`)];
    const colors: number[] = [];
    for (let i = 0; s.has(`color.${i}`); i++) colors.push(n(`color.${i}`) >>> 0);
    out.push({
      index: Number(m[1]),
      tag: fourCc(n('tag') >>> 0),
      name: s.get('name') ?? '',
      inUse: n('inuse', 1) !== 0,
      count: n('numparticles'),
      emit: v3('emit'),
      randEmit: v3('randemit'),
      material: fourCc(swap32(n('matid') >>> 0)),
      blendMode: n('blendmode'),
      frames: n('numframes', 1),
      frameSpeed: n('framespeed'),
      states: n('numstates'),
      overallSize: n('overallsize'),
      overallSpeed: n('overallspeed'),
      startSize: n('startsize'),
      endSize: n('endsize'),
      lifetime: n('lifetime'),
      randLifetime: n('randlifetime'),
      weight: n('weight'),
      randWeight: n('randweight'),
      startRotation: n('startrotation'),
      endRotation: n('endrotation'),
      randRotation: n('randrotation'),
      colors,
      flags: n('flags'),
      airFriction: n('airfriction', 1),
      zBias: n('zbias'),
      periodOn: n('periodon', 100),
      periodOff: n('periodoff'),
      primeTicks: n('primeticks'),
      volumeScalePct: n('volumescalepct', 1),
    });
  }
  return out.sort((a, b) => a.index - b.index);
}
