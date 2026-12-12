import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { buildTrack } from '@nfs5/render/crpScene';
import { NFS5_DIR } from '../gameDirs';

const T = `${NFS5_DIR}/GameData/Track`;

describe.skipIf(!existsSync(`${T}/monaco1.crp`))('NFS5 масиви текстур траси (buildTrack layers)', () => {
  if (!existsSync(`${T}/monaco1.crp`)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const crp = parseCrp(new Uint8Array(readFileSync(`${T}/monaco1.crp`)));
  const fsh = parseFsh(new Uint8Array(readFileSync(`${T}/monaco1.fsh`)));
  const count = (g: THREE.Group) => {
    let meshes = 0;
    let verts = 0;
    let arrays = 0;
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshes++;
      verts += m.geometry.getAttribute('position').count;
      if (m.geometry.getAttribute('layer')) arrays++;
    });
    return { meshes, verts, arrays };
  };

  it('Monaco1: та сама геометрія, сіток у кілька разів менше', () => {
    const plain = count(buildTrack(crp, fsh).group);
    const layered = count(buildTrack(crp, fsh, [], { layers: true }).group);
    expect(layered.verts).toBe(plain.verts);
    expect(layered.arrays).toBeGreaterThan(0);
    expect(layered.meshes * 3).toBeLessThan(plain.meshes);
  });
});
