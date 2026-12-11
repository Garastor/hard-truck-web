import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { buildCarGlares, carGlareRecords, lampIntensities } from '@nfs5/render/carGlares';
import { NFS5_DIR } from '../gameDirs';

const dir = `${NFS5_DIR}/GameData`;
const has = existsSync(`${dir}/CarModel/cop993.crp`) && existsSync(`${dir}/Render/common.fsh`);

describe('NFS5: мигалка міліції (GlareSiren)', () => {
  it.skipIf(!has)('відблиски на даху, лампи з Base+0x50, обертання 1 оберт/с', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(`${dir}/CarModel/cop993.crp`)));
    const sirens = carGlareRecords(crp).filter((r) => r.spin);
    expect(sirens.map((r) => [r.lamp, r.color1.getHexString(), +r.pos.x.toFixed(2), +r.pos.y.toFixed(2)])).toEqual([
      [12, '0000fe', 0.41, 1.35],
      [12, '0000fe', -0.41, 1.35],
      [13, 'ff0000', 0.27, 1.35],
      [13, 'ff0000', -0.27, 1.35],
    ]);
    // Звичайні відблиски: лампа з дескриптора (хром — 9, задній хід — 8).
    const plain = carGlareRecords(parseCrp(new Uint8Array(readFileSync(`${dir}/CarModel/993.crp`))), true);
    expect(plain.find((r) => r.name === 'GlareHeadLight')!.lamp).toBe(0);
    expect(plain.find((r) => r.name === 'GlareReverse')!.lamp).toBe(8);
    expect(plain.find((r) => r.name === 'GlareMirror1')!.lamp).toBe(9);

    const g = buildCarGlares(crp, parseFsh(new Uint8Array(readFileSync(`${dir}/Render/common.fsh`))));
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 1.4, 20);
    cam.lookAt(0, 1.4, 0);
    g.object.updateMatrixWorld();
    const lamps = lampIntensities({ headlights: false, brake: false, reverse: false, left: false, right: false, hazard: false, time: 0 });
    const lit = (t: number) => {
      g.update(cam, lamps, t);
      return g.records.map((r, i) => (r.spin && g.object.children[i * 2].visible ? 1 : 0)).reduce((a: number, b) => a + b, 0);
    };
    // Нормаль при куті 0 — уперед (на камеру попереду): усі чотири разом; пів оберту — жодного.
    expect(lit(0)).toBe(4);
    expect(lit(0.5)).toBe(0);
    expect(lit(1)).toBe(4);
  });
});
