import { describe, expect, it } from 'vitest';
import { parseIdList, parseWear, wearParam } from '@nfs5/driveUrl';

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
