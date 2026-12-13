/**
 * Імена суперників (race/opponentNames.ts): з `nfs5.per` (+4 — рядок імені) у `festrings.loc`, як в оригіналі.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLoc } from '@nfs5/formats/loc';
import { parsePer, pickPersonalities } from '@nfs5/formats/per';
import { parseTrn } from '@nfs5/formats/trn';
import { NAMES_FILE, opponentName, opponentNames } from '@nfs5/race/opponentNames';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData/Data/nfs5.per'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

describe.skipIf(!has)('NFS5: імена суперників', () => {
  const per = has ? parsePer(read('FEData/Data/nfs5.per')) : [];
  const loc = has ? parseLoc(read(NAMES_FILE)) : null;

  it('у кожного запису nfs5.per — ім\'я з festrings.loc', () => {
    expect(per).toHaveLength(35);
    for (const p of per) expect(loc!.get(p.nameId)?.trim()).toBeTruthy();
    const name = (id: number) => opponentName(loc, per.find((p) => p.id === id), 0);
    expect([1, 2, 16, 22].map(name)).toEqual(['Stroller', 'Ranger', 'Slick', 'Tbone']);
  });

  it('швидкі перегони: 7 різних водіїв групи складності, імена — з файлу', () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const group of [0, 1, 2]) {
      for (let k = 0; k < 20; k++) {
        const picked = pickPersonalities(per, group, 7, random);
        expect(picked).toHaveLength(7);
        expect(new Set(picked.map((p) => p.id)).size).toBe(7);
        expect(picked.every((p) => p.group === group)).toBe(true);
        const names = picked.map((p, i) => opponentName(loc, p, i));
        expect(names.every((n) => !n.startsWith('Суперник'))).toBe(true);
        // Групи 0 і 1 — по 7 записів з різними іменами; у групі 2 однакові імена можливі й в оригіналі (24/25 «Billy»).
        if (group < 2) expect(new Set(names).size).toBe(7);
      }
    }
  });

  it('кар\'єра: водії події nfs5.trn — Dylan…Backlash, без повторів', () => {
    const events = parseTrn(read('FEData/Data/nfs5.trn')).filter((e) => e.rivals.length);
    expect(events.length).toBeGreaterThan(0);
    const all = new Set<string>();
    for (const e of events) {
      const names = e.rivals.map((r, i) => opponentName(loc, per.find((p) => p.id === r.driver), i));
      expect(new Set(names).size).toBe(names.length);
      names.forEach((n) => all.add(n));
    }
    expect([...all].sort()).toEqual(['Amazon', 'Backlash', 'Dylan', 'Leadfoot', 'Parise', 'Steele', 'Wingnut']);
  });

  it('без особистості чи файлу — «Суперник N»', async () => {
    expect(opponentName(null, per[0], 2)).toBe('Суперник 3');
    expect(opponentName(loc, undefined, 0)).toBe('Суперник 1');
    const src = { read: async () => { throw new Error('немає'); } } as never;
    expect(await opponentNames(src, [per[0], undefined])).toEqual(['Суперник 1', 'Суперник 2']);
  });
});
