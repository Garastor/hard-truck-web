/**
 * Правила кар'єри «Еволюція» (fe/career.ts) на справжніх подіях `nfs5.trn` і машинах `nfs5.car`: порядок відкриття
 * подій, салон, внесок, призи, підсумок і перехід ери. Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTrn } from '@nfs5/formats/trn';
import { parseCarDb } from '@nfs5/formats/carDb';
import { parsePrt } from '@nfs5/formats/prt';
import { withDonorParts } from '@nfs5/fe/repair';
import {
  applyResult, buyCar, cannotEnter, careerYear, CAREER_YEARS, dealerCars, enter, eraEvents, isOpen, newCareer, standing,
  START_CASH,
} from '@nfs5/fe/career';
import { NFS5_DIR } from '../gameDirs';
import { updateMarket } from '@nfs5/fe/usedCars';
import { valueParts } from '@nfs5/fe/upgrades';
import { renewMarket, sellValue } from '@nfs5/fe/career';

const has = existsSync(join(NFS5_DIR, 'FEData/Data/nfs5.trn'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

describe.skipIf(!has)("NFS5: кар'єра «Еволюція»", () => {
  if (!has) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const events = parseTrn(read('FEData/Data/nfs5.trn'));
  const cars = parseCarDb(read('FEData/Data/nfs5.car'));
  const name = (f: string) => f;
  const parts = parsePrt(read('FEData/Data/nfs5.prt'));

  it('нова кар\'єра: 1950 рік, салон з машинами 1950 р., відкрита лише перша подія', () => {
    const s = newCareer();
    expect(careerYear(s, events, cars)).toBe(1950);
    const dealer = dealerCars(s, events, cars);
    expect(dealer.length).toBeGreaterThan(0);
    expect(dealer.every((c) => c.year === 1950)).toBe(true);
    const main = eraEvents(events, 0);
    expect(main.length).toBe(5);
    expect(main.map((e) => isOpen(s, events, e))).toEqual([true, false, false, false, false]);
    expect(cannotEnter(s, events, main[0])).toBe('nocar');
  });

  it('купівля, заїзди, підсумок: призи, «пройдено», наступна подія й рік', () => {
    const s = newCareer();
    const c = dealerCars(s, events, cars).find((x) => x.name.includes('356'))!;
    expect(buyCar(s, c, 0)).toBe(true);
    expect(s.cash).toBe(START_CASH - c.price);
    const e = eraEvents(events, 0)[0];
    expect(cannotEnter(s, events, e)).toBeNull();
    for (let k = 0; k < e.races.length; k++) {
      enter(s, e);
      applyResult(s, events, { ts: 1, track: 't', reverse: false, finished: true, place: 1 }, cars, name);
    }
    expect(s.active).toBeNull();
    expect(s.completed[e.index]).toBe(1);
    // Приз заїзду + повний бонус за 1-ше місце в кожному заїзді, приз турніру за 1-ше місце (реверс 0x503960, 0x4edf00).
    const prizes = e.races.reduce((a, r) => a + r.prizes[0] + r.bonus, 0) + e.prizes[0];
    expect(s.cash).toBe(START_CASH - c.price - e.entryFee + prizes);
    expect(isOpen(s, events, eraEvents(events, 0)[1])).toBe(true);
    expect(careerYear(s, events, cars)).toBe(1956);
    expect(s.garage[0].miles).toBe(3000 * e.races.length);
    expect(s.garage[0].wins).toBe(e.races.length);
  });

  it('очки 9 − місце, бонус за 2-ге місце — половина, залік: очки, далі призи', () => {
    const s = newCareer();
    s.cash = 1e6;
    const e = eraEvents(events, 0)[0];
    s.garage.push({ carId: e.cars[0], color: 0, paid: 0 });
    s.current = 0;
    enter(s, e);
    const cash = s.cash;
    applyResult(s, events, { ts: 1, track: 't', reverse: false, finished: true, place: 2, order: [1, 0, 2, 3, 4, 5, 6, 7] }, cars, name);
    expect(s.active!.points.slice(0, 3)).toEqual([7, 8, 6]);
    expect(s.cash - cash).toBe(e.races[0].prizes[1] + e.races[0].bonus / 2);
    expect(standing(e, s.active!, 0)).toBe(2);
    expect(standing(e, s.active!, 1)).toBe(1);
  });

  it('клубна подія зараховується й без трійки; подія «на час» — за сумою часу', () => {
    const s = newCareer();
    s.cash = 1e7;
    const club = events.find((e) => e.club && e.byTime)!;
    expect(club).toBeTruthy();
    s.garage.push({ carId: club.cars[0], color: 0, paid: 0 });
    s.current = 0;
    for (let k = 0; k < club.races.length; k++) {
      enter(s, club);
      // Гравець приїжджає 8-м, але з найменшим часом (уявний випадок) — у заліку «на час» він 1-й.
      const order = [1, 2, 3, 4, 5, 6, 7, 0];
      applyResult(s, events, { ts: 1, track: 't', reverse: false, finished: true, place: 8, order, times: [50, 60, 61, 62, 63, 64, 65, 66] }, cars, name);
    }
    expect(s.completed[club.index]).toBe(1);
    expect(s.news.at(-1)).toContain('1-е місце');
  });

  it('рік кар\'єри — таблиця оригіналу за кількістю пройдених головних подій', () => {
    const s = newCareer();
    const main = events.filter((e) => !e.club && !e.bonusEvent);
    expect(main.length).toBe(CAREER_YEARS.length);
    main.slice(0, 3).forEach((e) => (s.completed[e.index] = 1));
    expect(careerYear(s, events)).toBe(1965);
    main.forEach((e) => (s.completed[e.index] = 2));
    expect(careerYear(s, events)).toBe(2000);
  });

  it('рік: бонусна подія теж зсуває рік на крок (0x503ad0), клубна — ні', () => {
    const s = newCareer();
    eraEvents(events, 0).forEach((e) => (s.completed[e.index] = 1));
    expect(careerYear(s, events)).toBe(1970);
    s.completed[events.find((e) => e.club)!.index] = 3;
    expect(careerYear(s, events)).toBe(1970);
    s.completed[events.find((e) => e.bonusEvent && e.era === 521)!.index] = 1; // 550 A Spyder
    expect(careerYear(s, events)).toBe(1973);
  });

  it('салон — рік моделі ≤ рік кар\'єри ≤ останній рік продажу (+0x202), як DAT_00691a00', () => {
    const at = (n: number) => {
      const s = newCareer();
      eraEvents(events, 0).concat(eraEvents(events, 1), eraEvents(events, 2)).slice(0, n).forEach((e) => (s.completed[e.index] = 1));
      return dealerCars(s, events, cars).map((c) => c.name);
    };
    // 1956: '56 356 A (1956–1957/59), а '52 356 1500 (до 1955) уже не продається.
    const y56 = at(1);
    expect(y56.some((n) => n.startsWith("'56 356 A 1600 Coup"))).toBe(true);
    expect(y56.some((n) => n.startsWith("'52"))).toBe(false);
    // 1970: '70 914/4 1.7 і бонусна 550 A Spyder (продається 1970–1978); гоночних (група 2) немає.
    const y70 = at(5);
    expect(y70).toContain("'70 914/4 1.7");
    expect(y70).toContain("'56 550 A Spyder");
    expect(cars.filter((c) => y70.includes(c.name)).every((c) => c.group !== 2 && c.group !== 3)).toBe(true);
    // 1973: '73 Carrera RS 2.7 продається аж до 1982.
    expect(at(6).some((n) => n.startsWith("'73 911 Carrera RS 2.7"))).toBe(true);
  });

  it('бонусні 959 і 928 GTS — у салоні в роки продажу й на ринку вживаних (відступ на прохання користувача)', () => {
    const all = eraEvents(events, 0).concat(eraEvents(events, 1), eraEvents(events, 2));
    const atYear = (y: number) => {
      const s = newCareer();
      all.slice(0, CAREER_YEARS.indexOf(y)).forEach((e) => (s.completed[e.index] = 1));
      expect(careerYear(s, events)).toBe(y);
      return s;
    };
    const names = (y: number) => dealerCars(atYear(y), events, cars).map((c) => c.model);
    expect(names(1988)).toContain('959');
    expect(names(1989)).not.toContain('959');
    expect(names(1993)).toContain('928 GTS');
    expect(names(1996)).not.toContain('928 GTS');
    for (const y of CAREER_YEARS) expect(names(y).some((m) => m === '911 GT2' || m === '911 GT3')).toBe(false);
    // Купівля, заводські копії деталей 964 Turbo (відступ), продаж: заводські в доданку деталей взаємно знищуються.
    const s = atYear(1988);
    const c959 = dealerCars(s, events, cars).find((c) => c.model === '959')!;
    s.cash = 2e6;
    expect(buyCar(s, c959, 0)).toBe(true);
    expect(valueParts(c959, undefined, withDonorParts(parts)).every((p) => p.model === '959')).toBe(true);
    const v = sellValue(s.garage[s.current], c959, 1988, { installed: [], stock: [] });
    expect(v).toBeGreaterThan(0);
    // Ринок: з'являються, як інші (7–10 років — ніколи, AGE_CUT): 928 GTS — у 1996, 959 — у 2000.
    const onMarket = (y: number) => updateMarket([], cars, y, () => 0.999).map((u) => cars.find((c) => c.id === u.carId)!.model);
    expect(onMarket(1996)).toContain('928 GTS');
    expect(onMarket(2000)).toContain('959');
    expect(onMarket(2000).some((m) => m === '911 GT2' || m === '911 GT3')).toBe(false);
  });

  it('вхід в «Еволюцію» оновлює ринок вживаних (відступ): частина продається, з\'являються нові, гараж не зачіпає', () => {
    const s = newCareer('т');
    s.completed = { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 8: 1, 9: 1, 10: 1, 11: 1, 12: 1 };
    s.cash = 2_000_000;
    expect(buyCar(s, cars.find((c) => c.id === 213)!, 0)).toBe(true);
    const garage = JSON.stringify(s.garage);
    let k = 0;
    const rand = () => ((k = (k * 1103515245 + 12345) % 2147483648) / 2147483648);
    renewMarket(s, events, cars, parts, rand);
    const first = s.market!.map((u) => u.carId);
    expect(first.length).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) renewMarket(s, events, cars, parts, rand);
    expect(s.market!.map((u) => u.carId)).not.toEqual(first);
    expect(s.market!.length).toBeLessThanOrEqual(25);
    expect(JSON.stringify(s.garage)).toBe(garage);
  });

  it('пошкодження заїзду (зони) додаються машині події, і після незавершеного заїзду теж', () => {
    const s = newCareer();
    const c = dealerCars(s, events, cars).find((x) => x.name.includes('356'))!;
    buyCar(s, c, 0);
    const e = eraEvents(events, 0)[0];
    enter(s, e);
    const zones = [30, 30, 30, 0, 0, 0, 0, 0, 0, 0];
    applyResult(s, events, { ts: 1, track: 't', reverse: false, finished: false, place: 8, damageZones: zones }, cars, name, parts);
    const first = s.garage[0].wear!;
    expect(first.BRAKES).toBeGreaterThan(0);
    applyResult(s, events, { ts: 2, track: 't', reverse: false, finished: true, place: 1, damageZones: zones }, cars, name, parts);
    expect(s.garage[0].wear!.BRAKES).toBeCloseTo(2 * first.BRAKES!, 5);
    // Без поля пошкоджень (старі результати, їзда без пошкоджень) — знос не змінюється.
    applyResult(s, events, { ts: 3, track: 't', reverse: false, finished: true, place: 1 }, cars, name, parts);
    expect(s.garage[0].wear!.BRAKES).toBeCloseTo(2 * first.BRAKES!, 5);
  });

  it('незавершений заїзд не рахується; уся ера — відкриває наступну', () => {
    const s = newCareer();
    s.cash = 1e7;
    for (const e of eraEvents(events, 0)) {
      s.garage.push({ carId: e.cars[0], color: 0, paid: 0 });
      s.current = s.garage.length - 1;
      enter(s, e);
      applyResult(s, events, { ts: 1, track: 't', reverse: false, finished: false, place: 8 }, cars, name);
      expect(s.active?.race).toBe(0);
      while (s.active) applyResult(s, events, { ts: 2, track: 't', reverse: false, finished: true, place: 1 }, cars, name);
    }
    expect(s.era).toBe(1);
  });
});
