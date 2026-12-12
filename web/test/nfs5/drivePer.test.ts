import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePer, pickPersonalities } from '@nfs5/formats/per';
import { sectionKind } from '@nfs5/race/driver';
import { NFS5_DIR } from '../gameDirs';

const PER = join(NFS5_DIR, 'FEData', 'Data', 'nfs5.per');

describe.skipIf(!existsSync(PER))('NFS5: особистості суперників nfs5.per', () => {
  if (!existsSync(PER)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const d = new Uint8Array(readFileSync(PER));
  const list = parsePer(d);

  it('35 записів по 0x2C Б — до останнього байта', () => {
    expect(d.length).toBe(1540);
    expect(list).toHaveLength(35);
    expect(list[0]).toMatchObject({ id: 1, nameId: 18000, group: 0 });
    expect(list[0].skill[0]).toBeCloseTo(0.6, 5);
    expect(list[0].range[0]).toBeCloseTo(0.05, 5);
    expect(list[34]).toMatchObject({ id: 37, nameId: 18027, group: 2 });
  });

  it('групи: 0 — 0,40…0,60, 1 — 0,60…0,80, 2 — 0,69…0,99; розкид ≤ 0,06', () => {
    const span = (g: number) => {
      const v = list.filter((p) => p.group === g).flatMap((p) => p.skill);
      return [Math.min(...v), Math.max(...v)];
    };
    expect(span(0)[0]).toBeGreaterThanOrEqual(0.39);
    expect(span(0)[1]).toBeLessThanOrEqual(0.61);
    expect(span(1)[0]).toBeGreaterThanOrEqual(0.59);
    expect(span(1)[1]).toBeLessThanOrEqual(0.81);
    expect(span(2)[1]).toBeLessThanOrEqual(0.995);
    for (const p of list) for (const r of p.range) expect(r).toBeLessThanOrEqual(0.061);
  });

  it('вибір без повторів з групи; різний сід — різний склад', () => {
    let s = 1;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const a = pickPersonalities(list, 2, 5, rnd);
    expect(new Set(a.map((p) => p.id)).size).toBe(5);
    expect(a.every((p) => p.group === 2)).toBe(true);
    s = 7;
    const b = pickPersonalities(list, 2, 5, rnd);
    expect(b.map((p) => p.id)).not.toEqual(a.map((p) => p.id));
  });
});

describe('NFS5: тип ділянки для розіграшу множника', () => {
  it('крута / середня / пряма', () => {
    expect(sectionKind(20, 80)).toBe(0);
    expect(sectionKind(50, 80)).toBe(1);
    expect(sectionKind(80, 80)).toBe(2);
  });
});
