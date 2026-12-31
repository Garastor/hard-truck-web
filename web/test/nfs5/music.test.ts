/** Музика й мовлення NFS5: EA ASF (`Music/zzzymus.viv`) і банки мовлення (`Speech/zzzxeng.viv`). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseViv } from '@nfs5/formats/viv';
import { asfInfo, decodeAsf } from '@nfs5/formats/asf';
import { parseBnk } from '@nfs5/formats/bnk';
import { NFS5_DIR } from '../gameDirs';

const MUSIC = join(NFS5_DIR, 'GameData/Music/zzzymus.viv');
const SPEECH = join(NFS5_DIR, 'GameData/Speech/zzzxeng.viv');

describe.skipIf(!existsSync(MUSIC))('NFS5: музика й мовлення', () => {
  it('ASF у свої масиви (канали AudioBuffer, fe/music.ts) — те саме, що й у нові', () => {
    const viv = parseViv(new Uint8Array(readFileSync(MUSIC)));
    const d = viv.get(viv.entries.find((e) => e.name.toLowerCase().startsWith('menu'))!.name)!;
    const plain = decodeAsf(d).data;
    let given: Float32Array[] = [];
    const into = decodeAsf(d, (info) => (given = Array.from({ length: info.channels }, () => new Float32Array(info.samples))));
    expect(into.data).toBe(given);
    expect(into.data.length).toBe(plain.length);
    // Побайтово: `toEqual` на мільйонах відліків триває пів хвилини й під навантаженням не вкладається в ліміт.
    const bytes = (f: Float32Array) => Buffer.from(f.buffer, f.byteOffset, f.byteLength);
    expect(plain[0].length).toBeGreaterThan(0);
    into.data.forEach((ch, k) => expect(bytes(ch).equals(bytes(plain[k]))).toBe(true));
  });

  it('ASF: усі 28 треків — стерео 32 кГц, EA-XA R1, довжина як у заголовку, без перевантажень', () => {
    const raw = new Uint8Array(readFileSync(MUSIC));
    const viv = parseViv(raw);
    const kinds = viv.entries.map((e) => e.name.split(/\d/)[0]);
    expect(kinds.filter((k) => k === 'game').length).toBe(14);
    expect(kinds.filter((k) => k === 'menu').length).toBe(5);
    expect(kinds.filter((k) => k === 'win').length).toBe(4);
    expect(kinds.filter((k) => k === 'lose').length).toBe(4);
    expect(kinds.filter((k) => k === 'vic').length).toBe(1);
    let total = 0;
    for (const e of viv.entries) {
      const d = viv.get(e.name)!;
      const info = asfInfo(d);
      expect(info).toMatchObject({ rate: 32000, channels: 2, version: 1, compression: -1 });
      const { data } = decodeAsf(d);
      // Правильно декодований звук гладкий: середній крок між сусідніми відліками — ~0.1…0.5 від RMS (vic01 — 0.5) у кожному
      // каналі (шум чи збитий декодер — ~1.1); канали однакові за рівнем. Кореляція каналів не годиться: у
      // частини електронних треків широке стерео (game07 — ≈0).
      for (const ch of data) {
        let peak = 0;
        let sum = 0;
        let diff = 0;
        for (let i = 1; i < ch.length; i++) {
          peak = Math.max(peak, Math.abs(ch[i]));
          sum += ch[i] * ch[i];
          diff += Math.abs(ch[i] - ch[i - 1]);
        }
        const rms = Math.sqrt(sum / ch.length);
        expect(peak).toBeLessThanOrEqual(1);
        expect(rms).toBeGreaterThan(0.1);
        expect(diff / ch.length / rms).toBeLessThan(0.6);
      }
      total += info.samples;
    }
    // 28 треків ≈ 56 хв при 32 кГц.
    expect(Math.round(total / 32000 / 60)).toBe(56);
  });

  // Оригінал EA (2000) — 156 банків, EA-XA; російська озвучка з інсталятора — 157 (ще `ko-toobad`), PCM s8.
  it('Мовлення: 156 (оригінал) чи 157 (російська озвучка) банків BNKl (моно 11025 Гц) і таблиця фраз oneshots.txt', () => {
    const viv = parseViv(new Uint8Array(readFileSync(SPEECH)));
    const banks = viv.entries.filter((e) => e.name.endsWith('.bnk'));
    expect([156, 157]).toContain(banks.length);
    for (const e of banks) {
      const b = parseBnk(viv.get(e.name)!);
      const s = b.sounds.filter((x) => x !== null);
      expect(s.length).toBeGreaterThan(0);
      for (const x of s) {
        expect(x!.rate).toBe(11025);
        expect(b.decode(x!).length).toBe(x!.samples);
      }
    }
    const txt = new TextDecoder().decode(viv.get('oneshots.txt')!);
    expect(txt).toContain('#Phrase_kCountdown');
    expect((txt.match(/^#Phrase_/gm) ?? []).length).toBeGreaterThan(10);
  });
});
