/**
 * Тінь машини на землі — прямокутник із текстурою `SHAD` (`Render/common.fsh`: чорна, альфа 136 усередині, 34 у
 * рамці, 0 у кутах) рівно під машиною, без урахування сонця (0x437ab0 → 0x43b820; re/notes/nfs5/look.md §6е).
 * Розмір — габарит машини (±півширина, ±півдовжина в її осях). На трасі прямокутник лягає на дорогу: сітка n×n,
 * n = 6 − min(6, round(d²·0,01)) за відстанню d від камери (0 → 1 — один квад, ближче ≈ 23,5 м дрібніше; у повторі
 * 6), висота вузла — дорога під ним (пошук від машини + 1,75 м; відхилення > 1,5 м — площина під машиною). Не
 * малюється для машини камери у виді з кабіни. Змішування — альфа (ГІПОТЕЗА: затемнення ×0,47).
 * У меню — один квад на рівні підлоги (`groundY`), без підгонки; у гаражі вимкнена (там тінь — шар `FESH`).
 */
import * as THREE from 'three';
import type { Fsh } from '../formats/fsh';
import { fshTexture } from './crpScene';

/** Найдрібніша сітка (0x43b5b0). */
export const SHADOW_MAX_CELLS = 6;
/** Звідки шукати дорогу над машиною і яке відхилення від площини під машиною допустиме, м. */
const PROBE_UP = 1.75;
const MAX_DEVIATION = 1.5;
/** Підняти над дорогою (проти мерехтіння; у оригіналі — сортування, не зсув). */
const LIFT = 0.02;

export interface CarShadowInput {
  /** Світова матриця машини (позиція й орієнтація; без зсуву підвіски не обов'язково). */
  matrix: THREE.Matrix4;
  halfWidth: number;
  halfLength: number;
  /** Висота площини під машиною в її осях (низ коліс), м; типово 0. */
  floor?: number;
  /** Відстань машини до камери, м (крок сітки); без неї — 1 квад. */
  cameraDistance?: number;
  /** Висота дороги в точці світу (пошук униз від `fromY`); null — немає. Без функції — площина під машиною. */
  ground?: (x: number, z: number, fromY: number) => number | null;
}

export interface CarShadow {
  object: THREE.Mesh;
  update(input: CarShadowInput): void;
}

/** Зображення тіні з `common.fsh` (`SHAD` — на трасі й у меню, `FESH` — шар підлоги гаража). */
export function shadowTexture(common: Fsh, name: 'SHAD' | 'FESH'): THREE.Texture | null {
  const im = common.images.find((i) => i.name.trim() === name);
  if (!im) return null;
  const t = fshTexture(im);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function cellsForDistance(d: number): number {
  const n = SHADOW_MAX_CELLS - Math.min(SHADOW_MAX_CELLS, Math.round(d * d * 0.01));
  return n === 0 ? 1 : n;
}

export function buildCarShadow(texture: THREE.Texture | null): CarShadow {
  const side = SHADOW_MAX_CELLS + 1;
  const positions = new Float32Array(side * side * 3);
  const uvs = new Float32Array(side * side * 2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage));
  const index = new Uint16Array(SHADOW_MAX_CELLS * SHADOW_MAX_CELLS * 6);
  geometry.setIndex(new THREE.BufferAttribute(index, 1).setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    color: texture ? 0xffffff : 0x000000,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  const object = new THREE.Mesh(geometry, material);
  object.name = 'carShadow';
  // Межа — лише за записаними вузлами (сфера навколо їхнього габариту): тінь поза кадром відсікається.
  geometry.boundingSphere = new THREE.Sphere();
  object.renderOrder = 1;
  object.raycast = () => {};
  const p = new THREE.Vector3();
  const below = new THREE.Vector3();
  const box = new THREE.Box3();
  return {
    object,
    update(s) {
      const n = s.cameraDistance === undefined ? 1 : cellsForDistance(s.cameraDistance);
      const floor = s.floor ?? 0;
      below.set(0, floor, 0).applyMatrix4(s.matrix);
      let k = 0;
      box.makeEmpty();
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          const u = i / n;
          const v = j / n;
          p.set((u * 2 - 1) * s.halfWidth, floor, (v * 2 - 1) * s.halfLength).applyMatrix4(s.matrix);
          if (s.ground) {
            const y = s.ground(p.x, p.z, below.y + PROBE_UP);
            if (y !== null && Math.abs(y - p.y) <= MAX_DEVIATION) p.y = y;
          }
          p.y += LIFT;
          positions.set([p.x, p.y, p.z], k * 3);
          box.expandByPoint(p);
          uvs.set([u, v], k * 2);
          k++;
        }
      }
      let t = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const a = j * (n + 1) + i;
          index.set([a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2], t);
          t += 6;
        }
      }
      geometry.setDrawRange(0, t);
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.uv.needsUpdate = true;
      geometry.index!.needsUpdate = true;
      box.getBoundingSphere(geometry.boundingSphere!);
    },
  };
}
