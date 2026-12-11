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
  /** Деталі `nfs5.prt` (ремонт; fe/repair.ts). */
  parts!: PartRecord[];

  constructor(readonly source: FileSource) {}

  async init(): Promise<void> {
    [this.loc, this.cars, this.tracks, this.parts] = await Promise.all([
      this.read('Locale', 'festrings.loc').then(parseLoc),
      this.read('Data', 'nfs5.car').then(parseCarDb),
      this.read('Data', 'nfs5.trk').then(parseTrackDb),
      this.read('Data', 'nfs5.prt').then(parsePrt),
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
    return this.once(`fsh:${dir}/${name.toLowerCase()}`, async () => new FeShapes(parseFsh(await this.read(dir, name))));
  }

  font(name: string): Promise<FeFont> {
    return this.once(`ffn:${name.toLowerCase()}`, async () => new FeFont(parseFfn(await this.read('Art', name))));
  }

  layout(name: string): Promise<Layout> {
    const file = /\.lay$/i.test(name) ? name : `${name}.lay`;
    return this.once(`lay:${file.toLowerCase()}`, async () => parseLay(await this.read('Layouts', file)));
  }
}
