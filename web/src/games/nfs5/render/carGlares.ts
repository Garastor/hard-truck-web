import * as THREE from 'three';
import type { Crp } from '../formats/crp';
import type { Fsh } from '../formats/fsh';
import { fshTexture } from './crpScene';

/**
 * Відблиски ламп машини — записи `ef` статей `Glare*` CRP машини (re/notes/nfs5/look.md §6г, реверс 0x43d800,
 * 0x43cdd0, 0x439360). Кожен запис — два квади лицем до камери з `Render/common.fsh`: `CARG` (пляма, колір C1) і
 * `SPIK` (промені, C2); сила f = −dot(нормаль лампи, напрям погляду камери) × інтенсивність лампи, ≤ 0,1 — не
 * малюється; розмір — |U|·f; альфа-тест 10/255. Кожен запис має дзеркальну копію (x → −x) з іншою лампою.
 *
 * Лампи (0…13): 0/1 фари (лівa/права), 2/3 стопи, 4/5 передні поворотники, 6/7 задні, 8 задній хід, 9 «блиск
 * хрому» (колеса, дзеркала, вихлоп — лише в меню; не відтворено), 10/11 задні «стоп + поворотник», 12/13 — завжди 1.
 *
 * ГІПОТЕЗИ: лампа оригінального запису = лампа дзеркальної копії − 1 (оригінал бере її з дескриптора статті);
 * змішування — звичайне альфа (у коді шару не задано); квад не обертається за екранним кутом V (в оригіналі — так).
 */
export interface GlareRecord {
  name: string;
  /** Позиція в системі машини порту (z уже дзеркалено). */
  pos: THREE.Vector3;
  /** Нормаль лампи (куди світить) у системі машини порту. */
  normal: THREE.Vector3;
  /** Базовий розмір (|U|), м. */
  size: number;
  color1: THREE.Color;
  color2: THREE.Color;
  /** Вид: 0 фара/габарит/протитуманка, 1 стоп, 2 задній хід, 3 поворотник, 4 блиск хрому. */
  kind: number;
  lamp: number;
  /** Конус променя (GlareHeadLight). */
  cone: boolean;
  /** Ширина (|V|) — для конуса. */
  width: number;
}

const EF_LENGTH = 88;

/** Записи `ef` машини разом із дзеркальними копіями. Блиск хрому (вид 4) — лише якщо `chrome`. */
export function carGlareRecords(crp: Crp, chrome = false): GlareRecord[] {
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const out: GlareRecord[] = [];
  const seen = new Set<string>();
  for (const a of crp.articles) {
    const ef = a.parts.find((p) => p.tag === 'ef' && p.length === EF_LENGTH);
    if (!ef || v.getUint32(ef.offset, true) !== 5) continue;
    const o = ef.offset;
    const kind = crp.data[o + 0x54];
    if (kind === 4 && !chrome) continue;
    // Статті повторюються для різних LOD-наборів — беремо кожну лише раз.
    const key = Array.from(crp.data.subarray(o, o + EF_LENGTH)).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const f = (k: number) => v.getFloat32(o + k, true);
    const p = new THREE.Vector3(f(0x08), f(0x0c), f(0x10));
    const u = new THREE.Vector3(f(0x18), f(0x1c), f(0x20));
    const w = new THREE.Vector3(f(0x28), f(0x2c), f(0x30));
    const argb = (k: number) => {
      const c = v.getUint32(o + k, true);
      return new THREE.Color(((c >>> 16) & 0xff) / 255, ((c >>> 8) & 0xff) / 255, (c & 0xff) / 255);
    };
    const mirrorLamp = crp.data[o + 0x56];
    const cone = crp.data[o + 0x57] === 1;
    const push = (pp: THREE.Vector3, uu: THREE.Vector3, ww: THREE.Vector3, lamp: number) => {
      const n = ww.clone().cross(uu).normalize();
      out.push({
        name: a.name.trim(),
        pos: new THREE.Vector3(pp.x, pp.y, -pp.z),
        normal: new THREE.Vector3(n.x, n.y, -n.z),
        size: uu.length(),
        width: ww.length(),
        color1: argb(0x48),
        color2: argb(0x4c),
        kind,
        lamp,
        cone,
      });
    };
    push(p, u, w, Math.max(0, mirrorLamp - 1));
    if (v.getUint32(o + 0x50, true) & 8) {
      push(new THREE.Vector3(-p.x, p.y, p.z), u.clone().negate(), new THREE.Vector3(-w.x, w.y, w.z), mirrorLamp);
    }
  }
  return out;
}

/** Стан ламп машини (керує «Їзда»). */
export interface LampInput {
  headlights: boolean;
  brake: boolean;
  reverse: boolean;
  left: boolean;
  right: boolean;
  hazard: boolean;
  /** Час, с — для блимання (0,5 с горить, 0,5 с ні). */
  time: number;
}

/** Інтенсивності 14 ламп за правилами 0x439360 (без пошкоджень і плавного вмикання фар). */
export function lampIntensities(s: LampInput, out = new Float32Array(14)): Float32Array {
  out.fill(0);
  const blink = Math.floor(s.time * 2) % 2 === 0;
  const head = s.headlights ? 1 : 0;
  out[0] = out[1] = head;
  const stop = s.brake ? 1 : s.headlights ? 0.6 : 0;
  out[2] = out[3] = stop;
  const left = s.left || s.hazard;
  const right = s.right || s.hazard;
  out[4] = left && blink ? 1 : 0;
  out[5] = right && blink ? 1 : 0;
  out[6] = left && !blink ? 1 : 0;
  out[7] = right && !blink ? 1 : 0;
  out[8] = s.reverse ? 1 : 0;
  out[10] = Math.max(stop, out[6]);
  out[11] = Math.max(stop, out[7]);
  out[12] = out[13] = 1;
  return out;
}

export interface CarGlares {
  /** Додати до групи машини. */
  object: THREE.Object3D;
  records: GlareRecord[];
  /** Щокадру після руху машини й камери. */
  update(camera: THREE.Camera, lamps: ArrayLike<number>): void;
}

/** Мінімальна сила відблиску (0x43cdd0). */
const MIN_STRENGTH = 0.1;

export function buildCarGlares(crp: Crp, common: Fsh, chrome = false): CarGlares {
  const records = carGlareRecords(crp, chrome);
  const tex = (name: string) => {
    const im = common.images.find((i) => i.name.trim() === name);
    if (!im) return null;
    const t = fshTexture(im);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  const spot = tex('CARG');
  const spike = tex('SPIK');
  const object = new THREE.Group();
  object.name = 'glares';
  const sprites = records.map((r) => {
    const make = (map: THREE.Texture | null, color: THREE.Color) => {
      const m = new THREE.SpriteMaterial({ map, color, alphaTest: 10 / 255, depthWrite: false, transparent: true, fog: false });
      const s = new THREE.Sprite(m);
      s.position.copy(r.pos);
      s.visible = false;
      s.renderOrder = 2;
      // Промені (пошук дороги, колізії) відблисків не бачать; Sprite.raycast ще й вимагає камеру в raycaster.
      s.raycast = () => {};
      object.add(s);
      return s;
    };
    return [make(spot, r.color1), make(spike, r.color2)];
  });
  const n = new THREE.Vector3();
  const look = new THREE.Vector3();
  const q = new THREE.Quaternion();
  return {
    object,
    records,
    update(camera, lamps) {
      camera.getWorldDirection(look);
      object.getWorldQuaternion(q);
      records.forEach((r, i) => {
        n.copy(r.normal).applyQuaternion(q);
        const f = Math.min(1, -n.dot(look)) * (lamps[r.lamp] ?? 0);
        const on = f > MIN_STRENGTH;
        for (const s of sprites[i]) {
          s.visible = on;
          if (!on) continue;
          s.scale.setScalar(2 * r.size * f);
          s.material.opacity = f;
        }
      });
    },
  };
}
