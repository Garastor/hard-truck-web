import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { articleMeshes, parseCrp, vertexZones } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { scratchVariant } from '@nfs5/render/crpScene';
import { NFS5_DIR } from '../gameDirs';

const F = `${NFS5_DIR}/GameData/CarModel/993.crp`;

describe.skipIf(!existsSync(F))('NFS5 пошкодження моделі (dz, vt | 0x8000)', () => {
  if (!existsSync(F)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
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

  it('подряпини 993D: імена PPVZ, сторінки 0/1, розбите скло — сторінка 4 з порогом 30', () => {
    const fsh = parseFsh(new Uint8Array(readFileSync(`${NFS5_DIR}/GameData/CarModel/993D.fsh`)));
    expect(fsh.images.length).toBe(37);
    for (const im of fsh.images) expect(im.name).toMatch(/^\d{4}$/);
    expect(fsh.images.slice(0, -1).every((im) => (im.extra[0] === 0 || im.extra[0] === 1) && im.extra[1] === 0)).toBe(true);
    expect(fsh.images.at(-1)!.extra).toEqual([4, 30]);
  });

  it('вибір D/L за яскравістю фарби (V > 80 — світлий)', () => {
    const paint = (r: number, g: number, b: number) => ({ section: { stripePackage: 0, colors: [{ h: 0, s: 0, v: 0, r, g, b }] } });
    expect(scratchVariant(paint(20, 30, 80))).toBe('D');
    expect(scratchVariant(paint(200, 10, 10))).toBe('L');
    expect(scratchVariant(null)).toBe('L');
  });
});
