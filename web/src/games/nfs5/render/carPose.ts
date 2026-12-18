/**
 * Поза машини на екрані — одна для гравця, суперників і машин мережі: положення й орієнтація між тіками фізики
 * (32 Гц) і колеса (обертання, кермо, хід підвіски).
 */
import * as THREE from 'three';
import type { Car } from '../physics/car';

const from = new THREE.Quaternion();
const to = new THREE.Quaternion();

/**
 * Ставить `root` між попереднім і поточним станом машини (`a` — частка кроку) і колеса `wheels` за `car.wheels`.
 * Вузол колеса: `userData.front`, `userData.left`, `userData.baseY` — висота без стиснення. Хід підвіски обов'язковий:
 * кузов хилиться, а колесо лишається на дорозі; без нього машина виглядає суцільним блоком.
 */
export function poseCar(root: THREE.Object3D, wheels: readonly THREE.Object3D[], car: Car, a: number): void {
  const p = car.prevPos, c = car.pos;
  root.position.set(p[0] + (c[0] - p[0]) * a, p[1] + (c[1] - p[1]) * a, p[2] + (c[2] - p[2]) * a);
  from.set(car.prevQ[0], car.prevQ[1], car.prevQ[2], car.prevQ[3]);
  to.set(car.q[0], car.q[1], car.q[2], car.q[3]);
  root.quaternion.copy(from.slerp(to, a));
  for (const n of wheels) {
    const w = car.wheels[(n.userData.front ? 0 : 2) + (n.userData.left ? 0 : 1)];
    n.rotation.set(w.spin, n.userData.front ? car.steerAngle : 0, 0, 'YXZ');
    n.position.y = n.userData.baseY + w.compression;
  }
}
