/** Деталі машини у фізиці (`physics/parts.ts`, `0x49cb50`). Без гри — пропускаються. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSim } from '@nfs5/formats/sim';
import { parseCarDb, playerCars } from '@nfs5/formats/carDb';
import { parseTrn } from '@nfs5/formats/trn';
import { carParts, stockParts, withDonorParts } from '@nfs5/fe/repair';
import { parsePrt } from '@nfs5/formats/prt';
import { driveParts, install, partTitle, shopParts } from '@nfs5/fe/upgrades';
import { applyParts, parsePartPhysics, sourcePartId, type PartPhysics } from '@nfs5/physics/parts';
import { simPath } from '@nfs5/physics/carSpecs';
import { Car, STEP } from '@nfs5/physics/car';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import type { Ground } from '@nfs5/physics/ground';
import { NFS5_DIR } from '../gameDirs';

/** Рівна земля й розгін з місця до 160 км/год на повному газі (с). Габарити — як у 996 (drive.test.ts). */
const GEO: CarGeometry = { wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]], wheelRadius: 0.32, size: [1.77, 1.2, 4.4] };
const FLAT = { height: (_x: number, _z: number, _t: number, o: { y: number; nx: number; ny: number; nz: number; material: number }) => {
  o.y = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.material = 0;
  return o;
} } as unknown as Ground;
function to160(sim: Parameters<typeof carSpec>[0]): number {
  const car = new Car(carSpec(sim, GEO));
  car.random = () => 0.5;
  car.place(FLAT, 0, 0, 0, 0, 1);
  car.controls.throttle = 1;
  for (let i = 0; i < 40 / STEP; i++) {
    car.step(FLAT, null);
    if (car.forwardSpeed * 3.6 >= 160) return i * STEP;
  }
  return Infinity;
}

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
    // GT2/GT3 — без деталей; 959/928 — деталі донора (відступ), але без заміни двигуна й коробки.
    expect(applyParts(sim, [part({ type: 2, p: 5 })], 'gt2').brakeDecel).toBe(sim.brakeDecel);
    expect(applyParts(sim, [part({ type: 2, p: 5 })], '959').brakeDecel).toBeCloseTo(sim.brakeDecel * 2, 4);
    expect(applyParts(sim, [part({ type: 1, name: 'Engine', torque: curve })], '959').torqueLbFt).toEqual(sim.torqueLbFt);
  });

  it('959 і 928 GTS: копії деталей 964 Turbo і 944 (відступ) — заводські нейтральні, куплені турбо, пружини й шини кращають', () => {
    const cars = parseCarDb(read('FEData/Data/nfs5.car'));
    const raw = parsePrt(read('FEData/Data/nfs5.prt'));
    const prt = withDonorParts(raw);
    // Копії: своя модель і номери, 959 — з 964 Turbo без компресорів (роки −4), 928 — з 944.
    const of = (m: string) => prt.filter((p) => p.model === m);
    expect(of('959').length).toBeGreaterThan(40);
    expect(of('959').every((p) => raw.find((q) => q.id === sourcePartId(p.id))?.model === '911 (964)' && p.name !== 'Supercharger')).toBe(true);
    expect(of('959').find((p) => p.name === 'Turbo')!.year).toBe(1987);
    expect(of('928').every((p) => raw.find((q) => q.id === sourcePartId(p.id))?.model === '944' && p.name !== 'Turbo')).toBe(true);
    expect(new Set(prt.map((p) => p.id)).size).toBe(prt.length);
    for (const id of [213, 214]) {
      const c = cars.find((x) => x.id === id)!;
      const sim = parseSim(read(`GameData/${simPath(c.sim)}`));
      const base = carParts(c, prt);
      expect(base.length).toBeGreaterThan(8);
      expect(base.every((p) => p.model === c.model.slice(0, 3) && p.year <= c.year)).toBe(true);
      expect(base.some((p) => p.name === 'Turbo')).toBe(c.model === '959');
      // Без покупок фізика — як в оригіналі.
      expect(driveParts(c, undefined, prt)).toEqual([]);
      const shop = shopParts(c, prt, c.year + 1);
      expect(shop.some((p) => p.looks.length || p.type === 10 || p.name === 'Engine' || p.name === 'Gear Box')).toBe(false);
      // Назви — моделлю машини («928 Turbo»).
      expect(partTitle(shop[0], () => '').startsWith(`${c.model.slice(0, 3)} `)).toBe(true);
      const best = (name: string) => shop.filter((p) => p.name === name).sort((a, b) => b.price - a.price)[0];
      const bought = [best('Turbo') ?? best('Supercharger'), best('Springs'), best('Shocks'), shop.filter((p) => p.type === 9).sort((a, b) => b.price - a.price)[0]];
      const ids = install(base, bought);
      const d = driveParts(c, ids, prt);
      expect(d.length).toBe(4);
      const s = applyParts(sim, d.map((i) => phys.get(sourcePartId(i))!), c.crp);
      expect(Math.max(...s.torqueLbFt)).toBeGreaterThan(Math.max(...sim.torqueLbFt));
      expect(s.grip).toBeGreaterThan(sim.grip);
      expect(s.topSpeedMph).toBeGreaterThan(sim.topSpeedMph);
      // У їзді: розгін 0–160 км/год швидший.
      const [t0, t1] = [to160(sim), to160(s)];
      console.log(c.model, '0–160 км/год', t0.toFixed(2), '→', t1.toFixed(2), 'с');
      expect(t1).toBeLessThan(t0 - 0.2);
    }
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
