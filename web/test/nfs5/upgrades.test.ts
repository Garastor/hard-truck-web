/**
 * Покращення машини (fe/upgrades.ts): крамниця деталей моделі, українські назви слотів, встановлення куплених.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePrt } from '@nfs5/formats/prt';
import { parseCarDb } from '@nfs5/formats/carDb';
import { install, installedParts, partLabel, shopParts, slotOf } from '@nfs5/fe/upgrades';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

describe.skipIf(!has)('NFS5 покращення', () => {
  const parts = has ? parsePrt(read('FEData/Data/nfs5.prt')) : [];
  const cars = has ? parseCarDb(read('FEData/Data/nfs5.car')) : [];

  it('кожен слот nfs5.prt має українську назву', () => {
    for (const p of parts) expect(partLabel(p), slotOf(p)).toMatch(/^[а-яіїєґ' ()]+$/i);
  });

  it('крамниця — деталі моделі машини, не новіші за рік; куплена деталь заміняє слот', () => {
    const car = cars.find((c) => c.id === 97)!; // '56 356 A 1300
    const shop = shopParts(car, parts, 1956);
    expect(shop.length).toBeGreaterThan(10);
    expect(shop.every((p) => p.model === '356A' && p.year <= 1956)).toBe(true);
    const own = installedParts(car, undefined, parts);
    const engine = own.find((p) => slotOf(p) === '1|Engine')!;
    const better = shop.find((p) => slotOf(p) === '1|Engine' && p.id !== engine.id)!;
    const ids = install(own, [better]);
    expect(ids).toContain(better.id);
    expect(ids).not.toContain(engine.id);
    expect(ids.length).toBe(own.length);
    // Збережені номери — і є встановлений набір.
    expect(installedParts(car, ids, parts).map((p) => p.id).sort()).toEqual([...ids].sort());
  });
});
