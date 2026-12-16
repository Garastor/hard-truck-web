import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { articleTransform, parseCrp } from '@nfs5/formats/crp';
import { parseParticleIni } from '@nfs5/formats/particles';
import { parseFsh } from '@nfs5/formats/fsh';
import { articleTypeCode, isTemplate } from '@nfs5/render/crpScene';
import { buildTrackParticles, trackEmitterPoints } from '@nfs5/render/trackParticles';
import { ParticleSim } from '@nfs5/render/particleSystem';
import { NFS5_DIR } from '../gameDirs';

const TRACK = join(NFS5_DIR, 'GameData', 'Track');
const INI = join(NFS5_DIR, 'GameData', 'Render', 'particle.ini');
const FSH = join(NFS5_DIR, 'GameData', 'Render', 'particle.fsh');

function emitters(name: string) {
  const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, name))));
  const mat = (a: (typeof crp.articles)[number]) => {
    const tr = articleTransform(crp, a, 0);
    return tr ? new THREE.Matrix4().fromArray(tr) : null;
  };
  return trackEmitterPoints(crp, crp.articles.filter((a) => articleTypeCode(crp, a) === null && !isTemplate(crp, a, mat(a))), mat);
}
const count = (pts: { tag: string }[]) => pts.reduce<Record<string, number>>((m, p) => ((m[p.tag] = (m[p.tag] ?? 0) + 1), m), {});

const hasData = existsSync(INI) && existsSync(join(TRACK, 'castle.crp'));
describe.skipIf(!hasData)('NFS5 частинки траси (ef тип 3)', () => {
  const systems = parseParticleIni(new Uint8Array(hasData ? readFileSync(INI) : []));

  it('Castle: 14 решіток RGST і 11 RGSS, викид угору; фонтани й водоспади; без гідрантів і ящиків', () => {
    const c = count(emitters('castle.crp'));
    expect(c).toMatchObject({ RGST: 14, RGSS: 11, CTM1: 3, CTD1: 2, CTD2: 2, WF01: 5, WF02: 2 });
    expect(c.HYDR ?? 0).toBe(0);
    expect(c.BEXP ?? 0).toBe(0);
    const grate = emitters('castle.crp').find((p) => p.tag === 'RGST')!;
    expect(grate.axisB.y).toBeCloseTo(1, 5);
  });

  it('Industrial: пара з решіток і труб, димарі; невідомий тег SHIP Coastal — без системи', () => {
    const c = count(emitters('industrial.crp'));
    expect(c).toMatchObject({ RGST: 5, DPST: 4, PSTM: 14, STGS: 4, SSTK: 8, RFST: 1 });
    expect(systems.some((s) => s.tag === 'SHIP')).toBe(false);
  });

  it('RoadGrateSteam з particle.ini: 24 частинки, 100 тіків, 0,54 → 2,5 м, текстура sstk, альфа', () => {
    const s = systems.find((x) => x.tag === 'RGST')!;
    expect(s.name).toBe('RoadGrateSteam');
    expect([s.count, s.lifetime, s.material, s.blendMode, s.volumeScalePct]).toEqual([24, 100, 'sstk', 0, 1]);
    expect(s.startSize).toBeCloseTo(0.54, 5);
    expect(s.endSize).toBeCloseTo(2.5, 5);
    // Сталий стан: rate = 24/100 за тік × 100 тіків — до 24 живих частинок.
    const sim = new ParticleSim(s);
    sim.intensity = 1;
    for (let i = 0; i < 300; i++) sim.tick();
    expect(sim.alive).toBeGreaterThanOrEqual(23);
    expect(sim.alive).toBeLessThanOrEqual(24);
  });

  it('periodOn/Off (SteelMillGrateSteam 30/70): народжує лише 30 тіків зі 100', () => {
    const s = systems.find((x) => x.tag === 'STGS')!;
    expect([s.periodOn, s.periodOff]).toEqual([30, 70]);
    const sim = new ParticleSim(s);
    sim.intensity = 1;
    const born: number[] = [];
    let prev = 0;
    for (let i = 0; i < 200; i++) {
      sim.tick();
      born.push(sim.alive > prev ? 1 : 0);
      prev = sim.alive;
    }
    expect(born.slice(40, 95).some((b) => b)).toBe(false);
    expect(born.slice(0, 30).some((b) => b)).toBe(true);
  });

  it.skipIf(!existsSync(FSH))('емітери живуть у межах дальності огляду й гаснуть ≈ 3 с після', () => {
    const pts = emitters('castle.crp').filter((p) => p.tag === 'RGST');
    const fx = buildTrackParticles(pts, systems, parseFsh(new Uint8Array(readFileSync(FSH))));
    const cam = new THREE.PerspectiveCamera(65, 1, 0.1, 1000);
    cam.position.copy(pts[0].pos).add(new THREE.Vector3(0, 2, 5));
    cam.updateMatrixWorld();
    for (let i = 0; i < 60; i++) fx.update(cam, 1 / 30, 40, 600);
    const near = fx.stats();
    expect(near.emitters).toBeGreaterThan(0);
    expect(near.particles).toBeGreaterThan(0);
    expect(near.batches).toBe(1);
    cam.position.set(1e5, 0, 1e5);
    cam.updateMatrixWorld();
    for (let i = 0; i < 30 * 4; i++) fx.update(cam, 1 / 30, 40, 600);
    expect(fx.stats().emitters).toBe(0);
  });
});
