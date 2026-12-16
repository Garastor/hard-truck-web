import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseViv } from '@nfs5/formats/viv';
import { parseCrd } from '@nfs5/formats/bnk';
import { VIEW, cabinMuffle, engineView } from '@nfs5/audio/engineSound';
import { NFS5_DIR } from '../gameDirs';

const SOUNDS = join(NFS5_DIR, 'GameData/Sounds');

describe('звук двигуна за камерою', () => {
  it('вид: кабіна — режим 0, капот — 1, решта й проліт — зовні', () => {
    expect(engineView('cockpit', false)).toBe('cabin');
    expect(engineView('hood', false)).toBe('hood');
    for (const c of ['chase', 'far', 'tv']) expect(engineView(c, false)).toBe('outside');
    expect(engineView('cockpit', true)).toBe('outside');
    expect(VIEW.cabin).toEqual({ gain: 115, x5: 0 });
    expect(VIEW.hood).toEqual({ gain: 90, x5: 35 });
    expect(VIEW.outside.gain).toBe(226);
  });

  it('фільтр ефектів 3000 Гц лише в кабіні', () => {
    expect(cabinMuffle('cabin')).toBe(3000);
    expect(cabinMuffle('hood')).toBe(Infinity);
    expect(cabinMuffle('outside')).toBe(Infinity);
  });

  it.skipIf(!existsSync(SOUNDS))('кожен банк має кабінні таблиці .cct/.clt по 4 шари', () => {
    const banks = readdirSync(SOUNDS).filter((f) => /^sd\w+\.viv$/i.test(f) && !/16\.viv$/i.test(f));
    expect(banks.length).toBe(20);
    for (const f of banks) {
      const viv = parseViv(new Uint8Array(readFileSync(join(SOUNDS, f))));
      for (const ext of ['.cct', '.clt']) {
        const e = viv.entries.find((x) => x.name.toLowerCase().endsWith(ext));
        expect(e, `${f} ${ext}`).toBeTruthy();
        const layers = parseCrd(viv.get(e!.name)!);
        expect(layers.length, `${f} ${ext}`).toBeGreaterThanOrEqual(4);
      }
    }
  });
});
