/**
 * Шаблони-«смекабли» трас NFS5 і їх розстановка сценами `*.scn` на файлах гри. Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { articleTransform, parseCrp } from '@nfs5/formats/crp';
import { parseScn } from '@nfs5/formats/trackData';
import { articleTypeCode, isTemplate, sceneObjects } from '@nfs5/render/crpScene';
import { NFS5_TRACKS } from '@nfs5/files';
import { NFS5_DIR } from '../gameDirs';

const TRACK = join(NFS5_DIR, 'GameData/Track');
const has = existsSync(TRACK);

describe.skipIf(!has)('NFS5: об\'єкти сцен', () => {
  it('у кожній трасі 70 шаблонів біля нуля (з робітником SAW1 на висоті 68 м), серед них конус, стрілки, стіна й фініш', () => {
    for (const t of NFS5_TRACKS) {
      const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, `${t}.crp`))));
      const codes = new Set<string>();
      let n = 0;
      for (const a of crp.articles) {
        const tr = articleTransform(crp, a, 0);
        if (!isTemplate(crp, a, tr ? new THREE.Matrix4().fromArray(tr) : null)) continue;
        n++;
        codes.add(articleTypeCode(crp, a)!);
      }
      expect(n, t).toBe(70);
      for (const c of ['CONE', 'ARW1', 'ARW4', 'ENDW', 'FNSH', 'SAW1']) expect(codes.has(c), `${t}: ${c}`).toBe(true);
    }
  });

  it('Alps: фініш — два FNSH по 61,5 %, подія st22 — конуси, стрілка, стіна', () => {
    const fin = sceneObjects(parseScn(readFileSync(join(TRACK, 'alps_fstart.scn'), 'latin1')));
    expect(fin.map((o) => o.code)).toEqual(['FNSH', 'FNSH']);
    expect(fin[0].scale).toEqual([0.615, 0.615, 0.615]);
    const ev = sceneObjects(parseScn(readFileSync(join(TRACK, 'alps_st22.scn'), 'latin1')));
    expect(ev.map((o) => o.code).sort()).toEqual(['ARW1', 'CONE', 'CONE', 'CONE', 'CONE', 'ENDW', 'ENDW']);
  });
});
