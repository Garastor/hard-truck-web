import { describe, expect, it } from 'vitest';
import { POST_MAX, POST_MIN, careerStandings, postBoards, postRaceDue, predictTime, type PostRace } from '../../src/games/nfs5/race/postRace';
import type { ActiveEvent } from '../../src/games/nfs5/fe/career';
import type { TrnEvent } from '../../src/games/nfs5/formats/trn';

const base: PostRace = {
  replay: 'r1',
  loop: true,
  place: 2,
  rows: [
    { name: 'Суперник 1', car: '356 A', best: 61.5, time: 190.25 },
    { name: 'Гравець', car: '911', best: 62, time: 192 },
    { name: 'Суперник 2', car: '550', best: null, time: 230, predicted: true },
  ],
  mode: 'Одиночна гра',
  records: [],
  recordRow: -1,
};

describe('NFS5: кінець заїзду після фінішу (0x417010)', () => {
  it('щонайменше 5 с, далі — коли всі доїхали або 10 с', () => {
    expect(POST_MIN).toBe(5);
    expect(POST_MAX).toBe(10);
    expect(postRaceDue(null, 100, true)).toBe(false);
    expect(postRaceDue(100, 104.9, true)).toBe(false);
    expect(postRaceDue(100, 105, true)).toBe(true);
    expect(postRaceDue(100, 107, false)).toBe(false);
    expect(postRaceDue(100, 110, false)).toBe(true);
  });

  it('прогноз часу недоїхалого — за середньою швидкістю', () => {
    expect(predictTime(100, 500, 1000)).toBe(200);
    expect(predictTime(100, 0, 1000)).toBeNull();
  });
});

describe('NFS5: табло підсумків', () => {
  it('медаль лише за 1–3 місце і лише першого разу', () => {
    expect(postBoards(base, true)[0]).toEqual({ kind: 'medal', place: 2 });
    expect(postBoards(base, false)[0].kind).toBe('table');
    expect(postBoards({ ...base, place: 4 }, true)[0].kind).toBe('table');
  });

  it('кільце — з найкращим колом, спринт — без', () => {
    const loop = postBoards(base, false)[0];
    const sprint = postBoards({ ...base, loop: false }, false)[0];
    if (loop.kind !== 'table' || sprint.kind !== 'table') throw new Error('не таблиця');
    // «АВТО» — уся вільна ширина табло (500): назви машин з відмінністю в дужках (race/carLabel.ts).
    expect(loop.columns.map((c) => c.w)).toEqual([30, 90, 200, 100, 80]);
    expect(sprint.columns.map((c) => c.w)).toEqual([30, 90, 300, 80]);
    expect(loop.rows[0]).toEqual(['1-й', 'Суперник 1', '356 A', '1:01.50', '3:10.25']);
    expect(loop.rows[2][3]).toBe('--------------');
    expect(loop.highlight).toBe(1);
    expect(loop.subtitle).toBe('Одиночна гра');
  });

  it('рекорди — окремим табло, з рядком гравця', () => {
    const boards = postBoards({ ...base, records: [{ player: 'Гравець', car: "'59 911", time: 192 }], recordRow: 0 }, false);
    expect(boards).toHaveLength(2);
    const rec = boards[1];
    if (rec.kind !== 'table') throw new Error('не таблиця');
    expect(rec.title).toBe('Рекорд кола');
    expect(rec.rows[0]).toEqual(['1-й', 'Гравець', '911', '3:12.00']);
    expect(rec.highlight).toBe(0);
  });
});

describe('NFS5: залік події кар\'єри після заїзду', () => {
  const ev = { byTime: false, races: [{ prizes: [100, 50, 0, 0] }, { prizes: [100, 50, 0, 0] }] } as unknown as TrnEvent;
  const a: ActiveEvent = { event: 0, race: 0, points: [0, 0, 0, 0], times: [0, 0, 0, 0], money: [0, 0, 0, 0], car: 0, places: [] };

  it('очки 8, 7, … за місцем, гравець — за своїм рядком', () => {
    const c = careerStandings(ev, a, [2, 0, 1, 3], [60, 61, 59, 70], ['Я', 'А', 'Б', 'В']);
    expect(c.racePoints).toEqual([8, 7, 6, 5]);
    expect(c.rows.map((r) => r.name)).toEqual(['Б', 'Я', 'А', 'В']);
    expect(c.rows[1]).toEqual({ name: 'Я', race: 7, total: 7, time: 60 });
    expect(c.player).toBe(1);
    expect(c.rank).toBe(2);
    expect(c.done).toBe(false);
  });

  it('останній заїзд — підсумок, медаль події й HInfo поза трійкою', () => {
    const last: ActiveEvent = { ...a, race: 1, points: [0, 16, 14, 12] };
    const c = careerStandings(ev, last, [1, 2, 3, 0], [90, 60, 61, 70], ['Я', 'А', 'Б', 'В']);
    expect(c.done).toBe(true);
    expect(c.rank).toBe(4);
    const boards = postBoards({ ...base, place: 4, career: c }, true);
    const titles = boards.map((b) => (b.kind === 'table' ? b.title : 'medal'));
    expect(titles).toEqual(['Підсумок заїзду', 'Залік змагання', 'Інформація про гонку']);
    const res = boards[0];
    if (res.kind !== 'table') throw new Error('не таблиця');
    expect(res.columns.at(-1)).toEqual({ label: 'ОЧКИ', w: 60 });
  });
});

describe('NFS5: заїзд без суперників', () => {
  it('медаль за 1-ше місце й підсумок з одним рядком', () => {
    const solo: PostRace = { ...base, place: 1, rows: [{ name: 'Гравець', car: '911', best: 62, time: 192 }] };
    const boards = postBoards(solo, true);
    expect(boards[0]).toEqual({ kind: 'medal', place: 1 });
    const res = boards[1];
    if (res.kind !== 'table') throw new Error('не таблиця');
    expect(res.rows).toEqual([['1-й', 'Гравець', '911', '1:02.00', '3:12.00']]);
    expect(res.highlight).toBe(0);
    // Усі доїхали одразу — кінець заїзду через 5 с після фінішу.
    expect(postRaceDue(100, 104, true)).toBe(false);
    expect(postRaceDue(100, 105, true)).toBe(true);
  });
});
