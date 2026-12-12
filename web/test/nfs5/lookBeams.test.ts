// Конус променя фар (`ef`+0x57, 0x43d4f0, re/notes/nfs5/look.md §6ч): лише вночі (CarGlares.beams) і з увімкненою лампою.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { buildCarGlares, lampIntensities } from '@nfs5/render/carGlares';
import { NFS5_DIR } from '../gameDirs';

const CAR = join(NFS5_DIR, 'GameData', 'CarModel', '996.crp');
const COMMON = join(NFS5_DIR, 'GameData', 'Render', 'common.fsh');

describe.skipIf(!existsSync(CAR))('конус променя фар 996', () => {
  if (!existsSync(CAR)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const gl = buildCarGlares(parseCrp(new Uint8Array(readFileSync(CAR))), parseFsh(new Uint8Array(readFileSync(COMMON))));
  const beam = gl.object.children.find((o) => o.name === 'beams') as THREE.Mesh;
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(0, 1, 10);
  cam.lookAt(0, 0.6, 0);
  cam.updateMatrixWorld();
  const lamps = (headlights: boolean) => lampIntensities({ headlights, brake: false, reverse: false, left: false, right: false, hazard: false, time: 0 });
  it('смуга 18 вершин на конус; уперед на 8 м', () => {
    const cones = gl.records.filter((r) => r.cone).length;
    expect(cones).toBeGreaterThan(0);
    expect(beam.geometry.attributes.position.count).toBe(cones * 18);
    const p = beam.geometry.attributes.position;
    expect(p.getZ(1) - p.getZ(0)).toBeCloseTo(8, 0);
  });
  it('лише вночі й з увімкненими фарами', () => {
    gl.update(cam, lamps(true), 0);
    expect(beam.visible).toBe(false);
    gl.beams = true;
    gl.update(cam, lamps(false), 0);
    expect(beam.visible).toBe(false);
    gl.update(cam, lamps(true), 0);
    expect(beam.visible).toBe(true);
    expect(beam.geometry.attributes.color.getW(0)).toBeCloseTo(16 / 255);
    expect(beam.geometry.attributes.color.getW(1)).toBe(0);
  });
});
