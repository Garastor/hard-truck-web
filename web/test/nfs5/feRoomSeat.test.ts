/** Машина в 3D-кімнаті меню стає по центру, навіть якщо до того висіла в повернутому утримувачі (Car3d). */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { seatOnFloor } from '@nfs5/render/feRoom';

describe('NFS5: машина в кімнаті меню', () => {
  it('центр кузова над початком і низ на підлозі — незалежно від попереднього батька й відблисків фар', () => {
    const car = new THREE.Group();
    // Модель зі зсунутим центром (як у crp: початок не в центрі габариту).
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4));
    mesh.position.set(0.7, 0.5, -1.2);
    car.add(mesh);
    // Відблиски фар після іншої кімнати стоять далеко (білборди під чужу камеру) — у габарит не входять.
    const glares = new THREE.Mesh(new THREE.BoxGeometry(6, 1, 9));
    glares.name = 'glares';
    glares.position.set(-3, 0, 4);
    car.add(glares);
    const old = new THREE.Group();
    old.position.set(5, 2, -3);
    old.rotation.y = 1.1;
    old.add(car);
    old.updateMatrixWorld(true);
    seatOnFloor(car);
    expect(car.parent).toBeNull();
    const holder = new THREE.Group();
    holder.add(car);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(mesh);
    const c = box.getCenter(new THREE.Vector3());
    expect(c.x).toBeCloseTo(0, 6);
    expect(c.z).toBeCloseTo(0, 6);
    expect(box.min.y).toBeCloseTo(0, 6);
  });
});
