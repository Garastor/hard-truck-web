/**
 * Покращення машини (fe/upgrades.ts): крамниця деталей моделі, українські назви слотів, встановлення куплених.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePrt } from '@nfs5/formats/prt';
import { parseCarDb } from '@nfs5/formats/carDb';
import {
  applyDeal, driveParts, groupRows, install, installedParts, installSpare, isRequired, partLabel, partTitle, shopParts, slotOf,
  uninstallPart,
} from '@nfs5/fe/upgrades';
import { PART_UK } from '@nfs5/fe/partStrings';
import { parseTrn } from '@nfs5/formats/trn';
import { stockParts } from '@nfs5/fe/repair';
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

  it('для їзди: увесь набір; без свого набору — набір суперника тієї ж моделі, без покращення «Engine»', () => {
    const stock = stockParts(parseTrn(read('FEData/Data/nfs5.trn')));
    const byId = new Map(parts.map((p) => [p.id, p]));
    const car97 = cars.find((c) => c.id === 97)!; // '56 356 A 1300 — свого набору в nfs5.trn немає
    expect(stock.has(97)).toBe(false);
    const ids = driveParts(car97, undefined, parts, stock);
    expect(ids.length).toBeGreaterThan(5);
    expect(ids.length).toBeLessThanOrEqual(20);
    const names = ids.map((i) => byId.get(i)!.name);
    expect(names).toContain('Engine (Standard)');
    expect(names).not.toContain('Engine');
    // Свій набір — як у nfs5.trn.
    const car101 = cars.find((c) => c.id === 101)!;
    expect(driveParts(car101, undefined, parts, stock)).toEqual(stock.get(101));
    // Моделі без своїх деталей (959, 928, GT2, GT3) — без деталей.
    const known = new Set(parts.map((p) => p.model));
    const foreign = cars.find((c) => c.group < 2 && !known.has(c.family) && driveParts(c, undefined, parts, stock).length === 0);
    if (foreign) expect(driveParts(foreign, [13], parts, stock)).toEqual([]);
  });

  it('назви й описи деталей — з festrings (номер @0x004, опис +500), українською', () => {
    for (const p of parts) {
      expect(PART_UK[p.nameId], `${p.id} ${p.nameId}`).toBeTruthy();
      expect(PART_UK[p.nameId + 500], `${p.id} опис`).toBeTruthy();
    }
    const p = parts.find((x) => x.nameId === 5100 && x.model === '356')!;
    expect(partTitle(p, (id) => PART_UK[id])).toBe('356 Стандартний маховик');
  });

  it('склад: купівля ставить деталь, замінена — на склад; продаж зі складу; встановити й зняти', () => {
    const byId = new Map(parts.map((p) => [p.id, p]));
    const car = cars.find((c) => c.id === 97)!;
    const own = installedParts(car, undefined, parts);
    const engine = own.find((p) => slotOf(p) === '1|Engine')!;
    const better = shopParts(car, parts, 1960).find((p) => slotOf(p) === '1|Engine' && p.id !== engine.id)!;
    let st = applyDeal({ installed: own.map((p) => p.id), spare: [] }, byId, [better], []);
    expect(st.installed).toContain(better.id);
    expect(st.spare).toEqual([engine.id]);
    // Повернути стару — нова йде на склад.
    st = installSpare(st, byId, engine);
    expect(st.installed).toContain(engine.id);
    expect(st.spare).toEqual([better.id]);
    // Продаж зі складу.
    st = applyDeal(st, byId, [], [better.id]);
    expect(st.spare).toEqual([]);
    // Обов'язкове не знімається, необов'язкове — на склад.
    expect(isRequired(engine)).toBe(true);
    expect(uninstallPart(st, engine)).toBe(st);
    const extra = own.find((p) => !isRequired(p))!;
    const off = uninstallPart(st, extra);
    expect(off.installed).not.toContain(extra.id);
    expect(off.spare).toContain(extra.id);
  });

  it('дерево: групи в порядку оригіналу, заголовок перед деталями групи', () => {
    const car = cars.find((c) => c.id === 97)!;
    const rows = groupRows(shopParts(car, parts, 2000), (p) => p);
    expect('group' in rows[0] && rows[0].group).toBe('ENGINE');
    const groups = rows.flatMap((r) => ('group' in r ? [r.group] : []));
    expect(new Set(groups).size).toBe(groups.length);
  });
});
