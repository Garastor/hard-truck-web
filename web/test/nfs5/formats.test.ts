/**
 * Golden-тести форматів Need for Speed: Porsche Unleashed на файлах гри (test/gameDirs.ts — NFS5_DIR). Без гри —
 * пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isRefPack, unrefpack } from '@nfs5/formats/refpack';
import { parseViv } from '@nfs5/formats/viv';
import { parseFsh } from '@nfs5/formats/fsh';
import { articleMeshes, meshLod, parseCrp } from '@nfs5/formats/crp';
import { parseTpg } from '@nfs5/formats/tpg';
import { NFS5_CARS, NFS5_TRACKS } from '@nfs5/files';
import { NFS5_DIR } from '../gameDirs';

const GAME = NFS5_DIR;
const has = existsSync(join(GAME, 'GameData'));
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(join(GAME, dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(join(GAME, p)).isDirectory() ? files(p, ext) : ext.test(n) ? [p] : [];
  });
}

describe.skipIf(!has)('NFS5: формати', () => {
  it('RefPack: траса Alps розпаковується до заявленого розміру', () => {
    const raw = read('GameData/Track/alps.crp');
    expect(isRefPack(raw)).toBe(true);
    expect(unrefpack(raw).length).toBe(0x5e2000);
  });

  it('VIV: усі архіви — записи в межах файлу, без перекриттів', () => {
    const vivs = files('.', /\.viv$/i);
    expect(vivs.length).toBe(55);
    for (const p of vivs) {
      const d = read(p);
      const viv = parseViv(d);
      const sorted = [...viv.entries].sort((a, b) => a.offset - b.offset);
      for (let i = 1; i < sorted.length; i++) expect(sorted[i].offset).toBeGreaterThanOrEqual(sorted[i - 1].offset + sorted[i - 1].size);
      expect(viv.get(viv.entries[0].name)?.length).toBe(viv.entries[0].size);
    }
    const music = parseViv(read('GameData/Music/zzzymus.viv'));
    expect(music.entries.length).toBe(28);
  });

  it('FSH: усі текстури GameData розкодовуються', () => {
    const list = files('GameData', /\.fsh$/i);
    expect(list.length).toBeGreaterThan(150);
    let images = 0;
    for (const p of list) {
      const fsh = parseFsh(read(p));
      for (const im of fsh.images) expect(im.rgba.length).toBe(im.width * im.height * 4);
      images += fsh.images.length;
    }
    expect(images).toBeGreaterThan(5000);
    const alps = parseFsh(read('GameData/Track/alps.fsh'));
    expect(alps.images.length).toBe(169);
    expect(alps.images[0]).toMatchObject({ name: 'cl10', type: 0x7d, width: 256, height: 256 });
  });

  it('CRP траси: Alps — статті, матеріали з іменами текстур траси, сітки LOD 0', () => {
    const crp = parseCrp(read('GameData/Track/alps.crp'));
    expect(crp.kind).toBe('Trak');
    expect(crp.articles.length).toBe(1752);
    expect(crp.misc.length).toBe(286);
    expect(crp.materials.length).toBe(204);
    expect(crp.articles[0].name).toBe('RD1136C (1 PRIMARY)');
    const fsh = parseFsh(read('GameData/Track/alps.fsh'));
    const names = new Set(fsh.images.map((i) => i.name));
    expect(names.has(crp.materials[2].texture)).toBe(true);
    let tris = 0;
    for (const a of crp.articles) for (const m of articleMeshes(crp, a, 0)) {
      expect(m.positions.length % 9).toBe(0);
      tris += m.positions.length / 9;
    }
    expect(tris).toBeGreaterThan(50_000);
  });

  it.each(NFS5_TRACKS)('CRP траси %s читається, сітки в межах даних', (t) => {
    const crp = parseCrp(read(`GameData/Track/${t}.crp`));
    expect(crp.kind).toBe('Trak');
    for (const a of crp.articles) articleMeshes(crp, a, 0);
  });

  it('CRP машини: 356 — статті, вбудовані FSH, стилі з .tpg', () => {
    const crp = parseCrp(read('GameData/CarModel/356_1.crp'));
    expect(crp.kind).toBe('Car');
    expect(crp.articles.length).toBe(115);
    expect(crp.articles[0].name).toBe('DriverBody5');
    expect(crp.materials.length).toBe(49);
    expect([...crp.fsh.keys()]).toEqual([0, 1, 2, 3, 7]);
    const tpg = parseTpg(read('GameData/CarModel/356_1.tpg'));
    expect(tpg.pages.length).toBe(11);
    expect(tpg.pages[1].mirrorOf).toBe(0);
    expect(tpg.files[0]).toMatchObject({ name: 'exterior.fsh', page: 0, global: null });
    expect(tpg.files[1].page).toBe(2);
    expect(tpg.styles.map((s) => s.name)).toEqual(['Coupe', 'Cabrio']);
    const ext = parseFsh(crp.fsh.get(0)!);
    expect(ext.images.length).toBe(22);
  });

  it.each(NFS5_CARS)('CRP машини %s: сітки LOD 1 у межах даних', (car) => {
    const crp = parseCrp(read(`GameData/CarModel/${car}.crp`));
    expect(crp.kind).toBe('Car');
    let n = 0;
    for (const a of crp.articles) {
      for (const m of articleMeshes(crp, a, 1)) {
        expect(m.material).toBeLessThan(crp.materials.length);
        n++;
      }
    }
    expect(n).toBeGreaterThan(0);
    expect(crp.articles.every((a) => a.parts.filter((p) => p.tag === 'pr').every((p) => meshLod(p) < 16))).toBe(true);
    parseTpg(read(`GameData/CarModel/${car}.tpg`));
    for (const f of crp.fsh.values()) parseFsh(f);
  });
});
