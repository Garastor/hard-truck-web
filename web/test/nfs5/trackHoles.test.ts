/**
 * Дірки в землі трас (trackHoles.ts). Таблиця з місцями: `HOLES_TABLE=1 npx vitest run test/nfs5/trackHoles.test.ts`
 * (сітка 1 м, ~3 хв); звичайний прогін — сітка 2 м, лише пороги.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { convexXZ } from '@nfs5/physics/ground';
import { NFS5_DIR } from '../gameDirs';
import { measureHoles, total, type Spot } from './trackHoles';

const TRACK = join(NFS5_DIR, 'GameData/Track');
const TABLE = !!process.env.HOLES_TABLE;

/**
 * Найбільше клітинок 2 × 2 м: [земля видна, а фізики немає; фізика є, а не намальовано; немає нічого (кінці гілок,
 * обриви за межею — так у даних); місць камери, звідки видно діру від оклюдерів (так і в оригіналі: ті самі стіни)].
 */
const LIMITS: Record<string, [number, number, number, number]> = {
  alps: [49, 0, 291, 0],
  autobahn: [0, 0, 35, 0],
  canyon: [0, 0, 30, 0],
  castle: [7, 0, 45, 0],
  coastal: [0, 8, 36, 31],
  farmland: [11, 0, 20, 14],
  foothills: [6, 0, 57, 0],
  forest: [5, 0, 56, 0],
  industrial: [4, 0, 53, 1],
  monaco1: [2, 0, 122, 2],
  monaco2: [0, 0, 69, 0],
  monaco3: [0, 0, 0, 0],
  monaco4: [7, 0, 49, 0],
  monaco5: [2, 0, 36, 1],
  skidpad: [0, 0, 0, 0],
};

it('увігнутий чотирикутник не зшивається', () => {
  expect(convexXZ([[0, 0, 0], [4, 0, 0], [4, 0, 4], [0, 0, 4]])).toBe(true);
  expect(convexXZ([[0, 0, 4], [4, 0, 4], [4, 0, 0], [0, 0, 0]])).toBe(true);
  expect(convexXZ([[0, 0, 0], [4, 0, 0], [1, 0, 1], [0, 0, 4]])).toBe(false);
});

describe.skipIf(!existsSync(TRACK))('NFS5: дірки в землі траси', () => {
  it.each(Object.keys(LIMITS))('%s', (t) => {
    const h = TABLE ? measureHoles(TRACK, t) : measureHoles(TRACK, t, 2, 8);
    const kinds = ['noPhysics', 'notDrawn', 'nothing', 'occluded'] as const;
    if (TABLE) {
      const top = (s: Spot[]) => s.slice(0, 4).map((p) => `#${p.slice} (${p.x.toFixed(0)}, ${p.y.toFixed(0)}, ${p.z.toFixed(0)})×${p.count}`).join(' ');
      process.stderr.write(`${t}|${h.cells}|${kinds.map((k) => total(h[k])).join('|')}|${h.cameras}\n`);
      for (const k of kinds) if (h[k].length) process.stderr.write(`  ${k}: ${top(h[k])}\n`);
      return;
    }
    expect(h.cells).toBeGreaterThan(25000);
    kinds.forEach((k, i) => expect(total(h[k]), k).toBeLessThanOrEqual(LIMITS[t][i]));
  }, 120000);
});
