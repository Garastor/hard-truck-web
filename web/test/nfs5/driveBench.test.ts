/**
 * Стенд замірів фізики (`physics/bench.ts`) для порівняння з телеметрією оригіналу (tools/re/nfs5/compare.py).
 * З NFS5_BENCH_OUT=<тека> пише `port-<sim>.json` для машин NFS5_BENCH_CARS (через кому; типово 996coupe34).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { Car } from '@nfs5/physics/car';
import { runBench } from '@nfs5/physics/bench';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
// Габарити 996 (як GEO_996 у drive.test.ts; у грі — з моделі машини).
const GEO: CarGeometry = {
  wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]],
  wheelRadius: 0.32,
  size: [1.77, 1.2, 4.4],
};

describe.skipIf(!has)('NFS5: стенд фізики', () => {
  it('вправи телеметрії: розгін, гальмо, ручне гальмо, кермо на швидкості', () => {
    const cars = (process.env.NFS5_BENCH_CARS ?? '996coupe34').split(',');
    const out = process.env.NFS5_BENCH_OUT;
    for (const name of cars) {
      const sim = parseSim(new Uint8Array(readFileSync(join(GAME, `Simulation/CarData/${name}.sim`))));
      const r = runBench(new Car(carSpec(sim, GEO)));
      expect(r.accel.t100, name).toBeGreaterThan(2);
      expect(r.brake.dist, name).toBeGreaterThan(20);
      expect(r.handbrake.yaw2sDeg, name).toBeGreaterThan(20);
      expect(r.steer.full.rate, name).toBeGreaterThan(r.steer.half.rate * 0.9);
      if (out) {
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, `port-${name}.json`), JSON.stringify({ car: name, ...r }, null, 1));
      }
    }
  });
});
