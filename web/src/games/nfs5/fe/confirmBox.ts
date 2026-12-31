import type { Modal } from './colorEditor';
import type { FeFont } from './font';
import { H, W, wrap } from './screen';

/**
 * Вікно «так / ні» оригіналу (0x512390, кнопки 0x513ad0, малювання 0x512a40 і 0x514df0; re/notes/nfs5/fe.md): 320
 * пікселів завширшки посередині екрана, градієнт із сіро-блакитного в золотий, об'ємна рамка 5 пікселів, чорний текст
 * (Univers10b, рядки до 300 пікселів), під ним дві кнопки 80×18 одна під одною (UniversC11m).
 *
 * Відступ порту: на телефоні вікно більше (`scale`) — інакше кнопки одна під одною замалі для пальця. Дотик повз
 * кнопки нічого не робить.
 */
export interface ConfirmBoxOptions {
  text: string;
  yes: string;
  no: string;
  textFont: FeFont;
  buttonFont: FeFont;
  scale?: number;
  /** Відповідь — рівно один раз; вікно вже закрито. */
  answer(yes: boolean): void;
  close(): void;
  sound(kind: 'press' | 'hover'): void;
}

const BOX_W = 320;
const TEXT_W = 300;
const PAD = 10;
const RIM = 5;
const BTN_W = 80;
const BTN_H = 18;
const BTN_STEP = 21;
/** Під текстом до першої кнопки (`0x5b2470`). */
const TEXT_GAP = 20;

type Key = 'yes' | 'no';

export class ConfirmBox implements Modal {
  readonly keepRails = true;
  private readonly lines: string[];
  private readonly step: number;
  private readonly k: number;
  private readonly x: number;
  private readonly y: number;
  private readonly h: number;
  private hover: Key | null = null;
  private pressed: Key | null = null;
  private done = false;

  constructor(private readonly o: ConfirmBoxOptions) {
    this.lines = o.text.split('\n').flatMap((t) => wrap(o.textFont, t, TEXT_W));
    this.step = o.textFont.height + 2;
    this.h = this.lines.length * this.step + TEXT_GAP + 2 * BTN_STEP;
    this.k = o.scale ?? 1;
    this.x = (W / this.k - BOX_W) / 2;
    this.y = Math.round((H / this.k - this.h) / 2);
  }

  /** Кнопка в координатах макета 640×480. */
  rect(key: Key): { x: number; y: number; w: number; h: number } {
    const b = this.button(key), k = this.k;
    return { x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k };
  }

  private button(key: Key) {
    const y = this.y + this.lines.length * this.step + TEXT_GAP + (key === 'no' ? BTN_STEP : 0);
    return { x: this.x + (BOX_W - BTN_W) / 2, y, w: BTN_W, h: BTN_H };
  }

  private at(x: number, y: number): Key | null {
    for (const key of ['yes', 'no'] as const) {
      const r = this.rect(key);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return key;
    }
    return null;
  }

  draw(g: CanvasRenderingContext2D): void {
    const { x, y, h } = this;
    const x1 = x + BOX_W, y1 = y + h;
    g.save();
    g.scale(this.k, this.k);
    shadow(g, x - RIM, y - RIM, BOX_W + 2 * RIM, h + 2 * RIM);
    vertical(g, x - RIM, y - RIM, BOX_W + 2 * RIM, h + 2 * RIM, '#82a2b0', 'rgba(254,214,107,0.9)');
    // Рамка: світлі верх і лівий бік, темні правий і низ (кольори 0x512a40), кути скошені.
    const top = g.createLinearGradient(x, 0, x1, 0);
    top.addColorStop(0, 'rgba(207,220,224,0.8)');
    top.addColorStop(1, 'rgba(189,210,221,0.7)');
    quad(g, top, x - RIM, y - RIM, x1 + RIM, y - RIM, x1, y, x, y);
    quad(g, ramp(g, y, y1, 'rgba(156,209,255,0.6)', 'rgba(255,255,255,0.6)'), x - RIM, y - RIM, x, y, x, y1, x - RIM, y1 + RIM);
    quad(g, ramp(g, y, y1, 'rgba(25,59,106,0.8)', 'rgba(42,23,17,0.8)'), x1, y, x1 + RIM, y - RIM, x1 + RIM, y1 + RIM, x1, y1);
    quad(g, ramp(g, y1, y1 + RIM, 'rgba(97,73,42,0.7)', 'rgba(97,73,42,0.9)'), x, y1, x1, y1, x1 + RIM, y1 + RIM, x - RIM, y1 + RIM);
    this.lines.forEach((l, i) => this.o.textFont.draw(g, l, x + PAD, y + PAD + i * this.step, '#000000'));
    for (const key of ['yes', 'no'] as const) this.drawButton(g, key);
    g.restore();
  }

  private drawButton(g: CanvasRenderingContext2D, key: Key): void {
    const b = this.button(key);
    const lit = this.hover === key;
    if (!lit) shadow(g, b.x, b.y, b.w, b.h);
    g.fillStyle = lit ? '#ffbb00' : '#bc0000';
    g.fillRect(b.x, b.y, b.w, b.h);
    // Відблиск угорі, тінь унизу (0x521810).
    const half = (b.h - 2) / 2;
    vertical(g, b.x + 1, b.y + 1, b.w - 2, half, 'rgba(255,255,255,0.5)', 'rgba(255,255,255,0)');
    vertical(g, b.x + 1, b.y + 1 + half, b.w - 2, half, 'rgba(0,0,0,0)', 'rgba(0,0,0,0.57)');
    g.strokeStyle = '#000';
    g.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
    const f = this.o.buttonFont, t = key === 'yes' ? this.o.yes : this.o.no;
    f.draw(g, t, Math.round(b.x + (b.w - f.measure(t)) / 2), b.y + 2, '#ffffff');
  }

  down(x: number, y: number): void {
    this.hover = this.pressed = this.at(x, y);
  }

  move(x: number, y: number): void {
    const was = this.hover;
    this.hover = this.at(x, y);
    if (this.hover && this.hover !== was) this.o.sound('hover');
  }

  /** Діє лише кнопка, на якій натиснули й відпустили. */
  up(x: number, y: number): void {
    const pressed = this.pressed;
    this.pressed = null;
    if (pressed && this.at(x, y) === pressed) this.finish(pressed === 'yes');
    else this.hover = null;
  }

  /** Esc чи «назад» — «ні». */
  cancel(): void {
    this.finish(false);
  }

  private finish(yes: boolean): void {
    if (this.done) return;
    this.done = true;
    this.o.sound('press');
    this.o.close();
    this.o.answer(yes);
  }
}

function ramp(g: CanvasRenderingContext2D, y0: number, y1: number, a: string, b: string): CanvasGradient {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, a);
  gr.addColorStop(1, b);
  return gr;
}

function vertical(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, a: string, b: string): void {
  g.fillStyle = ramp(g, y, y + h, a, b);
  g.fillRect(x, y, w, h);
}

function quad(g: CanvasRenderingContext2D, fill: CanvasGradient, ...p: number[]): void {
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
  g.closePath();
  g.fill();
}

/** Тінь праворуч і знизу, 4 пікселі (0x520f00): біля краю 0,8, далі сходить нанівець. */
function shadow(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  for (let i = 0; i < 4; i++) {
    g.fillStyle = `rgba(0,0,0,${0.8 - i * 0.23})`;
    g.fillRect(x + w + i, y + 4, 1, h - 4 + i);
    g.fillRect(x + 4, y + h + i, w - 4 + i + 1, 1);
  }
}
