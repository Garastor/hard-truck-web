import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseViewKey, viewDistanceAt, VIEW_KEY_FILES } from '@nfs5/formats/viewKey';
import { NFS5_DIR } from '../gameDirs';

const dir = `${NFS5_DIR}/GameData`;

describe('NFS5: дальність огляду (Track/*.key)', () => {
  it.skipIf(!existsSync(`${dir}/Track/autobahn_forward.key`))('усі файли: 400 місць, N записів, останній — зріз 100000', () => {
    for (const f of VIEW_KEY_FILES) {
      const d = new Uint8Array(readFileSync(`${dir}/${f}`));
      const k = parseViewKey(d);
      // Файл — завжди 400 місць (3208 Б), заповнено перші N.
      expect(d.byteLength, f).toBe(8 + 400 * 8);
      const n = k.slices.length;
      expect(n > 1 && n <= 400, f).toBe(true);
      expect(k.slices[n - 1], f).toBe(100000);
      for (let i = 1; i < n; i++) expect(k.slices[i] >= k.slices[i - 1], f).toBe(true);
      for (const v of k.distances) expect(v >= 0 && v <= 600, f).toBe(true);
    }
  });

  it('східчаста дальність, множник рівня, не менше 50 м', () => {
    const key = { slices: Int32Array.from([0, 100, 100000]), distances: Float32Array.from([300, 150, 600]) };
    expect(viewDistanceAt(key, 50)).toBe(300);
    expect(viewDistanceAt(key, 100)).toBe(150);
    expect(viewDistanceAt(key, 99999)).toBe(150);
    expect(viewDistanceAt(key, 50, 0)).toBe(150);
    expect(viewDistanceAt(key, 150, 0)).toBe(75);
    expect(viewDistanceAt({ slices: Int32Array.from([0]), distances: Float32Array.from([0]) }, 0)).toBe(50);
    expect(viewDistanceAt(null, 10)).toBe(600);
  });
});
