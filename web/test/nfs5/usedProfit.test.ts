/**
 * «Еволюція»: купити побиту вживану → відремонтувати → продати (як в оригіналі — з прибутком). Ціна купівлі —
 * ASKING ринку (вартість 0x4f8e50 зі знижкою за знос), ремонт — Σ Pinf·⌊2D⌋/100 деталей, продаж — та сама вартість
 * уже без зносу (знос −26 % → −1 %). Пробіг і перемоги переходять у гараж і в ціну продажу.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCarDb } from '@nfs5/formats/carDb';
import { parsePrt } from '@nfs5/formats/prt';
import { parseTrn } from '@nfs5/formats/trn';
import { usedValue, type UsedCar } from '@nfs5/fe/usedCars';
import { buyUsed, newCareer, sellCar, sellValue } from '@nfs5/fe/career';
import { repaired, stockParts, totalCost, type Wear } from '@nfs5/fe/repair';
import { installedParts } from '@nfs5/fe/upgrades';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

describe.skipIf(!has)('NFS5 вживана: купити → відремонтувати → продати', () => {
  const cars = has ? parseCarDb(read('FEData/Data/nfs5.car')) : [];
  const parts = has ? parsePrt(read('FEData/Data/nfs5.prt')) : [];
  const stock = has ? stockParts(parseTrn(read('FEData/Data/nfs5.trn'))) : new Map();

  /** Прибуток угоди для машини `id` у рік `year` зі зносом `wear` усіх груп. */
  const deal = (id: number, year: number, d: number, mileage = 8000, wins = 2) => {
    const car = cars.find((c) => c.id === id)!;
    const wear: Wear = { ENGINE: d, BRAKES: d, TRANSMISSION: d, SUSPENSION: d, SHOCKS: d, BODYWORK: d, SWAYBARS: d, TIRES: d, COSMETIC: d };
    const u: UsedCar = { carId: id, color: 0, asking: usedValue(car, wear, year, mileage, wins), mileage, wins, wear };
    const s = newCareer('т');
    s.cash = 1e7;
    s.market = [u];
    const cash0 = s.cash;
    expect(buyUsed(s, 0)).toBe(true);
    const o = s.garage[0];
    expect(o.miles).toBe(mileage);
    expect(o.wins).toBe(wins);
    const repair = totalCost(o.wear, ['OVERALL'], installedParts(car, o.parts, parts, stock), year);
    s.cash -= repair;
    o.wear = repaired(o.wear, ['OVERALL']);
    expect(sellCar(s, 0, sellValue(o, car, year))).toBe(true);
    return { asking: u.asking, repair, sold: s.cash - cash0 + u.asking + repair, profit: s.cash - cash0 };
  };

  it('стара класика пізніше — прибуток (коеф. вартості росте швидше за інфляцію деталей), свіжа — близько нуля', () => {
    // '52 356 1500 Cabriolet, знос 20 у всіх групах. 1975: купівля $49 902, ремонт $3 006, продаж $59 751.
    const late = deal(80, 1975, 20);
    expect(late).toEqual({ asking: 49902, repair: 3006, sold: 59751, profit: 6843 });
    // 1960: знижка за знос (−16 % → −1 %) з'їдається ремонтом — невеликий мінус.
    const early = deal(80, 1960, 20);
    expect(early.profit).toBeLessThan(0);
    expect(early.profit).toBeGreaterThan(-500);
  });

  it('продаж відремонтованої = вартість без зносу (−1 %), купівля — зі знижкою за знос', () => {
    const car = cars.find((c) => c.id === 80)!;
    const r = deal(80, 1960, 40);
    expect(r.sold).toBe(usedValue(car, undefined, 1960, 8000, 2));
    expect(r.asking).toBe(usedValue(car, { ENGINE: 40, BRAKES: 40, TRANSMISSION: 40, SUSPENSION: 40, SHOCKS: 40, BODYWORK: 40, SWAYBARS: 40, TIRES: 40, COSMETIC: 40 }, 1960, 8000, 2));
    // Знижка за знос — 25 % base: прибуток = 0,25·base − ремонт.
    expect(r.sold - r.asking).toBeGreaterThan(0);
  });
});
