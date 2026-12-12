/** Після фінішу: таблиця результатів і «далі» в меню (race/finishFlow.ts; баг «після фінішу нічого не відбувається»). */
import { describe, expect, it } from 'vitest';
import { RESULTS_DELAY, finishStage } from '@nfs5/race/finishFlow';

describe('NFS5: фініш → результати → меню', () => {
  const at = (raceTime: number, finish: number | null, allDone = false, testDrive = false) => finishStage({ testDrive, finish, raceTime, allDone });

  it('до фінішу — гонка; одразу після — чекання; через 3 с чи коли доїхали всі — результати з «далі»', () => {
    expect(at(100, null)).toBe('racing');
    expect(at(101, 100)).toBe('wait');
    expect(at(100 + RESULTS_DELAY + 0.1, 100)).toBe('results');
    expect(at(101, 100, true)).toBe('results');
  });

  it('тест-драйв — вихід через 3 с, без таблиці', () => {
    expect(at(101, 100, true, true)).toBe('wait');
    expect(at(104, 100, false, true)).toBe('exit');
  });
});
