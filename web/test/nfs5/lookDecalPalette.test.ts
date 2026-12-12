// Наліпка gt3 `det2` — єдина 8-бітна картинка машин з палітрою 0x24 (24 біти). Фарбування оригіналу (0x444130) читає
// палітру як u32 ARGB по 4 байти: фон (індекси ≥ 192) — альфа 0, літери — у смузі фарби (re/notes/nfs5/look.md Q7).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { parseTpg } from '@nfs5/formats/tpg';
import { bandOf } from '@nfs5/render/carPaint';
import { NFS5_DIR } from '../gameDirs';

const CAR = join(NFS5_DIR, 'GameData', 'CarModel');
const has = existsSync(CAR);

describe.skipIf(!has)('наліпка gt3 det2 для фарбування', () => {
  it('фон прозорий, решта — у смугах фарби', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(CAR, 'gt3.crp'))));
    const tpg = parseTpg(new Uint8Array(readFileSync(join(CAR, 'gt3.tpg'))));
    const i = tpg.files.findIndex((f) => /^exterior\.fsh$/i.test(f.name.trim()));
    const im = parseFsh(crp.fsh.get(i)!).images.find((m) => m.name === 'det2')!;
    expect(im.type).toBe(0x7b);
    // Звичайне читання — непрозорий прямокутник (у порту був білий фон навколо «GT3»).
    expect(im.rgba.every((v, k) => k % 4 !== 3 || v === 255)).toBe(true);
    const t = im.tintRgba!;
    let clear = 0;
    let banded = 0;
    for (let k = 3; k < t.length; k += 4) {
      if (t[k] === 0) clear++;
      else if (bandOf(t[k]) !== null) banded++;
    }
    const n = t.length / 4;
    expect(clear / n).toBeGreaterThan(0.5);
    expect(banded).toBeGreaterThan(0);
  });
});
