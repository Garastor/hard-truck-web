/**
 * Профіль гравця `SaveData/*.sav` (formats/sav.ts): розбір до останнього байта й запис тих самих байтів на справжніх
 * файлах — шаблоні `XXDefXX.sav` і профілі з прогресом (будь-який інший `*.sav` у SaveData). Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { accessorInt, carInfo, parseSav, SAV_FAC_RECORD, SAV_TRN_RECORD, writeSav } from '@nfs5/formats/sav';
import { importSav } from '@nfs5/fe/savImport';
import { exportSav, latinName, savFileName } from '@nfs5/fe/savExport';
import { parseCarDb } from '@nfs5/formats/carDb';
import { parseFac } from '@nfs5/formats/fac';
import { parsePrt } from '@nfs5/formats/prt';
import { parseTrn } from '@nfs5/formats/trn';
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

describe.skipIf(!has)('NFS5: імпорт профілю оригіналу в гравця порту', () => {
  const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));
  const data = () => ({
    cars: parseCarDb(read('FEData/Data/nfs5.car')),
    parts: parsePrt(read('FEData/Data/nfs5.prt')),
    events: parseTrn(read('FEData/Data/nfs5.trn')),
    missions: parseFac(read('FEData/Data/nfs5.fac')),
  });

  it('шаблон — новий гравець без кар\'єри й Factory Driver', () => {
    const p = importSav(parseSav(read('SaveData/XXDefXX.sav')), data());
    expect(p.career).toBeNull();
    expect(p.factory).toBeNull();
    expect(p.picture).toBe(0);
  });

  it.skipIf(!others.length)('профіль з прогресом: гараж, гроші, ера, пройдені події, ринок, Factory Driver', () => {
    const d = data();
    for (const f of others) {
      const s = parseSav(read(join('SaveData', f)));
      const p = importSav(s, d);
      const c = p.career!;
      expect(p.name).toBe(s.player.name);
      expect(c.cash).toBe(s.player.money);
      // Кожна машина гаража з nfs5.car переноситься.
      expect(c.garage.length).toBe(s.player.cars.length);
      for (const car of c.garage) {
        expect(d.cars.some((r) => r.id === car.carId)).toBe(true);
        expect(car.color).toBeGreaterThanOrEqual(0);
      }
      expect(c.era).toBe(s.tournament.era - 521);
      expect(Object.keys(c.completed).length).toBeGreaterThan(0);
      expect(c.market!.length).toBe(s.used.cars.length);
      if (p.factory) {
        expect(p.factory.next).toBeGreaterThan(0);
        for (const [i, t] of Object.entries(p.factory.best)) {
          // Час (1/64 с) — не довший за ліміт у завданнях без суперників (з ними ліміт не діє).
          const m = d.missions[+i];
          if (m.timeLimit && !m.rivals.length) expect(t).toBeLessThanOrEqual(m.timeLimit);
        }
      }
    }
  });
});

describe.skipIf(!has)('NFS5: експорт гравця порту в профіль оригіналу', () => {
  const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));
  const raw = () => ({
    cars: parseCarDb(read('FEData/Data/nfs5.car')),
    parts: parsePrt(read('FEData/Data/nfs5.prt')),
    events: parseTrn(read('FEData/Data/nfs5.trn')),
    missions: parseFac(read('FEData/Data/nfs5.fac')),
    fac: read('FEData/Data/nfs5.fac'),
    trn: read('FEData/Data/nfs5.trn'),
    car: read('FEData/Data/nfs5.car'),
    prt: read('FEData/Data/nfs5.prt'),
  });

  it('новий гравець — ті самі блоки, що в шаблоні оригіналу (крім імені й налаштувань меню)', () => {
    const t = parseSav(read('SaveData/XXDefXX.sav'));
    const s = parseSav(exportSav({ name: 'Taras', picture: 2, career: null, factory: null }, raw()));
    expect(s.order).toEqual(t.order);
    expect(s.missions).toEqual(t.missions);
    expect(s.tournament).toEqual(t.tournament);
    expect(s.used).toEqual(t.used);
    expect(s.parts).toEqual(t.parts);
    expect(s.personalities).toEqual(t.personalities);
    expect(s.knockout).toEqual(t.knockout);
    expect(s.cd).toEqual(t.cd);
    expect({ ...s.player, name: '', netName: '', portrait: 8 }).toEqual(t.player);
    expect(s.accessors).toEqual([]);
  });

  it.skipIf(!others.length)('профіль з прогресом: імпорт → експорт → імпорт дає того самого гравця', () => {
    const d = raw();
    for (const f of others) {
      const a = importSav(parseSav(read(join('SaveData', f))), d);
      const b = importSav(parseSav(exportSav(a, d)), d);
      expect({ ...b, name: a.name }).toEqual(a);
    }
  });

  it.skipIf(!others.length)('склад деталей (PartsMarket): імпорт → експорт дає ті самі записи', () => {
    const d = raw();
    for (const f of others) {
      const src = parseSav(read(join('SaveData', f)));
      const a = importSav(src, d);
      expect(a.career?.parts?.length ?? 0).toBe(src.parts.length);
      expect(parseSav(exportSav(a, d)).parts).toEqual(src.parts);
    }
  });

  it('ім\'я латиницею для оригіналу', () => {
    expect(latinName('Тарас')).toBe('Taras');
    expect(latinName('Їжак')).toBe('Yizhak');
    expect(savFileName({ name: 'гравець', picture: 3, career: null, factory: null })).toBe('3hravets.sav');
  });
});
