import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseViv } from '@nfs5/formats/viv';
import { parseBnk } from '@nfs5/formats/bnk';
import { SPEECH_FILE } from '@nfs5/audio/commentator';
import { NFS5_DIR } from '../gameDirs';

const FILE = join(NFS5_DIR, 'GameData', SPEECH_FILE);

describe.skipIf(!existsSync(FILE))('NFS5: коментатор (Speech/zzzxeng.viv)', () => {
  it('фрази подій є й декодуються в чутний звук', () => {
    const viv = parseViv(new Uint8Array(readFileSync(FILE)));
    const names = ['sor-a-3', 'sor-a-2', 'sor-a-1', 'sor-a-go', 'lap-2nd', 'lap-final', 'place-youin1st', 'place-youin8th', 'place-youplace2nd', 'place-youwonrace'];
    for (const n of names) {
      const raw = viv.get(`${n}.bnk`);
      expect(raw, n).not.toBeNull();
      const bank = parseBnk(raw!);
      const s = bank.sounds.find((x) => x)!;
      const pcm = bank.decode(s);
      expect(pcm.length / s.rate, n).toBeGreaterThan(0.2);
      let e = 0;
      for (const x of pcm) e += x * x;
      expect(Math.sqrt(e / pcm.length), n).toBeGreaterThan(0.02);
    }
  });
});
