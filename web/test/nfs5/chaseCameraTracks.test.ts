/**
 * Камера переслідування на справжніх трасах (render/chaseCamera.ts): автопроїзд, жодного кадру за стіною, під дорогою
 * чи над навісом. Повна таблиця «до й після» за всіма трасами — `NFS5_CAMERA=1 npx vitest run
 * test/nfs5/chaseCameraTracks.test.ts` (`NFS5_CAMERA=monaco` — лише ці; `NFS5_CAMERA_OUT` — таблиця у <файл>.txt, погані кадри у <файл>.json).
 */
import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { NFS5_TRACKS } from '@nfs5/files';
import { hasGame, loadTrack, ride, type Tally, type View } from './cameraRide';

const FULL = process.env.NFS5_CAMERA;

describe.skipIf(!hasGame)('NFS5: камера на трасах', () => {
  // Найгірші для старої камери: труби Industrial, навіси Монте-Карло, круті схили Castle (машина перекидається).
  for (const [name, rev, lane] of [['industrial', true, 1.4], ['monaco2', true, 1.4], ['castle', false, 1.4]] as const)
    it(`${name}: ні стін, ні дороги, ні стелі між машиною й камерою`, () => {
      const { old, now } = ride(loadTrack(name, rev), 'phone', lane, 240);
      expect(old.wall + old.road + old.roof).toBeGreaterThan(30);
      expect([now.wall, now.road, now.roof, now.near]).toEqual([0, 0, 0, 0]);
      expect(now.dist / now.frames).toBeGreaterThan(6.5);
    }, 60_000);
});

describe.skipIf(!hasGame || !FULL)('NFS5: камера на всіх трасах, до й після', () => {
  it('таблиця', () => {
    const rows: string[] = [];
    const bad: unknown[] = [];
    const show = (t: Tally) => `${t.wall}/${t.road}/${t.roof}/${t.near}/${t.inCar} стрибок ${t.jump.toFixed(2)} (${t.jumps}) ${(t.dist / t.frames).toFixed(2)} м ${(t.ms / t.frames).toFixed(3)} мс макс ${t.msMax.toFixed(1)}`;
    const views = (process.env.NFS5_CAMERA_VIEWS?.split(',') ?? ['phone']) as View[];
    for (const name of NFS5_TRACKS) {
      if (name === 'skidpad' || (FULL !== '1' && !name.includes(FULL!))) continue;
      for (const view of views)
        for (const rev of [false, true]) {
          const tr = loadTrack(name, rev);
          for (const lane of [0.3, -1.4, 1.4]) {
            const { old, now } = ride(tr, view, lane, 240);
            rows.push(`${name} ${rev ? 'назад' : 'вперед'} ${view} ${lane} кадрів ${now.frames} граней ${tr.blockers.count} сітка ${tr.buildMs.toFixed(0)} мс\n   до    ${show(old)}\n   після ${show(now)}`);
            bad.push({ name, rev, view, lane, old: old.bad, now: now.bad });
          }
        }
    }
    const table = `стіна/дорога/стеля/ближня площина/у машині\n${rows.join('\n')}\n`;
    const out = process.env.NFS5_CAMERA_OUT;
    if (out) {
      writeFileSync(`${out}.txt`, table);
      writeFileSync(`${out}.json`, JSON.stringify(bad));
    } else process.stdout.write(table);
    expect(rows.length).toBeGreaterThan(0);
  }, 1_800_000);
});
