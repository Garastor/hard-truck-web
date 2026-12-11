/** Логіка меню NFS5 без файлів гри: зарахування завдань Factory Driver, необов'язкова музика в наборі файлів. */
import { describe, expect, it } from 'vitest';
import { applyMission, newFactory, passed } from '@nfs5/fe/factory';
import { NFS5_FILES, NFS5_EXTRAS } from '@nfs5/files';
import type { FacMission } from '@nfs5/formats/fac';
import type { RaceResult } from '@nfs5/fe/career';

const cones = { timeLimit: 30, rivals: [], level: 1, prizeCar: 0 } as unknown as FacMission;
const race = { timeLimit: 0, rivals: [{ driver: 1, car: 158 }], level: 2, prizeCar: 0 } as unknown as FacMission;
const res = (o: Partial<RaceResult>): RaceResult => ({ ts: 1, track: 'skidpad', reverse: false, finished: true, place: 1, ...o });

describe('NFS5 меню: Factory Driver', () => {
  it('passed: ліміт часу (з штрафом), провал від їзди, суперники', () => {
    expect(passed(cones, res({ time: 29 }))).toBe(true);
    expect(passed(cones, res({ time: 31 }))).toBe(false);
    expect(passed(cones, res({ time: 25, failed: true }))).toBe(false);
    expect(passed(cones, res({ finished: false, time: 10 }))).toBe(false);
    expect(passed(race, res({ place: 1 }))).toBe(true);
    expect(passed(race, res({ place: 2 }))).toBe(false);
  });

  it('applyMission: перше виконане відкриває наступне, конуси — у повідомленні', () => {
    const s = newFactory();
    const fmt = (t: number) => t.toFixed(1);
    expect(applyMission(s, [cones, cones], 0, res({ time: 28, penalties: 2 }), fmt)).toBe(true);
    expect(s.next).toBe(1);
    expect(s.best[0]).toBe(28);
    expect(s.news.at(-1)).toContain('конусів збито: 2');
    expect(applyMission(s, [cones, cones], 1, res({ time: 40 }), fmt)).toBe(false);
    expect(s.next).toBe(1);
    expect(s.news.at(-1)).toContain('ліміт 30.0');
  });
});

describe('NFS5: набір файлів', () => {
  it('музика — необов\'язкова: не в required, але імпорт її впізнає', () => {
    expect(NFS5_EXTRAS).toContain('Music/zzzymus.viv');
    expect(NFS5_FILES.required).not.toContain('Music/zzzymus.viv');
    expect(NFS5_FILES.extras).toEqual(NFS5_EXTRAS);
    expect(NFS5_FILES.canonical('Need For Speed/GameData/Music/ZZZYMUS.VIV')).toBe('Music/zzzymus.viv');
    expect(NFS5_FILES.canonical('GameData/Speech/zzzxeng.viv')).toBeNull();
  });
});
