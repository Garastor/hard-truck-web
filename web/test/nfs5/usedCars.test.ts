/**
 * Ринок вживаних машин (fe/usedCars.ts, career.ts buyUsed): оновлення після заїзду, межа 25, купівля зі зносом.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCarDb } from '@nfs5/formats/carDb';
import { MARKET_MAX, makeUsed, marketOrder, updateMarket, usedValue } from '@nfs5/fe/usedCars';
import { buyUsed, type CareerState } from '@nfs5/fe/career';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

/** Детермінований генератор (LCG) для відтворюваних перевірок. */
function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

describe.skipIf(!has)('NFS5 вживані машини', () => {
  const cars = has ? parseCarDb(read('FEData/Data/nfs5.car')) : [];

  it('ринок — лише машини гравця, старші за рік кар\'єри на 2+ роки; не більше 25', () => {
    const rand = lcg(7);
    let m = updateMarket([], cars, 1956, rand);
    expect(m.length).toBeGreaterThan(0);
    for (let k = 0; k < 20; k++) m = updateMarket(m, cars, 1975, rand);
    expect(m.length).toBeLessThanOrEqual(MARKET_MAX);
    for (const u of m) {
      const c = cars.find((x) => x.id === u.carId)!;
      expect(c.group).toBeLessThan(2);
      expect(c.year).toBeLessThan(1975 - 1);
      expect(u.asking).toBe(usedValue(c, u.wear, 1975, u.mileage, u.wins));
    }
  });

  it('у 1950 ринок порожній (машин, старших на 2 роки, ще немає)', () => {
    expect(updateMarket([], cars, 1950, lcg(1))).toEqual([]);
  });

  it('вартість: коефіцієнт року з nfs5.car, пробіг, знос, перемоги, не менше 5 %', () => {
    const c = cars.find((x) => x.id === 76)!; // '50 356 1100 Cabriolet, $11 000
    // Таблиця з 1948 (53 роки): відхід від 100 % — з 1951 (рік після моделі); класика дорожчає (1970 — 430 %).
    expect(c.valueByYear.length).toBe(53);
    expect(c.valueByYear[2]).toBe(100);
    expect(c.valueByYear[1970 - 1948]).toBe(430);
    // Ціла машина — теж −1 % (0x5b7c48).
    expect(usedValue(c, undefined, 1950)).toBe(11000 - 110);
    const base = Math.trunc((11000 * c.valueByYear[1956 - 1948]) / 100);
    // Пробіг 12 тис. (−15 %), знос двигуна 45 (загальний 5 → −1 %), 4 перемоги (+4 %) — кожен доданок цілим.
    const t = (p: number) => Math.trunc((base * p) / 100);
    expect(usedValue(c, { ENGINE: 45 }, 1956, 12000, 4)).toBe(base + t(-15) + t(-1) + t(4));
    expect(usedValue(c, { ENGINE: 100, TIRES: 100, BODYWORK: 100 }, 1956, 99999, 0)).toBeGreaterThanOrEqual(Math.trunc(base * 0.05));
    // Міліція й трафік на ринок не потрапляють.
    expect(cars.filter((x) => x.name.startsWith('Cop')).every((x) => x.kind === 2)).toBe(true);
    const m = updateMarket([], cars, 2000, lcg(5));
    expect(m.every((u) => cars.find((x) => x.id === u.carId)?.kind === 0)).toBe(true);
  });

  it('купівля: гроші, гараж і знос', () => {
    const c = cars.find((x) => x.id === 76)!;
    const u = { ...makeUsed(c, 1956, lcg(3)), wear: { ENGINE: 30 } };
    const s = { cash: u.asking + 5, garage: [], current: -1, market: [u] } as unknown as CareerState;
    expect(buyUsed(s, 0)).toBe(true);
    expect(s.cash).toBe(5);
    expect(s.market).toEqual([]);
    expect(s.garage[0]).toMatchObject({ carId: 76, paid: u.asking, wear: { ENGINE: 30 } });
    expect(buyUsed(s, 0)).toBe(false);
  });
});

describe.skipIf(!has)('NFS5 список вживаних — за ерою, класом і роком', () => {
  const cars = has ? parseCarDb(read('FEData/Data/nfs5.car')) : [];
  it('marketOrder: ера → клас → рік, номери — у ринку', () => {
    let m = updateMarket([], cars, 1956, lcg(3));
    for (let k = 0; k < 30; k++) m = updateMarket(m, cars, 1980 + (k % 15), lcg(k + 9));
    const byId = (id: number) => cars.find((c) => c.id === id);
    const l = marketOrder(m, byId);
    expect(l.length).toBe(m.length);
    expect(new Set(l.map((x) => x.i)).size).toBe(m.length);
    for (const x of l) expect(m[x.i]).toBe(x.u);
    for (let k = 1; k < l.length; k++) {
      const a = l[k - 1].c, b = l[k].c;
      expect(a.era < b.era || (a.era === b.era && (a.klass < b.klass || (a.klass === b.klass && a.year <= b.year)))).toBe(true);
    }
    expect(new Set(l.map((x) => x.c.era)).size).toBeGreaterThan(1);
  });
});
