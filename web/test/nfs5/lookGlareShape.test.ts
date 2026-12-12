import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { buildCarGlares, lampIntensities } from '@nfs5/render/carGlares';
import { NFS5_DIR } from '../gameDirs';

const CAR = join(NFS5_DIR, 'GameData', 'CarModel', '996.crp');
const COMMON = join(NFS5_DIR, 'GameData', 'Render', 'common.fsh');

/**
 * Форма квада відблиску (0x43cdd0, re/notes/nfs5/look.md §6ч): висота F·|U|, ширина F·(|U| + |V⊥|·(|V|/|U| − 1)),
 * витягнута вздовж екранної проєкції V. Центральний стоп 996 (`GlareBrake4`: |U| 0,05, |V| 0,13) — смужка.
 */
describe.skipIf(!existsSync(CAR) || !existsSync(COMMON))('NFS5: форма відблиску лампи', () => {
  if (!existsSync(CAR) || !existsSync(COMMON)) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const crp = parseCrp(new Uint8Array(readFileSync(CAR)));
  const common = parseFsh(new Uint8Array(readFileSync(COMMON)));

  /** Розміри першого квада запису `name` на екрані камери (ширина, висота — у метрах на глибині лампи). */
  const quad = (name: string, eye: THREE.Vector3) => {
    const g = buildCarGlares(crp, common, false, (a) => !/Turbo/i.test(a.name));
    const cam = new THREE.PerspectiveCamera(40, 4 / 3, 0.1, 100);
    const rec = g.records.findIndex((r) => r.name === name);
    cam.position.copy(eye);
    cam.lookAt(g.records[rec].pos);
    cam.updateMatrixWorld(true);
    g.update(cam, lampIntensities({ headlights: false, brake: true, reverse: false, left: false, right: false, hazard: false, time: 0 }), 0);
    // Квади йдуть парами (пляма, промені) за порядком записів із силою > 0.
    let k = 0;
    for (let i = 0; i < rec; i++) if (g.strength[i] > 0) k += 2;
    const pos = (g.object as THREE.Mesh).geometry.getAttribute('position');
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const xs: number[] = [];
    const ys: number[] = [];
    for (let v = 0; v < 4; v++) {
      const p = new THREE.Vector3().fromBufferAttribute(pos, k * 4 + v);
      xs.push(p.dot(right));
      ys.push(p.dot(up));
    }
    return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), f: g.strength[rec] };
  };

  it('центральний стоп ззаду — горизонтальна смужка ≈ 5 : 1', () => {
    const q = quad('GlareBrake4', new THREE.Vector3(0, 0.92, -8));
    expect(q.f).toBeGreaterThan(0.9);
    expect(q.w / q.h).toBeGreaterThan(4);
    expect(q.w / q.h).toBeLessThan(6);
    expect(q.h).toBeCloseTo(2 * 0.05 * q.f, 2);
  });

  it('задній ліхтар ззаду ширший за висоту', () => {
    const back = quad('GlareBrake1', new THREE.Vector3(0.58, 0.9, -8));
    expect(back.w / back.h).toBeGreaterThan(1.2);
  });
});
