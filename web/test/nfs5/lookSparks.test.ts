import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { parseParticleIni, type ParticleSystem } from '@nfs5/formats/particles';
import { SparkFx, SparkSim, type SparkCar } from '@nfs5/render/sparkFx';
import { NFS5_DIR } from '../gameDirs';

const INI = join(NFS5_DIR, 'GameData', 'Render', 'carpart.ini');

/** Іскри машин `CSPK` (0x40f740 → 0x43f4c0 → 0x454c30/0x454ec0). */
describe.skipIf(!existsSync(INI))('NFS5 іскри при зіткненнях', () => {
  let sys: ParticleSystem;
  beforeAll(() => {
    sys = parseParticleIni(readFileSync(INI, 'latin1')).find((s) => s.tag === 'CSPK')!;
  });
  const at = (force: number) => ({ x: 11, y: 0.5, z: -3, force });
  const pos = [10, 1, -5], vel = [0, 0, 30];

  it('система CSPK: 40 іскор, одноразова, штрихи, адитивна, без білбордів', () => {
    expect([sys.count, sys.flags, sys.blendMode, sys.lifetime, sys.periodOn, sys.periodOff]).toEqual([40, 6, 1, 28, 1, 2]);
    expect([sys.startSize, sys.endSize]).toEqual([0, 0]);
    expect(sys.colors.slice(0, 3)).toEqual([0x83fff140, 0xc3ff8a20, 0x00d60101]);
  });

  it('сила до 1,5 — нічого; один контакт — 8 іскор, гаснуть за 28 тіків', () => {
    const s = new SparkSim(sys);
    expect(s.hit(at(1.5), pos, vel)).toBe(false);
    expect(s.hit(at(1.6), pos, vel)).toBe(true);
    let peak = 0;
    for (let i = 0; i < 6; i++) (s.tick(), (peak = Math.max(peak, s.alive)));
    expect(peak).toBe(8);
    for (let i = 0; i < 30; i++) s.tick();
    expect(s.alive).toBe(0);
    expect(s.intensity).toBe(0);
  });

  it('тертя (контакт щотіку) — безперервно, не більше 40', () => {
    const s = new SparkSim(sys);
    let peak = 0;
    for (let i = 0; i < 64; i++) {
      s.hit(at(7), pos, vel);
      s.tick();
      peak = Math.max(peak, s.alive);
    }
    expect(peak).toBe(40);
    expect(s.alive).toBeGreaterThan(20);
  });

  it('штрихи: від точки контакту назад проти руху, їдуть разом із машиною; один меш на всі машини', () => {
    const cars: SparkCar[] = [{ pos, vel, spark: at(20) }, { pos: [0, 0, 0], vel, spark: null }];
    const roots = cars.map((c) => {
      const o = new THREE.Object3D();
      o.position.fromArray(c.pos as number[]);
      return o;
    });
    const fx = new SparkFx(sys, cars, roots);
    fx.update();
    expect(fx.object.visible).toBe(false);
    fx.step();
    fx.update();
    expect(fx.alive()).toBe(4);
    expect(fx.object.visible).toBe(true);
    const g = fx.object.geometry, p = g.getAttribute('position');
    expect(g.drawRange.count).toBe(12);
    for (let i = 0; i < 12; i += 3) {
      // Народжені цього тіку — ще в точці контакту ± 0,2 м.
      expect(Math.abs(p.getX(i + 2) - 11)).toBeLessThanOrEqual(0.2001);
      expect(Math.abs(p.getZ(i + 2) + 3)).toBeLessThanOrEqual(0.2001);
      expect(p.getY(i) - p.getY(i + 2)).toBeCloseTo(0.025, 5);
      // v = −0,1·30·(0,1925 ± 0,0625) м/тік; хвіст P − 3v — уперед на 1,17…2,3 м, бічного розкиду немає.
      const tail = p.getZ(i + 1) - p.getZ(i + 2);
      expect(tail).toBeGreaterThan(1.16);
      expect(tail).toBeLessThan(2.31);
      expect(p.getX(i + 1)).toBeCloseTo(p.getX(i + 2), 4);
      expect(Math.abs(p.getY(i + 1) - p.getY(i + 2))).toBeLessThan(0.39);
    }
    // Машина поїхала — іскри разом із нею.
    const z = p.getZ(2);
    roots[0].position.z += 5;
    fx.update();
    expect(p.getZ(2)).toBeCloseTo(z + 5, 4);
  });
});
