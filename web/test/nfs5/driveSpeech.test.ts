import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseViv } from '@nfs5/formats/viv';
import { parseBnk } from '@nfs5/formats/bnk';
import { SPEECH_FILE, parseOneshots } from '@nfs5/audio/commentator';
import { NFS5_DIR } from '../gameDirs';

const FILE = join(NFS5_DIR, 'GameData', SPEECH_FILE);

describe.skipIf(!existsSync(FILE))('NFS5: коментатор (Speech/zzzxeng.viv)', () => {
  const viv = existsSync(FILE) ? parseViv(new Uint8Array(readFileSync(FILE))) : null!;

  it('oneshots.txt: групи подій, усі файли є в архіві', () => {
    const t = parseOneshots(new TextDecoder('latin1').decode(viv.get('oneshots.txt')!));
    expect(t.get('Countdown')).toEqual(['sor-a-3.bnk', 'sor-a-2.bnk', 'sor-a-1.bnk', 'sor-a-go.bnk']);
    expect(t.get('Lap')!.length).toBe(24);
    expect(t.get('LapPosition')!.length).toBe(18);
    expect(t.get('RacePlacing')![0]).toBe('place-youwonrace.bnk');
    expect(t.get('RacePlacing')![9]).toBe('place-youplacelast.bnk');
    for (const [g, list] of t) for (const n of list) if (!n.startsWith('static')) expect(viv.get(n), `${g}: ${n}`).not.toBeNull();
  });

  it('фрази подій декодуються в чутний звук', () => {
    const names = ['sor-a-3', 'sor-a-go', 'lap-2nd', 'lap-final', 'place-youin1st', 'place-youplace2nd', 'place-youwonrace'];
    for (const n of names) {
      const bank = parseBnk(viv.get(`${n}.bnk`)!);
      const s = bank.sounds.find((x) => x)!;
      const pcm = bank.decode(s);
      expect(pcm.length / s.rate, n).toBeGreaterThan(0.2);
      let e = 0;
      for (const x of pcm) e += x * x;
      expect(Math.sqrt(e / pcm.length), n).toBeGreaterThan(0.02);
    }
  });
});
