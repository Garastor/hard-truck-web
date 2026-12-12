import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseParticleIni } from '@nfs5/formats/particles';
import { parseFsh } from '@nfs5/formats/fsh';
import { NFS5_DIR } from '../gameDirs';

const R = join(NFS5_DIR, 'GameData', 'Render');

describe.skipIf(!existsSync(R))('NFS5 частинки (Render/*.ini)', () => {
  if (!existsSync(R)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const fsh = parseFsh(new Uint8Array(readFileSync(join(R, 'particle.fsh'))));
  const names = new Set(fsh.images.map((i) => i.name.trim()));

  it('carpart.ini: 9 систем машини, текстури є в particle.fsh', () => {
    const car = parseParticleIni(readFileSync(join(R, 'carpart.ini'), 'latin1'));
    expect(car.map((s) => s.tag)).toEqual(['SMFT', 'SMRT', 'SMTP', 'CSPK', 'WTSP', 'RDDT', 'SMDG', 'RDSN', 'RDGR']);
    for (const s of car) expect(names.has(s.material), s.material).toBe(true);
    const front = car[0];
    expect(front.name).toBe('CAR: Skid smoke (front tires)');
    expect(front.material).toBe('sstk');
    expect(front.count).toBe(29);
    expect(front.colors[0]).toBe(0x68797c8a);
    expect(car[2].material).toBe('SMX1');
    expect(car[2].blendMode).toBe(1);
  });

  it('particle.ini: 62 системи світу, текстури є в particle.fsh', () => {
    const world = parseParticleIni(readFileSync(join(R, 'particle.ini'), 'latin1'));
    expect(world.length).toBe(62);
    expect(world[0].name).toBe('Sparks');
    for (const s of world) expect(names.has(s.material), `${s.name} ${s.material}`).toBe(true);
  });
});

describe.skipIf(!existsSync(R))('NFS5 емітер частинок', () => {
  if (!existsSync(R)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  it('SMRT: за lifetime тіків з інтенсивністю 1 живе ≈ numparticles, дим підіймається', async () => {
    const { ParticleEmitter } = await import('@nfs5/render/particleSystem');
    const car = parseParticleIni(readFileSync(join(R, 'carpart.ini'), 'latin1'));
    const smrt = car.find((s) => s.tag === 'SMRT')!;
    const e = new ParticleEmitter(smrt, null);
    e.intensity = 1;
    e.axis.set(0, 0.8, 0);
    for (let i = 0; i < smrt.lifetime * 3; i++) e.tick();
    expect(e.alive).toBeGreaterThanOrEqual(smrt.count - 2);
    expect(e.alive).toBeLessThanOrEqual(smrt.count);
    e.intensity = 0;
    for (let i = 0; i <= smrt.lifetime; i++) e.tick();
    expect(e.alive).toBe(0);
  });
});
