import type { FileSource } from '@shared/source';
import { parseFsh, type Fsh, type FshImage } from '../formats/fsh';
import { parseFfn } from '../formats/ffn';
import { FeFont } from '../fe/font';
import type { CarGauges, DialSpec } from '../formats/carGauges';

/**
 * Табло заїзду з `GameData/DashHud` за оригіналом (re/notes/nfs5/look.md §6ж, §6и, §6х; реверс 0x41e170, 0x41c740,
 * 0x4212a0, 0x421650, 0x421e00, 0x42e710, 0x42f3a0, 0x431ef0, 0x434110). Розкладка — `Config 1` шаблону
 * `FEData/Data/nfs5-1.hud` на віртуальному полотні 640×480: тахометр 128² (512,307), спідометр 128² (392,352),
 * передача 85×35 (555,444), час 73×35 (427,33) і рекорд над ним, місце 138×15 (502,1), мінікарта 120² (0,358),
 * дзеркало 240×84 (185,0), схема пошкоджень 127×105 (0,0). Оригінал малює кадр 640×480 і розтягує — тут полотно
 * масштабується рівномірно (s = min(W/640, H/480)), а на ширшому екрані елементи переносяться за правилом 0x41e480:
 * ті, що перетинають x = 320, — по центру, праві — до правого краю, нижні — до нижнього.
 *
 * Плашки віджетів (0x434110): чорний вертикальний градієнт; значення — UniversC12b бурштиновим праворуч угорі,
 * риска посередині, підпис — сірим ліворуч унизу (0x41c740). Мінікарта: нерухома сітка (крок 20, біла α 0x4C),
 * траса — біла лінія 1 пікс, курс угору, машини — спрайт `radar.fsh` 0 кольору кузова, квадрат габаритів ×20
 * (міліція блимає червоним/синім, трафіку немає).
 *
 * Телефон (основна платформа): ті самі елементи й вигляд, але розкладка обходить сенсорні кнопки (кнопки — у тому
 * самому шарі, `button` батьківського елемента): мінікарта — над кермом ліворуч, шкали з передачею — ліворуч від
 * педалей, час — ліворуч від верхніх кнопок; дзеркало — лише з опцією (зайвий прохід рендера).
 * Відступи від оригіналу: підписи українською; HPosition (місце) і HLeader не розібрано — місце однорядковим
 * віджетом; масштаб мінікарти — рівень 0 (185 м до краю).
 */
export interface HudOptions {
  gauges: CarGauges;
  units?: 'kmh' | 'mph';
  /** Центри слайсів траси (formats/slices.ts) — для мінікарти; без них — без карти. */
  slices?: Float32Array | null;
  /** Макет: 'phone' — в обхід сенсорних кнопок; 'original' — як `Config 1`; без значення — є кнопки → телефон. */
  layout?: 'phone' | 'original';
  /** Оберти відсічки машини (`.sim` f21): тахометр показує 0…R як 750…R (k = (R − 750)/R, 0x42f3a0). */
  redline?: number;
  /** Дзеркало заднього виду (рамка й `mirrorRect`; картинку малює їзда). Без значення — так, крім телефона. */
  mirror?: boolean;
}

export interface HudCar {
  x: number;
  z: number;
  /** Курс, рад (кут повороту машини навколо Y у порту). */
  heading: number;
  /** CSS-колір кузова. */
  color?: string;
  /** Довжина й ширина машини, м (для значка на мінікарті; без них — 4,4 × 1,8). */
  length?: number;
  width?: number;
  /** Міліція — блимає червоним/синім. */
  cop?: boolean;
}

export interface HudInput {
  /** Швидкість, м/с. */
  speed: number;
  rpm: number;
  /**
   * Оберти «від коліс» на поточній передачі (|швидкість| · оберти/м/с передачі) — смужка обертів телефона після
   * перемикання вгору швидко падає до них, не чекаючи ковзання зчеплення фізики.
   */
  rpmWheel?: number;
  /** −1 — задня, 0 — нейтраль, 1… — передачі. */
  gear: number;
  place?: number;
  cars?: number;
  lap?: number;
  laps?: number;
  /** Час заїзду (кола), с. */
  time?: number;
  /** Рекорд траси, с (HMultiTime «рекорд»); немає — блок не показується. */
  best?: number;
  /** Машина гравця й суперники — для мінікарти (світові координати порту). */
  player?: HudCar;
  others?: HudCar[];
  /** Ціль на мінікарті (наступні ворота випробування тощо): ромб, поза картою — стрілка до неї біля краю. */
  target?: { x: number; z: number; color?: string };
  /** 10 зон пошкоджень 0…100 (`Damage.zones`) — схема машини (HGraphicDamage); без них схеми немає. */
  damage?: ArrayLike<number>;
  /** Напис посеред екрана в кутиках («Невірний шлях», hud.loc 18159) — блимає 1 с / 0,5 с, поки заданий. */
  banner?: string;
}

export interface Hud {
  element: HTMLCanvasElement;
  update(s: HudInput): void;
  /** Де малювати дзеркало (CSS-пікселі вікна); null — дзеркала немає. */
  mirrorRect(): { x: number; y: number; w: number; h: number } | null;
  dispose(): void;
}

/** DISPLAYCOLORS 0 (0xCCFAB400) і підпис 0xFFB4B4B4 (0x41c740). */
const AMBER = 'rgba(250,180,0,0.8)';
/** Напис «Невірний шлях» (віджет 0x436ea0): колір 0xFFFAB400, кутики з плечем 5 пікс за 5 пікс від тексту. */
const BANNER = 'rgb(250,180,0)';
const BANNER_PAD = 5;
const BANNER_ON = 1;
const BANNER_OFF = 0.5;
const AMBER_LINE = 'rgba(250,180,0,0.25)';
const LABEL = 'rgb(180,180,180)';
/** Сітка мінікарти 0x4CFFFFFF, крок 20 (запис +0x10C). */
const GRID = 'rgba(255,255,255,0.3)';
const GRID_STEP = 20;
/** Мінікарта: половина видимої сторони на рівні 0, м (масштаб 1/(z·4,15 + 185), 0x433440). */
const MAP_HALF = 185;
/** Значок машини — квадрат габаритів × 20 (0x431ef0). */
const ICON_SCALE = 20;
/** Збільшення значків мінікарти понад оригінал (відступ на прохання користувача): ПК і телефон. */
const ICON_GROW = 1.3;
const ICON_GROW_PHONE = 1.8;
/**
 * Телефон (власна адаптація на прохання користувача, в оригіналі немає): замість стрілочних шкал, передачі, часу й
 * місця — цифрова смужка вгорі (праворуч від схеми пошкоджень, до верхніх кнопок). Висота й збільшення шрифту — в
 * одиницях табла (×масштаб 640×480).
 */
const STRIP_H = 34;
const STRIP_GAP = 14;
/**
 * Стиль смужки (усе жовте, як табло оригіналу; стилі за ерою пробували — користувач відмовився): шрифт значень
 * UniversC12b зі збільшенням `k`, колір значень DISPLAYCOLORS 0, підписи — сірі, риски — бурштинові напівпрозорі.
 */
const STRIP_STYLE = { k: 1.25, value: 'rgb(250,180,0)', label: LABEL, line: 'rgba(250,180,0,0.3)', bar: 'rgb(250,180,0)' };
/**
 * Оберти на телефоні — лише смужка (без числа): ширина й висота, жовта зона від REV_YELLOW, червона від REV_RED
 * частки відсічки (*гіпотеза*, оригінальний тахометр має червону зону від f21 — тут сама відсічка = 1).
 */
const REV_W = 110;
const REV_H = 10;
const REV_YELLOW = 0.75;
const REV_RED = 0.9;
/** Одиниці швидкості — праворуч від числа, меншим шрифтом (частка від шрифту значень). */
const UNIT_K = 0.55;
/** Цифри швидкості на смужці телефона — більші за решту значень. */
const SPEED_BIG = 1.22;
/** Проміжок між двома блоками смужки (швидкість з обертами — і решта), одиниці табла. */
const BLOCK_GAP = 8;
/** Швидкість спаду смужки обертів після перемикання вгору, 1/с (≈ 0,1 с до цілі; власне, прохання користувача). */
const REV_DROP_RATE = 25;

/** Колір шматка схеми за рівнем floor(зона/10) 0…10 (0x422470): зелений → жовтий → червоний, ARGB. */
const DAMAGE_COLORS = [
  0x55058228, 0xaa058228, 0xaa02912d, 0xaa009b32, 0xaaffe100, 0xaaffcd05, 0xaaffb405, 0xaaffa005, 0xaadc6e05,
  0xaadc4605, 0xaadc1905,
];
const argb = (c: number) => `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${((c >>> 24) / 255).toFixed(3)})`;

/**
 * Шматки схеми (`car.fsh`, позиції зашиті в коді 0x420a90…0x420b40): номер зображення, x, y, зона верхнього
 * примірника, зона нижнього (дзеркального відносно середини силуету 120×54) чи −1.
 */
const DAMAGE_PIECES: [number, number, number, number, number][] = [
  [3, 2, 2, 2, 0],
  [0, 1, 5, 1, -1],
  [4, 54, 1, 3, 7],
  [5, 95, 4, 4, 6],
  [2, 110, 17, 5, -1],
  [1, 64, 9, 8, -1],
];

/** Віджети Config 1 (x, y, w, h на 640×480). */
const BOX = {
  damage: [0, 0, 127, 105],
  mirror: [185, 0, 240, 84],
  record: [427, 0, 73, 33],
  time: [427, 33, 73, 35],
  place: [502, 1, 138, 15],
  tach: [512, 307, 128, 128],
  speed: [392, 352, 128, 128],
  gear: [555, 444, 85, 35],
  map: [0, 358, 120, 120],
} as const;
type BoxName = keyof typeof BOX;
type Rect = { x: number; y: number; w: number; h: number };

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

/** Колір значка мінікарти: майже чорний (R = G = 0, B < 0x14) — 0x202020, як в оригіналі (0x433110). */
function visibleColor(css: string): string {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css);
  return m && +m[1] === 0 && +m[2] === 0 && +m[3] < 0x14 ? 'rgb(32,32,32)' : css;
}

/** Біле зображення з альфою, пофарбоване кольором (кешується за ключем). */
function tinter() {
  const cache = new Map<string, HTMLCanvasElement>();
  return (src: HTMLCanvasElement, key: string, color: string) => {
    const k = `${key} ${color}`;
    let c = cache.get(k);
    if (!c) {
      c = document.createElement('canvas');
      c.width = src.width;
      c.height = src.height;
      const g = c.getContext('2d')!;
      // Відтінки зображення множаться на непрозорий колір; прозорість кольору — множником альфи зображення.
      const m = /rgba\((\d+),(\d+),(\d+),([\d.]+)\)/.exec(color);
      g.drawImage(src, 0, 0);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = m ? `rgb(${m[1]},${m[2]},${m[3]})` : color;
      g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = 'destination-in';
      g.globalAlpha = m ? Number(m[4]) : 1;
      g.drawImage(src, 0, 0);
      cache.set(k, c);
    }
    return c;
  };
}

/** Табло; додати `element` у документ (поверх полотна гри, у шар сенсорних кнопок), щокадру — `update`. */
export async function createHud(source: FileSource, opts: HudOptions): Promise<Hud> {
  const read = async (f: string) => parseFsh(await source.read(`DashHud/${f}`));
  const font = (f: string) => source.read(`DashHud/${f}`).then((d) => new FeFont(parseFfn(d)));
  const units = opts.units ?? 'kmh';
  const [tach, speed, needleT, needleS, circle, big, italic, carFsh, radar] = await Promise.all([
    read('tach.fsh'),
    read(units === 'kmh' ? 'speedK.fsh' : 'speedM.fsh'),
    read('needle.fsh'),
    read('needle2.fsh'),
    read('circletach.fsh'),
    font('UniversC12b.ffn'),
    font('unviers9bi.ffn').catch(() => null),
    read('car.fsh').catch(() => null),
    read('radar.fsh').catch(() => null),
  ]);
  const carParts = carFsh ? carFsh.images.map(imageCanvas) : [];
  const carIcon = radar ? pick(radar, 0) : null;
  const tint = tinter();
  const rpmK = opts.redline && opts.redline > 750 ? (opts.redline - 750) / opts.redline : 0;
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

  /** Плашка віджета (0x434110): чорний градієнт згори вниз. */
  const panel = (r: Rect) => {
    const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
    g.addColorStop(0, 'rgba(0,0,0,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0.8)');
    ctx.fillStyle = g;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  };
  const hline = (x0: number, x1: number, y: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x0, y, x1 - x0, 1);
  };

  /** Текстовий віджет (0x41c740): значення праворуч угорі, риска посередині, підпис ліворуч унизу. */
  const box = (r: Rect, label: string, value: string) => {
    panel(r);
    big.draw(ctx, value, r.x + r.w - 5 - big.measure(value), r.y + 2, AMBER);
    hline(r.x, r.x + r.w, Math.round(r.y + r.h / 2), AMBER_LINE);
    big.draw(ctx, label, r.x + 5, r.y + r.h - 2 - big.height, LABEL);
  };
  /** Однорядковий віджет (місце): підпис ліворуч, значення праворуч. */
  const row = (r: Rect, label: string, value: string) => {
    panel(r);
    const y = r.y + (r.h - big.height) / 2;
    big.draw(ctx, label, r.x + 5, y, LABEL);
    big.draw(ctx, value, r.x + r.w - 5 - big.measure(value), y, AMBER);
  };

  const drawDial = (d: Dial, r: Rect, value: number) => {
    if (d.under) ctx.drawImage(d.under, r.x, r.y, 128, 128);
    if (d.face) ctx.drawImage(d.face, r.x, r.y, 128, 128);
    const n = d.spec.units;
    const i = Math.max(0, Math.min(n - 1, Math.floor(value)));
    const theta = ((d.spec.startAngle + (n - 1 - i) * d.spec.degreesPerUnit) * Math.PI) / 180;
    const cx = r.x + 64;
    const cy = r.y + 64;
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

  /** Мінікарта (0x431ef0): підкладка, нерухома сітка, траса курсом угору, значки машин. */
  const drawMap = (r: Rect, s: HudInput, t: number, phone: boolean) => {
    if (!map || !s.player) return;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = GRID;
    for (let k = GRID_STEP; k < r.w; k += GRID_STEP) ctx.fillRect(r.x + k, r.y, 1, r.h);
    for (let k = GRID_STEP; k < r.h; k += GRID_STEP) ctx.fillRect(r.x, r.y + k, r.w, 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    const k = r.w / (2 * MAP_HALF);
    const p = s.player;
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    ctx.scale(k, k);
    ctx.rotate(p.heading + Math.PI);
    ctx.translate(-p.x, -p.z);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1 / k;
    ctx.beginPath();
    for (let i = 0; i < map.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, map[i], map[i + 1]);
    ctx.stroke();
    const icon = (c: HudCar) => {
      // Центр ± пів-габарит ×20 (0x433110) — тобто повні габарити ×20 у масштабі карти (≈12×29 пікс на 120² карті);
      // ВІДСТУП (відгук користувача): значок більший — ×ICON_GROW, на телефоні ×ICON_GROW_PHONE (карта там дрібніша).
      const grow = phone ? ICON_GROW_PHONE : ICON_GROW;
      const len = (c.length ?? 4.4) * ICON_SCALE * grow;
      const wid = (c.width ?? 1.8) * ICON_SCALE * grow;
      ctx.save();
      ctx.translate(c.x, c.z);
      ctx.rotate(-c.heading + Math.PI);
      const color = c.cop ? (Math.floor(t * 2) % 2 ? 'rgb(255,0,0)' : 'rgb(0,0,255)') : visibleColor(c.color ?? '#fff');
      if (carIcon) ctx.drawImage(tint(carIcon, 'icon', color), -wid / 2, -len / 2, wid, len);
      else {
        // Без `radar.fsh` (не імпортовано) — власна стрілка з темним контуром: видно курс і світлу машину на білій трасі.
        ctx.beginPath();
        ctx.moveTo(0, len / 2);
        ctx.lineTo(wid / 2, -len / 2);
        ctx.lineTo(0, -len / 4);
        ctx.lineTo(-wid / 2, -len / 2);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = Math.max(1, wid / 8);
        ctx.strokeStyle = 'rgb(32,32,32)';
        ctx.stroke();
      }
      ctx.restore();
    };
    for (const o of s.others ?? []) icon(o);
    if (s.target) {
      const tg = s.target;
      const dx = tg.x - p.x, dz = tg.z - p.z;
      const d = Math.hypot(dx, dz) || 1;
      const edge = MAP_HALF - 20 / k;
      ctx.fillStyle = tg.color ?? '#3f3';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.5 / k;
      ctx.save();
      if (d <= edge) {
        ctx.translate(tg.x, tg.z);
        ctx.rotate(-(p.heading + Math.PI));
        const rr = 7 / k;
        ctx.beginPath();
        ctx.moveTo(0, -rr); ctx.lineTo(rr, 0); ctx.lineTo(0, rr); ctx.lineTo(-rr, 0);
      } else {
        ctx.translate(p.x + (dx / d) * edge, p.z + (dz / d) * edge);
        ctx.rotate(Math.atan2(dz, dx));
        const rr = 10 / k;
        ctx.beginPath();
        ctx.moveTo(rr, 0); ctx.lineTo(-rr * 0.7, rr * 0.7); ctx.lineTo(-rr * 0.3, 0); ctx.lineTo(-rr * 0.7, -rr * 0.7);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    icon(p);
    ctx.restore();
    // «Коло N/M» малює мінікарта (рядок 0x13): підпис сірим, номер — бурштиновим. Телефон — у верхній смужці.
    if (s.lap !== undefined && !phone) {
      const lbl = 'коло ';
      big.draw(ctx, lbl, r.x + 4, r.y + 3, LABEL);
      big.draw(ctx, `${s.lap}/${s.laps ?? '?'}`, r.x + 4 + big.measure(lbl), r.y + 3, AMBER);
    }
  };

  /**
   * Схема пошкоджень 127×105 (HGraphicDamage 0x421e00): силует CarN двічі (низ — дзеркально) у (5, 4), шматки
   * кольору рівня зони; легенда «0%»/«100%» курсивом `unviers9bi` на y = 60, смуга з 4 ліній (крайні тонші)
   * (зелений → жовтий → червоний, α 0xB2), підпис «пошкодження» з рискою.
   */
  const drawDamage = (r: Rect, zones: ArrayLike<number>) => {
    if (carParts.length < 7) return;
    panel(r);
    const x = r.x + 5, y = r.y + 4;
    const body = tint(carParts[6], 'body', 'rgba(0,0,0,0.8)');
    ctx.drawImage(body, x, y);
    ctx.save();
    ctx.translate(x, y + 54);
    ctx.scale(1, -1);
    ctx.drawImage(body, 0, 0);
    ctx.restore();
    const color = (z: number) => argb(DAMAGE_COLORS[Math.max(0, Math.min(10, Math.trunc((zones[z] ?? 0) * 0.1)))]);
    for (const [i, px, py, top, bottom] of DAMAGE_PIECES) {
      const im = carParts[i];
      ctx.drawImage(tint(im, `p${i}`, color(top)), x + px, y + py);
      if (bottom < 0) continue;
      ctx.save();
      ctx.translate(x + px, y + 54 - py);
      ctx.scale(1, -1);
      ctx.drawImage(tint(im, `p${i}`, color(bottom)), 0, 0, im.width, im.height);
      ctx.restore();
    }
    const f = italic ?? big;
    f.draw(ctx, '0%', r.x + 5, r.y + 60, AMBER);
    f.draw(ctx, '100%', r.x + r.w - 6 - f.measure('100%'), r.y + 60, AMBER);
    // Y+64+h, h — висота курсиву оригіналу (≈10); наш шрифт вищий, і смуга налазила на риску підпису.
    const by = r.y + 64 + Math.min(10, f.height);
    const g = ctx.createLinearGradient(r.x + 5, 0, r.x + r.w - 5, 0);
    g.addColorStop(0, 'rgba(5,130,40,0.7)');
    g.addColorStop(0.5, 'rgba(255,255,0,0.7)');
    g.addColorStop(1, 'rgba(220,25,5,0.7)');
    ctx.fillStyle = g;
    // На кадрі оригіналу (72.png) — 4 лінії ≈ 7 пікселів заввишки при 640×480: крайні тонші, дві центральні товщі
    // (так виглядають лінії через піксель, розтягнуті з 640×480 на екран). Згори вниз: тонка, товща, товща, тонка.
    for (const [dy, h] of [[0, 0.6], [1.8, 1.2], [3.8, 1.2], [6, 0.6]]) ctx.fillRect(r.x + 5, by + dy, r.w - 10, h);
    const ly = r.y + r.h - 2 - big.height;
    hline(r.x, r.x + r.w, ly - 2, AMBER_LINE);
    big.draw(ctx, 'пошкодження', r.x + 5, ly, LABEL);
  };

  /**
   * Рамка дзеркала (0x434110): 4 пікселі назовні; стиль не знайдено — як на знімках оригіналу: світла сіра
   * з темнішим зовнішнім краєм.
   */
  const drawMirrorFrame = (r: Rect) => {
    ctx.fillStyle = 'rgba(70,70,80,0.9)';
    ctx.fillRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8);
    ctx.fillStyle = 'rgba(200,205,215,0.95)';
    ctx.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    ctx.clearRect(r.x, r.y, r.w, r.h);
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(window.innerWidth * dpr);
    const h = Math.round(window.innerHeight * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  };

  /**
   * Сенсорні кнопки (input/controls.ts, той самий шар): зони, які табло на телефоні обходить (CSS-пікселі), — за
   * класами кнопок, не за боком: педалі бувають і ліворуч (налаштування «педалі», `pedalsRight`). `left`/`right` —
   * нижні групи (кермо й педалі) за тим, з якого боку вони стоять; `top` — верхні кнопки.
   */
  let avoidAt = -1;
  /**
   * Безпечна зона з боків, пікс: змінні оболонки `--sal`/`--sar` (style.css, app/platform/notch.ts) — з боку «бровки»
   * виріз, з протилежного 0, коли бік відомий (`data-notch`); інакше — `env(safe-area-inset-*)` з обох боків.
   */
  let probe: HTMLDivElement | null = null;
  let inset = { l: 0, r: 0 };
  const readInsets = () => {
    if (!probe) {
      probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;top:0;left:0;width:0;height:0;' +
        'padding-left:var(--sal, env(safe-area-inset-left, 0px));padding-right:var(--sar, env(safe-area-inset-right, 0px))';
      document.body.append(probe);
    }
    const cs = getComputedStyle(probe);
    inset = { l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0 };
  };
  let zones: { left: DOMRect | null; right: DOMRect | null; top: DOMRect | null } = { left: null, right: null, top: null };
  const readZones = (W: number) => {
    const union = (a: DOMRect | null, b: DOMRect) =>
      a ? new DOMRect(Math.min(a.left, b.left), Math.min(a.top, b.top), Math.max(a.right, b.right) - Math.min(a.left, b.left), Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top)) : b;
    let steer: DOMRect | null = null, pedals: DOMRect | null = null, top: DOMRect | null = null;
    for (const b of canvas.parentElement?.querySelectorAll('button') ?? []) {
      const r = b.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (b.classList.contains('top')) top = union(top, r);
      else if (b.classList.contains('steer')) steer = union(steer, r);
      else if (b.classList.contains('gas') || b.classList.contains('brake') || b.classList.contains('hand')) pedals = union(pedals, r);
    }
    const isLeft = (r: DOMRect) => r.left + r.right < W;
    const groups = [steer, pedals].filter((r): r is DOMRect => !!r);
    zones = { left: groups.find(isLeft) ?? null, right: groups.find((r) => !isLeft(r)) ?? null, top };
  };

  /** Розкладка: прямокутники елементів у віртуальних одиницях (1 = піксель 640×480 · s). */
  let layout: { s: number; phone: boolean; at: Record<BoxName, Rect> } | null = null;
  let layoutKey = '';
  const place = (W: number, H: number, frame: number) => {
    if (frame - avoidAt > 30 || avoidAt < 0) {
      avoidAt = frame;
      readZones(W);
      readInsets();
    }
    const touch = !!(zones.left || zones.right);
    const phone = opts.layout ? opts.layout === 'phone' : touch;
    const key = `${W}x${H} ${phone} ${inset.l},${inset.r} ${[zones.left, zones.right, zones.top].map((r) => (r ? `${r.left},${r.top}` : '-')).join(' ')}`;
    if (layout && key === layoutKey) return layout;
    layoutKey = key;
    const base = Math.min(W / 640, H / 480);
    const s = base;
    const vw = W / s, vh = H / s;
    const at = {} as Record<BoxName, Rect>;
    // Перенесення Config 1 (0x41e480): через x = 320 — по центру, праві — до правого краю, нижні — до нижнього.
    for (const name of Object.keys(BOX) as BoxName[]) {
      const [x, y, w, h] = BOX[name];
      const nx = x < 320 && x + w > 320 ? x + (vw - 640) / 2 : x >= 320 ? x + vw - 640 : x;
      const ny = y >= 240 ? y + vh - 480 : y;
      // Біля бічного краю — відступ на безпечну зону (виріз): ліві блоки праворуч від неї, праві — ліворуч.
      const sx = x < 320 && x + w > 320 ? 0 : x >= 320 ? -inset.r / s : inset.l / s;
      at[name] = { x: nx + sx, y: ny, w, h };
    }
    if (!phone) {
      // Рекорд і час — щільно праворуч від дзеркала, як у Config 1 (427 = 185 + 240 + 2): на широкому екрані
      // дзеркало переноситься до центру, а ці блоки за правилом — до правого краю, і між ними зʼявлялась щілина.
      for (const n of ['record', 'time'] as BoxName[]) at[n].x = at.mirror.x + at.mirror.w + 2;
    }
    if (phone) {
      // Шкали з передачею — групою ліворуч від правої групи кнопок; мінікарта — над лівою; час і місце — ліворуч
      // від верхніх кнопок (якщо ті праворуч).
      if (zones.right) {
        const dx = (zones.right.left - 6) / s - 640 - (vw - 640);
        for (const n of ['tach', 'speed', 'gear'] as BoxName[]) at[n].x += dx;
      }
      if (zones.left) at.map.y = Math.min(at.map.y, (zones.left.top - 6) / s - at.map.h);
      if (zones.top && zones.top.left + zones.top.right > W) {
        const dx = Math.min(0, (zones.top.left - 6) / s - 640 - (vw - 640));
        for (const n of ['record', 'time', 'place'] as BoxName[]) at[n].x += dx;
        // Місце — під часом (над ним кнопки), а не праворуч.
        at.place = { x: at.time.x, y: at.time.y + at.time.h + 2, w: at.time.w, h: at.place.h };
      }
    }
    layout = { s, phone, at };
    return layout;
  };

  /**
   * Напис у кутиках (0x436f70, розкладка 0x437360): шрифт табла UniversC12b, верх тексту — на середині екрана,
   * по центру; 8 ліній по 1 пікс — 4 кутики (плече 5) на відстані 5 від тексту; блимає: видно 1 с, сховано 0,5 с
   * (64/32 тіки). Світіння окремого немає — м'якість дають краї гліфів і масштаб.
   */
  let bannerText = '';
  let bannerAt = 0;
  const drawBanner = (vw: number, vh: number, text: string | undefined, t: number) => {
    if (!text) return void (bannerText = '');
    if (text !== bannerText) [bannerText, bannerAt] = [text, t];
    if ((t - bannerAt) % (BANNER_ON + BANNER_OFF) >= BANNER_ON) return;
    const w = big.measure(text);
    const h = big.height;
    const cx = Math.round(vw / 2), cy = Math.round(vh / 2);
    big.draw(ctx, text, cx - w / 2, cy, BANNER);
    const L = cx - w / 2 - BANNER_PAD, R = cx + w / 2 + BANNER_PAD;
    const T = cy - BANNER_PAD, B = cy + h + BANNER_PAD;
    const a = BANNER_PAD;
    ctx.fillStyle = BANNER;
    for (const [x, y, dx, dy] of [[L, T, 1, 1], [L, B, 1, -1], [R, T, -1, 1], [R, B, -1, -1]]) {
      ctx.fillRect(dx > 0 ? x : x - a, dy > 0 ? y : y - 1, a, 1);
      ctx.fillRect(dx > 0 ? x : x - 1, dy > 0 ? y : y - a, 1, a);
    }
  };

  /**
   * Цифрова смужка телефона: два блоки — швидкість з обертами (ліворуч) і решта (праворуч, до `x1`); клітинка —
   * «підпис значення одиниці» (підпис і одиниці можуть бути порожні) чи смужка обертів (`rev`, частка відсічки).
   */
  const style = STRIP_STYLE;
  const valueFont = big;
  /** `fit` — шаблон найширшого значення («888», «88:88.88»): ширина клітинки від нього, цифри — праворуч у ній. */
  /** `big` — множник розміру цифр значення (швидкість на телефоні — більша, відгук користувача). */
  type Cell = { label?: string; value?: string; fit?: string; unit?: string; rev?: number; big?: number };
  // Найширша цифра шрифту: шаблон міряється нею, тож ширина не залежить від того, які цифри зараз (не «сіпається»).
  const digitW = Math.max(...'0123456789'.split('').map((d) => valueFont.measure(d)));
  const fitW = (t: string) => t.split('').reduce((a, ch) => a + (ch >= '0' && ch <= '9' ? digitW : valueFont.measure(ch)), 0);
  const valueW = (c: Cell) => Math.max(fitW(c.fit ?? c.value ?? ''), fitW(c.value ?? ''));
  /** Значення з цифрами однакової ширини (кожна — по центру своєї клітинки digitW), як на табло з моноширинним шрифтом. */
  const drawTabular = (t: string, color: string) => {
    let x = 0;
    for (const ch of t) {
      const w = valueFont.measure(ch);
      const slot = ch >= '0' && ch <= '9' ? digitW : w;
      valueFont.draw(ctx, ch, Math.round(x + (slot - w) / 2), 0, color);
      x += slot;
    }
  };
  const cellW = (c: Cell, k: number) => {
    if (c.rev !== undefined) return REV_W;
    return (c.label ? big.measure(c.label) + 5 : 0) + valueW(c) * k * (c.big ?? 1) + (c.unit ? 3 + big.measure(c.unit) * UNIT_K * (k / style.k) * 1.6 : 0);
  };
  const blockW = (cells: Cell[], k: number) => cells.reduce((a, c) => a + cellW(c, k), 0) + STRIP_GAP * (cells.length + 1);
  const drawBlock = (x: number, cells: Cell[], k: number) => {
    const w = blockW(cells, k);
    const r = { x, y: 0, w, h: STRIP_H };
    panel(r);
    hline(r.x, r.x + r.w, r.y + r.h - 1, style.line);
    const vf = valueFont;
    let cx = r.x + STRIP_GAP;
    cells.forEach((c, i) => {
      if (c.rev !== undefined) {
        // Смужка обертів: доріжка з тьмяними зонами (звичайна / жовта / червона), заповнення яскравим кольором зони.
        const f = Math.max(0, Math.min(1, c.rev));
        const by = Math.round(r.y + (r.h - REV_H) / 2);
        const zones: [number, number, string, string][] = [
          [0, REV_YELLOW, style.line, style.bar],
          [REV_YELLOW, REV_RED, 'rgba(255,210,0,0.3)', 'rgb(255,210,0)'],
          [REV_RED, 1, 'rgba(230,40,20,0.35)', 'rgb(230,40,20)'],
        ];
        for (const [a, b, dim, lit] of zones) {
          const zx = cx + Math.round(REV_W * a);
          const zw = Math.round(REV_W * b) - Math.round(REV_W * a);
          ctx.fillStyle = dim;
          ctx.fillRect(zx, by, zw, REV_H);
          if (f > a) {
            ctx.fillStyle = lit;
            ctx.fillRect(zx, by, Math.round(REV_W * Math.min(f, b)) - Math.round(REV_W * a), REV_H);
          }
        }
        // Поділки кожні 10 % — тонкі темні риски.
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        for (let t = 1; t < 10; t++) ctx.fillRect(cx + Math.round((REV_W * t) / 10), by, 1, REV_H);
      } else {
        let tx = cx;
        if (c.label) {
          big.draw(ctx, c.label, tx, Math.round(r.y + (r.h - big.height) / 2), style.label);
          tx += big.measure(c.label) + 5;
        }
        const kv = k * (c.big ?? 1);
        const vh = vf.height * kv;
        const vy = Math.round(r.y + (r.h - vh) / 2);
        // Значення — праворуч у своїй фіксованій ширині (одиниці й риски не рухаються).
        const vw = valueW(c) * kv;
        ctx.save();
        ctx.translate(Math.round(tx + vw - fitW(c.value ?? '') * kv), vy);
        ctx.scale(kv, kv);
        drawTabular(c.value ?? '', style.value);
        ctx.restore();
        tx += vw;
        if (c.unit) {
          // Одиниці — дрібніше, нижнім краєм урівень із числом.
          const uk = UNIT_K * (k / style.k) * 1.6;
          ctx.save();
          ctx.translate(tx + 3, vy + vh - big.height * uk);
          ctx.scale(uk, uk);
          big.draw(ctx, c.unit, 0, 0, style.label);
          ctx.restore();
        }
      }
      cx += cellW(c, k);
      if (i < cells.length - 1) {
        ctx.fillStyle = style.line;
        ctx.fillRect(Math.round(cx + STRIP_GAP / 2), r.y + 6, 1, r.h - 12);
      }
      cx += STRIP_GAP;
    });
    return w;
  };
  const drawStrip = (x0: number, x1: number, left: Cell[], right: Cell[]) => {
    if (x1 - x0 < 60) return;
    // Не влазить — менший шрифт значень (до 0,6 стилю).
    let k = style.k;
    while (k > style.k * 0.6 && blockW(left, k) + BLOCK_GAP + blockW(right, k) > x1 - x0) k -= 0.05;
    drawBlock(x0, left, k);
    drawBlock(Math.max(x0 + blockW(left, k) + BLOCK_GAP, x1 - blockW(right, k)), right, k);
  };

  const fmtTime = (t: number) => {
    const m = Math.floor(t / 60);
    const sec = t - m * 60;
    return `${String(m).padStart(2, '0')}:${sec < 10 ? '0' : ''}${sec.toFixed(2)}`;
  };

  /** Смужка обертів: показані оберти, остання передача, спад після перемикання вгору, час кадру. */
  let barRpm = 0;
  let barGear = 0;
  let barDrop = false;
  let barAt = 0;
  const revShown = (s: HudInput, t: number) => {
    const dt = Math.min(0.1, Math.max(0, t - barAt));
    barAt = t;
    if (s.gear > barGear && barGear >= 1 && s.rpmWheel !== undefined) barDrop = true;
    if (s.gear !== barGear && s.gear < barGear) barDrop = false;
    barGear = s.gear;
    if (barDrop && s.rpmWheel !== undefined) {
      const want = Math.max(800, s.rpmWheel);
      barRpm += (want - barRpm) * (1 - Math.exp(-dt * REV_DROP_RATE));
      barRpm = Math.min(barRpm, s.rpm);
      // Фізика наздогнала колеса — далі смужка знову за обертами двигуна.
      if (s.rpm - want < 150) barDrop = false;
    } else barRpm = s.rpm;
    return barRpm;
  };

  let frame = 0;
  let mirrorOn = false;
  let clock = 0;
  return {
    element: canvas,
    update(s) {
      frame++;
      clock = performance.now() / 1000;
      resize();
      const dpr = canvas.width / Math.max(1, window.innerWidth);
      const W = window.innerWidth;
      const H = window.innerHeight;
      const L = place(W, H, frame);
      const { at } = L;
      mirrorOn = opts.mirror ?? !L.phone;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * L.s, 0, 0, dpr * L.s, 0, 0);
      const kmh = units === 'kmh' ? s.speed * 3.6 : s.speed * 2.2374;
      const gear = s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : String(s.gear);
      // Тахометр (0x42f660): поділка = (оберти·k + 750)/10, k = (R − 750)/R; без R — оберти / 10.
      const rpmUnit = rpmK ? (Math.max(0, s.rpm) * rpmK + 750) / 10 : s.rpm / 10;
      if (L.phone) {
        // Телефон: цифрова смужка вгорі замість шкал, передачі, часу, місця й рекорду; схема пошкоджень і мінікарта —
        // як були. Смужка — від схеми до верхніх кнопок (якщо ті праворуч) чи до краю.
        const vw = W / L.s;
        const x0 = s.damage ? at.damage.x + at.damage.w + 4 : 4;
        const x1 = zones.top && zones.top.left + zones.top.right > W ? Math.min(vw - 4, (zones.top.left - 6) / L.s) : vw - 4;
        // Оберти, потім швидкість — ближче до центру екрана, цифри на 22 % більші (відгук користувача).
        const left: Cell[] = [
          { rev: Math.max(0, revShown(s, clock)) / (opts.redline || 8000) },
          { value: String(Math.round(kmh)), fit: '888', unit: units === 'kmh' ? 'км/год' : 'миль/год', big: SPEED_BIG },
        ];
        // Шаблони — за найбільшими значеннями (передача R/N/1–6, до 99 кіл і машин, час до 99 хв).
        const nn = (n: number | undefined) => (n !== undefined && n >= 10 ? '88' : '8');
        const cells: Cell[] = [{ label: 'передача', value: gear, fit: ['R', 'N', '8'].reduce((m, t) => (fitW(t) > fitW(m) ? t : m)) }];
        if (s.lap !== undefined && s.laps) cells.push({ label: 'коло', value: `${Math.min(s.lap, s.laps)}/${s.laps}`, fit: `${nn(s.laps)}/${nn(s.laps)}` });
        if (s.place !== undefined) cells.push({ label: 'місце', value: `${s.place}/${s.cars ?? '?'}`, fit: `${nn(s.cars)}/${nn(s.cars)}` });
        if (s.time !== undefined) cells.push({ label: 'час', value: fmtTime(s.time), fit: '88:88.88' });
        if (s.best !== undefined) cells.push({ label: 'рекорд', value: fmtTime(s.best), fit: '88:88.88' });
        drawStrip(x0, x1, left, cells);
        drawMap(at.map, s, clock, L.phone);
        if (s.damage) drawDamage(at.damage, s.damage);
        drawBanner(W / L.s, H / L.s, s.banner, clock);
        if (mirrorOn) drawMirrorFrame(at.mirror);
        return;
      }
      drawDial(dials.tach, at.tach, rpmUnit);
      drawDial(dials.speed, at.speed, kmh);
      box(at.gear, 'передача', gear);
      drawMap(at.map, s, clock, L.phone);
      if (s.damage) drawDamage(at.damage, s.damage);
      drawBanner(W / L.s, H / L.s, s.banner, clock);
      if (mirrorOn) drawMirrorFrame(at.mirror);
      if (s.best !== undefined) box(at.record, 'рекорд', fmtTime(s.best));
      // Без рекорду час — у його слоті, верхнім краєм урівень із дзеркалом і «місцем» (інакше висить на y 33).
      if (s.time !== undefined) box(s.best !== undefined ? at.time : { ...at.time, y: at.record.y }, 'час', fmtTime(s.time));
      if (s.place !== undefined) row(at.place, 'місце', `${s.place}/${s.cars ?? '?'}`);
    },
    mirrorRect() {
      if (!mirrorOn || !layout) return null;
      const r = layout.at.mirror;
      return { x: r.x * layout.s, y: r.y * layout.s, w: r.w * layout.s, h: r.h * layout.s };
    },
    dispose() {
      canvas.remove();
      probe?.remove();
    },
  };
}

/** Ламана траси для мінікарти (≤ ~400 точок, як 0x432230): координати порту (x, z = −z гри). */
function simplify(slices: Float32Array): Float32Array {
  const n = slices.length / 3;
  const step = Math.max(1, Math.floor(n / 400));
  const out: number[] = [];
  for (let k = 0; k < n; k += step) out.push(slices[k * 3], -slices[k * 3 + 2]);
  return new Float32Array(out);
}
