/**
 * Фінішна смуга (`FNSH`) лежить на полотні: кожна плитка кожної траси в обидва боки — у межах 3 см від дороги й укриває
 * її без дірок (render/drape.ts; в оригіналі вона висить на 0,11–0,45 м). Без файлів гри — пропускається.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseFsh } from '@nfs5/formats/fsh';
import { parseScn } from '@nfs5/formats/trackData';
import { Ground } from '@nfs5/physics/ground';
import { buildTrack, objectMatrix, sceneObjects } from '@nfs5/render/crpScene';
import { NFS5_DIR } from '../gameDirs';

const TRACK = join(NFS5_DIR, 'GameData/Track');
const POINT = ['alps', 'autobahn', 'canyon', 'castle', 'coastal', 'farmland', 'foothills', 'forest', 'industrial'];

describe.skipIf(!existsSync(TRACK))('NFS5: фінішна смуга на полотні', () => {
  it.each(POINT)('%s: висота й покриття плиток, уперед і назад', (t) => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(TRACK, `${t}.crp`))));
    const fsh = parseFsh(new Uint8Array(readFileSync(join(TRACK, `${t}.fsh`))));
    const ground = new Ground(crp);
    for (const dir of ['f', 'b']) {
      const objects = sceneObjects(parseScn(readFileSync(join(TRACK, `${t}_${dir}start.scn`), 'latin1'))).filter((o) => o.code === 'FNSH');
      const { group } = buildTrack(crp, fsh, objects, { layers: true });
      group.updateMatrixWorld(true);
      const meshes: THREE.Mesh[] = [];
      group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.name.includes('(на полотні)')) meshes.push(o as THREE.Mesh);
      });
      expect(meshes.length, dir).toBeGreaterThan(0);
      for (const m of meshes) {
        (m.material as THREE.Material).side = THREE.DoubleSide;
        m.geometry.computeBoundingSphere();
      }
      // Площа в плані: без подвійного накладання (матеріал напівпрозорий — на двох шарах полотна було б темніше).
      const plan = (P: ArrayLike<number>) => {
        let sum = 0;
        for (let i = 0; i < P.length; i += 9) sum += Math.abs((P[i + 3] - P[i]) * (P[i + 8] - P[i + 2]) - (P[i + 5] - P[i + 2]) * (P[i + 6] - P[i])) / 2;
        return sum;
      };
      const geometries = new Set(meshes.map((m) => m.geometry.index ? m.geometry.toNonIndexed() : m.geometry));
      const area = [...geometries].reduce((sum, g) => sum + plan(g.getAttribute('position').array), 0);
      const want = objects.reduce((sum, o) => {
        const m = objectMatrix(o);
        const [a, b, c] = [[0, 0], [6, 0], [0, 6]].map(([x, z]) => new THREE.Vector3(x, 0, z).applyMatrix4(m));
        return sum + 2 * plan([...a.toArray(), ...b.toArray(), ...c.toArray()]);
      }, 0);
      if (process.env.FNSH_TABLE) process.stderr.write(`${t} ${dir} площа ${(area / want).toFixed(3)}\n`);
      expect(Math.abs(area / want - 1), `${t} ${dir} площа`).toBeLessThan(0.03);
      const ray = new THREE.Raycaster();
      objects.forEach((o, i) => {
        const place = objectMatrix(o);
        const heights: number[] = [];
        let holes = 0;
        for (let a = 0.25; a < 6; a += 0.5)
          for (let b = 0.25; b < 6; b += 0.5) {
            const p = new THREE.Vector3(a, 0, b).applyMatrix4(place);
            ray.set(new THREE.Vector3(p.x, p.y + 1, -p.z), new THREE.Vector3(0, -1, 0));
            const hit = ray.intersectObjects(meshes, false)[0];
            const road = ground.height(p.x, -p.z, p.y + 1, { y: 0, nx: 0, ny: 1, nz: 0, material: 0 } as never);
            if (!hit || !road) holes++;
            else heights.push(hit.point.y - road.y);
          }
        const min = Math.min(...heights), max = Math.max(...heights);
        const avg = heights.reduce((x, y) => x + y, 0) / heights.length;
        const row = `${t} ${dir} ${i}: ${min.toFixed(3)} / ${avg.toFixed(3)} / ${max.toFixed(3)}, дірок ${holes}/144`;
        if (process.env.FNSH_TABLE) process.stderr.write(`${row}\n`);
        expect(Math.max(-min, max), row).toBeLessThan(0.03);
        expect(holes, row).toBeLessThan(15);
      });
    }
  });
});
