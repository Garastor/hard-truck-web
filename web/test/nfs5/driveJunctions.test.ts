/** Розвилки маршруту суперників: `.jnc` і вузли з кінців сегментів (`race/junctions.ts`). Без гри — пропускаються. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseSlices, parseStart } from '@nfs5/formats/trackData';
import { parseJnc, JNC_RECORD } from '@nfs5/formats/jnc';
import { branchRoute, buildJunctions, chooseBranch, type BranchChoice, type JunctionEnd } from '@nfs5/race/junctions';
import { buildRoute } from '@nfs5/race/route';
import { NFS5_TRACKS } from '@nfs5/files';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));

const e = (weight: number): JunctionEnd => ({ seg: 0, flag: 0, slice: 0, weight });

describe('NFS5: вибір гілки (0x40b650)', () => {
  it('дві гілки: важча з імовірністю 0,55 / 0,7, складність 2 — рулетка', () => {
    const c = [e(0.15), e(0.85)];
    expect(chooseBranch(c, 0, 0.5).weight).toBe(0.85);
    expect(chooseBranch(c, 0, 0.6).weight).toBe(0.15);
    expect(chooseBranch(c, 1, 0.6).weight).toBe(0.85);
    expect(chooseBranch(c, 2, 0.1).weight).toBe(0.15);
    expect(chooseBranch(c, 2, 0.2).weight).toBe(0.85);
  });
  it('три гілки: пороги (0,4; 0,7) / (0,5; 0,8)', () => {
    const c = [e(0.1), e(0.3), e(0.6)];
    expect(chooseBranch(c, 0, 0.3).weight).toBe(0.6);
    expect(chooseBranch(c, 0, 0.5).weight).toBe(0.3);
    expect(chooseBranch(c, 0, 0.75).weight).toBe(0.1);
    expect(chooseBranch(c, 1, 0.75).weight).toBe(0.3);
  });
});

describe.skipIf(!has)('NFS5: розвилки трас', () => {
  it('.jnc: записи по 36 Б; вузлів з кінців сегментів стільки ж, скільки записів; ваги — лише на гілках вузла', () => {
    const out: string[] = [];
    for (const t of NFS5_TRACKS) {
      const raw = read(`Track/${t}.jnc`);
      const jnc = parseJnc(raw);
      expect(jnc.length * JNC_RECORD).toBe(raw.length);
      jnc.forEach((n, i) => expect(n.id, t).toBe(i));
      const { slices, branches } = parseSlices(parseCrp(read(`Track/${t}.crp`)));
      const J = buildJunctions(slices, branches, jnc);
      expect(J.nodes.length, t).toBe(jnc.length);
      J.nodes.forEach((list, i) => {
        expect(jnc[i].weights.slice(list.length).every((w) => w === 0), `${t} ${i}`).toBe(true);
        // Ваги кожного напрямку в сумі — 1 (або 0 — закрита дорога).
        for (const f of [0, 1]) {
          const s = list.filter((x) => x.flag === f).reduce((a, x) => a + x.weight, 0);
          expect(Math.abs(s - 1) < 0.01 || s === 0 || !list.some((x) => x.flag === f), `${t} ${i} ${f}: ${s}`).toBe(true);
        }
      });
      out.push(`${t}: ${J.nodes.filter((l) => l.length > 2).length}`);
    }
    expect(out.length).toBe(NFS5_TRACKS.length);
  });

  it('маршрут з гілками: на трасах з розвилками суперники часом їдуть іншою гілкою й повертаються на маршрут', () => {
    let other = 0;
    for (const t of ['alps', 'autobahn', 'canyon', 'monaco3']) {
      const { slices, branches } = parseSlices(parseCrp(read(`Track/${t}.crp`)));
      const J = buildJunctions(slices, branches, parseJnc(read(`Track/${t}.jnc`)));
      const st = /^monaco/.test(t) ? null : parseStart(new TextDecoder('latin1').decode(read(`Track/${t}_fstart.scn`)));
      const route = st
        ? buildRoute(slices, branches, st.start!.pos, st.start!.forward, st.finish!.pos)
        : buildRoute(slices, branches, slices[0].pos, slices[0].forward, null);
      let seed = 1;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let n = 0; n < 20; n++) {
        const ch: BranchChoice[] = [];
        const r = branchRoute(route.slices, J, 2, rnd, ch);
        other += ch.filter((c) => c.other).length;
        if (n === 0) console.log(t, route.slices.length, '→', r.length, ch.map((c) => `${c.node}${c.other ? '*' : ''}`).join(' '));
        // Сусідні зрізи маршруту з гілками — поруч (немає стрибків).
        for (let k = 1; k < r.length; k++) {
          const a = slices[r[k - 1]].pos, b = slices[r[k]].pos;
          expect(Math.hypot(a.x - b.x, a.z - b.z), `${t} ${k}`).toBeLessThan(25);
        }
        expect(r[r.length - 1]).toBe(route.slices[route.slices.length - 1]);
      }
    }
    expect(other).toBeGreaterThan(0);
  });
});
