/**
 * Стовпчик без щита: на кожній трасі всі трикутники предметів (знаки, конуси, заправки…) мають потрапити в сцену з
 * текстурою — і збивані (render/smackModels.ts), і ті, що лишились у злитій трасі. Погода, час доби й напрямок на набір
 * сіток не впливають (їх немає серед входів `buildTrack`), тож досить одного проходу на трасу.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { articleMeshes, articleTransform, parseCrp, type CrpArticle } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { parseAnimDefs } from '@nfs5/formats/animdefs';
import { articleTypeCode, buildTrack, isTemplate } from '@nfs5/render/crpScene';
import { smackMeshes, smackModel, trackMaterials } from '@nfs5/render/smackModels';
import { NFS5_DIR } from '../gameDirs';

const TRACK = join(NFS5_DIR, 'GameData/Track');
const has = existsSync(TRACK);
/** Збиваних предметів на трасі — щоб тест не минув їх мовчки. */
const PROPS: Record<string, number> = {
  alps: 111, autobahn: 40, canyon: 51, castle: 69, coastal: 9, farmland: 70, foothills: 48, forest: 66, industrial: 36,
  monaco1: 13, monaco2: 8, monaco3: 22, monaco4: 17, monaco5: 14, skidpad: 0,
};

const triangles = (o: THREE.Object3D) => {
  let n = 0;
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (mesh.isMesh && !mesh.name.endsWith('(серцевина)')) n += (mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
  });
  return n;
};

describe.skipIf(!has)('NFS5: щити дорожніх знаків', () => {
  it.each(Object.keys(PROPS))('%s: жодна грань предметів не губиться', (track) => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, `${track}.crp`))));
    const fsh = parseFsh(new Uint8Array(readFileSync(join(TRACK, `${track}.fsh`))));
    const defs = parseAnimDefs(readFileSync(join(TRACK, 'animdefs.txt'), 'latin1'));
    const props: { a: CrpArticle; tr: Float32Array }[] = [];
    const rest: CrpArticle[] = [];
    let restTris = 0;
    for (const a of crp.articles) {
      const tr = articleTransform(crp, a, 0);
      if (isTemplate(crp, a, tr ? new THREE.Matrix4().fromArray(tr) : null)) continue;
      if (tr && defs.get(articleTypeCode(crp, a) ?? '')?.collide === 'smackable') props.push({ a, tr });
      else {
        rest.push(a);
        for (const m of articleMeshes(crp, a, 0)) restTris += m.positions.length / 9;
      }
    }
    expect(props.length).toBe(PROPS[track]);

    if (props.length) {
      const materials = trackMaterials(crp, buildTrack({ ...crp, articles: props.map((p) => p.a) }, fsh).group);
      const lost: string[] = [];
      for (const { a, tr } of props) {
        const model = smackModel(smackMeshes(crp, a, materials), tr, new THREE.Vector3(), materials);
        const want = articleMeshes(crp, a, 0).reduce((n, m) => n + m.positions.length / 9, 0);
        if (triangles(model) !== want) lost.push(`${a.name}: ${triangles(model)} з ${want}`);
        model.traverse((o) => {
          const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          if (mat && !mat.map) lost.push(`${a.name}: без текстури ${mat.name}`);
        });
      }
      expect(lost).toEqual([]);
    }
    const group = buildTrack({ ...crp, articles: rest }, fsh, [], { layers: true }).group;
    expect(triangles(group), 'злита траса').toBe(restTris);
  }, 60000);
});
