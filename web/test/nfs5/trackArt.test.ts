/**
 * Щит зали трас (render/feRoom.ts, «налаштувати трасу…»): картинки — `FEData/TrackArt/<ім'я>.fsh`, ім'я — запис траси
 * `nfs5.trk` +0x44 (реверс 0x4ea9b0), регістр у записі інший, ніж у файлів (`AutobahnSP` — `autobahnSp.fsh`,
 * `industSp` — `industsp.fsh`). Кожна траса має знайти свій файл (без урахування регістру) і в теці гри, і в списку
 * файлів, які порт імпортує на телефон.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTrackDb } from '@nfs5/formats/trackDb';
import { FE_ROOM_FILES } from '@nfs5/files';
import { matchRequired } from '@shared/gameStore';
import { NFS5_DIR } from '../gameDirs';

const trk = join(NFS5_DIR, 'FEData/Data/nfs5.trk');

describe.skipIf(!existsSync(trk))('NFS5: картинки щита зали трас', () => {
  it('кожна траса → свій *Sp.fsh (у грі й у файлах порту)', () => {
    const tracks = parseTrackDb(new Uint8Array(readFileSync(trk)));
    const files = new Set(readdirSync(join(NFS5_DIR, 'FEData/TrackArt')).map((f) => f.toLowerCase()));
    const want: Record<string, string> = {
      coastal: 'coastalsp', forest: 'forestsp', foothills: 'foothisp', alps: 'alpssp', autobahn: 'autobahnsp',
      castle: 'castlesp', farmland: 'farmsp', industrial: 'industsp', monaco1: 'monaco1sp', monaco2: 'monaco2sp',
      monaco3: 'monaco3sp', monaco4: 'monaco4sp', monaco5: 'monaco5sp', canyon: 'canysp',
    };
    let n = 0;
    for (const t of tracks) {
      const art = t.art.toLowerCase();
      const exp = want[t.file.toLowerCase()];
      if (exp) {
        expect(art, t.file).toBe(exp);
        n++;
      }
      expect(files.has(`${art}.fsh`), `${t.file}: ${t.art}.fsh`).toBe(true);
      expect(matchRequired(FE_ROOM_FILES, `FEData/TrackArt/${t.art}.fsh`), t.art).not.toBeNull();
    }
    expect(n).toBe(14);
  });
});
