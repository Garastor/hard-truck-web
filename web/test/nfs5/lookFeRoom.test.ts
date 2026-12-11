import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseCrp } from '@nfs5/formats/crp';
import { parseTpg } from '@nfs5/formats/tpg';
import { parseFsh } from '@nfs5/formats/fsh';
import { FE_ROOM_FILES } from '@nfs5/files';
import { blendPages, ROOMS } from '@nfs5/render/feRoom';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(`${NFS5_DIR}/FEData/Models/garage.crp`);
const model = (n: string) => ({
  crp: parseCrp(new Uint8Array(readFileSync(`${NFS5_DIR}/FEData/Models/${n}.crp`))),
  tpg: parseTpg(new Uint8Array(readFileSync(`${NFS5_DIR}/FEData/Models/${n}.tpg`))),
});

describe('NFS5: 3D-кімнати меню (FEData/Models)', () => {
  it.skipIf(!has)('усі файли кімнат і картинок зали трас є й читаються', () => {
    for (const f of FE_ROOM_FILES) {
      const d = new Uint8Array(readFileSync(`${NFS5_DIR}/${f}`));
      if (f.endsWith('.crp')) expect(parseCrp(d).kind, f).toBe('Car');
      else if (f.endsWith('.fsh')) expect(parseFsh(d).images.filter((im) => im.width === 256 && im.height === 192).length, f).toBe(5);
    }
  });

  it.skipIf(!has)('змішування — сторінки з напівпрозорими текстурами (конуси світла, скло, підлога салону)', () => {
    expect([...blendPages(model('garage').crp, model('garage').tpg)].sort()).toEqual([3, 4]); // spotlite, light
    expect([...blendPages(model('dealer2a').crp, model('dealer2a').tpg)].sort()).toEqual([1, 3, 4]); // logo, floor, spotlite
    expect(blendPages(model('track').crp, model('track').tpg).size).toBe(0);
  });

  it.skipIf(!has)('суглоби: вентилятори 1/2, поворотний стіл 1, 12 планок щита 0x14…0x1F', () => {
    const joints = (n: string) => {
      const { crp } = model(n);
      const dv = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
      return new Map(crp.articles.flatMap((a) => {
        const b = a.parts.find((p) => p.tag === 'Base');
        const j = b && b.length > 0x4b ? dv.getUint8(b.offset + 0x4b) : 0;
        return j ? [[a.name.trim(), j] as const] : [];
      }));
    };
    expect(Object.fromEntries(joints('garage'))).toEqual({ Fan01: 1, Fan02: 2 });
    expect(joints('dealer2a').get('Platform')).toBe(1);
    const wall = joints('trackwall');
    expect([...wall.values()].sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => 0x14 + i));
  });

  it('числа кімнат з оригіналу', () => {
    expect(ROOMS.ID_GARAGE.pos).toEqual([0, -1.1, 4.8]);
    expect(ROOMS.ID_VICTORY.fov).toBe(32);
    expect(ROOMS.ID_TRACK.fov).toBe(25);
  });
});
