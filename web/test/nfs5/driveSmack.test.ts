/**
 * Збивані предмети (physics/smack.ts, formats/animdefs.ts): які статті трас — «смекабли», і що робить удар машини
 * об знак на справжній трасі (Alps): знак прокидається, відлітає, падає й засинає; машина майже не втрачає швидкості й
 * не пошкоджується (сила 9 < 10).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { articleMeshes, articleTransform, parseCrp } from '@nfs5/formats/crp';
import { parseAnimDefs } from '@nfs5/formats/animdefs';
import { articleTypeCode, isTemplate } from '@nfs5/render/crpScene';
import { Ground } from '@nfs5/physics/ground';
import { SmackWorld, smackBody, wakeDist, type SmackHitter } from '@nfs5/physics/smack';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
const text = (p: string) => readFileSync(join(GAME, p), 'latin1');

describe.skipIf(!has)('NFS5: збивані предмети', () => {
  const defs = has ? parseAnimDefs(text('Track/animdefs.txt')) : new Map();

  it('animdefs: kSmackable — знаки, конуси, столи; дерева й стовпи — ні', () => {
    expect(defs.get('SIGN')).toMatchObject({ collide: 'smackable', mass: 80, audio: 1 });
    expect(defs.get('CONE')).toMatchObject({ collide: 'smackable', mass: 20, audio: 4 });
    expect(defs.get('TABL')?.collide).toBe('smackable');
    expect(defs.get('PILR')?.collide).toBe('cylinder');
    expect(defs.get('SBOX')?.collide).toBe('box');
    expect(defs.get('XTRE')?.collide).toBe('cylinder');
    expect([...defs.values()].filter((d) => d.collide === 'smackable').length).toBeGreaterThan(25);
  });

  it('Alps: 111 предметів, знак від удару падає й засинає, машина не пошкоджена', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(GAME, 'Track/alps.crp'))));
    const arts = crp.articles.filter((a) => {
      const def = defs.get(articleTypeCode(crp, a) ?? '');
      const tr = articleTransform(crp, a, 0);
      return def?.collide === 'smackable' && tr && !isTemplate(crp, a, new THREE.Matrix4().fromArray(tr));
    });
    expect(arts.length).toBe(111);
    const set = new Set(arts);
    const ground = new Ground({ ...crp, articles: crp.articles.filter((a) => !set.has(a)) });
    const world = new SmackWorld(ground);
    for (const a of arts) {
      const b = smackBody(articleMeshes(crp, a, 0), articleTransform(crp, a, 0)!)!;
      // Орієнтація — справжнє обертання.
      expect(Math.abs(b.quat.length() - 1)).toBeLessThan(1e-4);
      const def = defs.get(articleTypeCode(crp, a)!)!;
      world.add(def.tag, def.audio, def.mass, b.center, b.quat, b.half);
    }
    // Знак, що стоїть на землі: машина 1400 кг на 25 м/с — прямо на нього.
    const k = world.items.findIndex((it) => it.tag === 'SIGN' && it.half.y > 0.5);
    const it = world.items[k];
    const y0 = it.pos.y;
    const car: SmackHitter = {
      pos: [it.pos.x, it.pos.y - it.half.y + 0.35, it.pos.z - 12],
      vel: [0, 0, 25], yaw: 0, half: [0.88, 0.6, 2.2], bottom: 0.17, mass: 1400, dynamic: true,
    };
    let hits = 0;
    let force = 0;
    for (let s = 0; s < 32 * 6; s++) {
      for (let q = 0; q < 3; q++) car.pos[q] += car.vel[q] / 32;
      for (const h of world.step(1 / 32, [car])) {
        if (h.item === k) (hits++, (force = Math.max(force, h.force)));
      }
    }
    expect(hits).toBeGreaterThan(0);
    expect(force).toBe(9);
    // Машина втратила кілька відсотків (знак 80 кг проти 1400 кг, кілька дотиків, поки він падає).
    expect(car.vel[2]).toBeGreaterThan(21);
    expect(car.vel[2]).toBeLessThan(25);
    // Знак зачеплений, зрушив, лежить (вісь «вгору» нахилилась) і заснув.
    expect(it.hooked).toBe(true);
    expect(it.pos.distanceTo(it.pos0)).toBeGreaterThan(2);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(it.quat.clone().multiply(it.quat0.clone().invert()));
    expect(up.y).toBeLessThan(0.7);
    expect(it.pos.y).toBeLessThan(y0 + 0.5);
    // Інші предмети не зрушили.
    expect(world.items.filter((o) => o.hooked).length).toBe(1);
  });

  it('міра близькості оригіналу', () => {
    expect(wakeDist(8, 4)).toBe(9);
    expect(wakeDist(-3, 10)).toBe(10.75);
  });
});
