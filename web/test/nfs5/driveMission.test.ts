import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseScn } from '@nfs5/formats/trackData';
import { MissionRun, missionCourse, missionDef, missionMode, isDelivery, spinsNeeded } from '@nfs5/race/mission';
import { NFS5_MISSION_SCENES } from '@nfs5/files';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const FAC = join(NFS5_DIR, 'FEData/Data/nfs5.fac');
const has = existsSync(GAME) && existsSync(FAC);
const text = (p: string) => readFileSync(join(GAME, p), 'latin1');

describe.skipIf(!has)('NFS5: випробування Factory Driver (race/mission.ts)', () => {
  if (!has) {
    it.skip('немає файлів гри', () => {});
    return;
  }
  const fac = new Uint8Array(readFileSync(FAC));

  it('NFS5_MISSION_SCENES — усі `_st*.scn` теки Track', () => {
    const files = readdirSync(join(GAME, 'Track')).filter((f) => /_st\d+\.scn$/.test(f)).map((f) => f.replace(/\.scn$/, ''));
    expect([...NFS5_MISSION_SCENES].sort()).toEqual(files.sort());
  });

  it('34 завдання: вид, сцена для кожного «course», суперники для перегонів', () => {
    const defs = Array.from({ length: 34 }, (_, i) => missionDef(fac, i)!);
    expect(defs.every((d) => d && d.timeLimit > 0)).toBe(true);
    for (const d of defs) {
      if (missionMode(d) === 'course') expect(NFS5_MISSION_SCENES.some((s) => s.endsWith(`_st${d.code}`)), d.name).toBe(true);
    }
    expect(defs.filter((d) => missionMode(d) === 'race').map((d) => d.name)).toEqual(['2m05', '2m07', '2m10', '3m06', '3m08', '3m09', '3m10', '3m11']);
    expect(defs.filter(isDelivery).map((d) => d.name)).toEqual(['1m06', '1m08', '1m11', '2m01', '2m03', '3m02']);
    expect(spinsNeeded(defs[3])).toBe(1); // 1m03 «360 Spin»
  });

  it('сцени: старт, ворота по черзі, кінець останнім', () => {
    for (const s of NFS5_MISSION_SCENES) {
      const c = missionCourse(parseScn(text(`Track/${s}.scn`)));
      expect(c.start, s).not.toBeNull();
      if (!c.gates.length) continue; // foothills_st27/36 — лише старт і кінець без лінії (перегони)
      expect(c.gates[c.gates.length - 1].end, s).toBe(true);
      expect(Math.hypot(c.start!.dx, c.start!.dz), s).toBeCloseTo(1, 3);
    }
    const slalom = missionCourse(parseScn(text('Track/skidpad_st11.scn')));
    expect(slalom.gates.length).toBe(10);
    expect(slalom.cones.length).toBe(12);
    expect(slalom.start!.dz).toBeCloseTo(1); // з (0, 0, −1) гри — уперед по +z порту
  });

  it('хід: ворота по черзі, конус — штраф, кінець без розворотів не зараховується', () => {
    const course = {
      start: { x: 0, y: 0, z: 0, dx: 0, dz: 1 },
      gates: [
        { ax: -5, az: 10, bx: 5, bz: 10, order: 1, end: false },
        { ax: -5, az: 20, bx: 5, bz: 20, order: 2, end: true },
      ],
      cones: [{ x: 0, y: 0, z: 5 }],
    };
    const r = new MissionRun(course, 30, 0);
    let ev: string[] = [];
    for (let z = 0; z <= 25; z += 0.5) ev = ev.concat(r.step(0.05, 0, z, 0, 0, 10, 1.8, 4.4));
    expect(ev).toEqual(['cone', 'gate', 'done']);
    expect(r.finished && !r.failed).toBe(true);
    expect(r.total - r.time).toBe(2); // конус — +2 с
    expect(r.time).toBeGreaterThan(2); // кінець на z = 20: 41…42 кроки по 0,05 с
    expect(r.time).toBeLessThan(2.2);

    const spin = new MissionRun(course, 30, 1);
    for (let z = 0; z <= 25; z += 0.5) spin.step(0.05, 3, z, 0, 0, 10, 1.8, 4.4);
    expect(spin.finished).toBe(false);
    const late = new MissionRun(course, 1, 0);
    for (let z = 0; z <= 25; z += 0.5) late.step(0.05, 3, z, 0, 0, 10, 1.8, 4.4);
    expect(late.failed).toBe(true);
  });

  // Оберт 1m03/1m10 (0x4704e0): ворота з умовами курсу й руху. Машина проходить середини воріт по прямій від старту;
  // курс — або весь час за рухом, або на кожних воротах — як вимагає курс воріт (розворот, задом, ще розворот).
  const drive = (scene: string, spins: number, faceGates: boolean) => {
    const c = missionCourse(parseScn(text(`Track/${scene}.scn`)));
    const r = new MissionRun(c, 999, spins);
    let x = c.start!.x, z = c.start!.z;
    const ev: string[] = [];
    for (const g of c.gates) {
      const tx = (g.ax + g.bx) / 2, tz = (g.az + g.bz) / 2;
      const n = Math.max(2, Math.ceil(Math.hypot(tx - x, tz - z) / 0.5)) + 2;
      const ux = (tx - x) / Math.hypot(tx - x, tz - z), uz = (tz - z) / Math.hypot(tx - x, tz - z);
      const yaw = faceGates && g.face ? Math.atan2(g.face.x, g.face.z) : Math.atan2(ux, uz);
      for (let k = 1; k <= n; k++) ev.push(...r.step(0.05, x + ux * 0.5 * k, z + uz * 0.5 * k, yaw, ux * 10, uz * 10, 1.8, 4.4));
      x += ux * 0.5 * n;
      z += uz * 0.5 * n;
    }
    return { r, ev, c };
  };

  it('оберт 1m03: ворота з курсом −z, −x, +z, +x, −z при русі −z (гри); без оберту — далі других воріт не зараховується', () => {
    const { c } = drive('skidpad_st13', 1, true);
    expect(c.gates.filter((g) => g.face).length).toBe(5);
    expect(c.gates.every((g) => !g.move || Math.abs(g.move.z - 1) < 1e-3)).toBe(true); // рух −z гри = +z порту
    const plain = drive('skidpad_st13', 1, false);
    expect(plain.r.next).toBe(1);
    expect(plain.r.finished).toBe(false);
    const spin = drive('skidpad_st13', 1, true);
    expect(spin.r.spins).toBe(1);
    expect(spin.r.finished && !spin.r.failed).toBe(true);
    expect(spin.ev.filter((e) => e === 'spin').length).toBe(1);
  });

  it('оберт 1m10: два оберти — 2 події spin і кінець', () => {
    const { r } = drive('skidpad_st110', 2, true);
    expect(r.spins).toBe(2);
    expect(r.finished).toBe(true);
  });
});
