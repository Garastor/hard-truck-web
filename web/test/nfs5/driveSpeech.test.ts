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

  // Дві версії файлу: російська озвучка (інсталятор, 2012) — PCM s8 (0xA0 = 9); оригінал EA (2000) — без тегу 0xA0,
  // тобто EA-XA (15 байт на 28 відліків), дані до кінця банку.
  const ru = !!viv && viv.get('ko-toobad.bnk') !== null;
  it.skipIf(ru)('кодек фраз оригіналу: відлік — EA-XA 11025 Гц, дані до кінця банку', () => {
    for (const n of ['sor-a-3', 'sor-a-2', 'sor-a-1', 'sor-a-go']) {
      const raw = viv.get(`${n}.bnk`)!;
      const bank = parseBnk(raw);
      const s = bank.sounds.find((x) => x)!;
      expect([s.codec2, s.rate], n).toEqual([-1, 11025]);
      expect(raw.length - (s.dataOffset + Math.ceil(s.samples / 28) * 15), n).toBeLessThanOrEqual(1);
      expect(bank.decode(s).length, n).toBe(s.samples);
    }
  });

  it.skipIf(!ru)('кодек фраз: відлік — PCM s8 11025 Гц, дані відразу за заголовком (зсув 0x88 подвоєний)', () => {
    for (const n of ['sor-a-3', 'sor-a-2', 'sor-a-1', 'sor-a-go']) {
      const raw = viv.get(`${n}.bnk`)!;
      const bank = parseBnk(raw);
      const s = bank.sounds.find((x) => x)!;
      const header = new DataView(raw.buffer, raw.byteOffset).getUint32(8, true);
      expect([s.codec2, s.rate, s.tags.get(0x88), s.dataOffset, header + s.samples], n).toEqual([9, 11025, 2 * header, header, raw.length]);
      // s8: відліки — рівно байти даних зі знаком.
      const pcm = bank.decode(s);
      expect(pcm[100] * 128, n).toBe((raw[header + 100] << 24) >> 24);
    }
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
