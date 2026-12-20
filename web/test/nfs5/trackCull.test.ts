/**
 * Відсікання граней траси за блоком стану матеріалу (`*MatState`, `FakeSort`: `cull` = 0 — обидва боки). Маркізи
 * Монако (`awn*`, NormMatState з непрозорою текстурою) знизу були прозорі. Трикутники зі зворотною парою в статті
 * лишаються однобічними (інакше лице б'ється глибиною зі своїм зворотом — 53008e7).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { buildTrack } from '@nfs5/render/crpScene';
import { NFS5_DIR } from '../gameDirs';

const TRACK = join(NFS5_DIR, 'GameData/Track');
const has = existsSync(TRACK);
const tracks = has ? readdirSync(TRACK).filter((f) => f.endsWith('.crp')).map((f) => f.slice(0, -4)) : [];

describe.skipIf(!has)('NFS5: бік граней траси за блоком стану', () => {
  it('блок стану є в усіх *MatState, відсікання 0; в інших — 0 або блоку немає (FakeSort без таблиці, Opaque gud1 Monaco3 з нею)', () => {
    expect(tracks.length).toBe(15);
    for (const track of tracks) {
      const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, `${track}.crp`))));
      for (const m of crp.materials) {
        if (/MatState$/.test(m.name)) expect(m.cull, `${track} ${m.name} ${m.texture}`).toBe(0);
        else expect([0, undefined], `${track} ${m.name} ${m.texture}`).toContain(m.cull);
      }
    }
  });

  // Кілька трикутників awn1 (4–12 на трасу) — з матеріалом `Opaque` без блоку: вони однобічні, як у даних.
  it.each(['monaco1', 'monaco2', 'monaco3', 'monaco4', 'monaco5'])('%s: маркізи NormMatState awn* — обидва боки', (track) => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, `${track}.crp`))));
    const fsh = parseFsh(new Uint8Array(readFileSync(join(TRACK, `${track}.fsh`))));
    const sides = new Map<string, THREE.Side>();
    buildTrack(crp, fsh).group.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (mat && /^NormMatState awn\d/.test(mat.name)) sides.set(mat.name, mat.side);
    });
    expect(sides.size, 'маркізи є').toBeGreaterThan(0);
    for (const [name, side] of sides) expect(side, name).toBe(name.endsWith(' (1 бік)') ? THREE.FrontSide : THREE.DoubleSide);
  }, 60000);
});
