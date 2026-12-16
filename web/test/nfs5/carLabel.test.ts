/** Короткі назви машин для табло (race/carLabel.ts): однакові основи розрізняються відмінністю в дужках. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCarDb } from '@nfs5/formats/carDb';
import { carLabeler, parseCarName } from '@nfs5/race/carLabel';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData/Data/nfs5.car'));

describe('NFS5: назви машин на табло', () => {
  it('розбирає рік, основу, кузов і покоління', () => {
    expect(parseCarName("'93 911 Turbo 3.6 Coupé (964)")).toEqual({ year: "'93", base: '911 Turbo 3.6', body: 'Coupé', gen: '964' });
    expect(parseCarName('95 911 Turbo 3.6 Coupé (993)')).toEqual({ year: "'95", base: '911 Turbo 3.6', body: 'Coupé', gen: '993' });
    expect(parseCarName('356 A 1600 Speedster')).toEqual({ year: '', base: '356 A 1600', body: 'Speedster', gen: '' });
  });

  describe.skipIf(!has)('на машинах nfs5.car', () => {
    const cars = has ? parseCarDb(new Uint8Array(readFileSync(join(NFS5_DIR, 'FEData/Data/nfs5.car')))) : [];
    const label = carLabeler(cars);
    const names = [...new Set(cars.filter((c) => c.kind === 0 && c.name.startsWith("'")).map((c) => c.name.trim()))];

    it('кожна машина гравця має свою назву', () => {
      const labels = names.map(label);
      const dup = labels.filter((l, i) => labels.indexOf(l) !== i);
      expect(dup).toEqual([]);
    });

    it('два 911 Turbo 3.6 — за поколінням; кузови 356 — за кузовом; однакові назви — за роком', () => {
      expect(label("'93 911 Turbo 3.6 Coupé (964)")).toBe('911 Turbo 3.6 (964)');
      expect(label("'96 911 Carrera 4 Coupé (993)")).toBe("911 Carrera 4 (Coupé, 993, '96)");
      expect(label("'50 356 1100 Cabriolet")).toBe('356 1100 (Cabriolet)');
      expect(label("'95 911 Turbo 3.6 Coupé (993)")).toBe('911 Turbo 3.6 (993)');
      expect(label("'56 356 A 1600 Speedster")).toBe('356 A 1600 (Speedster)');
      expect(label("'94 911 Carrera Coupé (993)")).toBe("911 Carrera (Coupé, '94)");
      expect(label("'96 911 Carrera Coupé (993)")).toBe("911 Carrera (Coupé, '96)");
      // Однозначна основа — без дужок.
      expect(label("'87 959")).toBe('959');
      expect(label("'00 911 Turbo (996)")).toBe('911 Turbo');
    });

    it('рекорди: назва без апострофа — як повна; без року — без року', () => {
      expect(label('93 911 Turbo 3.6 Coupé (964)')).toBe('911 Turbo 3.6 (964)');
      expect(label('911 Turbo 3.6 Coupé (993)')).toBe('911 Turbo 3.6 (993)');
      expect(label('911 Carrera Coupé (993)')).toBe('911 Carrera (Coupé)');
      expect(label('Щось невідоме')).toBe('Щось невідоме');
    });

    it('огляд усіх назв', () => {
      for (const n of names) console.log(`${n} → ${label(n)}`);
    });
  });
});
