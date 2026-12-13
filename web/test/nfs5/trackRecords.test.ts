/** Рекорди трас оригіналу в `nfs5.trk` (formats/trackRecords.ts): заводські в FEData, читання до байта, запис. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mergeRecords, readTrackRecords, writeTrackRecords } from '@nfs5/formats/trackRecords';
import { NFS5_DIR } from '../gameDirs';

const file = join(NFS5_DIR, 'FEData/Data/nfs5.trk');
const has = existsSync(file);

describe.skipIf(!has)('NFS5: рекорди трас nfs5.trk', () => {
  const base = has ? new Uint8Array(readFileSync(file)) : new Uint8Array();

  it('заводські рекорди — 8 на кожну з 15 трас, за зростанням часу', () => {
    const all = readTrackRecords(base);
    expect(all.size).toBe(15);
    const coastal = all.get('coastal')!;
    expect(coastal).toHaveLength(8);
    expect(coastal[0]).toEqual({ player: 'Alberta', car: '911 Carrera 4', time: 10496 / 64 });
    expect(coastal[7].player).toBe('Dusty');
    for (const list of all.values()) for (let i = 1; i < list.length; i++) expect(list[i].time).toBeGreaterThanOrEqual(list[i - 1].time);
  });

  it('запис тих самих рекордів дає той самий файл до байта', () => {
    expect(writeTrackRecords(base, readTrackRecords(base))).toEqual(base);
  });

  it('новий рекорд потрапляє в список траси, решта трас — без змін', () => {
    const coastal = readTrackRecords(base).get('coastal')!;
    const mine = { player: 'Taras', car: "'89 911 Carrera 4", time: 9550 / 64 };
    const out = writeTrackRecords(base, new Map([['coastal', mergeRecords([mine], coastal)]]));
    const back = readTrackRecords(out);
    expect(back.get('coastal')![0]).toEqual({ player: 'Taras', car: '911 Carrera 4', time: 9550 / 64 });
    expect(back.get('coastal')!.at(-1)!.player).toBe('Bad Brad');
    expect(back.get('alps')).toEqual(readTrackRecords(base).get('alps'));
    expect(out.length).toBe(base.length);
  });
});

const saved = join(NFS5_DIR, 'SaveData/nfs5.trk');
describe.skipIf(!existsSync(saved))('NFS5: рекорди гравця SaveData/nfs5.trk', () => {
  it('читаються й пишуться до байта', () => {
    const d = new Uint8Array(readFileSync(saved));
    const all = readTrackRecords(d);
    expect(all.get('coastal')!.length).toBe(8);
    expect(writeTrackRecords(d, all)).toEqual(d);
  });
});
