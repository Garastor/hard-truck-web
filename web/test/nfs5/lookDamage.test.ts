import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { articleMeshes, parseCrp, vertexZones } from '@nfs5/formats/crp';
import { NFS5_DIR } from '../gameDirs';

const F = `${NFS5_DIR}/GameData/CarModel/993.crp`;

describe.skipIf(!existsSync(F))('NFS5 пошкодження моделі (dz, vt | 0x8000)', () => {
  const crp = parseCrp(new Uint8Array(readFileSync(F)));
  const art = (n: string) => crp.articles.find((a) => a.name.trim() === n)!;

  it('Body: 10 груп dz покривають усі 251 вершину, зона 0 — перші 37', () => {
    const z = vertexZones(crp, art('Body'), 1, 251)!;
    expect(z.every((x) => x < 10)).toBe(true);
    expect(z.filter((x) => x === 0).length).toBe(37);
  });

  it('номерний знак — задні зони 4, 5, 6', () => {
    expect([...new Set(vertexZones(crp, art('License'), 1, 6))].sort()).toEqual([4, 5, 6]);
  });

  it('сітки кузова мають різниці вм\'ятин і зони кутів; різниці малі (вектори, не позиції)', () => {
    const ms = articleMeshes(crp, art('Body'), 1);
    expect(ms.length).toBeGreaterThan(0);
    for (const m of ms) {
      expect(m.damaged?.length).toBe(m.positions.length);
      expect(m.zones?.length).toBe(m.positions.length / 3);
      expect(Math.max(...m.damaged!.map(Math.abs))).toBeLessThan(0.5);
    }
  });
});
