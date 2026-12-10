/**
 * Небо NFS5 (`Track/Sky/<Траса>.txt` і `.fsh`) на файлах гри. Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSkyTxt, skyLevel } from '@nfs5/formats/skyTxt';
import { parseFsh } from '@nfs5/formats/fsh';
import { NFS5_DIR } from '../gameDirs';

const SKY = join(NFS5_DIR, 'GameData/Track/Sky');
const has = existsSync(SKY);

describe.skipIf(!has)('NFS5: небо', () => {
  const txts = has ? readdirSync(SKY).filter((n) => /\.txt$/i.test(n) && !n.includes('копія')) : [];

  it('усі описи неба: блоки з рівнем, типом і двома регіонами; текстури шарів є у FSH', () => {
    expect(txts.length).toBe(17);
    for (const n of txts) {
      const levels = parseSkyTxt(readFileSync(join(SKY, n), 'latin1'));
      expect(levels.length, n).toBeGreaterThan(0);
      const fshName = readdirSync(SKY).find((f) => f.toLowerCase() === n.toLowerCase().replace('.txt', '.fsh'));
      const fsh = fshName ? parseFsh(new Uint8Array(readFileSync(join(SKY, fshName)))) : null;
      for (const l of levels) {
        expect(['HIGH', 'MEDIUM', 'LOW']).toContain(l.capability);
        expect(['MULTINORMAL', 'BASIC', 'ADDITIVE']).toContain(l.type);
        expect(l.regions.length, `${n} ${l.capability}`).toBe(2);
        for (const r of l.regions) {
          expect(r.maps.length).toBe(l.type === 'MULTINORMAL' ? 3 : 1);
          expect(r.scaleX.length).toBe(r.maps.length);
          if (!fsh) continue;
          // `noyz` у default.txt — процедурний шум (SkyMapSource_Noise), не текстура.
          for (const m of r.maps) if (!/^(none|noyz|noise)$/i.test(m)) expect(fsh.get(m), `${n}: ${m}`).toBeTruthy();
        }
        if (fsh) for (const c of l.clouds) if (!/^(none|flat|noyz|noise)$/i.test(c)) expect(fsh.get(c), `${n}: ${c}`).toBeTruthy();
      }
    }
  });

  it('Alps HIGH: шари st1a/sc1a, хмари cc1a, повільний рух', () => {
    const l = skyLevel(parseSkyTxt(readFileSync(join(SKY, 'Alps.txt'), 'latin1')))!;
    expect(l.capability).toBe('HIGH');
    expect(l.type).toBe('MULTINORMAL');
    expect(l.regions[0].maps).toEqual(['st1a', 'sc1a', 'none']);
    expect(l.regions[0].scaleX).toEqual([1, 2, 0]);
    expect(l.regions[0].moveRatio).toBe(400);
    expect(l.regions[0].windDir).toEqual([90, 40, 0]);
    expect(l.clouds).toEqual(['flat', 'cc1a', 'none']);
  });
});
