/**
 * Старт на всіх трасах (race/startDir.ts, Race.grid): машина гравця й суперників стоїть уздовж дороги й дивиться за
 * маршрутом — у прямому й зворотному заїзді, з 1 і 7 суперниками, і у вільній їзді (машина за `startDirection`).
 * Регресія: на автобані рядок 0 матриці тригера старту дивиться поперек дороги (89°), у зворотних автобані й Coastal —
 * назад (175°).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseSlices, parseStart, type TrackSlice } from '@nfs5/formats/trackData';
import { buildRoute, routePath, withRunUp } from '@nfs5/race/route';
import { Race } from '@nfs5/race/race';
import { startDirection } from '@nfs5/race/startDir';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(join(GAME, 'Track/autobahn.crp'));
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
const text = (p: string) => new TextDecoder('latin1').decode(read(p));
const POINT = ['alps', 'autobahn', 'canyon', 'castle', 'coastal', 'farmland', 'foothills', 'forest', 'industrial'];
const LOOPS = ['monaco1', 'monaco2', 'monaco3', 'monaco4', 'monaco5'];
const deg = (c: number) => (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;

/** Кут (°) напрямку (dx, dz) у координатах гри до осі найближчого зрізу дороги (без знака). */
function roadAngle(slices: TrackSlice[], x: number, y: number, z: number, dx: number, dz: number): number {
  let best = 0;
  let bd = Infinity;
  slices.forEach((s, i) => {
    const d = (s.pos.x - x) ** 2 + (-s.pos.z - z) ** 2 + 4 * (s.pos.y - y) ** 2;
    if (d < bd) (bd = d), (best = i);
  });
  const f = slices[best].forward;
  return deg(Math.abs(f.x * dx - f.z * dz) / Math.hypot(f.x, f.z) / Math.hypot(dx, dz));
}

function setup(t: string, reverse: boolean) {
  const { slices, branches } = parseSlices(parseCrp(read(`Track/${t}.crp`)));
  const start = LOOPS.includes(t) ? { start: null, finish: null } : parseStart(text(`Track/${t}_${reverse ? 'b' : 'f'}start.scn`));
  const dir = startDirection(start.start, slices, reverse)!;
  const route = withRunUp(buildRoute(slices, branches, start.start?.pos ?? slices[0].pos, dir, start.finish?.pos ?? null), slices, branches);
  const path = routePath(slices, route.slices, route.loop);
  return { slices, start, dir, route, race: new Race(path, { laps: 1, start: route.start } as never) };
}

describe.skipIf(!has)('NFS5: старт уздовж дороги на всіх трасах', () => {
  const cases = [...POINT, ...LOOPS].flatMap((t) => [[t, false], [t, true]] as const);
  it.each(cases)('%s, зворотний: %s', (t, reverse) => {
    const { slices, start, dir, route, race } = setup(t, reverse);
    // Вільна їзда: машина на лінії старту за напрямом старту — уздовж дороги.
    const p = start.start?.pos ?? slices[0].pos;
    expect(roadAngle(slices, p.x, p.y, -p.z, dir.x, -dir.z)).toBeLessThan(3);
    expect(route.slices.length).toBeGreaterThan(100);
    for (const n of [2, 8]) {
      const grid = race.grid(route.start ?? 0, n);
      grid.forEach((g, i) => {
        const road = roadAngle(slices, g.x, g.y, g.z, g.dx, g.dz);
        // Гравець (типово — останнє місце) — уздовж дороги; решта — не поперек (шпилька Монако 3 позаду старту).
        expect(road).toBeLessThan(i === n - 1 ? 5 : 20);
        // За маршрутом, не задом: напрям решітки близький до напряму старту.
        const along = (g.dx * dir.x - g.dz * dir.z) / Math.hypot(dir.x, dir.z);
        expect(deg(along)).toBeLessThan(75);
      });
    }
  });

  it('автобан: рядок 0 тригера поперек дороги, напрям — з вектора тригера', () => {
    const { slices } = setup('autobahn', false);
    const s = parseStart(text('Track/autobahn_fstart.scn')).start!;
    expect(roadAngle(slices, s.pos.x, s.pos.y, -s.pos.z, s.forward.x, -s.forward.z)).toBeGreaterThan(80);
    expect(s.heading).not.toBeNull();
    expect(roadAngle(slices, s.pos.x, s.pos.y, -s.pos.z, s.heading!.x, -s.heading!.z)).toBeLessThan(3);
  });
});
