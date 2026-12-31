import type { FeFont } from './font';
import { H } from './screen';
import { hlsToRgb, intRgb, rgbCss, rgbInt, rgbToHls, SLOT_COUNT, type ColorSlots } from './paint';

/**
 * Редактор власного кольору — режим `NFS5.ColorBox` (0x4c3a10/0x4c3c30, зони 0x4c4ad0; re/notes/nfs5/fe.md).
 * Під полем списку (162×18) — панель висотою 160: повзунок яскравості L, зразок кольору, площина відтінок×насиченість
 * (картинка `COLB` з `weeicons.fsh`), ряд 8 власних кольорів, кнопки OK і Cancel. Кожне натискання чи протягування
 * пише колір у вибрану клітинку й одразу фарбує машину; Cancel повертає клітинки й колір, що були до відкриття.
 *
 * Відступи від оригіналу: на старті вибрано клітинку з поточним кольором (або першу порожню), а не завжди 0, і слот 0
 * не перезаписується бірюзовим (0x4c3a10 — гіпотеза, що гравець цього не бачить); панель біля нижнього краю
 * відкривається над полем. Кольори рамок і напрям градієнта — гіпотеза.
 */
export interface Modal {
  draw(g: CanvasRenderingContext2D): void;
  down(x: number, y: number): void;
  move(x: number, y: number): void;
  up(x: number, y: number): void;
  cancel(): void;
  /** Бічні кнопки телефона лишаються намальованими під вікном (натиснути їх не можна). */
  readonly keepRails?: boolean;
}

export interface ColorEditorOptions {
  /** Поле ColorBox (640×480). */
  field: { x: number; y: number; w: number; h: number };
  title: string;
  ok: string;
  cancel: string;
  /** Поточний колір (0xRRGGBB). */
  color: number;
  /** 8 клітинок — змінюються на місці. */
  slots: ColorSlots;
  plane: HTMLCanvasElement | null;
  titleFont: FeFont;
  buttonFont: FeFont;
  /** Новий колір (і клітинка вже записана) — перефарбувати й зберегти. */
  apply(rgb: number): void;
  /** Cancel: клітинки вже повернуто — повернути колір поля. */
  revert(): void;
  close(): void;
  sound(kind: 'press'): void;
}

const PANEL = 160;

export class ColorEditor implements Modal {
  private h: number;
  private s: number;
  private l: number;
  private slot: number;
  private readonly saved: ColorSlots;
  private readonly x0: number;
  private readonly x1: number;
  /** Верх панелі (у оригіналі — нижній край поля). */
  private readonly top: number;
  private drag: 'plane' | 'slider' | null = null;
  private pressed: 'ok' | 'cancel' | null = null;

  constructor(private o: ColorEditorOptions) {
    const hls = rgbToHls(intRgb(o.color));
    this.h = hls.h;
    this.s = hls.s;
    this.l = hls.l;
    this.saved = o.slots.slice();
    const at = o.slots.indexOf(o.color);
    const empty = o.slots.indexOf(null);
    this.slot = at >= 0 ? at : empty >= 0 ? empty : 0;
    this.x0 = o.field.x;
    this.x1 = o.field.x + o.field.w;
    const below = o.field.y + o.field.h;
    this.top = below + PANEL <= H ? below : o.field.y - PANEL;
  }

  private get rgb() {
    return hlsToRgb(this.h, this.s, this.l);
  }

  private zones() {
    const { x0, x1, top: b } = this;
    const w = x1 - x0;
    return {
      slider: { x: x0 + 6, y: b + 6, w: 115, h: 8 },
      sample: { x: x0 + 125, y: b + 5, w: x1 - 5 - (x0 + 125), h: 10 },
      plane: { x: x0 + 6, y: b + 21, w: w - 12, h: 95 },
      slots: { x: x0 + 5, y: b + 122, w: w - 10, h: 10 },
      ok: { x: x0 + 5, y: b + 137, w: w / 2 - 8, h: 18 },
      cancel: { x: x1 - w / 2 + 3, y: b + 137, w: w / 2 - 8, h: 18 },
    };
  }

  draw(g: CanvasRenderingContext2D): void {
    const { x0, x1, top } = this;
    const w = x1 - x0;
    const z = this.zones();
    const f = this.o.field;
    // Поле під час редагування: заливка, рамка й заголовок 610 по центру.
    g.fillStyle = 'rgba(20,20,24,0.95)';
    g.fillRect(f.x, f.y, f.w, f.h);
    g.strokeStyle = '#ffbb00';
    g.strokeRect(f.x + 0.5, f.y + 0.5, f.w - 1, f.h - 1);
    const tf = this.o.titleFont;
    tf.draw(g, this.o.title, Math.round(f.x + (f.w - tf.measure(this.o.title)) / 2), Math.round(f.y + (f.h - tf.height) / 2), '#ffbb00');
    // Панель-градієнт 0xFFFFBB00 → 0xB282A8B0.
    const grad = g.createLinearGradient(0, top, 0, top + PANEL);
    grad.addColorStop(0, 'rgba(255,187,0,1)');
    grad.addColorStop(1, 'rgba(130,168,176,0.7)');
    g.fillStyle = grad;
    g.fillRect(x0, top, w, PANEL);
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.strokeRect(x0 + 0.5, top + 0.5, w - 1, PANEL - 1);
    // Повзунок L: кожен стовпчик — HLS(H, S, частка ширини); бігунок — смужка 3 пікселі.
    const sl = z.slider;
    for (let i = 0; i < sl.w; i++) {
      g.fillStyle = rgbCss(hlsToRgb(this.h, this.s, i / (sl.w - 1)));
      g.fillRect(sl.x + i, sl.y, 1, sl.h);
    }
    g.fillStyle = '#000';
    g.fillRect(Math.round(sl.x + this.l * (sl.w - 1)) - 1, sl.y - 2, 3, sl.h + 4);
    // Зразок поточного кольору.
    g.fillStyle = rgbCss(this.rgb);
    g.fillRect(z.sample.x, z.sample.y, z.sample.w, z.sample.h);
    g.strokeStyle = '#000';
    g.strokeRect(z.sample.x - 0.5, z.sample.y - 0.5, z.sample.w + 1, z.sample.h + 1);
    // Площина H×S і курсор.
    const pl = z.plane;
    if (this.o.plane) g.drawImage(this.o.plane, pl.x, pl.y, pl.w, pl.h);
    else
      for (let i = 0; i < pl.w; i += 2)
        for (let j = 0; j < pl.h; j += 2) {
          g.fillStyle = rgbCss(hlsToRgb(i / pl.w, 1 - j / pl.h, 0.5));
          g.fillRect(pl.x + i, pl.y + j, 2, 2);
        }
    g.strokeStyle = '#000';
    g.strokeRect(pl.x - 0.5, pl.y - 0.5, pl.w + 1, pl.h + 1);
    const cx = Math.round(pl.x + this.h * pl.w), cy = Math.round(pl.y + (1 - this.s) * pl.h);
    g.strokeStyle = '#fff';
    g.strokeRect(cx - 2.5, cy - 2.5, 5, 5);
    // Ряд 8 клітинок.
    const cw = z.slots.w / SLOT_COUNT;
    for (let k = 0; k < SLOT_COUNT; k++) {
      const v = this.o.slots[k];
      const sx = Math.round(z.slots.x + k * cw);
      if (v !== null) {
        g.fillStyle = rgbCss(intRgb(v));
        g.fillRect(sx + 1, z.slots.y, Math.round(cw) - 2, z.slots.h);
      } else {
        g.strokeStyle = 'rgba(0,0,0,0.5)';
        g.strokeRect(sx + 1.5, z.slots.y + 0.5, Math.round(cw) - 3, z.slots.h - 1);
      }
      if (k === this.slot) {
        g.strokeStyle = '#fff';
        g.strokeRect(sx - 0.5, z.slots.y - 1.5, Math.round(cw) + 1, z.slots.h + 3);
      }
    }
    // Кнопки OK і Cancel.
    const bf = this.o.buttonFont;
    for (const [key, r, text] of [['ok', z.ok, this.o.ok], ['cancel', z.cancel, this.o.cancel]] as const) {
      g.fillStyle = this.pressed === key ? '#ffbb00' : '#a00000';
      g.fillRect(r.x, r.y, r.w, r.h);
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      bf.draw(g, text, Math.round(r.x + (r.w - bf.measure(text)) / 2), r.y + 2, this.pressed === key ? '#402000' : '#ffffff');
    }
  }

  private inside(r: { x: number; y: number; w: number; h: number }, x: number, y: number, pad = 0) {
    return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
  }

  private set(x: number, y: number): void {
    const z = this.zones();
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    if (this.drag === 'plane') {
      this.h = clamp((x - z.plane.x) / z.plane.w);
      this.s = clamp((z.plane.y + z.plane.h - y) / z.plane.h);
    } else if (this.drag === 'slider') this.l = clamp((x - z.slider.x) / z.slider.w);
    else return;
    const v = rgbInt(this.rgb);
    this.o.slots[this.slot] = v;
    this.o.apply(v);
  }

  down(x: number, y: number): void {
    const z = this.zones();
    // На телефоні — запас під палець.
    if (this.inside(z.plane, x, y, 3)) this.drag = 'plane';
    else if (this.inside(z.slider, x, y, 5)) this.drag = 'slider';
    else if (this.inside(z.ok, x, y, 2)) this.pressed = 'ok';
    else if (this.inside(z.cancel, x, y, 2)) this.pressed = 'cancel';
    this.set(x, y);
  }

  move(x: number, y: number): void {
    this.set(x, y);
  }

  up(x: number, y: number): void {
    const z = this.zones();
    const was = this.drag;
    this.drag = null;
    const pressed = this.pressed;
    this.pressed = null;
    if (was) return;
    if (pressed === 'ok' && this.inside(z.ok, x, y, 4)) {
      this.o.sound('press');
      return this.o.close();
    }
    if (pressed === 'cancel' && this.inside(z.cancel, x, y, 4)) return this.cancel();
    if (this.inside(z.slots, x, y, 4)) {
      const k = Math.max(0, Math.min(SLOT_COUNT - 1, Math.floor(((x - z.slots.x) * SLOT_COUNT) / z.slots.w)));
      this.slot = k;
      const v = this.o.slots[k];
      if (v !== null) {
        const hls = rgbToHls(intRgb(v));
        this.h = hls.h;
        this.s = hls.s;
        this.l = hls.l;
        this.o.apply(v);
      }
    }
  }

  cancel(): void {
    this.o.sound('press');
    for (let k = 0; k < SLOT_COUNT; k++) this.o.slots[k] = this.saved[k];
    this.o.revert();
    this.o.close();
  }
}
