import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPEECH_FILE } from '@nfs5/audio/commentator';
import { eraSpeech } from '@nfs5/audio/eraSpeech';
import { eraBackdrop, prizeCar } from '@nfs5/render/endOfEra';
import { NFS5_DIR } from '../gameDirs';

const SPEECH = join(NFS5_DIR, 'GameData', SPEECH_FILE);
const DATA = join(NFS5_DIR, 'FEData', 'Data');

describe('NFS5: кінець ери — фони', () => {
  it('розмита стара → різка стара → новий кадр → різка нова', () => {
    const at = (f: number) => eraBackdrop(0, 1, f, 20, 50).map((l) => `${l.art}:${l.alpha.toFixed(2)}`).join(' ');
    expect(at(1)).toBe('C1:1.00 C2:0.00');
    expect(at(4)).toBe('C1:1.00 C2:0.50');
    expect(at(17)).toBe('C1:1.00 C2:1.00');
    expect(at(20)).toBe('G1:1.00 C2:0.50');
    expect(at(22)).toBe('G1:1.00 G2:0.00');
    expect(at(27)).toBe('G1:1.00 G2:0.50');
    expect(at(50)).toBe('G2:1.00');
    // Фінал гри (N = 0): одразу M1 → M2 за 0,4 флікбука.
    expect(eraBackdrop(2, 2, 10, 0, 50).map((l) => `${l.art}:${l.alpha.toFixed(2)}`).join(' ')).toBe('M1:1.00 M2:0.50');
  });
});

describe.skipIf(!existsSync(join(DATA, 'nfs5.trn')))('NFS5: призова машина ери', () => {
  it('призові гонки nfs5.trn (@0xE4 = 2) і перша палітра nfs5.car', () => {
    const trn = new Uint8Array(readFileSync(join(DATA, 'nfs5.trn')));
    const car = new Uint8Array(readFileSync(join(DATA, 'nfs5.car')));
    const got = [0, 1, 2].map((e) => prizeCar(trn, car, e)!);
    expect(got.map((p) => `${p.id} ${p.crp}`)).toEqual(['168 550', '169 935', '170 GT1']);
    expect(got[0].paint.colors).toEqual([
      { r: 196, g: 199, b: 206 }, { r: 173, g: 0, b: 0 }, { r: 253, g: 253, b: 253 }, { r: 152, g: 65, b: 65 },
    ]);
    expect(got[2].paint.colors![0]).toEqual({ r: 0, g: 67, b: 150 });
    expect(got.every((p) => p.paint.package === 0 && p.paint.raceNumber === null)).toBe(true);
  });
});

describe.skipIf(!existsSync(SPEECH))('NFS5: кінець ери — мовлення Era-*', () => {
  it('три фрази ер декодуються (група EraComplete), четвертої немає', () => {
    const sp = eraSpeech(new Uint8Array(readFileSync(SPEECH)));
    for (const era of [0, 1, 2]) {
      const p = sp.pcm(era)!;
      expect(p, `ера ${era}`).not.toBeNull();
      expect(p.samples.length / p.rate).toBeGreaterThan(1);
      expect(Math.max(...p.samples.subarray(0, 20000).map(Math.abs))).toBeGreaterThan(0.05);
    }
    expect(sp.pcm(3)).toBeNull();
  });
});
