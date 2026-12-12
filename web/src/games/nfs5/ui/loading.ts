/**
 * Екран завантаження заїзду, як в оригіналі (re/notes/nfs5/fe.md, «Екран завантаження й меню паузи»):
 * повний кадр 640×480 з плиток `FEData/Art/era<N>.fsh` (exe: `%sera%d.fsh`; 45 шматків, кожен зі своєю позицією в
 * заголовку FSH): era0 — три 911 (знімок оригіналу з одиночної гонки), era1…3 — машина своєї епохи. Напис
 * «ЗАГРУЖАЮ» (x 223…291, y 466…473) і тло смуги (x 302…425, y 467…472, 49,35,0) намальовано в самій картинці
 * (локалізована графіка рос. видання; `loadscrn.fsh` у ньому — заставка запуску гри, `Loading.fsh` — стара англійська
 * картинка, exe її не вантажить). Порт замальовує напис чорним і пише свій тим самим жовтим (240,180,2), праворуч до
 * x 291; код малює лише заповнення смуги (189,97,0). Кадр — 4 : 3 по центру, поля чорні, як у меню.
 * Ера (0x4a4a70): 0 — одиночна гра, в «Еволюції» — ера кар'єри 1…3 (класична, золота, сучасна). Друга половина
 * завантаження (етап 5 оригіналу; у порту — етап «машини») — розмита `era<N>tr.fsh` і поверх неї з
 * `FEData/TrackArt/<траса>.fsh`: карта (зображення 0), табличка з назвою (1), прапорець старту (2; зворотний напрямок —
 * 3), кожне — у точці зі свого заголовка FSH (поле `extra`, |cx|,|cy|). Factory Driver другої картинки не має.
 * Смуга оригіналу стрибає етапами (12,4 px на етап із 10); у порту — плавно за прочитаними файлами.
 *
 * Прогрес — за справжнім завантаженням: етапи, що їзда повідомляє через `setStatus` (траса → машини → готово), і
 * частка прочитаних файлів усередині етапу. Штучної затримки немає (оригінал на швидкому ПК — менше секунди).
 */
import type { FileSource } from '@shared/source';
import { parseFsh } from '../formats/fsh';
import { parseFfn } from '../formats/ffn';
import { feePath, imageCanvas } from '../fe/assets';
import { FeFont } from '../fe/font';
/** Шрифт напису (`FONT_BUTTON` меню; ГІПОТЕЗА за висотою літер на знімку). */
const FONT = 'Univers11b.ffn';

const W = 640;
const H = 480;
/** Смуга прогресу (координати 640×480, кольори — зі знімка оригіналу). */
const BAR = { x: 302, y: 467, w: 124, h: 6, fill: 'rgb(189,97,0)', back: 'rgb(49,35,0)' };
/** Вшитий напис картинки (замальовується) і правий край свого. */
const BAKED_TEXT = { x: 196, y: 462, w: 102, h: 16 };
const TEXT_RIGHT = 291;
const TEXT_COLOR = 'rgb(240,180,2)';
/** Етапи їзди (`ctx.setStatus`): початок і кінець частки смуги. ГІПОТЕЗА: ваги підібрано за часом читання. */
const STAGES: [RegExp, number, number][] = [
  [/трас/i, 0.04, 0.6],
  [/машин/i, 0.6, 0.97],
];

export interface LoadingScreen {
  /** Джерело файлів, що рахує прочитане (для прогресу). */
  readonly source: FileSource;
  /** Підміна `ctx.setStatus`: етап за текстом; null — завантажено, екран зникає. */
  status(text: string | null): void;
  remove(): void;
}

export interface LoadingOptions {
  /** Картинка 0…3 (`era<N>.fsh`): 0 — одиночна гра, 1…3 — ера кар'єри. */
  era?: number;
  /** Траса (`FEData/TrackArt/<траса>.fsh`) для другої половини; без неї — лише розмита картинка. */
  track?: string;
  reverse?: boolean;
  /** Друга половина (розмита картинка й карта траси); Factory Driver — ні. */
  trackMap?: boolean;
}

/** Файл карти траси в `FEData/TrackArt` (Монако — з великої, скідпеду немає). */
export function trackArtFile(track: string): string | null {
  const t = track.toLowerCase();
  if (/^monaco[1-5]$/.test(t)) return `Monaco${t.slice(-1)}.fsh`;
  return TRACK_ART.includes(t) ? `${t}.fsh` : null;
}
const TRACK_ART = ['alps', 'autobahn', 'canyon', 'castle', 'coastal', 'farmland', 'foothills', 'forest', 'industrial'];

export function createLoadingScreen(source: FileSource, label: string, o: LoadingOptions = {}): LoadingScreen {
  const era = Math.max(0, Math.min(3, (o.era ?? 0) | 0));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  canvas.className = 'nfs5-loading';
  const style = document.createElement('style');
  style.textContent = `.nfs5-loading { position: fixed; inset: 0; width: 100vw; height: 100vh; height: 100dvh; z-index: 60;
    background: #000; object-fit: contain; image-rendering: auto; pointer-events: none; }`;
  document.head.append(style);
  document.body.append(canvas);
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);

  let started = 0;
  let done = 0;
  let stage: [number, number] = [0, 0.04];
  let stageStart = { started: 0, done: 0 };
  let shown = 0;
  let removed = false;
  let back: HTMLCanvasElement | null = null;
  /** Друга половина: розмита картинка з картою (готується наперед, показується з етапом «машини»). */
  let second: Promise<HTMLCanvasElement | null> | null = null;
  let font: FeFont | null = null;
  const tiles = async (name: string, art?: string): Promise<HTMLCanvasElement> => {
    const fsh = parseFsh(await source.read(feePath('Art', name)));
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const cg = c.getContext('2d')!;
    for (const im of fsh.images) cg.drawImage(imageCanvas(im), im.x, im.y);
    if (art) {
      const map = parseFsh(await source.read(feePath('TrackArt', art)));
      for (const i of [0, 1, o.reverse ? 3 : 2]) {
        const im = map.images[i];
        if (im) cg.drawImage(imageCanvas(im), Math.abs(im.extra[0]), Math.abs(im.extra[1]));
      }
    }
    return c;
  };

  const progress = () => {
    const s = started - stageStart.started;
    const d = done - stageStart.done;
    // Частка прочитаного в етапі; поки читань мало — обережно (асимптота), щоб смуга не стрибала назад.
    const f = s > 0 ? (d / s) * (1 - Math.exp(-s / 6)) : 0;
    shown = Math.max(shown, stage[0] + (stage[1] - stage[0]) * Math.min(1, f));
    return shown;
  };
  const draw = () => {
    if (removed) return;
    if (back) g.drawImage(back, 0, 0);
    else {
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
    }
    g.fillStyle = '#000';
    g.fillRect(BAKED_TEXT.x, BAKED_TEXT.y, BAKED_TEXT.w, BAKED_TEXT.h);
    if (font) {
      const tw = font.measure(label);
      font.draw(g, label, TEXT_RIGHT - tw, BAR.y + BAR.h / 2 - Math.round(font.height / 2), TEXT_COLOR);
    }
    g.fillStyle = BAR.back;
    g.fillRect(BAR.x, BAR.y, BAR.w, BAR.h);
    g.fillStyle = BAR.fill;
    g.fillRect(BAR.x, BAR.y, Math.round(BAR.w * progress()), BAR.h);
  };
  let frame = 0;
  const tick = () => {
    draw();
    if (!removed) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  // Картинка й шрифт — до лічильника читань (вони не частина завантаження заїзду).
  void (async () => {
    try {
      const first = await tiles(`era${era}.fsh`);
      // Етап «машини» міг настати раніше, ніж перша картинка — тоді вона вже не потрібна.
      if (!back) back = first;
    } catch {
      // Без картинки — чорне тло з написом і смугою.
    }
    try {
      font = new FeFont(parseFfn(await source.read(feePath('Art', FONT))));
    } catch {
      font = null;
    }
    draw();
  })();

  const counted: FileSource = {
    read(path) {
      started++;
      const p = source.read(path);
      p.then(() => done++, () => done++);
      return p;
    },
  };

  const remove = () => {
    if (removed) return;
    removed = true;
    cancelAnimationFrame(frame);
    canvas.remove();
    style.remove();
  };

  return {
    source: counted,
    status(text) {
      if (text === null) {
        shown = 1;
        stage = [1, 1];
        draw();
        // Перший кадр їзди компілює шейдери — екран тримаємо, доки він не намальований (два кадри).
        requestAnimationFrame(() => requestAnimationFrame(remove));
        return;
      }
      const st = STAGES.find(([re]) => re.test(text));
      if (st === STAGES[1] && o.trackMap !== false && !second) {
        const art = o.track ? trackArtFile(o.track) : null;
        second = tiles(`era${era}tr.fsh`, art ?? undefined).catch(() => null);
        void second.then((c) => {
          if (c) back = c;
        });
      }
      if (st && st[1] >= stage[0]) {
        progress();
        stage = [Math.max(st[1], shown), st[2]];
        stageStart = { started, done };
      }
    },
    remove,
  };
}
