import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCrp } from '@nfs5/formats/crp';
import { parseTpg } from '@nfs5/formats/tpg';
import * as THREE from 'three';
import { buildCar } from '@nfs5/render/crpScene';

const DIR = 'D:/Games/Need For Speed - Porsche Unleashed/GameData/CarModel/';
const has = existsSync(DIR + '901.crp');

describe('NFS5: колеса машини за стилем', () => {
  it.skipIf(!has)('стилі з варіантами коліс (WheelFront1…): 4 вузли WheelFront/WheelRear окремо від кузова', () => {
    for (const [car, styles] of [['901', [0, 1, 6]], ['964', [0, 6]], ['gt2', [0]], ['996', [0, 1, 2, 3, 4]], ['gt3', [0]]] as const) {
      const crp = parseCrp(new Uint8Array(readFileSync(`${DIR}${car}.crp`)));
      const tpg = parseTpg(new Uint8Array(readFileSync(`${DIR}${car}.tpg`)));
      for (const s of styles) {
        const sc = buildCar(crp, tpg, tpg.styles[s], new Map(), { race: true, driver: null });
        const wheels = sc.group.children.filter((n) => /^Wheel(Front|Rear)$/.test(n.name));
        expect(wheels.length, `${car} стиль ${s}`).toBe(4);
        expect(wheels.every((w) => w.children.length > 0), `${car} стиль ${s}: сітки`).toBe(true);
      }
    }
  });

  // Квад на внутрішньому боці колеса (круг задньої боковини шини, двозначна альфа) з вирізанням 0,03 малювався
  // зубчастим «шести-восьмикутником». Оригінал малює сітки машини з ALPHAREF 10 і змішуванням SRCALPHA/INVSRCALPHA.
  it.skipIf(!has)('колеса — змішування з порогом альфи 10, запис глибини; кузов без змішування', () => {
    for (const car of ['993', '996', 'gt1', '356_1']) {
      const crp = parseCrp(new Uint8Array(readFileSync(`${DIR}${car}.crp`)));
      const tpg = parseTpg(new Uint8Array(readFileSync(`${DIR}${car}.tpg`)));
      const sc = buildCar(crp, tpg, tpg.styles[0], new Map(), { race: true, driver: null });
      const wheel: THREE.Material[] = [];
      const body: THREE.Material[] = [];
      sc.group.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
        const name = o.parent?.name.trim() ?? '';
        if (/^Wheel(Front|Rear)$/.test(name) || o.material.userData.wheel) wheel.push(o.material);
        else if (name === '#merged' && !o.material.userData.shade && o.material.userData.def?.name === 'CarExt') body.push(o.material);
      });
      expect(wheel.length, car).toBeGreaterThan(0);
      for (const m of wheel) {
        expect(m.userData.wheel, `${car} ${m.name}`).toBe(true);
        expect(m.transparent && m.depthWrite, `${car} ${m.name}`).toBe(true);
        expect(m.alphaTest, `${car} ${m.name}`).toBeCloseTo(10 / 255, 5);
      }
      expect(body.length, car).toBeGreaterThan(0);
      expect(body.some((m) => m.transparent || m.userData.wheel), car).toBe(false);
    }
  });
});
