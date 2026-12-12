/** Гараж меню: 550 Spider стоїть колесами на рейках підйомника (колеса в нього — лише серед рухомих деталей). */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCrp } from '@nfs5/formats/crp';
import { parseTpg } from '@nfs5/formats/tpg';
import { buildCar } from '@nfs5/render/crpScene';
import { DOOR_JOINTS, HEADLIGHT_JOINT } from '@nfs5/render/carDoors';
import { carBox, seatOnFloor } from '@nfs5/render/feRoom';

const DIR = 'D:/Games/Need For Speed - Porsche Unleashed/GameData/CarModel/';
const has = existsSync(DIR + '550.crp');

describe('NFS5: посадка машини в гаражі', () => {
  it.skipIf(!has)('низ габариту — низ коліс (550, 356A, 901, 959), не низ кузова', () => {
    for (const name of ['550', '356A', '901', '959']) {
      const crp = parseCrp(new Uint8Array(readFileSync(`${DIR}${name}.crp`)));
      const tpg = parseTpg(new Uint8Array(readFileSync(`${DIR}${name}.tpg`)));
      const car = buildCar(crp, tpg, tpg.styles[0] ?? null, new Map(), {
        driver: null,
        frontend: true,
        extraJoints: new Set([...DOOR_JOINTS, HEADLIGHT_JOINT]),
      });
      car.group.updateMatrixWorld(true);
      // Колеса стоять на y ≈ 0 моделі; у 550 без рухомих деталей низ був 0,153 (кузов) — машина сідала в рейки.
      expect(Math.abs(carBox(car.group).min.y), name).toBeLessThan(0.01);
      seatOnFloor(car.group);
      car.group.updateMatrixWorld(true);
      expect(carBox(car.group).min.y, name).toBeCloseTo(0, 4);
    }
  });
});
