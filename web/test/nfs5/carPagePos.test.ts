/** Картинки FSH зі знаковою позицією (−1 = 0xFFFF): задня стінка автобуса трафіку eas3 — на сторінці, не прозора пустка. */
import { existsSync, readFileSync } from 'node:fs';
import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseCrp } from '@nfs5/formats/crp';
import { parseTpg } from '@nfs5/formats/tpg';
import { parseFsh } from '@nfs5/formats/fsh';
import { carPages, pagePos } from '@nfs5/render/crpScene';

const DIR = 'D:/Games/Need For Speed - Porsche Unleashed/GameData/CarModel/';
const has = existsSync(DIR + 'eas3.crp');

describe('NFS5: позиції картинок на сторінках машин', () => {
  it('512…1023 після маски 0x3FF — від\'ємні', () => {
    expect(pagePos(1023)).toBe(-1);
    expect(pagePos(1018)).toBe(-6);
    expect(pagePos(0)).toBe(0);
    expect(pagePos(255)).toBe(255);
  });

  it.skipIf(!has)('eas3: `fro` (y = −1) і `whe` лягають на свої сторінки', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(`${DIR}eas3.crp`)));
    const tpg = parseTpg(new Uint8Array(readFileSync(`${DIR}eas3.tpg`)));
    const pages = carPages(crp, tpg, new Map());
    for (const [file, name] of [[0, 'fro'], [1, 'whe']] as const) {
      const im = parseFsh(crp.fsh.get(file)!).images.find((i) => i.name.trim() === name)!;
      expect(im.y, name).toBe(1023);
      const page = tpg.files[file].page;
      const tex = pages[page] as THREE.DataTexture;
      const { data, width } = tex.image as { data: Uint8Array; width: number };
      let same = 0, opaque = 0, n = 0;
      for (let y = 0; y < im.height - 1; y++)
        for (let x = 0; x < im.width; x++) {
          const p = (y * width + x) * 4, q = ((y + 1) * im.width + x) * 4;
          n++;
          if (data[p + 3] > 10) opaque++;
          if (data[p] === im.rgba[q] && data[p + 1] === im.rgba[q + 1] && data[p + 2] === im.rgba[q + 2]) same++;
        }
      expect(same / n, name).toBeGreaterThan(0.95);
      if (name === 'fro') expect(opaque / n, name).toBeGreaterThan(0.9); // задня стінка суцільна
    }
  });
});
