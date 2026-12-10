/**
 * Шрифт меню NFS5 з `.ffn` для canvas (білий атлас, колір — під час малювання). Встановлена гра — «російська
 * версія»: коди 0xC0–0xFF — кирилиця cp1251, але українських літер немає. Їх складаємо з наявних гліфів:
 * і/І — латинські i/I (той самий вигляд), ї/Ї — стовпчик i/I з двома крапками від i, є/Є — дзеркальні э/Э, ґ/Ґ — г/Г.
 */
import type { TextFont } from '@shared/gameContext';
import type { Ffn } from '../formats/ffn';

interface Glyph {
  x: number;
  y: number;
  w: number;
  h: number;
  advance: number;
  dx: number;
  dy: number;
}

const CP1251 = new TextDecoder('windows-1251');
const CP1252 = new TextDecoder('windows-1252');

/** Заміни символів, яких у шрифтах немає. */
const ALIAS: Record<string, string> = {
  'і': 'i', 'І': 'I', 'ґ': 'г', 'Ґ': 'Г', 'ʼ': "'", '’': "'", '‘': "'", '«': '"', '»': '"', '“': '"', '”': '"',
  '—': '-', '–': '-', '…': '...', '№': 'N', 'ё': 'е', 'Ё': 'Е', '×': 'x', ' ': ' ',
};

export class FeFont implements TextFont {
  readonly height: number;
  private glyphs = new Map<string, Glyph>();
  private atlas: HTMLCanvasElement;
  private tinted = new Map<string, HTMLCanvasElement>();
  /** Крок пробілу. */
  private space: number;

  constructor(ffn: Ffn) {
    const extra = 2 * (ffn.lineHeight + 8);
    const W = ffn.width;
    const H = ffn.height + extra;
    const alpha = new Uint8Array(W * H);
    alpha.set(ffn.alpha);
    for (const g of ffn.glyphs.values()) {
      const ch = g.code < 128 ? String.fromCharCode(g.code) : (g.code >= 0xc0 ? CP1251 : CP1252).decode(new Uint8Array([g.code]));
      this.glyphs.set(ch, { x: g.x, y: g.y, w: g.w, h: g.h, advance: g.advance, dx: g.dx, dy: g.dy });
    }
    this.space = this.glyphs.get(' ')?.advance ?? 4;
    this.height = ffn.lineHeight;

    // Українські літери — у вільну смугу під атласом.
    let cx = 0;
    let cy = ffn.height + 1;
    let rowH = 0;
    const put = (ch: string, w: number, h: number, pixel: (x: number, y: number) => number, base: Glyph, dxShift: number, dyShift: number, adv: number) => {
      if (cx + w > W) {
        cx = 0;
        cy += rowH + 1;
        rowH = 0;
      }
      if (cy + h > H) return;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[(cy + y) * W + cx + x] = pixel(x, y);
      this.glyphs.set(ch, { x: cx, y: cy, w, h, advance: adv, dx: base.dx + dxShift, dy: base.dy + dyShift });
      cx += w + 1;
      rowH = Math.max(rowH, h);
    };
    const at = (g: Glyph, x: number, y: number) => (x < 0 || y < 0 || x >= g.w || y >= g.h ? 0 : alpha[(g.y + y) * W + g.x + x]);
    const mirror = (src: string, dst: string) => {
      const g = this.glyphs.get(src);
      if (g) put(dst, g.w, g.h, (x, y) => at(g, g.w - 1 - x, y), g, 0, 0, g.advance);
    };
    mirror('э', 'є');
    mirror('Э', 'Є');

    // Крапка над i: рядки від верху до першого порожнього.
    const i = this.glyphs.get('i');
    if (i) {
      const rowHas = (y: number) => {
        for (let x = 0; x < i.w; x++) if (at(i, x, y) > 40) return true;
        return false;
      };
      let y = 0;
      while (y < i.h && !rowHas(y)) y++;
      const dotTop = y;
      while (y < i.h && rowHas(y)) y++;
      let dotBottom = y;
      while (y < i.h && !rowHas(y)) y++;
      let stemTop = y;
      // Дрібні шрифти: крапка впритул до стовпчика — крапкою вважаємо верхній рядок.
      if (stemTop >= i.h && dotBottom > dotTop + 1) {
        dotBottom = dotTop + 1;
        stemTop = dotBottom;
      }
      if (dotBottom > dotTop && stemTop < i.h) {
        let x0 = i.w;
        let x1 = -1;
        for (let yy = dotTop; yy < dotBottom; yy++)
          for (let x = 0; x < i.w; x++)
            if (at(i, x, yy) > 40) {
              x0 = Math.min(x0, x);
              x1 = Math.max(x1, x);
            }
        const dw = x1 - x0 + 1;
        const gap = Math.max(1, Math.round(dw * 0.7));
        const nw = Math.max(i.w, dw * 2 + gap);
        const dot = (x: number, y: number) => {
          // Дві крапки: зліва й справа.
          if (y < dotTop || y >= dotBottom) return 0;
          if (x < dw) return at(i, x0 + x, y);
          if (x >= nw - dw) return at(i, x0 + x - (nw - dw), y);
          return 0;
        };
        const sh = Math.floor((nw - i.w) / 2);
        // ї: стовпчик i без крапки + дві крапки.
        put('ї', nw, i.h, (x, y) => (y >= stemTop ? at(i, x - sh, y) : dot(x, y)), i, -sh, 0, i.advance + (nw - i.w - sh));
        // Ї: I з двома крапками над нею.
        const I = this.glyphs.get('I');
        if (I) {
          const lift = dotBottom - dotTop + Math.max(1, stemTop - dotBottom);
          const w = Math.max(I.w, nw);
          const shI = Math.floor((w - I.w) / 2);
          const shD = Math.floor((w - nw) / 2);
          put('Ї', w, I.h + lift, (x, y) => (y >= lift ? at(I, x - shI, y - lift) : dot(x - shD, y + dotTop)), I, -shI, -lift, I.advance + (w - I.w));
        }
      }
    }

    this.atlas = document.createElement('canvas');
    this.atlas.width = W;
    this.atlas.height = H;
    const g = this.atlas.getContext('2d')!;
    const img = g.createImageData(W, H);
    for (let k = 0; k < W * H; k++) {
      img.data[k * 4] = img.data[k * 4 + 1] = img.data[k * 4 + 2] = 255;
      img.data[k * 4 + 3] = alpha[k];
    }
    g.putImageData(img, 0, 0);
  }

  private glyph(ch: string): Glyph | null {
    const g = this.glyphs.get(ch) ?? (ALIAS[ch] && ALIAS[ch].length === 1 ? this.glyphs.get(ALIAS[ch]) : undefined);
    if (g) return g;
    // Латиниця з діакритикою (Coupé, Côte) — у шрифтах cp1251 її немає, малюємо базову літеру.
    const base = ch.normalize('NFD').charAt(0);
    return base !== ch ? this.glyphs.get(base) ?? null : null;
  }

  /** Розгорнути заміни з кількох символів (… → ...). */
  private chars(text: string): string[] {
    const out: string[] = [];
    for (const ch of text) {
      if (!this.glyphs.has(ch) && ALIAS[ch] && ALIAS[ch].length > 1) out.push(...ALIAS[ch]);
      else out.push(ch);
    }
    return out;
  }

  measure(text: string): number {
    let w = 0;
    for (const ch of this.chars(text)) w += this.glyph(ch)?.advance ?? this.space;
    return w;
  }

  private tint(color: string): HTMLCanvasElement {
    let c = this.tinted.get(color);
    if (!c) {
      c = document.createElement('canvas');
      c.width = this.atlas.width;
      c.height = this.atlas.height;
      const g = c.getContext('2d')!;
      g.drawImage(this.atlas, 0, 0);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, c.width, c.height);
      this.tinted.set(color, c);
    }
    return c;
  }

  draw(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string): number {
    const src = this.tint(color);
    for (const ch of this.chars(text)) {
      const g = this.glyph(ch);
      if (!g) {
        x += this.space;
        continue;
      }
      if (g.w > 0 && g.h > 0) ctx.drawImage(src, g.x, g.y, g.w, g.h, Math.round(x + g.dx), Math.round(y + g.dy), g.w, g.h);
      x += g.advance;
    }
    return x;
  }
}
