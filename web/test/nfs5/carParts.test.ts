/** Вигляд від деталей тюнінгу (`nfs5.prt` +0x8C → стиль машини; render/carParts.ts). Без гри — пропускаються. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp, type Crp } from '@nfs5/formats/crp';
import { parsePrt, type PartRecord } from '@nfs5/formats/prt';
import { parseTpg, type Tpg, type TpgStyle } from '@nfs5/formats/tpg';
import { partLooks, partsStyle } from '@nfs5/render/carParts';
import { inStyle } from '@nfs5/render/crpScene';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'GameData'));
const read = (p: string) => new Uint8Array(readFileSync(join(NFS5_DIR, p)));

describe.skipIf(!has)('NFS5: вигляд від деталей', () => {
  const parts: PartRecord[] = has ? parsePrt(read('FEData/Data/nfs5.prt')) : [];
  const byId = new Map(parts.map((p) => [p.id, p]));
  const model = (m: string): { crp: Crp; tpg: Tpg } => ({
    crp: parseCrp(read(`GameData/CarModel/${m}.crp`)),
    tpg: parseTpg(read(`GameData/CarModel/${m}.tpg`)),
  });
  /** Видимі статті кузова (з `Base`) у стилі. */
  const visible = (crp: Crp, style: TpgStyle | null) =>
    new Set(crp.articles.filter((a) => a.base && inStyle(a, style)).map((a) => a.name.trim()));

  it('nfs5.prt +0x8C: зміни вигляду — лише в аеродинаміці, дисках і даху', () => {
    const visual = parts.filter((p) => p.looks.length);
    expect(visual.length).toBe(42);
    for (const p of visual) expect(`${p.type}|${p.name}`).toMatch(/^(6\|Front Dam \/ Rear Dam|6\|Spoiler|10\|Rims|10\|Roof)$/);
    // Диски — слот текстури 13; «качиний хвіст» 911 — кришка багажника (геометрія 16), обвіс 944 — чотири геометрії.
    expect(byId.get(711)!.looks).toEqual([{ kind: 'texture', slot: 13, type: 2 }]);
    expect(byId.get(117)!.looks).toEqual([{ kind: 'geometry', slot: 16, type: 1 }]);
    expect(byId.get(722)!.looks).toEqual([
      { kind: 'geometry', slot: 3, type: 2 }, { kind: 'geometry', slot: 4, type: 2 },
      { kind: 'geometry', slot: 5, type: 3 }, { kind: 'geometry', slot: 11, type: 1 },
    ]);
    expect(byId.get(109)!.looks).toEqual([
      { kind: 'geometry', slot: 5, type: 0 }, { kind: 'texture', slot: 31, type: 0 }, { kind: 'texture', slot: 5, type: 0 },
    ]);
  });

  it('911: «качиний хвіст» (117) — кришка TrunkOut1 замість TrunkOut, решта кузова та сама', () => {
    const { crp, tpg } = model('901');
    const plain = visible(crp, partsStyle(crp, tpg, 0, []).style);
    const tuned = visible(crp, partsStyle(crp, tpg, 0, partLooks([117], byId)).style);
    expect(plain.has('TrunkOut')).toBe(true);
    expect(tuned.has('TrunkOut')).toBe(false);
    expect(tuned.has('TrunkOut1')).toBe(true);
    expect([...plain].filter((n) => !tuned.has(n))).toEqual(['TrunkOut']);
  });

  it('944: обвіс (722) — пороги, бампери й днище інших варіантів', () => {
    const { crp, tpg } = model('944');
    const tuned = visible(crp, partsStyle(crp, tpg, 0, partLooks([722], byId)).style);
    for (const n of ['SkirtS2', 'SkirtR2', 'SkirtF3', 'Bottom1']) expect(tuned.has(n), n).toBe(true);
    for (const n of ['SkirtS', 'SkirtR', 'SkirtF', 'Bottom']) expect(tuned.has(n), n).toBe(false);
  });

  it('993: антикрило на кришці (512) — TrunkOut2, штатне SpoilerW (геометрія 6 → тип 0) сховано', () => {
    const { crp, tpg } = model('993');
    const turbo = tpg.styles.findIndex((s) => s.types.get(6) === 1);
    expect(turbo).toBeGreaterThanOrEqual(0);
    expect(visible(crp, partsStyle(crp, tpg, turbo, []).style).has('SpoilerW')).toBe(true);
    const tuned = visible(crp, partsStyle(crp, tpg, turbo, partLooks([512], byId)).style);
    expect(tuned.has('SpoilerW')).toBe(false);
    expect(tuned.has('TrunkOut2')).toBe(true);
  });

  it('диски — варіант слота 13; пізніша деталь перекриває попередню; варіанта немає — без змін', () => {
    const { crp, tpg } = model('993');
    expect(partsStyle(crp, tpg, 0, partLooks([716], byId)).options.get(13)).toBe(4);
    expect(partsStyle(crp, tpg, 0, partLooks([716, 715], byId)).options.get(13)).toBe(1);
    const s356 = model('356a');
    const base = partsStyle(s356.crp, s356.tpg, 0, []);
    // Деталь моделі `356A` типу 1 (85): у 356 A немає SkirtF1/SkirtR1 — бампери лишаються заводськими.
    expect(partsStyle(s356.crp, s356.tpg, 0, partLooks([85], byId)).style).toBe(base.style);
  });
});
