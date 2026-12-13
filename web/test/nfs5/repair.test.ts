/**
 * Знос і ремонт кар'єри (fe/repair.ts) на справжніх `nfs5.prt` і `nfs5.car`: розбір деталей до останнього байта,
 * деталі машини, ціна ремонту з інфляцією, накопичення пошкоджень заїздів, вартість продажу. Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePrt, PRT_RECORD } from '@nfs5/formats/prt';
import { parseCarDb } from '@nfs5/formats/carDb';
import { parseTrn } from '@nfs5/formats/trn';
import {
  addRaceWear, carParts, driveWear, stockParts, inflatedPrice, overallDamage, repairCost, repaired, totalCost, valueFactor, GROUPS,
} from '@nfs5/fe/repair';
import { sellValue } from '@nfs5/fe/career';
import type { CarRecord } from '@nfs5/formats/carDb';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

describe.skipIf(!has)('NFS5 знос і ремонт', () => {
  const raw = has ? read('FEData/Data/nfs5.prt') : new Uint8Array();
  const parts = has ? parsePrt(raw) : [];
  const cars = has ? parseCarDb(read('FEData/Data/nfs5.car')) : [];

  it('nfs5.prt: 683 деталі, типи 1…10, маски 0/1, ціни й якість', () => {
    expect(parts.length * PRT_RECORD).toBe(raw.length);
    expect(parts.length).toBe(683);
    expect(new Set(parts.map((p) => p.type))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    for (const p of parts) {
      expect(p.price, `${p.id}`).toBeGreaterThan(0);
      if (p.quality !== -65) expect(p.quality).toBeGreaterThanOrEqual(60); // одна кузовна деталь у файлі — −65
      expect(p.quality).toBeLessThanOrEqual(100);
      expect(p.damage).toBe(0);
    }
    const e = parts[0];
    expect([e.id, e.model, e.type, e.name, e.year, e.price]).toEqual([13, '356', 1, 'Engine', 1950, 900]);
    expect(e.masks.slice(0, 8)).toEqual([0, 0, 0, 0, 1, 1, 1, 0]); // двигун 356 — ззаду (зони 4–6)
  });

  it('у кожної машини гравця є деталі двигуна (не всі моделі мають усі групи)', () => {
    for (const c of cars.filter((x) => x.group < 2 && x.price > 0)) {
      expect(carParts(c, parts).some((p) => p.type === 1), c.name).toBe(true);
    }
  });

  it('заводський набір деталей — із суперників подій nfs5.trn (51 машина)', () => {
    const stock = stockParts(parseTrn(read('FEData/Data/nfs5.trn')));
    expect(stock.size).toBe(51);
    const c = cars.find((x) => x.id === 76)!;
    const own = carParts(c, parts, stock);
    expect(own.map((p) => p.id)).toEqual(stock.get(76));
    expect(own.map((p) => p.type).sort((a, b) => a - b)).toEqual([1, 1, 1, 1, 1, 2, 3, 4, 5, 9, 10]);
  });

  it('знос для їзди (DriveOptions.wear): ключі малими, лише ненульові, до 0,1', () => {
    expect(driveWear({ ENGINE: 7.4333, TIRES: 22.25, BRAKES: 0 })).toEqual({ engine: 7.4, tires: 22.3 });
  });

  it('ціна з інфляцією: рік деталі — без змін, далі — сума відсотків таблиці', () => {
    const e = parts[0]; // 1950, $900
    expect(inflatedPrice(e, 1950)).toBe(900);
    expect(inflatedPrice(e, 1951)).toBe(909); // +1 %
    expect(inflatedPrice(e, 1953)).toBe(945); // +1+2+2 %
  });

  it('заїзд додає пошкодження за масками, ремонт обнуляє й коштує ⌊2·D⌋ % ціни деталей', () => {
    const c = cars.find((x) => x.name.startsWith("'50 356 1100"))!;
    const own = carParts(c, parts);
    const zones = [0, 0, 0, 0, 40, 40, 40, 0, 0, 0]; // удар ззаду
    const w = addRaceWear(undefined, own, zones);
    expect(w.ENGINE).toBeGreaterThan(0);
    expect(w.BRAKES ?? 0).toBeLessThan(w.ENGINE!);
    const twice = addRaceWear(w, own, zones);
    expect(twice.ENGINE).toBeCloseTo(Math.min(100, 2 * w.ENGINE!), 5);
    const full = addRaceWear(undefined, own, Array(10).fill(100));
    expect(Math.max(...GROUPS.map((g) => full[g] ?? 0))).toBeLessThanOrEqual(100);

    const engines = own.filter((p) => p.type === 1);
    const exp = engines.reduce((s, p) => s + Math.trunc((inflatedPrice(p, 1950) * Math.trunc(2 * w.ENGINE!)) / 100), 0);
    expect(repairCost(w, 'ENGINE', own, 1950)).toBe(exp);
    expect(totalCost(w, ['OVERALL'], own, 1950)).toBe(GROUPS.reduce((s, g) => s + repairCost(w, g, own, 1950), 0));
    expect(overallDamage(repaired(w, ['OVERALL']))).toBe(0);
    expect(repaired(w, ['ENGINE']).ENGINE).toBeUndefined();
  });

  it('вузли їзди — коли немає зон; вартість продажу падає за загальним пошкодженням', () => {
    const w = addRaceWear(undefined, [], undefined, { engine: 90, brakes: 90, tires: 90 });
    expect(w).toEqual({ ENGINE: 90, BRAKES: 90, TIRES: 90 });
    expect(overallDamage(w)).toBe(30);
    expect(valueFactor(undefined)).toBe(1);
    expect(valueFactor({ ENGINE: 9 })).toBe(0.99); // загальне 1 → −1 %
    expect(valueFactor(w)).toBe(0.74); // 30 → −26 %
    // Продаж — вартість 0x4f8e50 (ціна × коеф[рік], знос −26 % за загальних 30), не ціна купівлі.
    const car = { price: 10000, valueByYear: undefined } as unknown as CarRecord;
    expect(sellValue({ carId: 76, color: 0, paid: 1 }, car, 1950)).toBe(9900);
    expect(sellValue({ carId: 76, color: 0, paid: 1, wear: w }, car, 1950)).toBe(7400);
    expect(sellValue({ carId: 76, color: 0, paid: 1, miles: 12000, wins: 3 }, car, 1950)).toBe(10000 - 100 - 1500 + 300);
  });
});
