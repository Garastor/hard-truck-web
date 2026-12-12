/**
 * Повтор керування з запису оригіналу у фізиці порту (`physics/original.ts`) і розбіжність з оригіналом.
 *
 * Стенд на справжньому записі (не в git, тож лише за змінними середовища):
 *   NFS5_ORIG_CSV=<запис.csv> [NFS5_ORIG_TRACK=alps] [NFS5_ORIG_MODE=keys|game|both] [NFS5_ORIG_CAR=996coupe34]
 *   [NFS5_ORIG_RESYNC=<с>] [NFS5_ORIG_OUT=<тека>] npx vitest run test/nfs5/driveOriginal.test.ts
 * NFS5_ORIG_GEO — габарити JSON `CarGeometry` для машини, не схожої на 996 (колеса — з точок p0…p3 запису в осях кузова).
 * NFS5_ORIG_RESYNC — щоNс ставити стан порту за записом (розбіжність лише за інтервал, без накопиченого відходу).
 * Без NFS5_ORIG_TRACK трасу вгадує за висотою дороги під першою точкою. NFS5_ORIG_OUT — ряди `<запис>-<режим>.csv`
 * (оригінал і порт по тіках 1/32 с) і зведення `.json`; зведення друкується завжди.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseSim } from '@nfs5/formats/sim';
import { parseEdges, parseSlices } from '@nfs5/formats/trackData';
import { Car, STEP } from '@nfs5/physics/car';
import { Ground, Walls } from '@nfs5/physics/ground';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import { OriginalReplay, origSample, portSample, replaySummary, runOriginalReplay, type OrigRow, parseTelemetry, type ReplayMode } from '@nfs5/physics/original';
import { NFS5_TRACKS } from '@nfs5/files';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
// Колеса 996 — як у стенді driveBench; габарит — уся модель 996 з дзеркалами, як у грі (drive.ts carGeometry).
const GEO: CarGeometry = {
  wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]],
  wheelRadius: 0.32,
  size: [1.95, 1.3, 4.44],
};
const deg = (x: number) => (x * 180) / Math.PI;

/** Рядок «запису» з місця на трасі: положення, курс у координатах гри (z — як у файлах), стоїть. */
function syntheticRow(x: number, y: number, zGame: number, fx: number, fzGame: number, tick: number, extra: Partial<OrigRow> = {}): OrigRow {
  const l = Math.hypot(fx, fzGame);
  // Праворуч = угору × уперед.
  const f = [fx / l, 0, fzGame / l];
  return {
    tick, keys: 0, x, y, z: zGame, vx: 0, vy: 0, vz: 0, v_fwd: 0, rpm: 0, gear: 1, gear_req: 1,
    fwd_x: f[0], fwd_y: 0, fwd_z: f[2], rt_x: f[2], rt_y: 0, rt_z: -f[0],
    steer_in: 0, throttle_b: 0, brake_b: 0, handbrake: 0, ...extra,
  };
}

describe.skipIf(!has)('NFS5: повтор запису оригіналу', () => {
  if (!has) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const sim = parseSim(read('Simulation/CarData/996coupe34.sim'));
  const crp = parseCrp(read('Track/alps.crp'));
  const ground = new Ground(crp);
  const walls = new Walls(parseEdges(read('Track/alps.edg')));
  const { slices } = parseSlices(crp);

  it('старт: місце й курс першого рядка в координатах оригіналу (z дзеркалиться)', () => {
    const s = slices[40], n = slices[41];
    const row = syntheticRow(s.pos.x, s.pos.y + 0.5, s.pos.z, n.pos.x - s.pos.x, n.pos.z - s.pos.z, 449);
    const car = new Car(carSpec(sim, GEO));
    const rep = new OriginalReplay([row, { ...row, tick: 451 }], 'game');
    rep.start(car, ground);
    const o = origSample(row, 0), p = portSample(car, 0);
    expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeLessThan(0.01);
    expect(Math.abs(deg(o.heading - p.heading))).toBeLessThan(0.5);
    // Висота: колесо на дорозі під тією ж точкою гри.
    expect(Math.abs(p.y - s.pos.y)).toBeLessThan(2);
  });

  it('входи: газ із записом — порт рушає вперед по курсу запису, кермо вправо повертає вправо', () => {
    const s = slices[40], n = slices[41];
    const fx = n.pos.x - s.pos.x, fz = n.pos.z - s.pos.z;
    const rows: OrigRow[] = [];
    // 3 с газу (keys: up), потім 1 с газу з кермом вправо.
    for (let t = 449; t < 449 + 64 * 4; t++) {
      const right = t >= 449 + 64 * 3;
      rows.push(syntheticRow(s.pos.x, s.pos.y + 0.5, s.pos.z, fx, fz, t, {
        keys: 1 | (right ? 8 : 0), throttle_b: 252, steer_in: right ? 126 : 0, gear_req: 2,
      }));
    }
    for (const mode of ['keys', 'game'] as ReplayMode[]) {
      const car = new Car(carSpec(sim, GEO));
      const { points } = runOriginalReplay(car, ground, walls, rows, mode);
      const at3 = points[Math.round(3 / STEP) - 1].port, end = points[points.length - 1].port;
      expect(at3.kmh, mode).toBeGreaterThan(40);
      // Рух по курсу запису: зміщення від старту вздовж fwd.
      const along = ((at3.x - s.pos.x) * fx + (at3.z - s.pos.z) * fz) / Math.hypot(fx, fz);
      expect(along, mode).toBeGreaterThan(15); // старт на підйомі Alps: схил (0x49f0c0) забирає ≈1 м за 3 с
      // Поворот праворуч: нове «вперед» має додатну проєкцію на «праворуч» (rt = up × fwd) і курс зміщено ≥ 6°.
      const rt = [Math.cos(at3.heading), -Math.sin(at3.heading)];
      expect(Math.sin(end.heading) * rt[0] + Math.cos(end.heading) * rt[1], mode).toBeGreaterThan(0.1);
    }
  });

  const csv = process.env.NFS5_ORIG_CSV;
  it.skipIf(!csv)('стенд: запис оригіналу → розбіжність порту', () => {
    const rows = parseTelemetry(readFileSync(csv!, 'utf8'));
    const first = rows.find((r) => r.tick >= 449) ?? rows[0];
    let track = process.env.NFS5_ORIG_TRACK;
    if (!track) {
      // Траса — та, де дорога під першою точкою найближче до висоти машини.
      let best = Infinity;
      for (const t of NFS5_TRACKS) {
        if (!existsSync(join(GAME, `Track/${t}.crp`))) continue;
        const h = new Ground(parseCrp(read(`Track/${t}.crp`))).height(first.x, -first.z, first.y + 3, { y: 0, nx: 0, ny: 1, nz: 0, material: 0 } as never);
        if (h && Math.abs(h.y - first.y) < best) {
          best = Math.abs(h.y - first.y);
          track = t;
        }
      }
    }
    expect(track).toBeTruthy();
    const tc = parseCrp(read(`Track/${track}.crp`));
    const g = new Ground(tc);
    const w = existsSync(join(GAME, `Track/${track}.edg`)) ? new Walls(parseEdges(read(`Track/${track}.edg`))) : null;
    const carName = process.env.NFS5_ORIG_CAR ?? '996coupe34';
    const carSim = parseSim(read(`Simulation/CarData/${carName}.sim`));
    const modes: ReplayMode[] = process.env.NFS5_ORIG_MODE === 'keys' || process.env.NFS5_ORIG_MODE === 'game'
      ? [process.env.NFS5_ORIG_MODE] : ['keys', 'game'];
    const out = process.env.NFS5_ORIG_OUT;
    for (const mode of modes) {
      const manualProbe = new OriginalReplay(rows, mode).manual;
      const geo: CarGeometry = process.env.NFS5_ORIG_GEO ? JSON.parse(process.env.NFS5_ORIG_GEO) : GEO;
      const car = new Car(carSpec(carSim, geo, manualProbe));
      const resync = Number(process.env.NFS5_ORIG_RESYNC ?? 0);
      const { points, manual } = runOriginalReplay(car, g, w, rows, mode, Infinity, resync);
      const sum = replaySummary(points);
      if (resync) {
        // Пересинхронізація відтворює стан запису: одразу після неї порт збігається з оригіналом.
        const i = Math.round(resync / STEP);
        expect(Math.abs(deg(points[i].port.pitch - points[i].orig.pitch)), 'тангаж після синхронізації').toBeLessThan(0.3);
        expect(Math.abs(deg(points[i].port.roll - points[i].orig.roll)), 'крен після синхронізації').toBeLessThan(0.3);
        expect(Math.abs(points[i].port.kmh - points[i].orig.kmh), 'км/год після синхронізації').toBeLessThan(1.5);
      }
      console.log(`\n${basename(csv!)} · ${track} · ${carName} · режим ${mode} · ${manual ? 'ручна' : 'автомат'} · ${(points.length * STEP).toFixed(1)} с`);
      console.log('пороги відхилення:', sum.thresholds.map((x) => `${x.m} м @ ${x.t === null ? '—' : x.t.toFixed(2) + ' с'}`).join(', '));
      console.table(sum.windows);
      if (out) {
        mkdirSync(out, { recursive: true });
        const name = basename(csv!, '.csv') + '-' + mode + (resync ? `-sync${resync}` : '');
        const cols = ['t', 'x', 'y', 'z', 'heading', 'kmh', 'rpm', 'gear', 'pitch', 'roll', 'slip'] as const;
        const lines = [['t', ...cols.slice(1).flatMap((c) => [`o_${c}`, `p_${c}`]), 'dPos', 'dHeading'].join(',')];
        for (const p of points) {
          lines.push([p.port.t.toFixed(4), ...cols.slice(1).flatMap((c) => [p.orig[c], p.port[c]].map((v) => +v.toFixed(4))), p.dPos.toFixed(3), p.dHeading.toFixed(4)].join(','));
        }
        writeFileSync(join(out, `${name}.csv`), lines.join('\n'));
        writeFileSync(join(out, `${name}.json`), JSON.stringify({ csv: basename(csv!), track, car: carName, mode, manual, ...sum }, null, 1));
      }
      expect(points.length).toBeGreaterThan(10);
    }
  });
});
