/**
 * Ресурси меню NFS5 з FEData: картинки FSH (як canvas), шрифти .ffn, макети .lay, рядки, бази машин і трас.
 * Імена в макетах — у довільному регістрі (`SPINArrw.fsh` при файлі `SpinARRW.fsh`): шлях шукається в
 * `NFS5_MENU_FILES` без урахування регістру (на телефоні файли лежать під канонічними іменами).
 */
import type { FileSource } from '@shared/source';
import { NFS5_MENU_FILES } from '../files';
import { parseFsh, type Fsh, type FshImage } from '../formats/fsh';
import { parseFfn } from '../formats/ffn';
import { parseLay, type Layout } from '../formats/lay';
import { parseLoc, type Loc } from '../formats/loc';
import { parseCarDb, type CarRecord } from '../formats/carDb';
import { parseTrackDb, type TrackRecord } from '../formats/trackDb';
import { parsePrt, type PartRecord } from '../formats/prt';
import { withDonorParts } from './repair';
import { FeFont } from './font';

const CANON = new Map(NFS5_MENU_FILES.map((p) => [p.toLowerCase(), p]));

/** Канонічний шлях файлу FEData (`Art`, `porsche.fsh` → `FEData/Art/porsche.fsh`). */
export function feePath(dir: string, name: string): string {
  const p = `FEData/${dir}/${name}`;
  return CANON.get(p.toLowerCase()) ?? p;
}

export interface FeShape {
  image: FshImage;
  canvas: HTMLCanvasElement;
}

export class FeShapes {
  private canvases = new Map<number, HTMLCanvasElement>();
  constructor(readonly fsh: Fsh) {}
  get count(): number {
    return this.fsh.images.length;
  }
  get(i: number): FeShape | null {
    const image = this.fsh.images[i];
    if (!image) return null;
    let canvas = this.canvases.get(i);
    if (!canvas) {
      canvas = imageCanvas(image);
      this.canvases.set(i, canvas);
    }
    return { image, canvas };
  }
  /** Пам'ять (налагодження): декодовані пікселі FSH і канви, байти. */
  bytes(): { rgba: number; canvases: number } {
    let rgba = 0;
    for (const im of this.fsh.images) rgba += im.rgba.byteLength;
    let canvases = 0;
    for (const c of this.canvases.values()) canvases += c.width * c.height * 4;
    return { rgba, canvases };
  }
}

export function imageCanvas(im: FshImage): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, im.width);
  c.height = Math.max(1, im.height);
  const g = c.getContext('2d')!;
  const data = g.createImageData(c.width, c.height);
  data.data.set(im.rgba.subarray(0, data.data.length));
  g.putImageData(data, 0, 0);
  return c;
}

export class FeAssets {
  private cache = new Map<string, Promise<unknown>>();
  loc!: Loc;
  cars!: CarRecord[];
  tracks!: TrackRecord[];
  /** Деталі `nfs5.prt` і копії для 959/928 (ремонт; fe/repair.ts `withDonorParts`). */
  parts!: PartRecord[];

  constructor(readonly source: FileSource) {}

  async init(): Promise<void> {
    [this.loc, this.cars, this.tracks, this.parts] = await Promise.all([
      this.read('Locale', 'festrings.loc').then(parseLoc),
      this.read('Data', 'nfs5.car').then(parseCarDb),
      this.read('Data', 'nfs5.trk').then(parseTrackDb),
      this.read('Data', 'nfs5.prt').then((d) => withDonorParts(parsePrt(d))),
    ]);
  }

  read(dir: string, name: string): Promise<Uint8Array> {
    return this.source.read(feePath(dir, name));
  }

  private once<T>(key: string, make: () => Promise<T>): Promise<T> {
    let p = this.cache.get(key) as Promise<T> | undefined;
    if (!p) {
      p = make();
      this.cache.set(key, p);
      p.catch(() => this.cache.delete(key));
    }
    return p;
  }

  shapes(name: string, dir = 'Art'): Promise<FeShapes> {
    const key = `fsh:${dir}/${name.toLowerCase()}`;
    return this.once(key, async () => {
      const sh = new FeShapes(parseFsh(await this.read(dir, name)));
      this.loaded.set(key, sh);
      return sh;
    });
  }

  /** Забути FSH (пікселі й канви звільнить збирач сміття, коли більше ніхто не тримає): хроніка — сотні файлів. */
  forgetShapes(name: string, dir = 'Art'): void {
    const key = `fsh:${dir}/${name.toLowerCase()}`;
    this.cache.delete(key);
    this.loaded.delete(key);
  }

  /** Завантажені FSH (для заміру пам'яті). */
  private loaded = new Map<string, FeShapes>();

  /** Пам'ять FSH (налагодження, `window.nfs5menu.stats()`): файлів, МБ пікселів і канв. */
  stats(): { fsh: number; rgbaMB: number; canvasMB: number } {
    let rgba = 0;
    let canvases = 0;
    for (const sh of this.loaded.values()) {
      const b = sh.bytes();
      rgba += b.rgba;
      canvases += b.canvases;
    }
    return { fsh: this.loaded.size, rgbaMB: +(rgba / 2 ** 20).toFixed(1), canvasMB: +(canvases / 2 ** 20).toFixed(1) };
  }

  font(name: string): Promise<FeFont> {
    return this.once(`ffn:${name.toLowerCase()}`, async () => new FeFont(parseFfn(await this.read('Art', name))));
  }

  layout(name: string): Promise<Layout> {
    const file = /\.lay$/i.test(name) ? name : `${name}.lay`;
    return this.once(`lay:${file.toLowerCase()}`, async () => parseLay(await this.read('Layouts', file)));
  }
}
