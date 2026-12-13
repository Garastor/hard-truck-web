/**
 * «Еволюція»: купити побиту вживану → відремонтувати → продати (як в оригіналі — з прибутком). Увесь ланцюжок
 * меню: ринок (`makeUsed`, ціна — вартість 0x4f8e50), купівля (`buyUsed`), ремонт усього (Σ Pinf·⌊2D⌋/100),
 * продаж (`sellValue` — та сама вартість). Вартість містить доданок деталей (0x518220: Pinf·(100 − ⌊2D + 20⌋)/100
 * встановлених − заводських): без нього (до 2026-12-13) ремонт не окупався, і '56 550 A Spyder у 1972–1980 часто
 * продавався в мінус.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCarDb } from '@nfs5/formats/carDb';
import { parsePrt } from '@nfs5/formats/prt';
import { parseTrn } from '@nfs5/formats/trn';
import { makeUsed, usedValue, type UsedCar } from '@nfs5/fe/usedCars';
import { buyUsed, newCareer, sellCar, sellValue } from '@nfs5/fe/career';
import { partValue, repaired, stockParts, totalCost, type Wear } from '@nfs5/fe/repair';
import { installedParts } from '@nfs5/fe/upgrades';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

/** Детермінований генератор (LCG). */
function lcg(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

describe.skipIf(!has)('NFS5 вживана: купити → відремонтувати → продати', () => {
  const cars = has ? parseCarDb(read('FEData/Data/nfs5.car')) : [];
  const parts = has ? parsePrt(read('FEData/Data/nfs5.prt')) : [];
  const stock = has ? stockParts(parseTrn(read('FEData/Data/nfs5.trn'))) : new Map();
  const SPYDER = 168; // '56 550 A Spyder

  /** Увесь ланцюжок для вживаної `u` у рік `year`: гроші до, після купівлі, ремонту й продажу. */
  const chain = (u: UsedCar, year: number) => {
    const car = cars.find((c) => c.id === u.carId)!;
    const s = newCareer('т');
    s.cash = 1e6;
    s.market = [u];
    const cash0 = s.cash;
    const asking = u.asking;
    expect(buyUsed(s, 0)).toBe(true);
    const o = s.garage[s.current];
    // Знос, зони вигляду, пробіг і перемоги переходять у гараж як є.
    expect(o.wear).toEqual(u.wear);
    expect(o.zones).toEqual(u.zones?.some((z) => z > 0) ? u.zones : undefined);
    expect(o.miles ?? 0).toBe(u.mileage);
    const own = installedParts(car, o.parts, parts, stock);
    const cp = { installed: own, stock: installedParts(car, undefined, parts, stock) };
    // Ціна в гаражі після купівлі = ціна продавця (та сама вартість).
    expect(sellValue(o, car, year, cp)).toBe(asking);
    const repair = totalCost(o.wear, ['OVERALL'], own, year);
    s.cash -= repair;
    o.wear = repaired(o.wear, ['OVERALL']);
    const sold = sellValue(o, car, year, cp);
    expect(sellCar(s, s.current, sold)).toBe(true);
    return { asking, repair, sold, profit: s.cash - cash0 };
  };

  const spyderUsed = (year: number, seed: number) => {
    const car = cars.find((c) => c.id === SPYDER)!;
    return makeUsed(car, year, lcg(seed), installedParts(car, undefined, parts, stock));
  };

  it('вартість деталі: ціла — 80 % ціни з інфляцією, кожен % зносу — ще −2 %, не нижче 0', () => {
    const p = installedParts(cars.find((c) => c.id === SPYDER)!, undefined, parts, stock).find((x) => x.type === 10)!;
    expect(partValue(p, undefined, 1956)).toBe(Math.trunc(p.price * 0.8));
    expect(partValue(p, { COSMETIC: 25 }, 1956)).toBe(Math.trunc(p.price * 0.3));
    expect(partValue(p, { COSMETIC: 45 }, 1956)).toBe(0);
  });

  it('550 Spyder, 1975: ланцюжок меню з числами — прибуток', () => {
    const r = chain(spyderUsed(1975, 11), 1975);
    expect(r.profit).toBe(r.sold - r.asking - r.repair);
    expect(r).toMatchInlineSnapshot(`
      {
        "asking": 43815,
        "profit": 7478,
        "repair": 6707,
        "sold": 58000,
      }
    `);
    expect(r.profit).toBeGreaterThan(0);
  });

  it('550 Spyder у 1972–1985: будь-яка вживана з ринку окуповує ремонт', () => {
    for (const year of [1972, 1975, 1978, 1980, 1985]) {
      for (let seed = 1; seed <= 300; seed++) expect(chain(spyderUsed(year, seed), year).profit).toBeGreaterThan(0);
    }
  });

  it('без доданку деталей (старий порт) той самий Spyder міг піти в мінус', () => {
    const car = cars.find((c) => c.id === SPYDER)!;
    const own = installedParts(car, undefined, parts, stock);
    const d = 60;
    const wear: Wear = { ENGINE: d, BRAKES: d, TRANSMISSION: d, SUSPENSION: d, SHOCKS: d, COSMETIC: d };
    const old = usedValue(car, undefined, 1975, 8000, 2) - usedValue(car, wear, 1975, 8000, 2) - totalCost(wear, ['OVERALL'], own, 1975);
    expect(old).toBeLessThan(0);
  });
});
