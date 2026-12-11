import type { FileSource } from '@shared/source';
import { parseFsh, type Fsh, type FshImage } from '../formats/fsh';
import { parseFfn } from '../formats/ffn';
import { FeFont } from '../fe/font';
import type { CarGauges, DialSpec } from '../formats/carGauges';

/**
 * Табло заїзду з `GameData/DashHud` (re/notes/nfs5/look.md §6ж, реверс 0x41e170, 0x4212a0, 0x421650, 0x42e710,
 * 0x42f3a0, 0x431ef0). Віджети й розміри — `Config 1` шаблону `FEData/Data/nfs5-1.hud` (екран 640×480):
 * тахометр 128×128, спідометр 128×128, передача 85×35, швидкість цифрами, час 73×35, місце 138×15, мінікарта 120×120.
 * Шкали — `tach.fsh`/`speedK.fsh`/`speedM.fsh` (нічні `*N` — у PU ночі немає) за стилем машини (`nfs5.car`, див.
 * formats/carGauges.ts), підкладка `circletach`, стрілки `needle`/`needle2` за стилем, ковпачок — кадр 5.
 * Кут стрілки для значення i (поділка): θ = start + (N − 1 − i)·крок (°, y угору) — нуль ліворуч, хід за годинниковою.
 * Цифри — колір DISPLAYCOLORS 0 (бурштиновий 0xCCFAB400), панелі — 0x80000080.
 *
 * Відступи від оригіналу: підписи українською (`hud.loc` у цій копії — російською); на телефоні (вузький екран чи
 * сенсорний ввід) шкали внизу по центру, щоб не закривати кнопок у кутах (в оригіналі — праворуч унизу);
 * мінікарта — ламана зі слайсів траси (оригінал — вузли й гілки, 0x432230), масштаб — ГІПОТЕЗА.
 */
export interface HudOptions {
  gauges: CarGauges;
  units?: 'kmh' | 'mph';
  /** Центри слайсів траси (formats/slices.ts) — для мінікарти; без них — без карти. */
  slices?: Float32Array | null;
  /** Макет: 'phone' — шкали внизу по центру; 'original' — як `Config 1`; без значення — за екраном. */
  layout?: 'phone' | 'original';
}

export interface HudCar {
  x: number;
  z: number;
  /** Курс, рад (кут повороту машини навколо Y у порту). */
  heading: number;
  /** CSS-колір. */
  color?: string;
}

export interface HudInput {
  /** Швидкість, м/с. */
  speed: number;
  rpm: number;
  /** −1 — задня, 0 — нейтраль, 1… — передачі. */
  gear: number;
  place?: number;
  cars?: number;
  lap?: number;
  laps?: number;
  /** Час заїзду (кола), с. */
  time?: number;
  /** Машина гравця й суперники — для мінікарти (світові координати порту). */
  player?: HudCar;
  others?: HudCar[];
}

export interface Hud {
  element: HTMLCanvasElement;
  update(s: HudInput): void;
  dispose(): void;
}

const AMBER = 'rgba(250,180,0,0.8)';
const PANEL = 'rgba(0,0,128,0.5)';
const LABEL = 'rgb(180,180,180)';

function imageCanvas(im: FshImage): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = im.width;
  c.height = im.height;
  const ctx = c.getContext('2d')!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(im.rgba), im.width, im.height), 0, 0);
  return c;
}

const pick = (f: Fsh, i: number) => (f.images[i] ? imageCanvas(f.images[i]) : null);

interface Dial {
  face: HTMLCanvasElement | null;
  under: HTMLCanvasElement | null;
  needle: HTMLCanvasElement | null;
  cap: HTMLCanvasElement | null;
  spec: DialSpec;
}

/** Табло; додати `element` у документ (поверх полотна гри), щокадру — `update`. */
export async function createHud(source: FileSource, opts: HudOptions): Promise<Hud> {
  const read = async (f: string) => parseFsh(await source.read(`DashHud/${f}`));
  const units = opts.units ?? 'kmh';
  const [tach, speed, needleT, needleS, circle, big, small] = await Promise.all([
    read('tach.fsh'),
    read(units === 'kmh' ? 'speedK.fsh' : 'speedM.fsh'),
    read('needle.fsh'),
    read('needle2.fsh'),
    read('circletach.fsh'),
    source.read('DashHud/UniversC12b.ffn').then((d) => new FeFont(parseFfn(d))),
    source.read('DashHud/unviers9b.ffn').then((d) => new FeFont(parseFfn(d))),
  ]);
  const under = pick(circle, 0);
  const sSpec = units === 'kmh' ? opts.gauges.kmh : opts.gauges.mph;
  const dials: { tach: Dial; speed: Dial } = {
    tach: { face: pick(tach, opts.gauges.tach.style), under, needle: pick(needleT, opts.gauges.tach.needle), cap: pick(needleT, 5), spec: opts.gauges.tach },
    speed: { face: pick(speed, sSpec.style), under, needle: pick(needleS, sSpec.needle), cap: pick(needleS, 5), spec: sSpec },
  };
  const map = opts.slices && opts.slices.length >= 6 ? simplify(opts.slices) : null;

  const canvas = document.createElement('canvas');
  canvas.className = 'nfs5-dash';
  Object.assign(canvas.style, { position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '14' });
  const ctx = canvas.getContext('2d')!;

  const drawDial = (d: Dial, x: number, y: number, value: number) => {
    if (d.under) ctx.drawImage(d.under, x, y, 128, 128);
    if (d.face) ctx.drawImage(d.face, x, y, 128, 128);
    const n = d.spec.units;
    const i = Math.max(0, Math.min(n - 1, Math.floor(value)));
    const theta = ((d.spec.startAngle + (n - 1 - i) * d.spec.degreesPerUnit) * Math.PI) / 180;
    const cx = x + 64;
    const cy = y + 64;
    if (d.needle) {
      const w = d.needle.width;
      const h = d.needle.height;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 2 - theta);
      ctx.drawImage(d.needle, -w / 2, -(h - d.spec.pivot), w, h);
      ctx.restore();
    }
    if (d.cap) ctx.drawImage(d.cap, cx - d.cap.width / 2, cy - d.cap.height / 2);
  };

  /** Текстовий віджет: панель, підпис зверху, значення знизу (0x41c740). */
  const box = (x: number, y: number, w: number, h: number, label: string, value: string) => {
    ctx.fillStyle = PANEL;
    ctx.fillRect(x, y, w, h);
    small.draw(ctx, label, x + 4, y + 1, LABEL);
    big.draw(ctx, value, x + w - 4 - big.measure(value), y + h / 2 - 1, AMBER);
  };

  const drawMap = (x: number, y: number, size: number, s: HudInput) => {
    if (!map || !s.player) return;
    ctx.fillStyle = PANEL;
    ctx.fillRect(x, y, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, size, size);
    ctx.clip();
    // Масштаб: ширина карти ≈ 2·185 м на рівні 0 (0x433440; ГІПОТЕЗА щодо одиниць).
    const k = size / 370;
    const p = s.player;
    ctx.translate(x + size / 2, y + size / 2);
    ctx.scale(k, k);
    ctx.rotate(p.heading + Math.PI);
    ctx.translate(-p.x, -p.z);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3 / k;
    ctx.beginPath();
    for (let i = 0; i < map.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, map[i], map[i + 1]);
    ctx.closePath();
    ctx.stroke();
    const car = (c: HudCar, color: string) => {
      ctx.save();
      ctx.translate(c.x, c.z);
      ctx.rotate(-c.heading);
      ctx.fillStyle = color;
      ctx.fillRect(-4 / k, -8 / k, 8 / k, 16 / k);
      ctx.restore();
    };
    for (const o of s.others ?? []) car(o, o.color ?? '#c00');
    car(p, p.color ?? '#ff0');
    ctx.restore();
  };

  // Розмір полотна звіряється щокадру (подія resize в емуляції вʼюпорта й при повороті телефона буває запізнілою).
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(window.innerWidth * dpr);
    const h = Math.round(window.innerHeight * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  };

  const fmtTime = (t: number) => {
    const m = Math.floor(t / 60);
    const sec = t - m * 60;
    return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(2)}`;
  };

  return {
    element: canvas,
    update(s) {
      resize();
      const dpr = canvas.width / Math.max(1, window.innerWidth);
      const W = window.innerWidth;
      const H = window.innerHeight;
      // Масштаб табло: оригінал — пікселі 640×480; на малих екранах зменшуємо, щоб шкали не займали пів екрана.
      const scale = Math.min(1, H / 480 + 0.15);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
      ctx.clearRect(0, 0, W / scale, H / scale);
      const w = W / scale;
      const h = H / scale;
      const phone = opts.layout ? opts.layout === 'phone' : W < 900 || matchMedia('(pointer: coarse)').matches;
      const kmh = units === 'kmh' ? s.speed * 3.6 : s.speed * 2.2374;
      const gear = s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : String(s.gear);
      const spd = String(Math.max(0, Math.round(kmh))).padStart(3, '0');
      // Тахометр: поділка = оберти / 10 (0x42f660; поправку k на «червону зону» не відтворено).
      const rpmUnit = s.rpm / 10;
      if (phone) {
        const y = h - 128 - 4;
        drawDial(dials.speed, w / 2 - 128 - 2, y, kmh);
        drawDial(dials.tach, w / 2 + 2, y, rpmUnit);
        box(w / 2 - 42, y - 37, 84, 35, 'передача', gear);
        drawMap(4, 4 + 44, 96, s);
      } else {
        // Config 1, перенесений на екран W×H за правилом 0x41e480 (праві — на W − 640, нижні — на H − 480).
        const R = w - 640;
        const B = h - 480;
        drawDial(dials.tach, 512 + R, 307 + B, rpmUnit);
        drawDial(dials.speed, 392 + R, 352 + B, kmh);
        box(555 + R, 444 + B, 85, 35, 'передача', gear);
        box(460 + R, 444 + B, 73, 35, units === 'kmh' ? 'км/год' : 'миль/год', spd);
        drawMap(0, 358 + B, 120, s);
      }
      // Час, коло, місце — угорі праворуч (в оригіналі — час (427, 33), місце (502, 1)).
      let ty = phone ? 52 : 4;
      const right = w - 4;
      if (s.place !== undefined) {
        box(right - 90, ty, 90, 35, 'місце', `${s.place}/${s.cars ?? '?'}`);
        ty += 39;
      }
      if (s.lap !== undefined) {
        box(right - 90, ty, 90, 35, 'коло', `${s.lap}/${s.laps ?? '?'}`);
        ty += 39;
      }
      if (s.time !== undefined) box(right - 90, ty, 90, 35, 'час', fmtTime(s.time));
    },
    dispose() {
      canvas.remove();
    },
  };
}

/** Ламана траси для мінікарти: кожен ~10-й слайс, координати порту (x, z = −z гри). */
function simplify(slices: Float32Array): Float32Array {
  const n = slices.length / 3;
  const step = Math.max(1, Math.floor(n / 400));
  const out: number[] = [];
  for (let k = 0; k < n; k += step) out.push(slices[k * 3], -slices[k * 3 + 2]);
  return new Float32Array(out);
}
