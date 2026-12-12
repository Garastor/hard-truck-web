/**
 * 3D-кімната за овалом меню (`room=` секції 0 макета; кімнати збирає `render/feRoom.ts` сесії «Вигляд», Docs/nfs5/look.md
 * §10а). Тут — лише під'єднання до меню: зміна кімнати з згасанням, машина, зала трас, ролик кімнати перемоги, кадр у
 * весь екран (макет меню — 4:3 по центру).
 *
 * - `room=` порожнє — лишається поточна кімната; `ID_NONE` — кімнату гасимо й прибираємо (оригінал, 0x4e0d90).
 * - Зміна кімнати: стара гасне за `FADE_S`, потім збирається нова й розгоряється так само (*гіпотеза*: оригінал гасить за
 *   512 одиниць рівня, швидкість рівня не з'ясовано).
 * - Машина — та сама група, що будує `Car3d` (поле `NFS5.3DCAR`); кімната забирає її собі, `Car3d` повертає назад, коли
 *   кімнати немає.
 */
import * as THREE from 'three';
import type { FileSource } from '@shared/source';
import { parseFsh } from '../formats/fsh';
import type { CarScene } from '../render/crpScene';
import type { DoorCursor } from '../render/carDoors';
import { buildRoom, type FeRoom, type RoomId } from '../render/feRoom';

/** Тривалість згасання (і розгоряння) кімнати, с (*гіпотеза*). */
export const FADE_S = 0.3;
/** Повторні спроби зібрати кімнату після помилки (читання файлів, втрата контексту WebGL): кількість і пауза, с. */
const RETRIES = 5;
const RETRY_S = 1.5;
/** Сторінка кімнати перемоги, на яку йде ролик (look.md §6н: img2, сторінка 5). */
const VICTORY_MOVIE_PAGE = 5;

const ROOM_IDS: RoomId[] = ['ID_GARAGE', 'ID_FACTORY', 'ID_VICTORY', 'ID_DEALER', 'ID_TRACK', 'ID_NONE'];

/** `room=` з макета → id кімнати; порожнє чи невідоме — null (лишити поточну). */
export function roomOf(value: string | undefined): RoomId | null {
  const v = (value ?? '').trim().toUpperCase();
  return (ROOM_IDS as string[]).includes(v) ? (v as RoomId) : null;
}

export class MenuRoom {
  private room: FeRoom | null = null;
  /** Кімната, яку треба показати (може ще збиратися). */
  private wanted: RoomId = 'ID_NONE';
  private building: Promise<void> | null = null;
  /** Невдалих спроб поспіль для `wanted`. */
  private failures = 0;
  /** −1 — гасне, +1 — розгоряється, 0 — стоїть. */
  private fading = 0;
  private car: CarScene | null = null;
  private carKey: unknown = null;
  private trackArt = '';
  private trackIndex: number | null = null;
  private movieCanvases: { canvas: HTMLCanvasElement; tex: THREE.Texture }[] = [];
  private last = 0;
  /** Ролик кімнати перемоги: поточний кадр (null — немає). */
  movieFrame: (() => CanvasImageSource | null) | null = null;
  /** Час останнього кадру кімнати, мс (налагодження). */
  frameMs = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private source: FileSource,
  ) {}

  /** Id кімнати, що зараз показана (null — немає). */
  get id(): RoomId | null {
    return this.room?.id ?? null;
  }

  /** Чи займає кімната екран (зокрема гасне чи ще збирається) — меню має бути прозорим. */
  get active(): boolean {
    return this.wanted !== 'ID_NONE' || this.room !== null;
  }

  /** Новий екран: `room=` макета (null — лишити як є). */
  setScreen(id: RoomId | null): void {
    if (id === null || id === this.wanted) return;
    this.wanted = id;
    this.failures = 0;
    if (this.room && this.room.id !== id) this.fading = -1;
    else if (!this.room) void this.build();
  }

  /** Машина в кімнаті (`key` — що саме: та сама — нічого), `index`/`dir` — салон. */
  setCar(car: CarScene | null, key: unknown, opts?: { index?: number; dir?: -1 | 0 | 1 }): void {
    if (key === this.carKey && car === this.car) return;
    this.car = car;
    this.carKey = key;
    this.room?.setCar(car, opts);
  }

  /** Зала трас: траса з картинками `TrackArt/<art>.fsh`; номер траси — для повороту стін (±1). */
  setTrack(art: string, index: number): void {
    const room = this.room;
    if (!room || room.id !== 'ID_TRACK') return;
    if (this.trackIndex !== null && index !== this.trackIndex) room.turn(index > this.trackIndex ? 1 : -1);
    this.trackIndex = index;
    if (art === this.trackArt) return;
    this.trackArt = art;
    void this.source
      .read(`FEData/TrackArt/${art}.fsh`)
      .then((raw) => this.room === room && this.trackArt === art && room.setTrackArt(parseFsh(raw)))
      .catch(() => {});
  }

  /** Звук події гаража (слот `fesfx.bnk`). */
  onSound: ((slot: number) => void) | null = null;
  /** `Car.Roof` (дах складено) для гаража — задає fe/index.ts. */
  roof: { get(): boolean; set(down: boolean): void } | null = null;

  /** Гараж: курсор над точкою макета 640×480, null — звичайний. */
  hover(x: number, y: number): DoorCursor | null {
    const room = this.ready();
    return room ? room.hover(x, y) : null;
  }

  /** Гараж: натискання в точці макета — дверцята, капот, багажник, лупа. */
  tap(x: number, y: number): void {
    this.ready()?.tap(x, y);
  }

  /** Перетягування камери кімнати (пікселі макета) і відпускання — render/feRoom.ts `drag`/`release`. */
  drag(dx: number, dy: number): void {
    this.ready()?.drag(dx, dy);
  }

  release(): void {
    this.room?.release();
  }

  /** Кімната, що вже розгорілася (під час згасання й збирання — без інтерактиву). */
  private ready(): FeRoom | null {
    const room = this.room;
    if (!room || this.fading !== 0 || room.fade < 1) return null;
    room.onSound = this.onSound;
    room.roof = this.roof;
    return room;
  }

  private async build(): Promise<void> {
    if (this.building) return this.building;
    const id = this.wanted;
    this.building = (async () => {
      // Спершу віддати керування: для `ID_NONE` далі немає жодного await, і `this.building = null` нижче спрацювало б
      // раніше за це присвоєння — у `building` назавжди лишився б виконаний промис, і кімнати більше не збиралися б
      // (гараж ставав чорним після першого ж екрана без кімнати).
      await Promise.resolve();
      let failed = false;
      const room = id === 'ID_NONE' ? null : await buildRoom(this.source, id).catch((e: unknown) => {
        failed = true;
        console.warn(`Кімната меню ${id} не зібралася (спроба ${this.failures + 1}):`, e);
        return null;
      });
      this.building = null;
      // Помилка — ще кілька спроб (гараж має бути завжди, без пласкої картинки).
      if (failed && this.wanted === id && this.failures < RETRIES) {
        this.failures++;
        setTimeout(() => this.wanted === id && !this.room && void this.build(), RETRY_S * 1000);
        return;
      }
      if (!failed) this.failures = 0;
      if (this.wanted !== id) {
        room?.dispose();
        if (!this.room) void this.build();
        return;
      }
      this.room = room;
      this.trackArt = '';
      this.trackIndex = null;
      this.movieCanvases = [];
      if (!room) return;
      room.fade = 0;
      this.fading = 1;
      if (this.car) room.setCar(this.car);
      if (id === 'ID_VICTORY') {
        room.scene.traverse((o) => {
          const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          if (!(o as THREE.Mesh).isMesh || mat?.userData?.page !== VICTORY_MOVIE_PAGE || !mat.map) return;
          const canvas = mat.map.image as HTMLCanvasElement | undefined;
          if (canvas && 'getContext' in canvas && !this.movieCanvases.some((m) => m.tex === mat.map))
            this.movieCanvases.push({ canvas, tex: mat.map });
        });
      }
    })();
    return this.building;
  }

  private drop(): void {
    const room = this.room;
    this.room = null;
    if (!room) return;
    // Машина належить Car3d — не віддавати її на знищення разом з кімнатою.
    room.setCar(null);
    room.dispose();
  }

  /**
   * Кадр: кімната на весь екран; `rect` — прямокутник макета 640×480 × s (CSS-пікселі), за ним — поле зору. false — малювати нічого (кімнати немає чи вона ще
   * збирається; тоді викликач стирає кадр сам).
   */
  render(time: number, rect: { x: number; y: number; s: number }): boolean {
    const dt = this.last ? Math.min(0.1, Math.max(0, time - this.last)) : 0;
    this.last = time;
    if (this.fading < 0 && this.room) {
      this.room.fade = Math.max(0, this.room.fade - dt / FADE_S);
      if (this.room.fade <= 0) {
        this.fading = 0;
        this.drop();
        void this.build();
      }
    } else if (this.fading > 0 && this.room) {
      this.room.fade = Math.min(1, this.room.fade + dt / FADE_S);
      if (this.room.fade >= 1) this.fading = 0;
    }
    const room = this.room;
    if (!room) return false;
    const t0 = performance.now();
    room.update(dt);
    const frame = this.movieCanvases.length ? this.movieFrame?.() : null;
    if (frame) {
      for (const m of this.movieCanvases) {
        m.canvas.getContext('2d')!.drawImage(frame, 0, 0, m.canvas.width, m.canvas.height);
        m.tex.needsUpdate = true;
      }
    }
    const gl = this.renderer;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const size = gl.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) gl.setSize(w, h, false);
    gl.setScissorTest(false);
    gl.setClearColor(0x000000, 1);
    gl.clear();
    // Кімната — на весь екран (як заїзд), макет меню лишається 4:3 по центру: вертикальне поле зору кімнати (FOV
    // оригіналу на висоту 480) розширюємо на поля зверху й знизу, з боків сцена просто продовжується.
    const cam = room.camera;
    const fov = cam.fov;
    const rh = 480 * rect.s;
    const k = rh > 0 ? h / rh : 1;
    cam.fov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * k) * 180) / Math.PI;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    gl.setViewport(0, 0, w, h);
    room.render(gl);
    cam.fov = fov;
    this.frameMs = performance.now() - t0;
    return true;
  }

  destroy(): void {
    this.wanted = 'ID_NONE';
    this.drop();
  }
}
