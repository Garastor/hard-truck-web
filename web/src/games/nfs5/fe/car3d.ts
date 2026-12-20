/**
 * 3D-машина в полі `NFS5.3DCAR` макета (швидкі перегони): модель з `CarModel/<crp>.crp` у стилі кузова з
 * `nfs5.car`, повільно обертається. Малюється спільним рендерером гри в прямокутнику поля (ножиці WebGL), меню над
 * нею прозоре в цьому місці. Збирання моделі — `render/crpScene.ts` (сесія «Вигляд»), тут лише сцена й камера.
 * На екранах з 3D-кімнатою (`room=`, fe/menuRoom.ts) машину (`carScene`) забирає кімната, а цей клас не малює.
 */
import * as THREE from 'three';
import type { FileSource } from '@shared/source';
import { NFS5_CAR_SHARED, NFS5_REQUIRED } from '../files';
import { parseCrp } from '../formats/crp';
import { parseFsh, type Fsh } from '../formats/fsh';
import { layNum, layPair, type LayItem } from '../formats/lay';
import type { PartRecord } from '../formats/prt';
import { parseTpg } from '../formats/tpg';
import { loadPaintKit, paintColors, type CarPaint, type PaintKit } from '../render/carPaint';
import { buildCarGlares, MENU_CAR_LAMPS } from '../render/carGlares';
import { DOOR_JOINTS, HATCH_JOINT, HEADLIGHT_JOINT, doorAxis, doorExtents, headerTurns, headlightExtent, turnJoint } from '../render/carDoors';
import { partLooks, partsStyle } from '../render/carParts';
import { buildCar, fshTexture, inStyle, scratchVariant, shadowHalf, type CarScene } from '../render/crpScene';
import { seatOnFloor } from '../render/feRoom';

/** Ключ кешу фарби: кольори (кузов, S1, S2, салон), пакет смуг, номерний знак, гоночний номер. */
export function paintKey(p: CarPaint | null): string {
  if (!p) return '-';
  const c = paintColors(p).map((x) => `${x.r},${x.g},${x.b}`).join(';');
  return `${c}|${p.package ?? p.section?.stripePackage ?? 0}|${p.license ?? ''}|${p.raceNumber ?? -1}`;
}

/**
 * Тло поля машини з макета: непрозорий `GOURAUDBOX`, що лежить під полем `NFS5.3DCAR` (у `usedcardamage.lay` —
 * #184258 зверху → #0b1e28 знизу, секція 80). Повертає кольори верху й низу (0xRRGGBB) або null.
 */
export function fieldBackdrop(items: readonly LayItem[], field: LayItem): [number, number] | null {
  const [fx, fy] = layPair(field, 'pos') ?? [0, 0];
  const [fw, fh] = layPair(field, 'size') ?? [0, 0];
  const cx = fx + fw / 2;
  const cy = fy + fh / 2;
  for (const it of items) {
    if (it.id !== 'NFS5.GOURAUDBOX') continue;
    const [x, y] = layPair(it, 'pos') ?? [0, 0];
    const [w, h] = layPair(it, 'size') ?? [0, 0];
    if (cx < x || cx > x + w || cy < y || cy > y + h || w < fw * 0.8 || h < fh * 0.8) continue;
    const top = layNum(it, 'cUL') >>> 0;
    const bottom = layNum(it, 'cBL') >>> 0;
    if (top >>> 24 !== 0xff || bottom >>> 24 !== 0xff) continue;
    return [top & 0xffffff, bottom & 0xffffff];
  }
  return null;
}

export class Car3d {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 2, 0.1, 100);
  private holder = new THREE.Group();
  private current: THREE.Group | null = null;
  private currentScene: CarScene | null = null;
  private shared: Promise<Map<string, Fsh>> | null = null;
  /** Спільні файли фарби (`packages.ini`, шрифти номерів) — раз на меню. */
  private kit: Promise<PaintKit> | null = null;
  /** Відблиски машини в меню: `Render/common.fsh` (білборди ламп) і сферична карта «FE  » з `CarModel/carcmn.fsh`. */
  private looks: Promise<{ common: Fsh | null; sphere: THREE.Texture | null; sphere2: THREE.Texture | null }> | null = null;
  private wanted = '';
  /** Прямокутник поля в CSS-пікселях (null — сховано). */
  rect: { x: number; y: number; w: number; h: number } | null = null;
  /** Тло прямокутника машини (0xRRGGBB). */
  background = 0x000000;
  /** Вертикальний градієнт тла (верх, низ; 0xRRGGBB) замість `background` — `fieldBackdrop`. */
  backdrop: [number, number] | null = null;
  private backdropTex: THREE.CanvasTexture | null = null;
  private backdropKey = '';

  constructor(
    private renderer: THREE.WebGLRenderer,
    private source: FileSource,
  ) {
    this.scene.add(this.holder);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(3, 5, 4);
    this.scene.add(sun);
    const back = new THREE.DirectionalLight(0xb0c0ff, 0.6);
    back.position.set(-4, 2, -3);
    this.scene.add(back);
  }

  /**
   * Показати машину (crp — модель, style — номер стилю з 0, paint — фарба за оригіналом: кольори, пакет смуг,
   * номерний знак; render/carPaint.ts). Те саме вдруге — нічого. `damage` — 10 зон пошкодження вигляду (0…100), як у
   * гонці: вм'ятини й подряпини `<crp>D|L.fsh` (поле з `damage=1` — вживані, 0x4c0520 → 0x43e390).
   */
  async show(crp: string, style: number, paint: CarPaint | null = null, parts: readonly PartRecord[] = [], damage: readonly number[] | null = null): Promise<void> {
    // Деталі тюнінгу (render/carParts.ts): ключ — їхні номери, тож встановлена деталь одразу перебудовує машину.
    const dmg = damage?.some((z) => z > 0) ? damage : null;
    const key = `${crp}#${style}#${paintKey(paint)}#${parts.map((p) => p.id).join(',')}#${dmg?.join(',') ?? ''}`;
    if (key === this.wanted) return;
    this.wanted = key;
    this.shared ??= Promise.all(
      NFS5_CAR_SHARED.map(async (f) => [f.toLowerCase(), parseFsh(await this.source.read(`CarModel/${f}`))] as const),
    ).then((e) => new Map(e));
    this.kit ??= loadPaintKit(this.source);
    this.looks ??= Promise.all([
      this.source.read('Render/common.fsh').then(parseFsh).catch(() => null),
      this.source.read('CarModel/carcmn.fsh').then(parseFsh).catch(() => null),
    ]).then(([common, carcmn]) => {
      // Рівні сферичної карти в меню (0x441aa1): 1 — `FE  `, 2 — `FESH` (рівень 0 `FEDU` — порожній).
      const tex = (name: string) => {
        const im = carcmn?.images.find((i) => i.name === name) ?? null;
        const t = im ? fshTexture(im) : null;
        if (t) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        return t;
      };
      return { common, sphere: tex('FE  '), sphere2: tex('FESH') };
    });
    // Подряпини — лише з набору гри (файли є не в усіх машин): без запитів у порожнечу.
    const scratchName = dmg ? NFS5_REQUIRED.find((f) => f.toLowerCase() === `carmodel/${crp}${scratchVariant(paint)}.fsh`.toLowerCase()) : undefined;
    const [raw, tpgRaw, shared, kit, looks, scratchRaw] = await Promise.all([
      this.source.read(`CarModel/${crp}.crp`),
      this.source.read(`CarModel/${crp}.tpg`),
      this.shared,
      this.kit,
      this.looks,
      scratchName ? this.source.read(scratchName).catch(() => null) : null,
    ]);
    if (key !== this.wanted) return;
    const tpg = parseTpg(tpgRaw);
    const crpData = parseCrp(raw);
    const look = partsStyle(crpData, tpg, style, partLooks(parts.map((p) => p.id), parts));
    const built = buildCar(crpData, tpg, look.style, shared, {
      options: look.options,
      paint: paint ? { kit, ...paint } : null,
      // Гоночний номер (фарбування кар'єри, CHANGEDECAL) — картинки `racedecal` видно лише з `race`.
      race: (paint?.raceNumber ?? -1) >= 0,
      // Водія в меню немає: у гаражі оригіналу салон порожній (знімки 20261212-0213*, двері відчинені).
      driver: null,
      // Картинки меню (`frontend=1` у .tpg): колеса `whf` — темний опуклий ковпак, як на кадрах оригіналу; `whg` — траса.
      frontend: true,
      extraJoints: new Set([...DOOR_JOINTS, HEADLIGHT_JOINT, HATCH_JOINT]),
      scratches: scratchRaw ? parseFsh(scratchRaw) : null,
    });
    if (dmg) built.damage.update(dmg);
    // Як в оригіналі в меню (re/notes/nfs5/look.md §6н): сферична карта «FE  » на кузові й склі, білборди ламп з
    // блиском хрому коліс і ручки капота (лампа 9), фари 0,8, стопи 0,6.
    if (looks.sphere) {
      built.light.sphereMap.value = looks.sphere;
      built.light.sphereMap2.value = looks.sphere2 ?? looks.sphere;
      built.light.sphereOn.value = 1;
    }
    built.doorExtents = doorExtents(tpg.ini.get('header'));
    built.doorAxis = doorAxis(tpg.ini.get('header'));
    built.shadowHalf = shadowHalf(crpData, look.style);
    // Фари, що піднімаються (914, 928, 944): у меню одразу підняті на `headlightextent` обертів (0x43ae50, §6ю).
    built.hatchExtent = headerTurns(tpg.ini.get('header'), 'movespoilerextent');
    const lamps = headlightExtent(tpg.ini.get('header'));
    if (lamps !== 0) turnJoint(built, HEADLIGHT_JOINT, 'x', lamps);
    if (looks.common) {
      // Відблиски — лише статей стилю: у 356 A окремі стопи й поворотники купе й кабріолета (інакше три червоні плями).
      const st = look.style;
      built.glares = buildCarGlares(crpData, looks.common, true, (a) => inStyle(a, st));
      built.group.add(built.glares.object);
      // Відблиски фар-«вік» і ручки капота — разом зі статтями.
      built.glares.joints = built.joints;
    }
    const car = built.group;
    // Центр і низ — за видимою геометрією (`seatOnFloor`): `Box3.setFromObject` бере й сховані вузли (рівні деталізації,
    // кисті водія, відблиски) — у 356 центр зсувався на 4 м, і машина оберталась далеко збоку від свого місця.
    const box = seatOnFloor(car);
    if (this.current) {
      this.current.removeFromParent();
      dispose(this.current);
    }
    this.current = car;
    this.currentScene = built;
    this.holder.add(car);
    const size = box.getSize(new THREE.Vector3());
    const r = Math.max(size.x, size.z) * 0.62;
    this.camera.position.set(0, size.y * 0.9 + r * 0.2, r * 1.75);
    this.camera.lookAt(0, size.y * 0.35, 0);
  }

  /** Машина, що показана (для 3D-кімнати меню), null — ще немає чи сховано. */
  get carScene(): CarScene | null {
    return this.rect ? this.currentScene : null;
  }

  private size = new THREE.Vector2();

  hide(): void {
    this.rect = null;
  }

  /** Номер кадру рендерера, коли полотно стерто без машини (−1 — не стерто). */
  private clearedAt = -1;

  /** Машина показана — вона обертається, меню малює кадри далі. */
  get spinning(): boolean {
    return !!this.rect && !!this.current;
  }

  /** Збільшення кадру понад звичайне (вузьке поле панелі вживаних — машина інакше дрібна). */
  fill = 1;

  /** clear=false — не стирати кадр (друга машина на тому ж екрані, carcompare). */
  render(time: number, clear = true): void {
    const r = this.rect;
    const gl = this.renderer;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const size = gl.getSize(this.size);
    if (size.x !== w || size.y !== h) gl.setSize(w, h, false);
    gl.setScissorTest(false);
    // Порожньо (машини немає): стерти полотно один раз, а не щокадру — якщо відтоді ніхто інший не малював.
    if (!r || !this.current) {
      if (clear && gl.info.render.frame !== this.clearedAt) {
        gl.setClearColor(0x000000, 1);
        gl.clear();
        this.clearedAt = gl.info.render.frame;
      }
      return;
    }
    this.clearedAt = -1;
    if (clear) {
      gl.setClearColor(0x000000, 1);
      gl.clear();
    }
    // Машину могла забрати 3D-кімната (fe/menuRoom.ts) — повернути, вирівняти як при показі.
    if (this.current.parent !== this.holder) {
      // Габарит без відблисків фар і без батька-кімнати (render/feRoom.ts `seatOnFloor`).
      seatOnFloor(this.current);
      this.holder.add(this.current);
    }
    this.holder.rotation.y = time * 0.35;
    this.camera.aspect = r.w / r.h;
    // Кадр підібрано під широке поле швидких перегонів (≈2.3 : 1); у вужчому — відсуваємо (менший zoom).
    this.camera.zoom = Math.min(1, this.camera.aspect / 2.1) * this.fill;
    this.camera.updateProjectionMatrix();
    const y = h - r.y - r.h;
    gl.setViewport(r.x, y, r.w, r.h);
    gl.setScissor(r.x, y, r.w, r.h);
    gl.setScissorTest(true);
    gl.setClearColor(this.background, 1);
    this.scene.background = this.backdropTexture();
    this.currentScene?.glares?.update(this.camera, MENU_CAR_LAMPS);
    gl.render(this.scene, this.camera);
    gl.setScissorTest(false);
    gl.setViewport(0, 0, w, h);
  }

  /** Градієнт тла — текстура 1×64 (кольори без перетворень: у NFS5 ColorManagement вимкнено). */
  private backdropTexture(): THREE.Texture | null {
    const b = this.backdrop;
    if (!b) return null;
    const key = `${b[0]},${b[1]}`;
    if (key !== this.backdropKey || !this.backdropTex) {
      this.backdropTex?.dispose();
      const c = document.createElement('canvas');
      c.width = 1;
      c.height = 64;
      const g = c.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 0, 64);
      const css = (v: number) => `#${v.toString(16).padStart(6, '0')}`;
      grad.addColorStop(0, css(b[0]));
      grad.addColorStop(1, css(b[1]));
      g.fillStyle = grad;
      g.fillRect(0, 0, 1, 64);
      this.backdropTex = new THREE.CanvasTexture(c);
      this.backdropKey = key;
    }
    return this.backdropTex;
  }

  /** Звільнити модель (екран без машини); наступний `show` збере її знову. */
  release(): void {
    this.wanted = '';
    this.rect = null;
    if (!this.current) return;
    this.current.removeFromParent();
    dispose(this.current);
    this.current = null;
    this.currentScene = null;
  }

  destroy(): void {
    this.backdropTex?.dispose();
    this.backdropTex = null;
    if (this.current) dispose(this.current);
    this.current = null;
    this.currentScene = null;
    this.renderer.setScissorTest(false);
  }
}

function dispose(o: THREE.Object3D): void {
  o.traverse((n) => {
    if (n instanceof THREE.Mesh) {
      n.geometry.dispose();
      for (const m of Array.isArray(n.material) ? n.material : [n.material]) {
        // Текстури — теж: кожна зібрана машина має свої, і гортання накопичувало їх у відеопам'яті. Спільні (відблиски)
        // three.js завантажить знову, коли знадобляться.
        for (const t of Object.values(m)) if (t instanceof THREE.Texture) t.dispose();
        m.dispose();
      }
    }
  });
}
