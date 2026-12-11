/**
 * Водій машини NFS5 (render/carDriver.ts): варіанти статей за індексом водія, кадри морфінгу й канали в CRP 993 і
 * 356a. Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { articleMeshes, articleTransform, parseCrp, type CrpMesh } from '@nfs5/formats/crp';
import { buildCarDriver, driverTypes } from '@nfs5/render/carDriver';
import { STEER_TURN } from '@nfs5/render/crpScene';
import { NFS5_DIR } from '../gameDirs';

const CARS = join(NFS5_DIR, 'GameData/CarModel');
const has = existsSync(join(CARS, '993.crp'));

const frames = (crp: ReturnType<typeof parseCrp>, name: string) => {
  const a = crp.articles.find((x) => x.name.trim() === name)!;
  let n = 0;
  while (articleMeshes(crp, a, 1, n).length) n++;
  return n;
};

/** Злиття сіток у геометрію (без матриці й дзеркалення — для тесту досить позицій). */
const merge = (meshes: CrpMesh[]) => {
  const g = new THREE.BufferGeometry();
  const n = meshes.reduce((s, m) => s + m.positions.length, 0);
  const pos = new Float32Array(n);
  let k = 0;
  for (const m of meshes) {
    pos.set(m.positions, k);
    k += m.positions.length;
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return g;
};

describe('NFS5: водій', () => {
  it('варіанти за індексом водія (0x43ae50): k 8 — тип 1, як у стилях; k 0 — тіло 2, руки 2', () => {
    expect([...driverTypes(8)]).toEqual([[9, 1], [43, 1], [56, 1]]);
    expect([...driverTypes(0)]).toEqual([[9, 2], [43, 2], [56, 1]]);
    expect([...driverTypes(5)]).toEqual([[9, 8], [43, 4], [56, 2]]);
    // Factory Driver (тип гри 9): шоломи — тіла 1/6; без портрета (8) — тип 1 у будь-якому режимі.
    expect([...driverTypes(2, 'factory')]).toEqual([[9, 1], [43, 1], [56, 2]]);
    expect([...driverTypes(6, 'factory')]).toEqual([[9, 6], [43, 3], [56, 1]]);
    expect([...driverTypes(8, 'factory')]).toEqual([[9, 1], [43, 1], [56, 1]]);
  });

  it.skipIf(!has)('кадри морфінгу рівня 1: тіло 9, ліва рука й кисть 10, права 20', () => {
    for (const car of ['993', '356a']) {
      const crp = parseCrp(new Uint8Array(readFileSync(join(CARS, `${car}.crp`))));
      expect(frames(crp, 'DriverBody1'), car).toBe(9);
      expect(frames(crp, 'LeftArm1'), car).toBe(10);
      expect(frames(crp, 'LeftHand1'), car).toBe(10);
      expect(frames(crp, 'RightArm1'), car).toBe(20);
      expect(frames(crp, 'RightHand1'), car).toBe(20);
      expect(frames(crp, 'Legs1'), car).toBe(1);
    }
  });

  it.skipIf(!has)('руки рухаються від керма й перемикання, кисті — лише з кабіни', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(CARS, '993.crp'))));
    const types = driverTypes(8);
    const list = crp.articles.filter((a) => !a.base || ![9, 43, 56].includes(a.base.geometry) || a.base.type === types.get(a.base.geometry));
    const rig = buildCarDriver(crp, list, merge, () => new THREE.MeshBasicMaterial());
    expect(rig.body.children.map((c) => c.name).sort()).toEqual(['DriverBody1', 'LeftArm1', 'Legs1', 'RightArm1']);
    expect(rig.hands.children.map((c) => c.name).sort()).toEqual(['LeftHand1', 'RightHand1']);
    const pos = () => (rig.body.getObjectByName('RightArm1')!.children[0] as THREE.Mesh).geometry.getAttribute('position').array.slice();
    const straight = pos();
    rig.update({ steer: 1 }, 0.1, 'outside');
    expect(pos()).not.toEqual(straight);
    expect(rig.channels().steer).toBe(0);
    rig.update({ steer: 0 }, 0.1, 'cockpit');
    expect(rig.hands.visible && !rig.body.visible).toBe(true);
    rig.shift(0.5);
    rig.update({ steer: 0 }, 0.5, 'cockpit');
    expect(rig.channels().right).toBe(15);
  });

  it.skipIf(!has)('кисті ходять по ободу на ≈ 58–59° (кермо оригіналу — ±70,43°, STEER_TURN)', () => {
    for (const [car, deg] of [['993', 57.8], ['356a', 59]] as const) {
      const crp = parseCrp(new Uint8Array(readFileSync(join(CARS, `${car}.crp`))));
      const types = driverTypes(8);
      const list = crp.articles.filter((a) => !a.base || ![9, 43, 56].includes(a.base.geometry) || a.base.type === types.get(a.base.geometry));
      const rig = buildCarDriver(crp, list, merge, () => new THREE.MeshBasicMaterial());
      const steer = crp.articles.find((a) => a.name.trim() === 'Steer')!;
      const tr = articleTransform(crp, steer, 0) ?? articleTransform(crp, steer, 1)!;
      const m = new THREE.Matrix4().fromArray(tr);
      const turn = rig.wheelTurn(new THREE.Vector3().setFromMatrixPosition(m), new THREE.Vector3(0, 0, 1).transformDirection(m))!;
      // Без дзеркалення z знак протилежний; величина — та сама.
      expect(Math.abs((turn * 180) / Math.PI)).toBeCloseTo(deg, 0);
    }
    expect((STEER_TURN * 180) / Math.PI).toBeCloseTo(70.43, 2);
  });
});
