/**
 * Анімовані предмети траси (`animdefs.txt` з `SECTION:PIECE`, formats/animdefs.ts): ящик BBOX «Exploding Wooden
 * Crate» від дотику машини розлітається на 15 дощок (`BX01…BX15`). Реверс (re/notes/nfs5/drive.md, «Анімовані
 * предмети»):
 * - дотик — попередній відбір `0x498280` (|d·вправо| ≤ r + півширини, |d·вперед| ≤ r + півдовжини), далі vtable+0x20
 *   `0x487290` → `0x4767d0`: перший дотик запускає анімацію (`0x476380`) і дає лише звук (сила 15, клас `car+0x44c`),
 *   повторні — нічого; машина проходить крізь предмет без удару;
 * - група шматків — за модулем швидкості машини (`speed=` пороги); кожен шматок — сітка статті `BaseGroup` і кадри
 *   руху `An`/'tq' статті `QuatGroup` (52 Б: кватерніон, позиція, масштаб, слово) у просторі предмета;
 * - час (`0x470e90`): тік 1/64 с, кадр — `6,4 / playbackrate` тіків (10·rate кадрів за секунду), між кадрами —
 *   інтерполяція (`0x470f70`); без LOOP на передостанньому кадрі стає на останній;
 * - DIRECTED: уся картина повернута навколо вертикалі на кут руху машини в просторі предмета (atan2(x, z));
 *   LANDFLAT: шматок спершу довернутий назад на той самий кут, до останнього кадру — без доворота;
 * - зсув: швидкість машини в просторі предмета × `velocityFactor`·0,001 × тіки × (тіків на кадр).
 */
import * as THREE from 'three';
import { articleMeshes, articleTransform, type Crp, type CrpArticle, type CrpMesh } from '../formats/crp';
import type { AnimDef, AnimPiece } from '../formats/animdefs';
import { articleTypeCode, isTemplate } from './crpScene';

/** Тік анімації, с (`0x471700`: годинник `0x606ac4`, крок 1/64). */
export const ANIM_TICK = 1 / 64;
/** Тривалість кадру при playbackrate 1, с (`0x476380`: 0,1 / rate). */
const FRAME_TIME = 0.1;
/** Сила удару для звуку при запуску (`0x498de0`, вид 1: `car+0x430` = 15). */
export const TRIGGER_FORCE = 15;

/** Кадри руху статті (`An`, інфо 'tq'): на кадр 7 чисел — кватерніон (x, y, z, w) і позиція (гра). */
export function quatFrames(crp: Crp, a: CrpArticle): Float32Array | null {
  const p = a.parts.find((q) => q.tag === 'An' && q.info === 0x7174);
  if (!p || p.length < 52) return null;
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const n = Math.floor(p.length / 52);
  const out = new Float32Array(n * 7);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 7; k++) out[i * 7 + k] = v.getFloat32(p.offset + i * 52 + k * 4, true);
  return out;
}

const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), pa = new THREE.Vector3(), pb = new THREE.Vector3();
const one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), rot = new THREE.Matrix4();

/**
 * Положення шматка в просторі предмета (гра, вектор-стовпець) через t с після запуску. angle — кут руху машини, рад;
 * push — швидкість машини в просторі предмета × velocityFactor. Повертає true, коли анімацію (без LOOP) завершено.
 */
export function piecePose(frames: Float32Array, piece: AnimPiece, t: number, angle: number, push: THREE.Vector3, out: THREE.Matrix4): boolean {
  const n = frames.length / 7;
  const tpf = FRAME_TIME / piece.rate / ANIM_TICK;
  let ticks = Math.max(0, t / ANIM_TICK);
  const ff = ticks / tpf;
  let f = Math.floor(ff), frac = ff - f;
  if (n < 3) (f = 0), (frac = 0);
  else if (piece.loop) f %= n - 2;
  else if (f >= n - 2) {
    f = n - 1;
    frac = 0;
    // ГІПОТЕЗА: оригінал і далі множить зсув на тіки від запуску; шматки зупиняємо там, де стала анімація.
    ticks = (n - 2) * tpf;
  }
  const g = Math.min(f + 1, n - 1);
  qa.fromArray(frames, f * 7);
  qb.fromArray(frames, g * 7);
  qa.slerp(qb, frac);
  pa.fromArray(frames, f * 7 + 4);
  pb.fromArray(frames, g * 7 + 4);
  pa.lerp(pb, frac);
  out.compose(pa, qa, one);
  if (piece.directed) out.premultiply(rot.makeRotationAxis(up, angle));
  if (piece.landflat) out.multiply(rot.makeRotationAxis(up, -angle * (1 - (f + frac) / n)));
  const s = ticks * tpf;
  out.elements[12] += push.x * s;
  out.elements[13] += push.y * s;
  out.elements[14] += push.z * s;
  return !piece.loop && f + 1 >= n;
}

/** Шматки групи за швидкістю машини v (`0x476380`: група — остання з порогом < v; v ≤ першого — лише перший шматок). */
export function piecesForSpeed(pieces: AnimPiece[], v: number): AnimPiece[] {
  const groups: AnimPiece[][] = [];
  for (const p of pieces) {
    const last = groups[groups.length - 1];
    if (last && last[0].speed === p.speed) last.push(p);
    else groups.push([p]);
  }
  const c = groups.filter((g) => g[0].speed < v).length;
  return c ? groups[c - 1] : pieces.slice(0, 1);
}

/** Розставлений анімований предмет: стаття, її визначення й матриця `tr`. */
export interface AnimPropSite {
  def: AnimDef;
  article: CrpArticle;
  tr: Float32Array;
}

/**
 * Розставлені (не шаблони біля нуля) статті з анімацією, яку запускає дотик машини: тег має шматки, предмет не
 * «смекабл» і не запускається сам (у статті `QuatGroup` немає кадрів морфінгу — люди, `0x4772f0`).
 */
export function animPropSites(crp: Crp, defs: Map<string, AnimDef>): AnimPropSite[] {
  const out: AnimPropSite[] = [];
  const templates = templateArticles(crp);
  for (const a of crp.articles) {
    const code = articleTypeCode(crp, a);
    const def = code ? defs.get(code) : undefined;
    if (!def || !def.pieces.length || def.collide === 'smackable' || def.collide === 'none') continue;
    // Люди (є кадри вершин) запускаються самі — PropPeople.
    if (def.pieces.some((p) => p.vert)) continue;
    const tr = articleTransform(crp, a, 0);
    if (!tr || isTemplate(crp, a, new THREE.Matrix4().fromArray(tr))) continue;
    if (!def.pieces.some((p) => p.quat && templates.get(p.quat))) continue;
    out.push({ def, article: a, tr });
  }
  return out;
}

/** Шаблони бібліотеки біля нуля за кодом типу (перший із кодом). */
export function templateArticles(crp: Crp): Map<string, CrpArticle> {
  const out = new Map<string, CrpArticle>();
  for (const a of crp.articles) {
    const tr = articleTransform(crp, a, 0);
    const code = articleTypeCode(crp, a);
    if (code && tr && isTemplate(crp, a, new THREE.Matrix4().fromArray(tr)) && !out.has(code)) out.set(code, a);
  }
  return out;
}

/** Сітки статті в її власному просторі, z дзеркально (порт), злиті за матеріалом. */
export function localModel(meshes: CrpMesh[], material: (mi: number) => THREE.Material | undefined): THREE.Group {
  const root = new THREE.Group();
  const byMat = new Map<number, CrpMesh[]>();
  for (const m of meshes) byMat.set(m.material, [...(byMat.get(m.material) ?? []), m]);
  for (const [mi, list] of byMat) {
    const mat = material(mi);
    if (!mat) continue;
    const n = list.reduce((k, m) => k + m.positions.length / 3, 0);
    const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    const withN = list.every((m) => m.normals), withC = list.every((m) => m.colors);
    const nor = withN ? new Float32Array(n * 3) : null;
    const col = withC ? new Uint8Array(n * 4) : null;
    let k = 0;
    for (const m of list)
      for (let i = 0; i < m.positions.length / 3; i++, k++) {
        pos.set([m.positions[i * 3], m.positions[i * 3 + 1], -m.positions[i * 3 + 2]], k * 3);
        uv.set([m.uvs[i * 2], m.uvs[i * 2 + 1]], k * 2);
        if (nor && m.normals) nor.set([m.normals[i * 3], m.normals[i * 3 + 1], -m.normals[i * 3 + 2]], k * 3);
        if (col && m.colors) col.set(m.colors.subarray(i * 4, i * 4 + 4), k * 4);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (nor) g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    if ((mat as THREE.MeshBasicMaterial).transparent) mesh.renderOrder = 1;
    root.add(mesh);
  }
  return root;
}

/** Дзеркало z: матриця гри M у порту — Mz·M·Mz. */
const MZ = new THREE.Matrix4().makeScale(1, 1, -1);
function toPort(m: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  return out.copy(MZ).multiply(m).multiply(MZ);
}

/** Машина для дотику (порт): центр, швидкість, курс, півширини й півдовжини кузова. */
export interface AnimToucher {
  pos: ArrayLike<number>;
  vel: ArrayLike<number>;
  yaw: number;
  halfW: number;
  halfL: number;
  player: boolean;
}

interface Piece {
  piece: AnimPiece;
  frames: Float32Array;
  view: THREE.Object3D;
}

interface Prop {
  site: AnimPropSite;
  /** Матриця предмета (гра) і її обертання навпаки. */
  matrix: THREE.Matrix4;
  inv: THREE.Matrix3;
  /** Центр у порту (x, z) і радіус для відбору. */
  x: number;
  z: number;
  r: number;
  model: THREE.Object3D;
  /** Час запуску (годинник анімацій), кут і зсув; null — ще стоїть. */
  t0: number | null;
  angle: number;
  push: THREE.Vector3;
  pieces: Piece[];
  done: boolean;
}

/** Анімовані предмети траси: дотик, моделі й шматки. */
export class PropAnims {
  readonly root = new THREE.Group();
  readonly props: Prop[] = [];
  /** Годинник анімацій, с. */
  time = 0;
  private readonly templates: Map<string, CrpArticle>;
  private readonly frames = new Map<string, Float32Array | null>();
  private readonly models = new Map<CrpArticle, THREE.Group>();

  constructor(private readonly crp: Crp, sites: AnimPropSite[], private readonly material: (mi: number) => THREE.Material | undefined) {
    this.templates = templateArticles(crp);
    for (const site of sites) {
      const matrix = new THREE.Matrix4().fromArray(site.tr);
      const meshes = articleMeshes(crp, site.article, 0);
      // Габарит у світі гри: центр і радіус у площині (`obj+0x64` коробки — ГІПОТЕЗА: півдіагональ).
      const box = new THREE.Box3();
      const v = new THREE.Vector3();
      for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) box.expandByPoint(v.fromArray(m.positions, i).applyMatrix4(matrix));
      if (box.isEmpty()) continue;
      const c = box.getCenter(new THREE.Vector3());
      const r = site.def.collide === 'cylinder' ? 0.25 : Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
      const model = new THREE.Group();
      model.add(localModel(meshes, material));
      model.matrixAutoUpdate = false;
      toPort(matrix, model.matrix);
      this.root.add(model);
      this.props.push({
        site, matrix, inv: new THREE.Matrix3().setFromMatrix4(matrix).invert(), x: c.x, z: -c.z, r, model,
        t0: null, angle: 0, push: new THREE.Vector3(), pieces: [], done: false,
      });
    }
  }

  private framesOf(code: string): Float32Array | null {
    if (!this.frames.has(code)) {
      const a = this.templates.get(code);
      this.frames.set(code, a ? quatFrames(this.crp, a) : null);
    }
    return this.frames.get(code)!;
  }

  private modelOf(a: CrpArticle): THREE.Group {
    let g = this.models.get(a);
    if (!g) this.models.set(a, (g = localModel(articleMeshes(this.crp, a, 0), this.material)));
    return g;
  }

  /** Дотики машин за крок dt: запуск анімацій. Повертає запущені (для звуку). */
  step(dt: number, cars: AnimToucher[]): { prop: Prop; car: AnimToucher }[] {
    this.time += dt;
    const out: { prop: Prop; car: AnimToucher }[] = [];
    for (const p of this.props) {
      if (p.t0 !== null) continue;
      for (const c of cars) {
        const dx = p.x - c.pos[0], dz = p.z - c.pos[2];
        const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
        if (Math.abs(dx * -fz + dz * fx) > p.r + c.halfW || Math.abs(dx * fx + dz * fz) > p.r + c.halfL) continue;
        this.trigger(p, c);
        out.push({ prop: p, car: c });
        break;
      }
    }
    return out;
  }

  private trigger(p: Prop, c: AnimToucher): void {
    // Швидкість машини в просторі предмета (гра: z навпаки).
    const local = new THREE.Vector3(c.vel[0], c.vel[1], -c.vel[2]).applyMatrix3(p.inv);
    p.t0 = this.time;
    p.angle = Math.atan2(local.x, local.z);
    p.push.copy(local).multiplyScalar(p.site.def.velocityFactor);
    for (const piece of piecesForSpeed(p.site.def.pieces, Math.hypot(c.vel[0], c.vel[1], c.vel[2]))) {
      const frames = piece.quat ? this.framesOf(piece.quat) : null;
      if (!frames) continue;
      const base = (piece.base && this.templates.get(piece.base)) || p.site.article;
      const view = new THREE.Group();
      for (const m of this.modelOf(base).children) view.add(new THREE.Mesh((m as THREE.Mesh).geometry, (m as THREE.Mesh).material));
      view.matrixAutoUpdate = false;
      this.root.add(view);
      p.pieces.push({ piece, frames, view });
    }
    // Шматки замінюють предмет (ГІПОТЕЗА: інакше ящик лишався б цілим поруч з уламками).
    if (p.pieces.length) p.model.visible = false;
  }

  private readonly m = new THREE.Matrix4();
  private readonly cam = new THREE.Vector3();

  /** Щокадру: пози шматків; далі за дальність огляду — не малюється. */
  update(camera: THREE.Camera, viewDistance = Infinity): void {
    camera.getWorldPosition(this.cam);
    for (const p of this.props) {
      const far = Math.hypot(this.cam.x - p.x, this.cam.z - p.z) - p.r > viewDistance;
      if (p.t0 === null) {
        p.model.visible = !far;
        continue;
      }
      for (const pc of p.pieces) {
        pc.view.visible = !far;
        if (far || p.done) continue;
        piecePose(pc.frames, pc.piece, this.time - p.t0, p.angle, p.push, this.m);
        toPort(this.m.premultiply(p.matrix), pc.view.matrix);
        pc.view.matrixWorldNeedsUpdate = true;
      }
      // Усі шматки на місці (без LOOP) — пози більше не міняються.
      const t = this.time - p.t0;
      if (!far) p.done = p.pieces.every((pc) => !pc.piece.loop && t * pc.piece.rate / FRAME_TIME >= pc.frames.length);
    }
  }
}

/**
 * Люди біля траси (рибалки, робітники, докери, двірники, глядачі з прапорцями): теги з `VertGroup`, у статті групи
 * яких є кадри вершин. Оригінал запускає їх сам під час завантаження (`0x4772f0`: у групі `Anim/mi[1]` ≠ 0, швидкість
 * нульова) і зіткнень з ними не рахує (`0x487290`: предмет з анімацією — без удару). Розставлена стаття має лише
 * кадр вершин 0 і власні кадри руху `tq` у світі гри (DOC3 ходить по колу, решта стоїть); кадри вершин — лише в
 * шаблоні біля нуля.
 */
export interface PersonSite {
  def: AnimDef;
  piece: AnimPiece;
  article: CrpArticle;
  template: CrpArticle;
  frames: Float32Array;
}

/** Кількість кадрів вершин статті (частини `vt` з інфо `рівень | кадр << 4`). */
export function vertexFrameCount(a: CrpArticle): number {
  let n = 0;
  for (const p of a.parts) if (p.tag === 'vt' && p.info < 0x8000) n = Math.max(n, (p.info >> 4) + 1);
  return n;
}

export function personSites(crp: Crp, defs: Map<string, AnimDef>): PersonSite[] {
  const out: PersonSite[] = [];
  const templates = templateArticles(crp);
  for (const a of crp.articles) {
    const code = articleTypeCode(crp, a);
    const def = code ? defs.get(code) : undefined;
    const piece = def?.pieces.find((p) => p.vert);
    if (!def || !piece || def.collide === 'smackable') continue;
    const tr = articleTransform(crp, a, 0);
    if (!tr || isTemplate(crp, a, new THREE.Matrix4().fromArray(tr))) continue;
    const template = templates.get(piece.vert!);
    const frames = quatFrames(crp, a);
    if (!template || !frames || vertexFrameCount(template) < 2) continue;
    out.push({ def, piece, article: a, template, frames });
  }
  return out;
}

interface Person {
  site: PersonSite;
  view: THREE.Group;
  /** Кадри вершин за сітками view (порт, z дзеркально); null — сітки шаблону й статті не збіглися. */
  morph: Float32Array[][] | null;
  frame: number;
  x: number;
  z: number;
}

/** Злиті за матеріалом позиції сіток (порядок — як у localModel), z дзеркально. */
function mergedPositions(meshes: CrpMesh[]): Float32Array[] {
  const byMat = new Map<number, CrpMesh[]>();
  for (const m of meshes) byMat.set(m.material, [...(byMat.get(m.material) ?? []), m]);
  return [...byMat.values()].map((list) => {
    const out = new Float32Array(list.reduce((k, m) => k + m.positions.length, 0));
    let k = 0;
    for (const m of list) for (let i = 0; i < m.positions.length; i += 3, k += 3) out.set([m.positions[i], m.positions[i + 1], -m.positions[i + 2]], k);
    return out;
  });
}

/** Люди: морфінг вершин за шаблоном і рух за власними кадрами `tq`. */
export class PropPeople {
  readonly root = new THREE.Group();
  readonly people: Person[] = [];
  time = 0;
  private readonly m = new THREE.Matrix4();
  private readonly cam = new THREE.Vector3();
  private static readonly ZERO = new THREE.Vector3();

  constructor(crp: Crp, sites: PersonSite[], material: (mi: number) => THREE.Material | undefined) {
    const cache = new Map<CrpArticle, Float32Array[][]>();
    for (const site of sites) {
      const meshes = articleMeshes(crp, site.article, 0);
      const view = localModel(meshes, material);
      view.matrixAutoUpdate = false;
      let frames = cache.get(site.template);
      if (!frames) {
        frames = [];
        for (let f = 0, n = vertexFrameCount(site.template); f < n; f++) frames.push(mergedPositions(articleMeshes(crp, site.template, 0, f)));
        cache.set(site.template, frames);
      }
      // Морфінг — лише коли сітки статті й шаблону однакові за будовою (матеріали material() могли відкинути групу).
      const own = mergedPositions(meshes);
      const ok = own.length === view.children.length && frames.every((fr) => fr.length === own.length && fr.every((a, i) => a.length === own[i].length));
      this.root.add(view);
      this.people.push({ site, view, morph: ok ? frames : null, frame: -1, x: site.frames[4], z: -site.frames[6] });
    }
    this.update(null, Infinity);
  }

  step(dt: number): void {
    this.time += dt;
  }

  update(camera: THREE.Camera | null, viewDistance = Infinity): void {
    if (camera) camera.getWorldPosition(this.cam);
    for (const p of this.people) {
      const far = camera !== null && Math.hypot(this.cam.x - p.x, this.cam.z - p.z) > viewDistance;
      p.view.visible = !far;
      if (far) continue;
      piecePose(p.site.frames, p.site.piece, this.time, 0, PropPeople.ZERO, this.m);
      toPort(this.m, p.view.matrix);
      p.view.matrixWorldNeedsUpdate = true;
      p.x = p.view.matrix.elements[12];
      p.z = p.view.matrix.elements[14];
      if (!p.morph) continue;
      // ГІПОТЕЗА: кадри вершин ідуть по колу (ticksPerVertFrame тіків 1/64 с на кадр), без інтерполяції.
      const f = Math.floor(this.time / ANIM_TICK / p.site.def.ticksPerVertFrame) % p.morph.length;
      if (f === p.frame) continue;
      p.frame = f;
      p.view.children.forEach((c, i) => {
        const attr = (c as THREE.Mesh).geometry.getAttribute('position') as THREE.BufferAttribute;
        attr.set(p.morph![f][i]);
        attr.needsUpdate = true;
      });
    }
  }
}
