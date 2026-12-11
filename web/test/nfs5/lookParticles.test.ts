import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseParticleIni } from '@nfs5/formats/particles';
import { parseFsh } from '@nfs5/formats/fsh';
import { NFS5_DIR } from '../gameDirs';

const R = join(NFS5_DIR, 'GameData', 'Render');

describe.skipIf(!existsSync(R))('NFS5 частинки (Render/*.ini)', () => {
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
