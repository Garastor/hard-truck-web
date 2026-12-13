/**
 * Дороги мінікарти (ui/minimapRoads.ts): без прямих між кінцями сегментів зрізів («павутина» на автобані).
 * Кожен відрізок карти — коротший за проріджений крок зрізів і лежить на справжній дорозі.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { trackSlices } from '@nfs5/formats/slices';
import { parseSlices } from '@nfs5/formats/trackData';
import { JOIN, mapRoads } from '@nfs5/ui/minimapRoads';
import { NFS5_DIR } from '../gameDirs';

const TRACK = join(NFS5_DIR, 'GameData/Track');
const has = existsSync(join(TRACK, 'autobahn.crp'));
const TRACKS = ['alps', 'autobahn', 'canyon', 'castle', 'coastal', 'farmland', 'foothills', 'forest', 'industrial', 'monaco1', 'monaco2', 'monaco3', 'monaco4', 'monaco5', 'skidpad'];

describe.skipIf(!has)('NFS5: дороги мінікарти', () => {
  it.each(TRACKS)('%s: лише вздовж справжніх доріг', (t) => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, `${t}.crp`))));
    const s = trackSlices(crp);
    const n = s.length / 3;
    const roads = mapRoads(s);
    // Частин не менше, ніж сегментів із розривами між ними (кожен сегмент — своя частина чи продовження сусідньої).
    expect(roads.length).toBeGreaterThanOrEqual(1);
    expect(roads.length).toBeLessThanOrEqual(parseSlices(crp).branches.length);
    const step = Math.max(1, Math.floor(n / 400));
    const maxSeg = Math.max(JOIN, step * 12);
    /** Відстань від точки карти (x, −z) до найближчого зрізу. */
    const off = (px: number, pz: number) => {
      let bd = Infinity;
      for (let k = 0; k < n; k++) bd = Math.min(bd, (s[k * 3] - px) ** 2 + (-s[k * 3 + 2] - pz) ** 2);
      return Math.sqrt(bd);
    };
    let longest = 0;
    for (const r of roads) {
      for (let i = 2; i < r.length; i += 2) {
        const len = Math.hypot(r[i] - r[i - 2], r[i + 1] - r[i - 1]);
        longest = Math.max(longest, len);
        expect(off((r[i] + r[i - 2]) / 2, (r[i + 1] + r[i - 1]) / 2)).toBeLessThan(8);
      }
    }
    expect(longest).toBeLessThanOrEqual(maxSeg);
  });

  it('автобан: 46 сегментів — не одна ламана з прямими на кілометри', () => {
    const s = trackSlices(parseCrp(new Uint8Array(readFileSync(join(TRACK, 'autobahn.crp')))));
    expect(mapRoads(s).length).toBeGreaterThan(20);
  });
});
