/**
 * Фінішна смуга (`FNSH` у `_fstart/_bstart.scn`) лежить посередині дороги в обох напрямках на всіх трасах із точки в
 * точку. Екземпляр — матриця й позиція елемента сцени без зсуву на центр шаблону (Porsche.exe `0x46d1d0` → `0x482ea0`).
 * Без файлів гри — пропускається.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { articleMeshes, articleTransform, parseCrp } from '@nfs5/formats/crp';
import { parseScn, parseSlices } from '@nfs5/formats/trackData';
import { articleTypeCode, isTemplate, objectMatrix, sceneObjects } from '@nfs5/render/crpScene';
import { NFS5_DIR } from '../gameDirs';

const TRACK = join(NFS5_DIR, 'GameData/Track');
const POINT = ['alps', 'autobahn', 'canyon', 'castle', 'coastal', 'farmland', 'foothills', 'forest', 'industrial'];

describe.skipIf(!existsSync(TRACK))('NFS5: фінішна смуга', () => {
  it.each(POINT)('%s: посередині дороги, плитки впритул, уперед і назад', (t) => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, `${t}.crp`))));
    const { slices } = parseSlices(crp);
    const template = crp.articles.find((a) => {
      const tr = articleTransform(crp, a, 0);
      return !!tr && articleTypeCode(crp, a) === 'FNSH' && isTemplate(crp, a, new THREE.Matrix4().fromArray(tr));
    })!;
    const verts: THREE.Vector3[] = [];
    for (const m of articleMeshes(crp, template, 0))
      for (let i = 0; i < m.positions.length; i += 3) verts.push(new THREE.Vector3(m.positions[i], m.positions[i + 1], m.positions[i + 2]));
    for (const dir of ['f', 'b']) {
      const tiles = sceneObjects(parseScn(readFileSync(join(TRACK, `${t}_${dir}start.scn`), 'latin1'))).filter((o) => o.code === 'FNSH');
      expect(tiles.length, dir).toBeGreaterThan(1);
      const near = slices.reduce((b, s) => {
        const d = (q: typeof s) => Math.hypot(q.pos.x - tiles[0].pos.x, q.pos.y - tiles[0].pos.y, q.pos.z - tiles[0].pos.z);
        return d(s) < d(b) ? s : b;
      });
      const n = Math.hypot(near.side.x, near.side.z);
      // Проміжки плиток упоперек дороги.
      const spans = tiles
        .map((o) => {
          const m = objectMatrix(o);
          const xs = verts.map((v) => v.clone().applyMatrix4(m)).map((p) => ((p.x - near.pos.x) * near.side.x + (p.z - near.pos.z) * near.side.z) / n);
          return [Math.min(...xs), Math.max(...xs)];
        })
        .sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < spans.length; i++) expect(Math.abs(spans[i][0] - spans[i - 1][1]), `${dir} стик ${i}`).toBeLessThan(1);
      const centre = (spans[0][0] + spans[spans.length - 1][1]) / 2;
      // Canyon: біля фінішу смуг зліва й справа не порівну — середина дороги не на осі зрізів.
      if (t !== 'canyon') expect(Math.abs(centre), `${dir} середина`).toBeLessThan(0.9);
    }
  });
});
