/** Деталі машини у фізиці (`physics/parts.ts`, `0x49cb50`). Без гри — пропускаються. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { parseCarDb, playerCars } from '@nfs5/formats/carDb';
import { parseTrn } from '@nfs5/formats/trn';
import { stockParts } from '@nfs5/fe/repair';
import { applyParts, parsePartPhysics, type PartPhysics } from '@nfs5/physics/parts';
import { simPath } from '@nfs5/physics/carSpecs';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'GameData'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

describe.skipIf(!has)('NFS5: деталі у фізиці', () => {
  const raw = has ? read('FEData/Data/nfs5.prt') : new Uint8Array(0);
  const phys = has ? parsePartPhysics(raw) : new Map<number, PartPhysics>();

  it('nfs5.prt: усі 683 записи, стандартні деталі нейтральні, коробки — передачі', () => {
    expect(phys.size).toBe(683);
    for (const x of phys.values()) {
      if (x.name === 'Gear Box') {
        expect(x.gearCount, `${x.id}`).toBeGreaterThanOrEqual(3);
        expect(x.gears[0], `${x.id}`).toBeLessThan(0);
        expect(x.p, `${x.id}`).toBeGreaterThan(2);
      }
    }
  });

  it('формули типів: гальма, пружини, шини, маса, коробка', () => {
    const sim = parseSim(read('GameData/Simulation/CarData/996coupe34.sim'));
    const part = (o: Partial<PartPhysics>): PartPhysics => ({ id: 0, type: 0, name: '', mass: 0, vmaxPct: 0, p: 0, q: 0, tireClass: 0, gearCount: 0, shiftTicks: 0, gears: [], torque: new Array(21).fill(0), ...o });
    const s = applyParts(sim, [part({ type: 2, p: 1.4 }), part({ type: 7, mass: -30 }), part({ type: 9, p: 1, q: 1, tireClass: 2 })]);
    expect(s.brakeDecel).toBeCloseTo(sim.brakeDecel * 1.1, 4);
    expect(s.mass).toBeCloseTo(sim.mass - 30, 3);
    expect(s.grip).toBeCloseTo(sim.grip, 5);
    expect(s.tireClass).toBe(2);
    // Пружини з p = 1 — нейтральні, крім заниження (q, мм).
    const sp = applyParts(sim, [part({ type: 4, p: 1, q: 80 })]);
    expect(sp.stiffness).toBeCloseTo(sim.stiffness, 5);
    expect(sp.lowering).toBe(80);
    // Двигун замінює криву першим, хоч і стоїть після додатка.
    const curve = Array.from({ length: 21 }, (_, i) => (i < 12 ? 50 : 0));
    const add = Array.from({ length: 21 }, (_, i) => (i < 12 ? 9 : 0));
    const eng = applyParts(sim, [part({ type: 1, name: 'Exhaust', torque: add }), part({ type: 1, name: 'Engine', torque: curve })]);
    expect(eng.torqueLbFt[0]).toBeCloseTo(50 + 9 * 0.67, 4);
    // 959/928/GT2/GT3 — без деталей.
    expect(applyParts(sim, [part({ type: 2, p: 5 })], '959').brakeDecel).toBe(sim.brakeDecel);
  });

  it('набори суперників nfs5.trn: стандартний 356 — без змін, прокачаний 996 — потужніший і швидший', () => {
    const cars = playerCars(parseCarDb(read('FEData/Data/nfs5.car')));
    const stock = stockParts(parseTrn(read('FEData/Data/nfs5.trn')));
    const run = (name: string) => {
      const c = cars.find((x) => x.sim === name)!;
      const sim = parseSim(read(`GameData/${simPath(c.sim)}`));
      return { sim, s: applyParts(sim, stock.get(c.id)!.map((i) => phys.get(i)!)) };
    };
    const a = run('356coupe11');
    expect(a.s.mass).toBeCloseTo(a.sim.mass, 3);
    expect(a.s.torqueLbFt).toEqual(a.sim.torqueLbFt);
    expect(a.s.grip).toBeCloseTo(a.sim.grip, 5);
    expect(a.s.brakeDecel).toBeCloseTo(a.sim.brakeDecel, 5);
    expect(a.s.topSpeedMph).toBeCloseTo(a.sim.topSpeedMph, 3);
    const b = run('996coupe34');
    expect(Math.max(...b.s.torqueLbFt)).toBeGreaterThan(Math.max(...b.sim.torqueLbFt) * 2);
    expect(b.s.topSpeedMph).toBeGreaterThan(b.sim.topSpeedMph * 1.3);
    expect(b.s.brakeDecel).toBeCloseTo(b.sim.brakeDecel * 1.375, 3);
    expect(b.s.mass).toBeLessThan(b.sim.mass);
  });
});

describe.skipIf(!has)('NFS5: налаштування гаража', () => {
  it('заводські значення: притиск, тиск, баланс нейтральні; μ × (ж + 9)/10 як в оригіналі', async () => {
    const { applyTuning } = await import('@nfs5/physics/parts');
    const sim = parseSim(read('GameData/Simulation/CarData/996coupe34.sim'));
    const s = applyTuning(sim, {});
    expect(s.topSpeedMph).toBeCloseTo(sim.topSpeedMph, 4);
    expect(s.brakeFront).toBeCloseTo(sim.brakeFront, 5);
    expect(s.weightFront).toBeCloseTo(sim.weightFront, 5);
    expect(s.grip).toBeCloseTo(sim.grip * (sim.stiffness + 9) * 0.1, 5);
    expect(s.lowering).toBe(sim.lowering);
    const t = applyTuning(sim, { downforceF: 100, downforceR: 100, brakeBias: 70, tireF: 45, tireR: 25, rideHeight: -20, gears: [0, 0.1, 0, 0, 0, 0, 0, 0.5] });
    expect(t.downforceFront).toBeCloseTo(sim.downforceFront * 1.5, 5);
    expect(t.topSpeedMph).toBeCloseTo(sim.topSpeedMph / 1.2, 3);
    expect(t.brakeFront).toBeCloseTo(sim.brakeFront + 10, 5);
    expect(t.finalDrive).toBeCloseTo(sim.finalDrive + 0.5, 5);
    expect(t.gears[2]).toBeCloseTo(sim.gears[2] + 0.1, 5);
    expect(t.weightFront).toBeGreaterThan(sim.weightFront);
    expect(t.lowering).toBe(-20);
    // Межі: поза повзунком — обрізається.
    expect(applyTuning(sim, { brakeBias: 99 }).brakeFront).toBeCloseTo(sim.brakeFront + 10, 5);
  });
});
