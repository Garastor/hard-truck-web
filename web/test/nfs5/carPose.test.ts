import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { parseSim } from '@nfs5/formats/sim';
import { carSpec } from '@nfs5/physics/params';
import { Car, STEP } from '@nfs5/physics/car';
import type { Ground, GroundHit } from '@nfs5/physics/ground';
import { poseCar } from '@nfs5/render/carPose';
import { COUNTDOWN, Race } from '@nfs5/race/race';
import { Path, SliceDriver } from '@nfs5/race/driver';
import { NFS5_DIR } from '../gameDirs';

const SIM = join(NFS5_DIR, 'GameData/Simulation/CarData/996coupe34.sim');
const has = existsSync(SIM);
/** Без файлів гри (CI) тіло набору не виконувати: `describe.skipIf` його все одно запускає. */
const suite = has ? describe : (name: string, _body: () => void) => describe.skip(name, () => it('потрібні файли гри', () => undefined));
const sim = has ? parseSim(new Uint8Array(readFileSync(SIM))) : (null as never);
const geo = { wheels: [[0.76, 0.32, 1.17], [-0.76, 0.32, 1.17], [0.74, 0.32, -1.21], [-0.74, 0.32, -1.21]], wheelRadius: 0.32, size: [1.95, 1.276, 4.378] } as never;
/** Дорога з поперечним бугром 4 см на кожні 8 м: підвіска працює. */
const at = (z: number) => 0.04 * Math.sin((z * Math.PI) / 4);
const hit = (_x: number, z: number, _y: number, out: GroundHit) => Object.assign(out, { y: at(z), nx: 0, ny: 1, nz: 0, material: 1, surface: 1 });
const ground = { wheel: hit, height: hit } as never as Ground;

const path = new Path(Array.from({ length: 200 }, (_, i) => ({ x: 0, y: 0, z: i * 6, sx: 1, sz: 0, half: 6, left: 6, right: 6 })) as never, false);

suite('суперник — та сама машина, що й гравець', () => {
  const race = new Race(path, { laps: 1, start: 5 }, () => 0.5);
  const cars = [false, true].map((human, i) => {
    const c = new Car(carSpec(sim, geo));
    c.random = () => 0.5;
    c.human = human;
    c.place(ground, i * 3 - 1.5, 0, 30, 0, 1);
    race.add(c, String(i), human, new SliceDriver(path, { lane: 0, latAcc: 8, pace: 1 }));
    return c;
  });

  it('на решітці суперник крутить двигун на місці', () => {
    const z = cars[0].pos[2];
    let top = 0;
    while (race.time < COUNTDOWN - 2 * STEP) {
      race.step(ground, null, false);
      top = Math.max(top, cars[0].rpm);
    }
    expect(top).toBeGreaterThan(cars[0].p.redline * 0.9);
    expect(cars[0].pos[2]).toBe(z);
    expect(cars[0].gear).toBe(0);
  });

  it('після старту працюють підвіска й тангаж, і вони доходять до моделі', () => {
    const o = cars[0], root = new THREE.Group();
    const nodes = [0, 1, 2, 3].map((i) => {
      const n = new THREE.Object3D();
      n.userData = { front: i < 2, left: i % 2 === 0, baseY: 0.32 };
      return n;
    });
    let travel = 0, pitch = 0;
    for (let k = 0; k < 32 * 6; k++) {
      race.step(ground, null, false);
      poseCar(root, nodes, o, 1);
      nodes.forEach((n, i) => expect(n.position.y).toBeCloseTo(0.32 + o.wheels[i].compression, 9));
      travel = Math.max(travel, Math.abs(nodes[0].position.y - 0.32));
      pitch = Math.max(pitch, Math.abs(new THREE.Vector3(0, 0, 1).applyQuaternion(root.quaternion).y));
    }
    expect(o.pos[2]).toBeGreaterThan(60);
    expect(travel).toBeGreaterThan(0.005);
    expect(pitch).toBeGreaterThan(0.005);
  });
});
