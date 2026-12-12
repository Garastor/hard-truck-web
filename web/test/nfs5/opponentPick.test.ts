/** Машини суперників за правилом «авто суперників» (race/opponentPick.ts; реверс 0x4f4fa0) — на реальному nfs5.car. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCarDb } from '@nfs5/formats/carDb';
import { NFS5_CARS } from '@nfs5/files';
import { OPPONENT_RULES, matchesRule, opponentPool, pickOpponentCars } from '@nfs5/race/opponentPick';
import { NFS5_DIR } from '../gameDirs';

const FILE = join(NFS5_DIR, 'FEData/Data/nfs5.car');

describe.skipIf(!existsSync(FILE))('NFS5: авто суперників за ерою й класом', () => {
  const cars = existsSync(FILE) ? parseCarDb(new Uint8Array(readFileSync(FILE))) : [];
  const models = new Set(NFS5_CARS.map((c) => c.toLowerCase()));
  const pool = opponentPool(cars, (m) => models.has(m));
  const byId = new Map(cars.map((c) => [c.id, c]));
  let seed = 1;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

  it('пул: лише машини гравця (не трафік і не міліція) з моделлю; є всі три ери й кілька класів', () => {
    expect(pool.length).toBeGreaterThan(20);
    expect(pool.every((c) => c.kind === 0)).toBe(true);
    expect(new Set(pool.map((c) => c.era)).size).toBe(3);
    expect(new Set(pool.map((c) => c.klass)).size).toBeGreaterThanOrEqual(3);
  });

  it('кожне правило дає лише машини відповідної ери чи класу машини гравця, з різноманіттям', () => {
    for (const player of pool) {
      for (const rule of OPPONENT_RULES) {
        const ids = pickOpponentCars(rule, player, pool, 7, rnd);
        expect(ids.length).toBe(7);
        for (const id of ids) {
          const c = byId.get(id)!;
          expect(matchesRule(rule, c, player), `${rule}: ${player.name} → ${c.name}`).toBe(true);
          if (rule === 'era' || rule === 'eraClass') expect(c.era).toBe(player.era);
          if (rule === 'class' || rule === 'eraClass') expect(c.klass).toBe(player.klass);
        }
      }
    }
    const p = pool.find((c) => pool.filter((x) => x.era === c.era).length >= 5)!;
    expect(new Set(pickOpponentCars('era', p, pool, 7, rnd)).size).toBeGreaterThan(1);
    expect(new Set(pickOpponentCars('random', p, pool, 7, rnd).map((id) => byId.get(id)!.era)).size).toBeGreaterThan(1);
    expect(pickOpponentCars('same', p, pool, 7, rnd)).toEqual(Array(7).fill(p.id));
  });
});
