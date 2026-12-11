import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseBnk } from '@nfs5/formats/bnk';
import { SIREN_FILE } from '@nfs5/audio/siren';
import { NFS5_DIR } from '../gameDirs';
import { Path, type PathPoint } from '@nfs5/race/driver';
import { COP_LOSE, Traffic } from '@nfs5/race/traffic';
import type { Car } from '@nfs5/physics/car';
import type { Ground } from '@nfs5/physics/ground';

// Пряма дорога вздовж +z, 2 км; земля пласка.
const pts: PathPoint[] = Array.from({ length: 400 }, (_, i) => ({ x: 0, y: 0, z: i * 5, sx: -1, sz: 0, half: 6 }));
const ground = { height: (_x: number, _z: number, _y: number, hit: { y: number }) => ((hit.y = 0), hit) } as unknown as Ground;
const player = (z: number, v: number) =>
  ({ pos: [0, 0, z], vel: [0, 0, v], yaw: 0, impact: 0, damage: null, p: { geo: { size: [1.8, 1.3, 4.4] } } }) as unknown as Car;

function setup() {
  let seed = 1;
  const t = new Traffic(new Path(pts, false), ground, 4, [{ halfLen: 2.3, halfWid: 0.9 }, { halfLen: 2.2, halfWid: 0.9 }], () => ((seed = (seed * 16807) % 2147483647) / 2147483647));
  t.cops = new Set([0]);
  t.spread(1000);
  return t;
}

describe('NFS5: міліція в трафіку', () => {
  it('повільний гравець не в розшуку; перевищення після 10 с — погоня, міліція наздоганяє', () => {
    const t = setup();
    const me = player(1000, 15);
    for (let i = 0; i < 32 * 12; i++) {
      me.pos[2] += me.vel[2] / 32;
      t.step(1 / 32, me, []);
    }
    expect(t.wanted).toBe(0);
    me.vel[2] = 30;
    let near = Infinity;
    for (let i = 0; i < 32 * 20; i++) {
      me.pos[2] += me.vel[2] / 32;
      t.step(1 / 32, me, []);
      for (const c of t.cars) if (c.chase >= 0) near = Math.min(near, Math.hypot(c.x - me.pos[0], c.z - me.pos[2]));
    }
    expect(t.wanted).toBe(1);
    expect(t.cars.some((c) => c.chase >= 0)).toBe(true);
    expect(near).toBeLessThan(12);
  });

  it('відірвався понад 216 м — міліція повертається в трафік, розшук скінчено', () => {
    const t = setup();
    const me = player(1000, 30);
    for (let i = 0; i < 32 * 12; i++) {
      me.pos[2] += me.vel[2] / 32;
      t.step(1 / 32, me, []);
    }
    expect(t.cars.some((c) => c.chase >= 0)).toBe(true);
    me.pos[2] += COP_LOSE + 400; // телепорт далеко вперед
    t.step(1 / 32, me, []);
    t.step(1 / 32, me, []);
    expect(t.cars.every((c) => c.chase < 0)).toBe(true);
    expect(t.wanted).toBe(0);
  });
});

const SIREN = join(NFS5_DIR, 'GameData', SIREN_FILE);
describe.skipIf(!existsSync(SIREN))('NFS5: сирена (SND_coll.bnk, проби 6 і 8)', () => {
  it('моно, зациклені, тон 0,7–1,4 кГц', () => {
    const b = parseBnk(new Uint8Array(readFileSync(SIREN)));
    for (const n of [6, 8]) {
      const s = b.sounds[n]!;
      expect(s.channels).toBe(1);
      expect(s.loopEnd).toBeGreaterThan(s.loopStart ?? 0);
      const pcm = b.decode(s);
      // Перетини нуля → частота: сирена — тон, а не шум.
      let z = 0;
      for (let i = 1; i < pcm.length; i++) if (pcm[i - 1] < 0 !== pcm[i] < 0) z++;
      const f = z / 2 / (pcm.length / s.rate);
      expect(f).toBeGreaterThan(600);
      expect(f).toBeLessThan(1600);
    }
  });
});
