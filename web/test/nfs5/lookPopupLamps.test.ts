// Фари, що піднімаються (суглоб 0x11, re/notes/nfs5/look.md §6ю): 1000 мс до `headlightextent`, сила = кут/extent;
// відблиск статті із суглобом рухається разом із нею.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HEADLIGHT_JOINT, PopupLamps, SpeedWing, hatchTurns, headlightExtent } from '@nfs5/render/carDoors';
import type { CarScene } from '@nfs5/render/crpScene';

const fakeCar = (): CarScene => {
  const group = new THREE.Group();
  const node = new THREE.Object3D();
  node.matrixAutoUpdate = false;
  group.add(node);
  return { group, joints: [{ joint: HEADLIGHT_JOINT, name: 'HeadLight', node, base: node.matrix.clone() }] } as unknown as CarScene;
};

describe('фари-«віка» в заїзді', () => {
  it('піднімаються за 1 с, сила — частка кута', () => {
    const car = fakeCar();
    const p = new PopupLamps(car, 0.14);
    expect(p.update(true, 0.5)).toBeCloseTo(0.5);
    expect(p.update(true, 0.6)).toBe(1);
    expect(p.turns).toBe(0.14);
    expect(car.joints[0].node.matrix.equals(car.joints[0].base)).toBe(false);
    expect(p.update(false, 0.25)).toBeCloseTo(0.75);
    expect(p.update(false, 2)).toBe(0);
  });
  it('від’ємний extent (928) і машина без суглоба', () => {
    const p = new PopupLamps(fakeCar(), -0.18, true);
    expect(p.update(true, 0.1)).toBe(1);
    expect(p.update(false, 0.5)).toBeCloseTo(0.5);
    const none = new PopupLamps({ group: new THREE.Group(), joints: [] } as unknown as CarScene, 0.14);
    expect(none.update(true, 0.01)).toBe(1);
    expect(none.update(false, 0.01)).toBe(0);
  });
  it('headlightextent з [header]', () => {
    expect(headlightExtent(new Map([['headlightextent', '0.19']]))).toBe(0.19);
    expect(headlightExtent(undefined)).toBe(0);
  });
});

describe('швидкісне антикрило (морф каналу 2, 0x438440)', () => {
  const wingCar = () => {
    const set: number[] = [];
    const car = { group: new THREE.Group(), joints: [], wing: { node: new THREE.Object3D(), frames: 5, set: (s: number) => set.push(s) } } as unknown as CarScene;
    return { car, set };
  };
  it('вище 80 км/год — угору за 2 с, між 50 і 80 — тримає, нижче 50 — униз', () => {
    const { car } = wingCar();
    const w = new SpeedWing(car);
    w.update(30, 0);
    w.update(30, 1000);
    expect(w.x).toBeCloseTo(2);
    w.update(30, 2000);
    expect(w.x).toBeCloseTo(4);
    w.update(20, 4000);
    expect(w.x).toBeCloseTo(4);
    w.update(10, 4100);
    w.update(10, 5100);
    expect(w.x).toBeCloseTo(2);
    w.update(10, 6100);
    expect(w.x).toBeCloseTo(0);
  });
  it('кришка відсіку даху — трапеція за позицією морфа даху', () => {
    expect(hatchTurns(0, 7, -0.08)).toBeCloseTo(0);
    expect(hatchTurns(0.5, 7, -0.08)).toBeCloseTo(-0.04);
    expect(hatchTurns(3, 7, -0.08)).toBeCloseTo(-0.08);
    expect(hatchTurns(6.5, 7, -0.08)).toBeCloseTo(-0.04);
    expect(hatchTurns(7, 7, -0.08)).toBeCloseTo(0);
  });
});
