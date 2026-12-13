/**
 * Кінці коротких звуків без сходинки (iPhone: «дзеленчання» в кінці звуку): audio/declick.ts зводить хвіст до нуля
 * за 6 мс і починає з нуля за 1 мс; середина звуку не змінюється.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseBnk } from '@nfs5/formats/bnk';
import { declick, HEAD_MS, TAIL_MS } from '@nfs5/audio/declick';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');

describe('NFS5: кінці звуків без клацання', () => {
  it('хвіст → 0 за TAIL_MS, початок з 0 за HEAD_MS, середина без змін', () => {
    const rate = 22050;
    const pcm = new Float32Array(rate).fill(0.8);
    declick(pcm, rate);
    const tail = Math.round((rate * TAIL_MS) / 1000), head = Math.round((rate * HEAD_MS) / 1000);
    expect(pcm[pcm.length - 1]).toBe(0);
    expect(pcm[0]).toBe(0);
    for (let i = 1; i < tail; i++) expect(Math.abs(pcm[pcm.length - 1 - i] - pcm[pcm.length - i])).toBeLessThan(0.8 / tail + 1e-6);
    expect(pcm[head]).toBeCloseTo(0.8);
    expect(pcm[pcm.length - 1 - tail]).toBeCloseTo(0.8);
  });

  it('дуже короткий звук не ламається', () => {
    const pcm = new Float32Array(3).fill(1);
    declick(pcm, 11025);
    expect(pcm[2]).toBe(0);
    expect([...pcm].every(Number.isFinite)).toBe(true);
  });

  it.skipIf(!existsSync(join(GAME, 'Sounds/SND_coll.bnk')))('удари SND_coll: після згладжування останній відлік — 0', () => {
    const bank = parseBnk(new Uint8Array(readFileSync(join(GAME, 'Sounds/SND_coll.bnk'))));
    let n = 0, abrupt = 0;
    for (const s of bank.sounds) {
      if (!s || s.channels !== 1) continue;
      const pcm = bank.decode(s);
      if (Math.abs(pcm[pcm.length - 1]) > 0.01) abrupt++;
      declick(pcm, s.rate);
      expect(Math.abs(pcm[pcm.length - 1])).toBe(0);
      n++;
    }
    expect(n).toBeGreaterThan(0);
    console.log(`SND_coll: ${n} звуків, кінець не на нулі — ${abrupt}`);
  });
});
