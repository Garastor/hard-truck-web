/**
 * Сліди шин на дорозі — як в оригіналі (re/notes/nfs5/look.md §6у): кожне колесо тягне стрічку з пар вершин
 * (ліва/права), текстура `SKDP` з `Render/common.fsh` (32×32, біла; альфа лише поперек — краї ≈ 8, середина ≈ 130,
 * «протектор»). Колір і альфа вершин — за поверхнею й ковзанням. Згасання за часом немає: смуги лежать у кільці, нова
 * переписує найстарішу.
 *
 * Оригінал (Porsche.exe):
 * - щотіку фізики (64 Гц) для коліс FL, FR, RL, RR (0x4a2880 → 0x478f30): інтенсивність k — передні (s − 0,1)/0,9 при
 *   ковзанні s > 0,1, задні (s − 0,5)·2 при s > 0,5; вода (6) і сніг (9) — k = 0,7 завжди; k ≤ 0 — смуга закривається;
 * - пара вершин — щотіку: «голова» їде за колесом, нова пара фіксується раз на 8 тіків (0x479190, маска 7); у смузі
 *   до 192 вершин (0x478930); перша пара після паузи — альфа 0 (слід плавно з'являється); нова смуга (буфер повний,
 *   інша поверхня) починається з останньої пари старої — без розриву;
 * - вершини — p ± w·(−d.z, d.x), d — горизонтальний напрям (car+0x348, ГІПОТЕЗА: напрям руху), w = ширина шини·0,00075
 *   (повна ширина смуги — 1,5 × ширина шини);
 * - колір — таблиця 0x5d00a8 за поверхнею (`SKID_COLORS`), альфа = альфа_таблиці·k;
 * - малювання: змішування SRCALPHA/INVSRCALPHA, без запису глибини, зсув глибини −1…−10 (0x478aa0); смуга видна, якщо
 *   обидва її кінці ближчі за 100 м до камери по горизонталі; лише на деталізації 2–3 (0x44ed10).
 *
 * Відступи: оригінал тримає по 20 смуг у кожній комірці траси (0x479900); тут — одне кільце `MAX_STRIPS` на всю трасу.
 */
import * as THREE from 'three';
import type { Fsh } from '../formats/fsh';
import { fshTexture } from './crpScene';

/** Тік слідів, с (тік фізики оригіналу, 64 Гц). */
export const SKID_TICK = 1 / 64;
/** Нова пара вершин фіксується, коли `тік & SKID_COMMIT_MASK == 0` (раз на 8 тіків). */
export const SKID_COMMIT_MASK = 7;
/** Вершин у смузі (0x628b60: 192; 12 — для трас з параметром [+0x10] ≥ 1200, зміст не з'ясовано). */
export const SKID_STRIP_VERTS = 192;
/** Скільки смуг лежить на трасі одночасно (відступ: в оригіналі — 20 на комірку). */
export const MAX_STRIPS = 96;
/** Дальність, на якій смуги видно, м (0x5b2764 = 100²). */
export const SKID_DRAW_DISTANCE = 100;

/**
 * Колір сліду за кодом поверхні (таблиця 0x5d00a8, індекс `поверхня & 15`): [r, g, b, a] 0…255; null — сліду не видно.
 * Асфальт, бруд тощо — чорний; 3 — коричневий; 5 — темно-коричневий; вода — сірий напівпрозорий; сніг — світло-сірий.
 */
export function skidColor(surface: number): [number, number, number, number] | null {
  switch (surface & 15) {
    case 3:
      return [0x78, 0x5c, 0x27, 255];
    case 5:
      return [0x4e, 0x33, 0x0d, 255];
    case 6:
      return [0x59, 0x59, 0x59, 0xb6];
    case 8:
    case 9:
      return [0xb3, 0xb3, 0xb3, 0x96];
    case 12:
    case 13:
    case 14:
    case 15:
      return null;
    default:
      return [0, 0, 0, 255];
  }
}

/** Інтенсивність сліду 0…1 (0 — сліду немає) за ковзанням колеса (0x4a2880). */
export function skidIntensity(slip: number, front: boolean, surface: number): number {
  if (surface === 6 || surface === 9) return 0.7;
  if (front) return slip > 0.1 ? Math.min(1, (slip - 0.1) / 0.9) : 0;
  return slip > 0.5 ? Math.min(1, (slip - 0.5) * 2) : 0;
}

/** Колесо для слідів: точка на дорозі (світ порту), ковзання, код поверхні, передне чи ні. */
export interface SkidWheel {
  pos: THREE.Vector3;
  slip: number;
  surface: number;
  front: boolean;
}

/** Сліди однієї машини. */
export interface CarSkids {
  /**
   * Кадр фізики: `dir` — горизонтальний напрям руху машини (світ порту; нульовий — напрям не змінюється), `dt` — с.
   * Колеса — у порядку FL, FR, RL, RR.
   */
  update(wheels: SkidWheel[], dir: THREE.Vector3, dt: number): void;
  /** Обірвати всі смуги машини (телепорт, рестарт). */
  reset(): void;
}

export interface SkidMarks {
  object: THREE.Group;
  /** Сліди машини; `tyreWidthMm` — ширина шини, мм (`sim.tireWidth`). */
  car(tyreWidthMm: number): CarSkids;
  /** Перед кадром: сховати смуги, далекі від камери. */
  cull(camera: THREE.Camera): void;
  /** Стерти всі сліди. */
  clear(): void;
  dispose(): void;
}

/** Індекси стрічки трикутників для смуги: пара i — вершини 2i (ліва), 2i + 1 (права). */
function stripIndex(): THREE.BufferAttribute {
  const pairs = SKID_STRIP_VERTS / 2;
  const idx = new Uint16Array((pairs - 1) * 6);
  for (let i = 0; i < pairs - 1; i++) {
    const a = 2 * i;
    idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6);
  }
  return new THREE.BufferAttribute(idx, 1);
}

class Strip {
  readonly pos = new Float32Array(SKID_STRIP_VERTS * 3);
  readonly col = new Float32Array(SKID_STRIP_VERTS * 4);
  readonly uv = new Float32Array(SKID_STRIP_VERTS * 2);
  readonly geometry = new THREE.BufferGeometry();
  readonly mesh: THREE.Mesh;
  count = 0;
  /** Хто зараз пише в смугу (щоб колесо помітило, що її переписали). */
  owner: object | null = null;

  constructor(material: THREE.Material, index: THREE.BufferAttribute) {
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setIndex(index);
    this.geometry.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'skid';
  }

  reset(owner: object | null): void {
    this.count = 0;
    this.owner = owner;
    this.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  /** Записати пару в позицію `at` (у вершинах, парне). */
  put(at: number, l: THREE.Vector3, r: THREE.Vector3, rgba: readonly number[]): void {
    this.pos.set([l.x, l.y, l.z, r.x, r.y, r.z], at * 3);
    this.col.set([...rgba, ...rgba], at * 4);
    const v = (at / 2) & 1;
    this.uv.set([0, v, 1, v], at * 2);
  }

  commit(): void {
    this.geometry.setDrawRange(0, Math.max(0, (this.count / 2 - 1) * 6));
    for (const name of ['position', 'color', 'uv']) (this.geometry.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
  }
}

export function buildSkidMarks(common: Fsh): SkidMarks | null {
  const im = common.images.find((i) => i.name.trim() === 'SKDP');
  if (!im) return null;
  const map = fshTexture(im);
  map.wrapS = THREE.ClampToEdgeWrapping;
  const material = new THREE.MeshBasicMaterial({
    map,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });
  const index = stripIndex();
  const object = new THREE.Group();
  object.name = 'skid-marks';
  const strips: Strip[] = [];
  let cursor = 0;
  const take = (owner: object): Strip => {
    let s = strips[cursor];
    if (!s) {
      s = new Strip(material, index);
      strips[cursor] = s;
      object.add(s.mesh);
    }
    cursor = (cursor + 1) % MAX_STRIPS;
    s.reset(owner);
    return s;
  };

  const l = new THREE.Vector3();
  const r = new THREE.Vector3();
  const side = new THREE.Vector3();
  const rgba = [0, 0, 0, 0];

  return {
    object,
    car(tyreWidthMm) {
      const half = tyreWidthMm * 0.0005 * 1.5;
      const wheels = [0, 1, 2, 3].map(() => ({ strip: null as Strip | null, surface: -1 }));
      const dir = new THREE.Vector3(0, 0, 1);
      let acc = 0;
      let tick = 0;
      return {
        update(input, d, dt) {
          if (d.lengthSq() > 1e-6) dir.set(d.x, 0, d.z).normalize();
          acc = Math.min(acc + dt, 0.25);
          while (acc >= SKID_TICK) {
            acc -= SKID_TICK;
            tick++;
            side.set(-dir.z, 0, dir.x).multiplyScalar(half);
            input.forEach((w, i) => {
              const st = wheels[i];
              const k = skidIntensity(w.slip, w.front, w.surface);
              const c = k > 0 ? skidColor(w.surface) : null;
              if (!c) {
                st.strip = null;
                return;
              }
              rgba[0] = c[0] / 255;
              rgba[1] = c[1] / 255;
              rgba[2] = c[2] / 255;
              rgba[3] = (c[3] / 255) * k;
              l.copy(w.pos).sub(side);
              r.copy(w.pos).add(side);
              let s = st.strip;
              if (s && s.owner !== st) s = null;
              if (!s || st.surface !== w.surface || s.count >= SKID_STRIP_VERTS) {
                const prev = s;
                s = take(st);
                st.strip = s;
                if (prev && prev.count >= 2 && st.surface === w.surface) {
                  // Нова смуга починається з останньої пари старої — без розриву.
                  const p = prev.count - 2;
                  s.pos.set(prev.pos.subarray(p * 3, p * 3 + 6), 0);
                  s.col.set(prev.col.subarray(p * 4, p * 4 + 8), 0);
                  s.uv.set([0, 0, 1, 0], 0);
                } else {
                  // Перша пара після паузи — прозора: слід з'являється плавно.
                  s.put(0, l, r, [rgba[0], rgba[1], rgba[2], 0]);
                }
                s.count = 2;
                st.surface = w.surface;
              }
              if ((tick & SKID_COMMIT_MASK) !== 0 && s.count >= 4) s.put(s.count - 2, l, r, rgba);
              else {
                s.put(s.count, l, r, rgba);
                s.count += 2;
              }
              s.commit();
            });
          }
        },
        reset() {
          for (const st of wheels) st.strip = null;
        },
      };
    },
    cull(camera) {
      const cx = camera.position.x;
      const cz = camera.position.z;
      const d2 = SKID_DRAW_DISTANCE * SKID_DRAW_DISTANCE;
      for (const s of strips) {
        if (!s) continue;
        if (s.count <= 2) {
          s.mesh.visible = false;
          continue;
        }
        const e = (s.count - 2) * 3;
        const near = (o: number) => (s.pos[o] - cx) ** 2 + (s.pos[o + 2] - cz) ** 2 < d2;
        s.mesh.visible = near(0) && near(e);
      }
    },
    clear() {
      for (const s of strips) s?.reset(null);
    },
    dispose() {
      for (const s of strips) s?.geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
