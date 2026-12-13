import { describe, expect, it } from 'vitest';
import { POST_MAX, POST_MIN, postBoards, postRaceDue, predictTime, type PostRace } from '../../src/games/nfs5/race/postRace';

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
    expect(loop.columns.map((c) => c.w)).toEqual([30, 90, 140, 100, 80]);
    expect(sprint.columns.map((c) => c.w)).toEqual([30, 90, 140, 80]);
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
    expect(rec.title).toBe('Рекорд траси');
    expect(rec.rows[0]).toEqual(['1-й', 'Гравець', '911', '3:12.00']);
    expect(rec.highlight).toBe(0);
  });
});
