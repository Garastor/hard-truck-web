/**
 * Курсори гаража меню з `FEData/Art/Pointer.fsh` (Docs/nfs5/look.md §10ж; вибір — 0x4c0990, малювання — 0x4e1c90):
 * дверцята — рука `grab` (кадри 28–33), капот і багажник — рука `Lift` (10–15), відчинені дверцята — лупа `magP`
 * («+», у салон), у салоні — `mags` («−», назовні). Рука анімується 4 такти (1/32 с) на кадр: натиснули — вперед до
 * останнього кадру, відпустили — назад до першого. Курсор малюється лівим верхнім кутом у точці миші (ГІПОТЕЗА: лише
 * `pick` оригінал зсуває на −6; поле «центр» заголовків FSH кодом не перевірено). На телефоні курсорів немає — лише дотик.
 */
import { parseFsh, type Fsh } from '../formats/fsh';
import type { DoorCursor as GarageCursor } from '../render/carDoors';
import { playSfx } from './sfx';

export type { GarageCursor };

const NAMES: Record<GarageCursor, string> = { door: 'grab', lift: 'Lift', roof: 'Poin', zoomIn: 'magP', zoomOut: 'mags' };
/** Секунд на кадр руки (4 такти по 1/128 с). */
const FRAME_S = 4 / 128;

export interface GarageCursors {
  /** CSS-рядок курсора, `frame` — кадр анімації (лупа — один кадр). */
  css(kind: GarageCursor, frame?: number): string;
  frames(kind: GarageCursor): number;
}

export function garageCursors(fsh: Fsh): GarageCursors {
  const sets = new Map<GarageCursor, string[]>();
  for (const kind of Object.keys(NAMES) as GarageCursor[]) {
    sets.set(
      kind,
      fsh.images
        .filter((im) => im.name === NAMES[kind])
        .map((im) => {
          const c = document.createElement('canvas');
          c.width = im.width;
          c.height = im.height;
          c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(im.rgba), im.width, im.height), 0, 0);
          return `url(${c.toDataURL('image/png')}) 0 0, auto`;
        }),
    );
  }
  return {
    css: (kind, frame = 0) => {
      const list = sets.get(kind) ?? [];
      return list.length ? list[Math.max(0, Math.min(list.length - 1, frame))] : '';
    },
    frames: (kind) => sets.get(kind)?.length ?? 0,
  };
}

/**
 * Під'єднати 3D-машину гаража до вікна меню: курсори (миша) і натискання поза кнопками (миша й дотик), звуки
 * дверцят, капота й багажника.
 */
export function attachGarage(
  view: { scene3d: { hover(x: number, y: number): string | null; tap(x: number, y: number, touch: boolean): void; drag?(dx: number, dy: number): void; release?(): void } | null },
  room: { hover(x: number, y: number): GarageCursor | null; tap(x: number, y: number): void; drag(dx: number, dy: number): void; release(): void; onSound: ((slot: number) => void) | null },
  source: { read(path: string): Promise<Uint8Array> },
): void {
  let cursors: GarageCursors | null = null;
  void source
    .read('FEData/Art/Pointer.fsh')
    .then((raw) => (cursors = garageCursors(parseFsh(raw))))
    .catch(() => {});
  room.onSound = (slot) => playSfx(slot);
  // Натискання: рука йде вперед до останнього кадру, потім назад (відпускання в порту — одразу після натискання).
  let press: { kind: GarageCursor; t0: number } | null = null;
  const frame = (kind: GarageCursor): number => {
    const n = cursors?.frames(kind) ?? 0;
    if (!press || press.kind !== kind || n < 2) return 0;
    const f = Math.floor((performance.now() - press.t0) / 1000 / FRAME_S);
    if (f >= 2 * (n - 1)) {
      press = null;
      return 0;
    }
    return f < n ? f : 2 * (n - 1) - f;
  };
  view.scene3d = {
    hover: (x, y) => {
      const kind = room.hover(x, y);
      if (!kind) return null;
      return cursors?.css(kind, frame(kind)) || 'pointer';
    },
    tap: (x, y) => {
      const kind = room.hover(x, y);
      room.tap(x, y);
      if (kind === 'door' || kind === 'lift' || kind === 'roof') press = { kind, t0: performance.now() };
    },
    drag: (dx, dy) => room.drag(dx, dy),
    release: () => room.release(),
  };
}
