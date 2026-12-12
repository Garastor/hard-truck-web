/**
 * Профіль гравця `SaveData/*.sav` (formats/sav.ts): розбір до останнього байта й запис тих самих байтів на справжніх
 * файлах — шаблоні `XXDefXX.sav` і профілі з прогресом (будь-який інший `*.sav` у SaveData). Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { accessorInt, carInfo, parseSav, SAV_FAC_RECORD, SAV_TRN_RECORD, writeSav } from '@nfs5/formats/sav';
import { NFS5_DIR } from '../gameDirs';

const dir = join(NFS5_DIR, 'SaveData');
const template = join(dir, 'XXDefXX.sav');
const has = existsSync(template);
const others = has ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.sav') && f !== 'XXDefXX.sav') : [];

describe.skipIf(!has)('NFS5: профіль SaveData/*.sav', () => {
  it('шаблон нового гравця: 11 000 $, порожній гараж, 1950 рік, класична ера, нічого не пройдено', () => {
    const b = new Uint8Array(readFileSync(template));
    const s = parseSav(b);
    expect(s.order).toEqual(['Missions', 'PartsMarket', 'Tournament', 'PlayerInfo', 'TrackRecords', 'UsedCarMarket', 'Personalities', 'Knockout', 'CDPlayer', 'accessor']);
    expect(s.player.money).toBe(11000);
    expect(s.player.cars.length).toBe(0);
    expect(s.player.portrait).toBe(8);
    expect(s.tournament.year).toBe(1950);
    expect(s.tournament.era).toBe(0x209);
    expect(s.tournament.image.length).toBe(35 * SAV_TRN_RECORD);
    expect(s.missions.length).toBe(34 * SAV_FAC_RECORD);
    expect(s.used.year).toBe(1950);
    expect(s.accessors.length).toBe(223);
    expect(writeSav(s)).toEqual(b);
  });

  it.skipIf(!others.length)('профілі з прогресом: розбір до останнього байта й ті самі байти після запису', () => {
    for (const f of others) {
      const b = new Uint8Array(readFileSync(join(dir, f)));
      const s = parseSav(b);
      expect(writeSav(s)).toEqual(b);
      for (const c of [...s.player.cars, ...s.used.cars]) {
        const i = carInfo(c);
        expect(i.year).toBeGreaterThanOrEqual(1948);
        expect(i.year).toBeLessThanOrEqual(2001);
      }
      expect(accessorInt(s, 'Chronicle.Year')).not.toBeNull();
    }
  });
});
