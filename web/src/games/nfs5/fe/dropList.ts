/**
 * Розкритий список ComboBox (`NFS5.ComboBoxSlider`, vtable 0x5b5c24; ColorBox — нащадок): розкривається під кнопкою,
 * завширшки `selectionboxwidth` (для `selectionboxslidedirection=-1` правий край нерухомий — розкриття вліво), заввишки
 * до `selectionboxmaxheight`. Власної графіки немає: тло — вертикальний градієнт від 0xFFFFBB00 до
 * lerp(0xFFFFBB00, 0xB282A8B0, h/maxh) (0x4d96b0) — унизу напівпрозоре, крізь нього видно кімнату; чорна рамка.
 * Рядки — шрифт Univers8b, чорний текст; під курсором — червона смуга 0xFFBC0000 з білим текстом. Заголовки груп
 * (ера, клас; 0x521400) — смуга 13 пікселів з фаскою, чорний Univers7b по центру. Машини: рік «'59» окремою колонкою
 * за вертикальним роздільником (0x4f3510); кольори — лише квадратики. Смуга прокрутки 16 пікселів праворуч: жолоб
 * 0x80FEDD81, стрілки `ARup/ARov/ARin` і `A2up/A2ov/A2in` з `weeicons.fsh` (0x4db530).
 * Відступи порту: на телефоні рядки під палець (24 замість 14) і список довший; вибраний пункт позначено темнішою
 * смугою (у дотику немає наведення); розкриття — 0,15 с.
 */
import type { LayItem } from '../formats/lay';
import type { FeFont } from './font';

export interface DropOpts {
  /** Кнопка, під якою розкривається список (логічні координати 640×480). */
  item: LayItem;
  x: number;
  y: number;
  w: number;
  h: number;
  /** `selectionboxwidth` (0 — як кнопка), `selectionboxslidedirection` (−1 — вліво), `selectionboxmaxheight`. */
  width: number;
  dir: number;
  maxh: number;
  labels: string[];
  index: number;
  swatches?: (string | undefined)[];
  years?: string[];
  /** Квадратик 10×10 перед роком (колір машини гаража). */
  marks?: (string | undefined)[];
  headers?: { at: number; text: string; sub?: boolean }[];
  row: FeFont;
  head: FeFont;
  /** Картинка з `weeicons.fsh` за назвою. */
  icon?(name: string): CanvasImageSource | null;
  /** Телефон: рядки під палець. */
  touch: boolean;
  /** Телефон з бічними кнопками (власна адаптація): ще вищі рядки, текст у `BIG_K` раз більший, ширший список. */
  big?: boolean;
  /** Межі по x (типово сцена 0…640); список від бічної кнопки — уся ширина екрана в координатах макета. */
  xmin?: number;
  xmax?: number;
  /**
   * Готове місце списку (телефон: збоку бічної кнопки, на всю висоту екрана) — замість розкриття під кнопкою. Коротший
   * список стає по центру висоти.
   */
  place?: { x: number; y: number; w: number; h: number };
  pick(i: number): void;
}

interface Line {
  y: number;
  h: number;
  /** Пункт списку (рядок) чи заголовок. */
  k?: number;
  head?: string;
}

const TOP = [255, 187, 0, 1];
const BOTTOM = [130, 168, 176, 0xb2 / 255];
const BAR = 16;
const ARROW_H = 13;
/** Нижня смуга меню (bottombar.lay: прямокутник 0,456) — список не заходить на неї. */
const FLOOR = 452;
/** Великий список (`big`): збільшення тексту, висота рядка, найменша ширина. */
const BIG_K = 1.6;
const BIG_ROW = 38;
const BIG_W = 250;

export class DropList {
  readonly item: LayItem;
  private lines: Line[] = [];
  private total = 0;
  private x: number;
  private y: number;
  private w: number;
  private viewH: number;
  private maxh: number;
  private scroll = 0;
  private hover = -1;
  private hoverArrow = 0;
  private t0 = performance.now();
  private drag: { y: number; scroll: number; moved: boolean } | null = null;

  constructor(private o: DropOpts) {
    this.item = o.item;
    const rowH = o.big ? BIG_ROW : o.touch ? 24 : 14;
    const headH = o.big ? 20 : o.touch ? 16 : 13;
    let y = 0;
    for (let k = 0; k < o.labels.length; k++) {
      for (const hd of o.headers ?? []) if (hd.at === k) {
        this.lines.push({ y, h: headH, head: hd.text });
        y += headH;
      }
      this.lines.push({ y, h: rowH, k });
      y += rowH;
    }
    this.total = y;
    const w = Math.max(o.w, o.width || o.w, o.big ? BIG_W : 0);
    const xmin = o.xmin ?? 0;
    const xmax = o.xmax ?? 640;
    this.x = Math.max(xmin, Math.min(xmax - w, o.dir < 0 ? o.x + o.w - w : o.x));
    this.w = w;
    let top = o.y + o.h;
    // Телефон: довший список (до нижньої смуги), щоб гортати менше.
    let maxh = o.touch ? Math.max(o.maxh, FLOOR - top) : o.maxh;
    maxh = Math.min(maxh, FLOOR - top);
    // Під кнопкою замало місця — над нею.
    if (maxh < Math.min(this.total, 80)) {
      maxh = Math.min(o.touch ? FLOOR : o.maxh, o.y - 4);
      top = o.y - Math.min(maxh, this.total);
    }
    this.y = top;
    this.maxh = maxh;
    this.viewH = Math.min(this.total, maxh);
    if (o.place) {
      this.x = o.place.x;
      this.w = o.place.w;
      this.maxh = o.place.h;
      this.viewH = Math.min(this.total, o.place.h);
      this.y = o.place.y + Math.round((o.place.h - this.viewH) / 2);
    }
    // Вибраний пункт — у видиму частину.
    const sel = this.lines.find((l) => l.k === o.index);
    if (sel) this.scroll = this.clamp(sel.y - (this.viewH - sel.h) / 2);
  }

  private get bar(): boolean {
    return this.total > this.viewH;
  }

  private clamp(s: number): number {
    return Math.max(0, Math.min(s, this.total - this.viewH));
  }

  private inside(x: number, y: number): boolean {
    return x >= this.x && x < this.x + this.w && y >= this.y && y < this.y + this.viewH;
  }

  /** Що під точкою: пункт k, стрілка (−1 / 1), жолоб (±2) чи нічого (null). */
  private at(x: number, y: number): { k?: number; arrow?: number; page?: number } | null {
    if (!this.inside(x, y)) return null;
    if (this.bar && x >= this.x + this.w - 1 - BAR) {
      if (y < this.y + ARROW_H) return { arrow: -1 };
      if (y >= this.y + this.viewH - ARROW_H) return { arrow: 1 };
      const [ty, th] = this.thumb();
      return { page: y < ty ? -1 : y > ty + th ? 1 : 0 };
    }
    const ly = y - this.y + this.scroll;
    const l = this.lines.find((q) => ly >= q.y && ly < q.y + q.h);
    // Заголовок належить пунктові під ним (0x4c6f60: проміжок рядка разом із його заголовками).
    if (l && l.k === undefined) return { k: this.lines.find((q) => q.y > l.y && q.k !== undefined)?.k };
    return l ? { k: l.k } : {};
  }

  private thumb(): [number, number] {
    const track = this.viewH - 2 * ARROW_H;
    const th = Math.max(16, (track * this.viewH) / this.total);
    const ty = this.y + ARROW_H + ((track - th) * this.scroll) / Math.max(1, this.total - this.viewH);
    return [ty, th];
  }

  private step(): number {
    return this.o.big ? BIG_ROW : this.o.touch ? 24 : 14;
  }

  /** Натиск: false — поза списком (список закривається, натиск іде далі). */
  down(x: number, y: number): boolean {
    if (!this.inside(x, y)) return false;
    this.drag = { y, scroll: this.scroll, moved: false };
    return true;
  }

  move(x: number, y: number, mouse: boolean): void {
    if (this.drag) {
      const dy = y - this.drag.y;
      if (Math.abs(dy) > 4) this.drag.moved = true;
      if (this.drag.moved) this.scroll = this.clamp(this.drag.scroll - dy);
      return;
    }
    if (!mouse) return;
    const a = this.at(x, y);
    this.hover = a?.k ?? -1;
    this.hoverArrow = a?.arrow ?? 0;
  }

  /** Відпускання: номер вибраного пункту, 'scroll' — гортання, null — нічого. */
  up(x: number, y: number): number | 'scroll' | null {
    const d = this.drag;
    this.drag = null;
    if (!d || d.moved) return d ? 'scroll' : null;
    const a = this.at(x, y);
    if (!a) return null;
    if (a.arrow) {
      this.scroll = this.clamp(this.scroll + a.arrow * this.step());
      return 'scroll';
    }
    if (a.page !== undefined) {
      this.scroll = this.clamp(this.scroll + a.page * (this.viewH - this.step()));
      return 'scroll';
    }
    return a.k ?? null;
  }

  wheel(dy: number): void {
    this.scroll = this.clamp(this.scroll + Math.sign(dy) * 3 * this.step());
  }

  pick(i: number): void {
    this.o.pick(i);
  }

  draw(g: CanvasRenderingContext2D): void {
    const open = Math.min(1, (performance.now() - this.t0) / 150);
    const h = Math.max(1, Math.round(this.viewH * open));
    const { x, y, w } = this;
    // Градієнт: низ тим прозоріший і блакитніший, що довший список (0x4d96b0).
    const t = Math.min(1, h / Math.max(1, this.maxh));
    const c = TOP.map((v, i) => v + (BOTTOM[i] - v) * t);
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, 'rgb(255,187,0)');
    grad.addColorStop(1, `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${c[3].toFixed(3)})`);
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
    g.save();
    g.beginPath();
    g.rect(x + 1, y, w - 2, h);
    g.clip();
    const rw = w - 2 - (this.bar ? BAR : 0);
    for (const l of this.lines) {
      const ly = y + l.y - this.scroll;
      if (ly + l.h < y || ly > y + h) continue;
      // Великий список: рядок малюється в масштабі BIG_K (піксельний шрифт збільшується разом із рядком).
      const k = this.o.big ? BIG_K : 1;
      g.save();
      g.translate(x + 1, ly);
      g.scale(k, k);
      if (l.head !== undefined) this.header(g, 0, 0, rw / k, l.h / k, l.head);
      else this.row(g, 0, 0, rw / k, l.h / k, l.k!);
      g.restore();
    }
    g.restore();
    if (this.bar && open >= 1) this.scrollbar(g, x + w - 1 - BAR, y, h);
    g.strokeStyle = '#000';
    g.lineWidth = 1;
    g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  private header(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, text: string): void {
    // Фаска 0x521400: світлі верхні лінії, темні нижні; зверху й знизу — чорні.
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.fillRect(x, y + 1, w, 1);
    g.fillStyle = 'rgba(255,255,255,0.1)';
    g.fillRect(x, y + 2, w, h - 4);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(x, y + h - 2, w, 1);
    g.fillStyle = '#000';
    g.fillRect(x, y, w, 1);
    g.fillRect(x, y + h - 1, w, 1);
    const f = this.o.head;
    f.draw(g, text, Math.round(x + w / 2 - f.measure(text) / 2), y + Math.round((h - f.height) / 2), '#000000');
  }

  private row(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, k: number): void {
    const o = this.o;
    const hot = k === this.hover;
    if (hot) {
      g.fillStyle = '#bc0000';
      g.fillRect(x, y, w, h);
    } else if (k === o.index) {
      g.fillStyle = 'rgba(160,60,0,0.35)';
      g.fillRect(x, y, w, h);
    }
    const f = o.row;
    const ty = y + Math.round((h - f.height) / 2);
    const ink = hot ? '#ffffff' : '#000000';
    const sw = o.swatches?.[k];
    if (sw) {
      // Колір — лише квадратик (підпису немає).
      const sh = h - 4;
      g.fillStyle = sw;
      g.fillRect(x + 3, y + 2, 28, sh);
      g.strokeStyle = '#000';
      g.strokeRect(x + 3.5, y + 2.5, 27, sh - 1);
      return;
    }
    const yr = o.years?.[k];
    const mark = o.marks?.[k];
    // Машина гаража (0x4f5d10): квадратик, рік, роздільник x+34; заводська (0x4f3510): рік, роздільник x+22.
    const dx = mark ? 12 : 0;
    if (mark) {
      const my = y + Math.round((h - 10) / 2);
      g.fillStyle = mark;
      g.fillRect(x + 2, my, 10, 10);
      g.strokeStyle = '#000';
      g.strokeRect(x + 2.5, my + 0.5, 9, 9);
    }
    if (o.years) {
      if (yr) f.draw(g, yr, x + 2 + dx, ty, hot ? '#ffffff' : 'rgba(255,255,255,0.85)');
      g.fillStyle = hot ? '#ffffff' : '#000000';
      g.fillRect(x + 21 + dx, y, 1, h);
      f.draw(g, o.labels[k], x + 24 + dx, ty, ink);
    } else f.draw(g, o.labels[k], x + 4, ty, ink);
  }

  private scrollbar(g: CanvasRenderingContext2D, x: number, y: number, h: number): void {
    g.fillStyle = 'rgba(254,221,129,0.5)';
    g.fillRect(x, y, BAR, h);
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(x, y, 1, h);
    const icon = (n: string) => this.o.icon?.(n) ?? null;
    const up = icon(this.hoverArrow === -1 ? 'ARov' : 'ARup');
    const dn = icon(this.hoverArrow === 1 ? 'A2ov' : 'A2up');
    if (up) g.drawImage(up, x, y);
    if (dn) g.drawImage(dn, x, y + h - ARROW_H);
    const [ty, th] = this.thumb();
    // Повзунок (фаска стилю 7): біла тінь згори, чорна знизу.
    g.fillStyle = '#ffbb00';
    g.fillRect(x + 1, ty, BAR - 2, th);
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillRect(x + 1, ty, BAR - 2, 2);
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(x + 1, ty + th - 2, BAR - 2, 2);
    g.strokeStyle = '#000';
    g.strokeRect(x + 1.5, ty + 0.5, BAR - 3, th - 1);
  }
}
