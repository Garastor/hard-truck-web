/**
 * Програвач роликів EA MAD (formats/mad.ts) для меню: кадри — у canvas (YUV → RGB у JS), звук — EA-XA R1
 * (formats/asf.ts) через Web Audio. Під'єднується до меню одним викликом: `setMoviePlayer(moviePlayer(source))`
 * (fe/movies.ts).
 *
 * Годинник — звук, коли AudioContext працює; інакше (без звуку, `muted`, контекст ще заблоковано браузером до
 * першого дотику) — час сторінки. Відлік — від першого виклику `frame()` після завантаження, а не від самого
 * завантаження: ролик, прочитаний заздалегідь (вступ меню), починається з першого кадру, коли його справді показують.
 *
 * Пам'ять: файли до CACHE_LIMIT (логотип, ролики ер в овалі) кешуються між запусками; більші (вступ 25 МБ,
 * хроніка 9–20 МБ) тримає лише сам ролик, і `stop()` усе звільняє (файл, декодер, кадр, звук). Кадри декодуються ліниво у `frame()`: до кадру, що відповідає годиннику, не більше
 * MAX_CATCHUP за виклик (кадри з рухом залежать від попереднього, пропускати декодування не можна).
 */
import type { FileSource } from '@shared/source';
import { decodeAsf } from '../formats/asf';
import { MadDecoder, madAudio, parseMad, yuvToRgba } from '../formats/mad';

export interface MovieHandle {
  frame(): CanvasImageSource | null;
  readonly ended: boolean;
  stop(): void;
}

export interface MovieOptions {
  loop?: boolean;
  muted?: boolean;
}

/** Скільки кадрів декодувати за один виклик `frame()`, якщо відстали (решту — наступними викликами). */
const MAX_CATCHUP = 4;

let audioCtx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (!audioCtx) {
    try {
      // Старіші iOS Safari — лише `webkitAudioContext`.
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    } catch {
      return null;
    }
    const resume = () => {
      if (audioCtx?.state === 'suspended') void audioCtx.resume();
    };
    for (const t of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(t, resume, { capture: true });
  }
  return audioCtx;
}

/**
 * Годинник сторінки без часу, коли вкладка була схована (застосунок згорнуто): ролик стоїть на паузі й іде далі з
 * того ж місця, а не перескакує вперед (кадри тоді не малюються й не декодуються — rAF стоїть).
 */
let hiddenTotal = 0;
let hiddenSince = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenSince = performance.now();
    else if (hiddenSince) {
      hiddenTotal += performance.now() - hiddenSince;
      hiddenSince = 0;
    }
  });
}
export const pageNow = (): number => performance.now() - hiddenTotal - (hiddenSince ? performance.now() - hiddenSince : 0);

/** Кеш прочитаних файлів (ролик ери в овалі перезапускається часто); великі файли не кешуються. */
const files = new Map<string, Promise<Uint8Array>>();
const CACHE_LIMIT = 5 << 20;

/** Програвач для `setMoviePlayer` (fe/movies.ts). */
export function moviePlayer(source: FileSource): (path: string, opts: MovieOptions) => MovieHandle {
  return (path, opts) => playMovie(source, path, opts);
}

/** Почати ролик `path` (відносно кореня гри). Поки файл вантажиться, `frame()` — null. */
export function playMovie(source: FileSource, path: string, opts: MovieOptions = {}): MovieHandle {
  let stopped = false;
  let ended = false;
  let canvas: HTMLCanvasElement | null = null;
  let draw: CanvasRenderingContext2D | null = null;
  let image: ImageData | null = null;
  let dec: MadDecoder | null = null;
  let shown = -1;
  let wallStart = 0;
  let sound: { buffer: AudioBuffer; node: AudioBufferSourceNode | null; at: number } | null = null;

  let pending = files.get(path);
  if (!pending) {
    pending = source.read(path);
    files.set(path, pending);
    pending.catch(() => files.delete(path));
  }
  pending
    .then((data) => {
      if (data.length > CACHE_LIMIT) files.delete(path);
      if (stopped) return;
      const mad = parseMad(data);
      dec = new MadDecoder(data, mad);
      canvas = document.createElement('canvas');
      canvas.width = mad.width;
      canvas.height = mad.height;
      draw = canvas.getContext('2d');
      image = draw ? draw.createImageData(mad.width, mad.height) : null;
      wallStart = 0;
      // Звук — необов'язковий: будь-яка помилка (iOS Safari не створює буфер з частотою ролика, звук заблоковано,
      // зіпсований потік) — ролик іде без звуку з годинником сторінки, а не зупиняється.
      try {
        const ctx = opts.muted ? null : audio();
        const stream = ctx ? madAudio(data, mad) : null;
        if (ctx && stream) {
          // Одразу в канали буфера, без проміжної копії.
          let buffer: AudioBuffer | null = null;
          decodeAsf(stream, (info) => {
            buffer = ctx.createBuffer(info.channels, Math.max(1, info.samples), info.rate);
            return Array.from({ length: info.channels }, (_, i) => buffer!.getChannelData(i));
          });
          if (buffer) sound = { buffer, node: null, at: 0 };
        }
      } catch (e) {
        console.warn(`NFS5: звук ролика ${path} вимкнено`, e);
        sound = null;
      }
    })
    .catch((e) => {
      console.warn(`NFS5: ролик ${path} не відтворено`, e);
      ended = true;
    });

  /** Час ролика, с. Звук запускається, щойно контекст працює, — з поточного місця. */
  const clock = (): number => {
    const wall = (pageNow() - wallStart) / 1000;
    if (!sound || !audioCtx) return wall;
    if (!sound.node) {
      if (audioCtx.state !== 'running') return wall;
      const offset = wall;
      if (offset < sound.buffer.duration) {
        try {
          const node = audioCtx.createBufferSource();
          node.buffer = sound.buffer;
          node.connect(audioCtx.destination);
          node.start(0, offset);
          sound.node = node;
          sound.at = audioCtx.currentTime - offset;
        } catch {
          sound = null;
          return wall;
        }
      } else return wall;
    }
    return audioCtx.currentTime - sound.at;
  };

  const restart = () => {
    dec?.rewind();
    shown = -1;
    wallStart = pageNow();
    if (sound) {
      try {
        sound.node?.stop();
      } catch {
        /* уже зупинено */
      }
      sound.node = null;
    }
  };

  return {
    frame() {
      if (stopped || !dec || !canvas || !draw || !image) return canvas;
      if (!wallStart) wallStart = pageNow();
      const mad = dec.mad;
      let want = Math.floor(clock() / mad.frameTime);
      if (want >= mad.frames.length) {
        if (opts.loop) {
          restart();
          want = 0;
        } else {
          // Ролик скінчився: лишити останній кадр, а декодер (з файлом), буфер кадру й звук — звільнити одразу.
          ended = true;
          dec = null;
          image = null;
          sound = null;
          return canvas;
        }
      }
      let f = null;
      for (let k = 0; k < MAX_CATCHUP && dec.frame <= want; k++) f = dec.next();
      if (f && dec.frame - 1 !== shown) {
        shown = dec.frame - 1;
        yuvToRgba(f, mad.width, mad.height, image.data);
        draw.putImageData(image, 0, 0);
      }
      return shown >= 0 ? canvas : null;
    },
    get ended() {
      return ended;
    },
    stop() {
      stopped = true;
      ended = true;
      try {
        sound?.node?.stop();
      } catch {
        /* уже зупинено */
      }
      // Звільнити все: файл (його тримає декодер), кадр, звук.
      sound = null;
      dec = null;
      image = null;
      draw = null;
      if (canvas) canvas.width = canvas.height = 0;
      canvas = null;
    },
  };
}
