/**
 * Перегазовка в стрибку: коли задня вісь у повітрі (`DAT_00628f98 = 0`, `0x49f160`), двигун `0x49e440` крутиться
 * вільно, як на нейтралі — з газом оберти ростуть до обмежувача (відсічка 2–3 тіки), тяги немає. Після приземлення
 * оберти спадають до коліс через зчеплення, що ковзає.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { Car, STEP } from '@nfs5/physics/car';
import type { Ground } from '@nfs5/physics/ground';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
const GEO: CarGeometry = {
  wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]],
  wheelRadius: 0.32,
  size: [1.77, 1.2, 4.4],
};
/** Рівна дорога до z = 200, далі уступ на 6 м униз — машина злітає. */
const cliff = {
  height: (_x: number, z: number, _t: number, o: { y: number; nx: number; ny: number; nz: number; material: number }) => {
    o.y = z < 200 ? 0 : -6; o.nx = 0; o.ny = 1; o.nz = 0; o.material = 0;
    return o;
  },
} as unknown as Ground;

describe.skipIf(!has)('NFS5: оберти в повітрі', () => {
  const sim = has ? parseSim(read('Simulation/CarData/996cabrio34.sim')) : null;

  it('з газом у стрибку оберти ростуть до обмежувача, після приземлення — до коліс', () => {
    const car = new Car(carSpec(sim!, GEO));
    car.automatic = false;
    car.place(cliff, 0, 0.32, 0, 0, 1);
    car.shift(1);
    const red = car.p.redline;
    let airRpm = 0, airTicks = 0, groundRpm = 0, landed = -1;
    for (let i = 0; i < 40 / STEP; i++) {
      car.controls.throttle = 1;
      // Розгін на 2-й до ≈ 30 м/с; перед уступом — 3-тя (оберти на землі нижче червоної зони).
      if (car.gear === 1 && car.forwardSpeed > 12) car.shift(2);
      if (car.gear === 2 && car.forwardSpeed > 22) car.shift(3);
      car.step(cliff, null);
      if (car.pos[2] < 195) groundRpm = car.rpm;
      if (car.rearAir) {
        airTicks++;
        airRpm = Math.max(airRpm, car.rpm);
      } else if (airTicks > 10 && landed < 0) landed = i;
      if (landed >= 0 && i - landed > 32) break;
    }
    expect(airTicks).toBeGreaterThan(10);
    expect(groundRpm).toBeLessThan(red - 500);
    expect(airRpm).toBeGreaterThanOrEqual(red);
    expect(airRpm).toBeLessThanOrEqual(red + 250);
    // Через 1 с після приземлення — знову оберти коліс (нижче червоної зони).
    expect(landed).toBeGreaterThan(0);
    expect(car.rpm).toBeLessThan(red - 300);
  });
});
