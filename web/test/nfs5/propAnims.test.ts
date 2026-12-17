/**
 * Анімовані предмети траси (formats/animdefs.ts — вкладені `SECTION:PIECE`; render/propAnims.ts — ящик BBOX
 * розлітається від дотику): розбір animdefs, кадри `An`, пози дощок і запуск на справжній трасі (Castle).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { parseCrp } from '@nfs5/formats/crp';
import { parseAnimDefs } from '@nfs5/formats/animdefs';
import { isSolidDef } from '@nfs5/physics/propColliders';
import { PropAnims, PropPeople, animPropSites, personSites, piecePose, piecesForSpeed, quatFrames, templateArticles } from '@nfs5/render/propAnims';
import { parseParticleIni } from '@nfs5/formats/particles';
import { parseFsh } from '@nfs5/formats/fsh';
import { trackEmitterPoints } from '@nfs5/render/trackParticles';
import { BurstFx } from '@nfs5/render/burstFx';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);

describe.skipIf(!has)('NFS5: анімовані предмети', () => {
  const defs = has ? parseAnimDefs(readFileSync(join(GAME, 'Track/animdefs.txt'), 'latin1')) : new Map();
  const crp = has ? parseCrp(new Uint8Array(readFileSync(join(GAME, 'Track/castle.crp')))) : null!;

  it('animdefs: розділи з шматками не губляться', () => {
    // 64 розділи ANIM, теги WELD, GATE і FTRK — двічі.
    expect(defs.size).toBe(61);
    const box = defs.get('BBOX')!;
    expect(box).toMatchObject({ collide: 'box', mass: 20, audio: 1 });
    expect(box.velocityFactor).toBeCloseTo(0.018, 6);
    expect(box.pieces.length).toBe(15);
    expect(box.pieces[0]).toEqual({ speed: 0, base: 'BX01', quat: 'BX01', vert: null, rate: 5, loop: false, directed: true, landflat: true });
    expect(box.pieces[14].base).toBe('BX15');
    // Дві групи за швидкістю; людина — морфінг вершин; докер — по колу, 3 тіки на кадр.
    expect(defs.get('TEMP')!.pieces.map((p: { speed: number; rate: number }) => [p.speed, p.rate])).toEqual([[0, 3], [5, 8]]);
    expect(defs.get('HAMR')!.pieces).toMatchObject([{ quat: 'HAMR', vert: 'HAMR', base: null, rate: 1 }]);
    expect(defs.get('DOC2')).toMatchObject({ ticksPerVertFrame: 3, pieces: [{ loop: true }] });
    expect(defs.get('SAW1')).toMatchObject({ collide: 'smackable', pieces: [{ quat: 'SAW1', vert: 'SAW1' }] });
    for (const t of ['TEMP', 'HAMR', 'WAVM', 'WAVW', 'WELD', 'SAWW', 'DOC2', 'DOC3', 'FIS1', 'FIS2', 'SWEE']) expect(defs.get(t)?.pieces.length).toBeGreaterThan(0);
    // Предмет з анімацією не твердий; дерева — тверді, як були.
    expect(isSolidDef(box)).toBe(false);
    expect(isSolidDef(defs.get('HAMR'))).toBe(false);
    expect(isSolidDef(defs.get('XTRE'))).toBe(true);
    expect(isSolidDef(defs.get('SBOX'))).toBe(true);
  });

  it('групи за швидкістю (0x476380)', () => {
    const temp = defs.get('TEMP')!.pieces;
    expect(piecesForSpeed(temp, 0)).toEqual([temp[0]]);
    expect(piecesForSpeed(temp, 3)).toEqual([temp[0]]);
    expect(piecesForSpeed(temp, 9)).toEqual([temp[1]]);
    expect(piecesForSpeed(defs.get('BBOX')!.pieces, 20).length).toBe(15);
  });

  it('дошка BX01: від місця в ящику до землі за 0,6 с', () => {
    const frames = quatFrames(crp, templateArticles(crp).get('BX01')!)!;
    expect(frames.length / 7).toBe(31);
    const piece = defs.get('BBOX')!.pieces[0];
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    expect(piecePose(frames, piece, 0, 0, new THREE.Vector3(), m)).toBe(false);
    m.decompose(p, q, s);
    expect(p.toArray().map((x) => +x.toFixed(3))).toEqual([0.649, 0.75, -0.639]);
    // 31 кадр по 1,28 тіка — 0,62 с; далі стоїть на останньому кадрі: лежить (y 0,11), повернута на 90°.
    expect(piecePose(frames, piece, 0.7, 0, new THREE.Vector3(), m)).toBe(true);
    m.decompose(p, q, s);
    expect(p.toArray().map((x) => +x.toFixed(2))).toEqual([1.62, 0.11, -1.63]);
    expect(Math.abs(q.w)).toBeCloseTo(Math.SQRT1_2, 2);
    // DIRECTED: картина повернута на кут руху; LANDFLAT: у кінці доворота немає.
    piecePose(frames, piece, 0.7, Math.PI / 2, new THREE.Vector3(), m);
    m.decompose(p, q, s);
    expect(p.x).toBeCloseTo(-1.63, 1);
    expect(p.z).toBeCloseTo(-1.62, 1);
    // Зсув за швидкістю: 30 м/с × 0,018 × 29 кадрів × 1,28² тіка ≈ 27,4 м.
    piecePose(frames, piece, 0.7, 0, new THREE.Vector3(0, 0, 30 * 0.018), m);
    expect(m.elements[14] + 1.633).toBeCloseTo(30 * 0.018 * 29 * 1.28 * 1.28, 1);
  });

  it('Castle: 30 ящиків; машина проходить крізь ящик, він розлітається один раз', () => {
    const sites = animPropSites(crp, defs);
    expect(sites.length).toBe(30);
    expect(sites.every((s) => s.def.tag === 'BBOX')).toBe(true);
    const anims = new PropAnims(crp, sites, () => new THREE.MeshBasicMaterial());
    const p = anims.props[0];
    const car = { pos: [p.x, 0, p.z - 6], vel: [0, 0, 30], yaw: 0, halfW: 0.9, halfL: 2.2, player: true };
    let hits = 0;
    for (let i = 0; i < 32; i++) {
      car.pos[2] += 30 / 32;
      hits += anims.step(1 / 32, [car]).length;
    }
    expect(hits).toBe(1);
    expect(p.pieces.length).toBe(15);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(p.x, 2, p.z);
    anims.update(camera);
    expect(p.model.visible).toBe(false);
    // Через секунду дошки лежать попереду за рухом машини (у порту +z), розкидані вшир.
    const pos = p.pieces.map((pc) => new THREE.Vector3().setFromMatrixPosition(pc.view.matrix));
    const ahead = pos.reduce((k, v) => k + v.z - p.z, 0) / pos.length;
    expect(ahead).toBeGreaterThan(5);
    expect(Math.max(...pos.map((v) => v.x)) - Math.min(...pos.map((v) => v.x))).toBeGreaterThan(1);
  });
});

describe.skipIf(!has)('NFS5: люди біля траси', () => {
  const defs = has ? parseAnimDefs(readFileSync(join(GAME, 'Track/animdefs.txt'), 'latin1')) : new Map();
  const load = (t: string) => parseCrp(new Uint8Array(readFileSync(join(GAME, `Track/${t}.crp`))));

  it('розставлені люди всіх трас і морфінг за шаблоном', () => {
    const counts: Record<string, string[]> = {};
    for (const t of ['industrial', 'coastal', 'farmland', 'forest', 'castle', 'alps']) {
      const crp = load(t);
      const sites = personSites(crp, defs);
      counts[t] = sites.map((s) => s.def.tag).sort();
      const people = new PropPeople(crp, sites, () => new THREE.MeshBasicMaterial());
      for (const p of people.people) expect(p.morph?.length, p.site.article.name).toBeGreaterThan(1);
    }
    expect(counts).toEqual({
      industrial: ['DOC3', 'HAMR', 'WELD', 'WELD', 'WELD'],
      coastal: ['FIS1', 'FIS2'],
      farmland: ['SWEE', 'SWEE'],
      forest: ['WAVM', 'WAVW'],
      castle: [],
      alps: [],
    });
  });

  it('докер ходить по колу, молот б\'є (кадри вершин міняються)', () => {
    const crp = load('industrial');
    const people = new PropPeople(crp, personSites(crp, defs), () => new THREE.MeshBasicMaterial());
    const doc = people.people.find((p) => p.site.def.tag === 'DOC3')!;
    const ham = people.people.find((p) => p.site.def.tag === 'HAMR')!;
    const at = (t: number) => {
      people.time = t;
      people.update(null);
      const pos = new THREE.Vector3().setFromMatrixPosition(doc.view.matrix);
      const v = (ham.view.children[0] as THREE.Mesh).geometry.getAttribute('position').array[1];
      return { pos, v, frame: ham.frame };
    };
    const a = at(0), b = at(16), c = at(0.5);
    // 326 кадрів по 0,1 с: за 16 с докер пройшов ~половину шляху (z гри −4181 → −4129, у порту +4181 → +4129).
    expect(a.pos.z).toBeCloseTo(4181.1, 0);
    expect(b.pos.distanceTo(a.pos)).toBeGreaterThan(20);
    expect(c.frame).toBe(4); // 0,5 с × 64 / 8 тіків
    expect(c.v).not.toBe(a.v);
  });
});

describe.skipIf(!has)('NFS5: спалах і пил ящика', () => {
  it('BEXO + BEXP: одноразово, згасають за ~4 с', () => {
    const crp = parseCrp(new Uint8Array(readFileSync(join(GAME, 'Track/castle.crp'))));
    const defs = parseAnimDefs(readFileSync(join(GAME, 'Track/animdefs.txt'), 'latin1'));
    const systems = parseParticleIni(readFileSync(join(GAME, 'Render/particle.ini'), 'latin1'));
    const fsh = parseFsh(new Uint8Array(readFileSync(join(GAME, 'Render/particle.fsh'))));
    const site = animPropSites(crp, defs)[0];
    const m = new THREE.Matrix4().fromArray(site.tr);
    const pts = trackEmitterPoints(crp, [site.article], () => m);
    expect(pts.map((p) => p.tag).sort()).toEqual(['BEXO', 'BEXP']);
    // Точки — біля ящика (порт: z дзеркально).
    for (const p of pts) expect(Math.hypot(p.pos.x - site.tr[12], p.pos.z + site.tr[14])).toBeLessThan(1);
    const fx = new BurstFx(systems, fsh);
    expect(fx.burst(pts)).toBe(2);
    const cam = new THREE.PerspectiveCamera();
    let peak = 0;
    for (let i = 0; i < 20; i++) {
      fx.update(cam, 1 / 32, 600);
      peak = Math.max(peak, fx.stats().particles);
    }
    expect(peak).toBeGreaterThan(10);
    for (let i = 0; i < 32 * 5; i++) fx.update(cam, 1 / 32, 600);
    expect(fx.stats()).toEqual({ emitters: 0, particles: 0 });
  });
});
