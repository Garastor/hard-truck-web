/**
 * Світло машини NFS5 (`Track/<траса>.map`) і текстури відблисків (`.env`) на файлах гри. Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { carLightSection, fourCc, parseCarLightMap } from '@nfs5/formats/carLightMap';
import { parseFsh } from '@nfs5/formats/fsh';
import { parseIni } from '@nfs5/formats/ini';
import { NFS5_TRACKS } from '@nfs5/files';
import { parseCrp } from '@nfs5/formats/crp';
import { trackSliceAxes, trackSlices } from '@nfs5/formats/slices';
import { NFS5_DIR } from '../gameDirs';

const TRACK = join(NFS5_DIR, 'GameData/Track');
const has = existsSync(TRACK);

describe.skipIf(!has)('NFS5: світло машини', () => {
  it('імена текстур — 4 символи з u32', () => {
    expect(fourCc(538976305)).toBe('1');
    expect(fourCc(540103746)).toBe('BT1');
  });

  it('усі .map: кількість секцій = count, текстури є в .env', () => {
    for (const t of NFS5_TRACKS) {
      const raw = readFileSync(join(TRACK, `${t}.map`));
      const map = parseCarLightMap(raw);
      expect(map.sections.length, t).toBe(Number(parseIni(raw).get('header')!.get('count')));
      const env = parseFsh(new Uint8Array(readFileSync(join(TRACK, `${t}.env`))));
      for (const s of map.sections) {
        expect(s.textureSize, t).toBeGreaterThan(0);
        for (const n of [...s.open, ...s.covered]) if (n !== '1') expect(env.images.some((im) => im.name.trim() === n), `${t}: ${n}`).toBe(true);
      }
    }
  });

  it('Alps: слабке сонце й сильне розсіяне; секції — окремі слайси біля ліхтарів', () => {
    const map = parseCarLightMap(readFileSync(join(TRACK, 'alps.map')));
    expect(map.tint[0]).toBeCloseTo(0.5695, 3);
    expect(map.ambient[0]).toBeCloseTo(1.2318, 3);
    expect(map.interiorDiffuse).toEqual([1, 1, 1]);
    expect(carLightSection(map, 414)?.open[0]).toBe('BT1');
    expect(carLightSection(map, 415)).toBeNull();
  });

  it('осі слайсів (для env-відблисків): одиничні вектори вперед і вбік, майже перпендикулярні', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, 'autobahn.crp'))));
    const ax = trackSliceAxes(crp);
    expect(ax.length / 6).toBe(trackSlices(crp).length / 3);
    for (let k = 0; k < ax.length; k += 6 * 97) {
      const f = [ax[k], ax[k + 1], ax[k + 2]];
      const s = [ax[k + 3], ax[k + 4], ax[k + 5]];
      expect(Math.hypot(...f)).toBeCloseTo(1, 2);
      expect(Math.hypot(...s)).toBeCloseTo(1, 2);
      expect(Math.abs(f[0] * s[0] + f[1] * s[1] + f[2] * s[2])).toBeLessThan(0.1);
    }
  });
});
