import { describe, expect, it } from 'vitest';
import { gameUrl, parseIdList, parseWear, wearParam } from '@nfs5/driveUrl';

describe('NFS5: поля їзди в адресі (driveUrl.ts)', () => {
  it('знос: JSON туди й назад через URLSearchParams', () => {
    const w = { engine: 42.5, tires: 10, cosmetic: 7, brakes: 0 };
    const q = new URLSearchParams({ wear: wearParam(w)! }).toString();
    const back = parseWear(new URLSearchParams(q).get('wear'));
    expect(back).toEqual({ engine: 42.5, tires: 10, cosmetic: 7 });
  });
  it('знос: невідомі ключі відкидаються, понад 100 — 100, зіпсований — undefined', () => {
    expect(parseWear('{"engine":150,"wheels":5}')).toEqual({ engine: 100 });
    expect(parseWear('engine=5')).toBeUndefined();
    expect(parseWear('{}')).toBeUndefined();
    expect(parseWear(null)).toBeUndefined();
    expect(wearParam({})).toBeNull();
    expect(wearParam(undefined)).toBeNull();
  });
  it('списки номерів через кому', () => {
    expect(parseIdList('31,32,37')).toEqual([31, 32, 37]);
    expect(parseIdList('31,,x,5')).toEqual([31, 5]);
    expect(parseIdList('')).toBeUndefined();
    expect(parseIdList(null)).toBeUndefined();
  });
});

describe('NFS5: сила суперників події (opponentSkill)', () => {
  it('0,5…1,0, поза межами — до меж', async () => {
    const { clampSkill } = await import('@nfs5/driveUrl');
    expect(clampSkill(0.75)).toBe(0.75);
    expect(clampSkill(0.2)).toBe(0.5);
    expect(clampSkill(1.4)).toBe(1);
    expect(clampSkill(undefined)).toBeUndefined();
    expect(clampSkill(NaN)).toBeUndefined();
  });
});

import { testDriveKind } from '@nfs5/driveUrl';

describe('NFS5: тест-драйв у адресі', () => {
  it('new|used|setup — так, решта — ні', () => {
    expect(testDriveKind('new')).toBe('new');
    expect(testDriveKind('used')).toBe('used');
    expect(testDriveKind('setup')).toBe('setup');
    expect(testDriveKind('1')).toBeUndefined();
    expect(testDriveKind(null)).toBeUndefined();
  });
});

describe('gameUrl', () => {
  const at = (href: string) => ({ href } as Location);
  it('веде в теку-вхід /nfs5/ з будь-якої адреси гри, зберігаючи основу сайту', () => {
    expect(gameUrl('?nointro', at('http://localhost:5180/?x=1'))).toBe('http://localhost:5180/nfs5/?nointro');
    expect(gameUrl('mode=drive', at('http://localhost:5180/nfs5/?nointro'))).toBe('http://localhost:5180/nfs5/?mode=drive');
    expect(gameUrl('a=1', at('https://h.github.io/hard-truck-web/index.html#z'))).toBe('https://h.github.io/hard-truck-web/nfs5/?a=1');
    expect(gameUrl('a=1', at('https://h.github.io/hard-truck-web/nfs5/index.html'))).toBe('https://h.github.io/hard-truck-web/nfs5/?a=1');
  });
});
