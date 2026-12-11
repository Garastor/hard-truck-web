/** Повтори: кодек (race/replay.ts) — запис, стиснення, розпаковка без втрат понад квантування. */
import { describe, expect, it } from 'vitest';
import { packReplay, ReplayRecorder, unpackReplay, type ReplayFrame } from '@nfs5/race/replay';

const frame = (t: number, c: number): ReplayFrame => ({
  x: 100 + t * 0.9 + c, y: 2 + Math.sin(t / 10), z: -50 - t * 0.3, qx: 0, qy: Math.sin(t / 50), qz: 0, qw: Math.cos(t / 50),
  vx: 28.8, vy: 0, vz: -9.6, yaw: t * 0.01, throttle: 1, steer: Math.sin(t / 7) * 0.3, spinF: t * 0.9, spinR: t * 0.91, rpm: 3000 + t, gear: 3, flags: t % 40 < 5 ? 1 : 0,
});

describe('NFS5: повтори', () => {
  it('запис 2 машин × 60 с: розпаковка збігається з точністю квантування, стиснення ≥ 3×', async () => {
    const rec = new ReplayRecorder(2);
    const ticks = 32 * 60;
    for (let t = 0; t < ticks; t++) rec.push([frame(t, 0), frame(t, 1)]);
    const deltas = rec.encode();
    const bytes = await packReplay({ version: 1, params: { track: 'alps', car: '993' }, cars: 2, ticks, finish: 59.5 }, deltas);
    expect(bytes.length * 3).toBeLessThan(deltas.byteLength);
    const d = await unpackReplay(bytes);
    expect(d.header.params.track).toBe('alps');
    expect(d.ticks).toBe(ticks);
    for (const t of [0, 1, 777, ticks - 1]) {
      const f = d.frame(1, t);
      const g = frame(t, 1);
      expect(f.x).toBeCloseTo(g.x, 1);
      expect(f.qy).toBeCloseTo(g.qy, 3);
      expect(f.gear).toBe(3);
      expect(f.flags).toBe(g.flags);
      expect(Math.abs(Math.cos(f.spinF) - Math.cos(g.spinF))).toBeLessThan(0.01);
    }
  });
});
