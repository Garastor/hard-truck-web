import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseViv } from '@nfs5/formats/viv';
import { parseBnk, parseCrd } from '@nfs5/formats/bnk';
import { NFS5_DIR } from '../gameDirs';

const FILE = join(NFS5_DIR, 'GameData', 'Sounds', 'sd1c.viv');

/** Середній крок між сусідніми відліками відносно середньої амплітуди: шум неправильного декодування ≫ 0,3. */
function roughness(x: Float32Array): number {
  let a = 0;
  let d = 0;
  for (let i = 0; i < x.length; i++) {
    a += Math.abs(x[i]);
    if (i) d += Math.abs(x[i] - x[i - 1]);
  }
  return d / (x.length - 1) / (a / x.length);
}

describe.skipIf(!existsSync(FILE))('NFS5: банк двигуна sd1c — кодеки шарів', () => {
  const viv = existsSync(FILE) ? parseViv(new Uint8Array(readFileSync(FILE))) : null!;
  const bank = existsSync(FILE) ? parseBnk(viv.get('sd1c.bnk')!) : null!;

  it('шари .elt: проби 66–68 — PCM s16 LE (тег 0xA0 = 8), наступний звук — за кінцем даних', () => {
    const layers = parseCrd(viv.get('sd1c.elt')!).map((l) => l.sound);
    expect(layers).toEqual(expect.arrayContaining([66, 67, 68]));
    for (const i of [66, 67, 68]) {
      const s = bank.sounds[i]!;
      expect(s.codec2, `${i}`).toBe(8);
      expect(roughness(bank.decode(s)), `${i}`).toBeLessThan(0.25);
    }
    // Наступний звук — за кінцем даних попереднього, з вирівнюванням до 32 байт.
    const end = bank.sounds[66]!.dataOffset + 2 * bank.sounds[66]!.samples;
    expect(bank.sounds[67]!.dataOffset).toBe(Math.ceil(end / 32) * 32);
  });

  it('кожен шар .ect/.elt декодується у гладкий сигнал', () => {
    for (const f of ['sd1c.ect', 'sd1c.elt']) {
      for (const l of parseCrd(viv.get(f)!)) {
        const s = bank.sounds[l.sound];
        if (!s) continue;
        expect(roughness(bank.decode(s)), `${f} #${l.sound} (кодек ${s.codec2})`).toBeLessThan(0.9);
      }
    }
  });
});
