import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseNightMap } from '@nfs5/render/roadLights';
import { NFS5_DIR } from '../gameDirs';

const file = `${NFS5_DIR}/GameData/Render/night.psh`;

describe('NFS5: світло фар на дорозі (night.psh)', () => {
  it.skipIf(!existsSync(file))('карта nght 128×128: ряд 0 тьмяний, 30–60 — повна сила, по осі (стовпець 64) — максимум ряду', () => {
    const m = parseNightMap(new Uint8Array(readFileSync(file)));
    expect([m.width, m.height, m.data.length]).toEqual([128, 128, 16384]);
    const row = (r: number) => m.data.subarray(r * 128, r * 128 + 128);
    expect(Math.max(...row(0))).toBe(16);
    expect(Math.max(...row(10))).toBe(187);
    for (const r of [30, 45, 60]) expect(Math.max(...row(r))).toBe(255);
    expect(Math.max(...row(100))).toBe(223);
    for (const r of [10, 50, 100]) expect(row(r)[64]).toBe(Math.max(...row(r)));
  });
});
