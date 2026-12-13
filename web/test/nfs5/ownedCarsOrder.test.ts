/** Список «свої машини»: машини гаража (порядок купівлі) — за ерою й класом, тож куплена пізніше йде у свою групу. */
import { describe, expect, it } from 'vitest';
import { byEraClass, type CarRecord } from '@nfs5/formats/carDb';

const car = (id: number, era: number, klass: number, year: number) => ({ id, era, klass, year }) as unknown as CarRecord;

/** Групи «ера + клас», як заголовки списку меню: нова група — коли ера чи клас змінились між сусідніми рядками. */
const groups = (list: CarRecord[]) =>
  list.filter((c, i) => i === 0 || list[i - 1].era !== c.era || list[i - 1].klass !== c.klass).map((c) => `${c.era}/${c.klass}`);

describe('NFS5: машини гаража за ерою й класом', () => {
  it('нова й вживана машина одного класу — одна група, хоч куплені не підряд', () => {
    // Гараж у порядку купівлі: нова сучасна клас 2, потім машина іншого класу, потім вживана сучасна клас 2.
    const garage = [
      { i: 0, c: car(201, 3, 2, 1996) },
      { i: 1, c: car(150, 3, 1, 1990) },
      { i: 2, c: car(190, 3, 2, 1993) },
    ];
    const sorted = byEraClass(garage, (x) => x.c);
    expect(groups(sorted.map((x) => x.c))).toEqual(['3/1', '3/2']);
    // Номери в гаражі не губляться (вибір у списку веде на ту саму машину).
    expect(sorted.map((x) => x.i)).toEqual([1, 2, 0]);
  });

  it('рівні за ерою, класом і роком — у порядку купівлі', () => {
    const garage = [car(1, 2, 1, 1970), car(2, 2, 1, 1970), car(3, 1, 3, 1960)];
    expect(byEraClass(garage, (c) => c).map((c) => c.id)).toEqual([3, 1, 2]);
  });
});
