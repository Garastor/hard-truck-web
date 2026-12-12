/**
 * Старт заїзду: машина стоїть уздовж площини дороги, а не горизонтально (регресія: на схилі задні колеса в дорозі,
 * передні в повітрі). `Car.place` бере нормаль дороги під колесами й ставить кузов за нею; до старту (`Race.step`,
 * проліт і відлік) кроку фізики немає, тож орієнтація з `place` і лишається.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseStart } from '@nfs5/formats/trackData';
import { parseSim } from '@nfs5/formats/sim';
import { Ground } from '@nfs5/physics/ground';
import { Car } from '@nfs5/physics/car';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(join(GAME, 'Track/forest.crp'));
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
const text = (p: string) => new TextDecoder('latin1').decode(read(p));
const GEO: CarGeometry = {
  wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]],
  wheelRadius: 0.32,
  size: [1.77, 1.2, 4.4],
};

/** Вісь «вгору» кузова — друга колонка матриці кватерніона. */
const bodyUp = ([x, y, z, w]: readonly number[]) => [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];

describe.skipIf(!has)('NFS5: старт на схилі', () => {
  // Старти на схилі 4–8°: Castle, Coastal, Farmland, Forest (`*_fstart.scn`).
  it.each(['castle', 'coastal', 'farmland', 'forest'])('%s: вісь «вгору» — нормаль дороги, не (0, 1, 0)', (t) => {
    const g = new Ground(parseCrp(read(`Track/${t}.crp`)));
    const { start } = parseStart(text(`Track/${t}_fstart.scn`));
    const car = new Car(carSpec(parseSim(read('Simulation/CarData/996coupe34.sim')), GEO));
    const f = start!.forward;
    car.place(g, start!.pos.x, start!.pos.y, -start!.pos.z, f.x, -f.z);
    const hit = g.height(car.pos[0], car.pos[2], car.pos[1] + 2, {} as never)!;
    const n = [hit.nx, hit.ny, hit.nz];
    const u = bodyUp(car.q);
    // Дорога під стартом справді похила, а кузов лежить у її площині.
    expect(n[1]).toBeLessThan(0.999);
    expect(u[0] * n[0] + u[1] * n[1] + u[2] * n[2]).toBeGreaterThan(0.9999);
    expect(u[1]).toBeLessThan(0.999);
    // Кадр до кадру (prevQ) — та сама орієнтація: малювання між тіками не повертає машину до горизонталі.
    expect(bodyUp(car.prevQ)[1]).toBeCloseTo(u[1], 6);
  });
});
