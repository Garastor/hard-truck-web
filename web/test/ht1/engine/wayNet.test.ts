/**
 * Мережа ліній руху ШІ (way_*): відгалуження-кишені на Кільці не ведуть суперників у глухий кут і не дають
 * зрізати півкола; на кожній трасі з розвилок є куди їхати далі.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseB3d } from '@ht1/engine/formats/b3d';
import { WayNet } from '@ht1/engine/vehicle/autopilot';
import { HT1_DIR } from '../../gameDirs';

const net = (dir: string, file: string) => new WayNet(parseB3d(new Uint8Array(readFileSync(join(HT1_DIR, dir, file)))));

describe.skipIf(!existsSync(HT1_DIR))('мережа way_*', () => {
  it('Кільце: кишені за фінішем — відгалуження, коло йде way_099_0', () => {
    const n = net('CIRCUIT', 'CIRC2.B3D');
    const line = (name: string) => n.lines.find((l) => l.name === name)!;
    const spurs = [...n.spurs].map((l) => l.name).sort();
    expect(spurs).toEqual(['way_099_1', 'way_099_2', 'way_099_3', 'way_099_4', 'way_099_5', 'way_099_6', 'way_099_7', 'way_099_8']);
    expect(n.branches(line('way_098')).map((l) => l.name)).toEqual(['way_099_0']);
    // Кінець кишені way_099_3 лежить біля початку way_005 під кутом ≈ 85° — це не продовження.
    expect(line('way_099_3').next).toEqual([]);
    // Пошук найближчої лінії для водія оминає кишені навіть у точці розвилки.
    expect(n.nearestMain(line('way_099_3').pts[1])!.line.name).not.toMatch(/^way_099_[1-8]$/);
  });

  it.each([
    ['COUNT', 'COUNT2.B3D'],
    ['MOUNT', 'MOUNT2.B3D'],
    ['NIGHT', 'NIGHT2.B3D'],
  ])('%s: у кожної розвилки є основна гілка', (dir, file) => {
    const n = net(dir, file);
    for (const l of n.lines) if (l.next.length) expect(n.branches(l).length).toBeGreaterThan(0);
  });
});
