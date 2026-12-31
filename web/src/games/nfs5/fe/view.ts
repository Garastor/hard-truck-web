/**
 * Вікно меню: canvas поверх рендерера, сцена 640×480 масштабується під екран (ціла картинка, по центру; поля —
 * чорні), дотик і миша переводяться в координати оригіналу. Зони натискання на телефоні розширено (найближча кнопка
 * в межах кількох пікселів). Випадний список ComboBox — під кнопкою, як в оригіналі (`dropList.ts`); модальний список —
 * лише для власних запитань порту.
 */
import { axisCoord, isPanBackground, listPan, panFor, touchOnlyHit } from './dragScroll';
import type { LayItem } from '../formats/lay';
import type { FeFont } from './font';
import { H, RAIL_BAR_EXTRA, RAIL_BAR_TOP, W, type DrawState, type Hit, type RailArea } from './screen';
import { playSfx, SFX } from './sfx';
import type { Modal } from './colorEditor';
import { DropList, type DropOpts } from './dropList';

export interface Painter {
  draw(g: CanvasRenderingContext2D, st: DrawState): Hit[];
  /** Бічні кнопки телефона в смугах обабіч сцени (координати макета). */
  drawRails?(g: CanvasRenderingContext2D, st: DrawState, area: RailArea): Hit[];
  /** Бічна кнопка елемента (від неї розкривається список). */
  railRect?(it: LayItem): { x: number; y: number; w: number; h: number; left: boolean } | null;
}

interface ListState {
  title: string;
  labels: string[];
  swatches?: string[];
  index: number;
  scroll: number;
  pick(i: number): void;
}

/** Дотиковий екран — запит створено раз (виклик `matchMedia` щокадру — пастка, Docs/play-on-phone.md). */
const coarse = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
/** Телефон: дотиковий екран чи низьке вікно (ландшафт телефона). */
export const phoneLike = (): boolean => !!coarse?.matches || innerHeight < 500;
/** Висота рядка списку: 16 — як у меню на ПК; на телефоні (грубий вказівник чи низький екран) — під палець. */
const rowHeight = (): number => (phoneLike() ? 24 : 16);
/**
 * Частота кадрів меню (оптимізація для телефона, Docs/nfs5/menus.md «Ресурси»): не вище `FPS_PHONE`/`FPS_PC`, а коли
 * нічого не рухається — лише `IDLE_FPS` (страховка: так з'являється й те, що довантажилось без явного сигналу).
 */
export const FPS_PHONE = 30;
export const FPS_PC = 60;
export const IDLE_FPS = 4;
/** Лише повільна анімація (відблиск, що біжить рамкою, ≈125 px/с) — частіше не треба. */
export const SLOW_FPS = 20;
/** Після дотику, руху миші, клавіші — стільки мс кадри йдуть з повною частотою (підсвітка, натиск). */
const INPUT_HOT_MS = 400;
const LIST = { x: 150, y: 60, w: 340, h: 352 };
/** Найвужча смуга (одиниці макета), у якій ще ставимо бічні кнопки. */
const RAIL_MIN_W = 80;
/** Найбільша ширина списку збоку бічної кнопки (одиниці макета). */
const SIDE_DROP_W = 420;
/** Поріг кліку над 3D-сценою, css-пікселі: далі — перетягування камери гаража (ВІДСТУП, прохання користувача). */
const TAP_SLOP = 12;
/** Поріг тягнення списку, css-пікселі (fe/dragScroll.ts): менше — дотик, далі — прокрутка. */
const PAN_SLOP_CSS = 8;

export class FeView {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private frame: HTMLCanvasElement;
  private fg: CanvasRenderingContext2D;
  private painter: Painter | null = null;
  private hits: Hit[] = [];
  private hover: LayItem | null = null;
  private down: { hit: Hit; part: number } | null = null;
  private list: ListState | null = null;
  /** Остання точка миші й час руху — підказка (лише миша). */
  private tipMouse: { x: number; y: number; t: number } | null = null;
  /** Випадний список ComboBox під кнопкою. */
  private drop: DropList | null = null;
  /** Модальна панель (редактор кольору): забирає весь ввід, поки відкрита. */
  private modal: Modal | null = null;
  private listDrag: { y: number; scroll: number; moved: boolean } | null = null;
  /** Зона, яку тягнуть (`Hit.drag`, повзунок хроніки). */
  private dragHit: Hit | null = null;
  private raf = 0;
  private t0 = performance.now();
  /** Час останнього намальованого кадру, мс (rAF). */
  private lastDraw = -1e9;
  /** До якого часу (performance.now) малювати з повною частотою. */
  private hotUntil = 0;
  /** Останній кадр щось анімував (відблиски, ролик, підказка, 3D) — наступний теж потрібен. */
  private animated = true;
  /** Лічильники для заміру (`window.nfs5menu.view.drawn`): намальовано кадрів / тіків rAF. */
  drawn = 0;
  ticks = 0;
  /** Останній кадр мав лише повільну анімацію (відблиски) — наступний не частіше за `SLOW_FPS`. */
  private animatedSlow = false;
  /** Щось на екрані рухається — малювати наступний кадр (викликають painter, ролики, 3D). */
  animate = (): void => {
    this.animated = true;
  };
  /** Повільна анімація (відблиск рамки): кадри не частіше за `SLOW_FPS`. */
  animateSlow = (): void => {
    this.animatedSlow = true;
  };
  /** Стан змінився — перемалювати; `ms` — ще стільки часу з повною частотою (коротка анімація). */
  invalidate(ms = 0): void {
    this.hotUntil = Math.max(this.hotUntil, performance.now() + ms, this.lastDraw + 1);
  }
  /** Прямокутник сцени на екрані (CSS-пікселі). */
  rect = { x: 0, y: 0, s: 1 };
  /**
   * Безпечні зони екрана (бровка, смужка «додому» на iPhone; index.html — viewport-fit=cover): невидимий елемент
   * з відступами env(safe-area-inset-*), сцена вписується всередину.
   */
  private insets = [0, 0, 0, 0];
  private insetsFor = '';
  private safe: HTMLDivElement = Object.assign(document.createElement('div'), {
    style: 'position:fixed;inset:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) ' +
      'env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)',
  });
  /**
   * Телефон: бічні кнопки у вільних смугах обабіч сцени, а кнопки сцени — таблички (власна адаптація). Типово —
   * дотиковий екран чи низьке вікно (ландшафт телефона); смуги мають бути не вужчі за `RAIL_MIN_W` одиниць макета.
   */
  railsWanted: () => boolean = phoneLike;
  /** Чи були бічні кнопки в останньому кадрі (список тоді більший). */
  plates = false;
  /** Смуги останнього кадру з бічними кнопками. */
  private railsAt: RailArea | null = null;
  /** Список розкрито від бічної кнопки: малюється поверх усього екрана, не в кадрі сцени. */
  private dropOuter = false;
  /** Смуги для бічних кнопок у цьому кадрі (null — немає). */
  private railArea(): RailArea | null {
    if (!this.railsWanted()) return null;
    const { x, s } = this.rect;
    const [, r, , l] = this.insets;
    const cw = this.canvas.clientWidth;
    const area = { l0: (l - x) / s + 6, l1: -6, r0: W + 6, r1: (cw - r - x) / s - 6 };
    return area.l1 - area.l0 >= RAIL_MIN_W && area.r1 - area.r0 >= RAIL_MIN_W ? area : null;
  }
  /** 3D під меню на весь екран (кімната меню): поля поза сценою 4:3 — прозорі, а не чорні. */
  fullBleed: () => boolean = () => false;
  /**
   * Повноекранний ролик (вступ): undefined — немає; null — чорний екран (файл ще вантажиться); кадр — на весь
   * екран зі збереженням пропорцій, решта — чорна. Оригінал (0x4dc850 → 0x4dc180, режим 3) подвоює кадр і ставить
   * по центру 640×480: `inPC-av` 320×176 → 640×352 зі смугами по 64 px, логотип 320×240 — на весь екран. Тут
   * так само без спотворення, але межа — весь екран, а не сцена 4:3: на телефоні широкий вступ на всю висоту.
   */
  cover: () => CanvasImageSource | null | undefined = () => undefined;
  /** Після малювання кадру (3D-машина). */
  onFrame: ((time: number) => void) | null = null;
  /** Escape / системне «назад». */
  onBack: (() => void) | null = null;
  /**
   * 3D-машина під меню (гараж: дверцята, капот, лупа): точки — координати макета 640×480. `hover` — CSS-курсор над
   * порожнім місцем (null — звичайний), `tap` — натискання поза кнопками.
   */
  scene3d: {
    hover(x: number, y: number): string | null;
    tap(x: number, y: number, touch: boolean): void;
    /** Перетягування над сценою (пікселі макета) і відпускання — камера гаража (render/feRoom.ts). */
    drag?(dx: number, dy: number): void;
    release?(): void;
  } | null = null;
  private down3d: { x: number; y: number; lx: number; ly: number; drag: boolean } | null = null;
  private cursor = '';
  /** Остання точка миші (макет 640×480) — курсор над машиною оновлюється щокадру (рука анімується, машина обертається). */
  private mouse3d: [number, number] | null = null;
  /** Поле введення тексту (INPUTBOX): справжній `<input>` поверх сцени — на телефоні відкриває клавіатуру. */
  private field: { el: HTMLInputElement; x: number; y: number; w: number; h: number } | null = null;

  constructor(
    parent: HTMLElement,
    private listFont: () => FeFont,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'nfs5-fe';
    Object.assign(this.canvas.style, {
      position: 'fixed', inset: '0', width: '100vw', height: '100dvh', zIndex: '20', touchAction: 'none',
      userSelect: 'none', webkitUserSelect: 'none', pointerEvents: 'auto',
    } as Partial<CSSStyleDeclaration>);
    parent.append(this.canvas);
    this.g = this.canvas.getContext('2d')!;
    this.frame = document.createElement('canvas');
    this.frame.width = W;
    this.frame.height = H;
    this.fg = this.frame.getContext('2d')!;
    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', this.onUp);
    this.canvas.addEventListener('pointercancel', () => {
      this.down = null;
      listPan.cancel();
      if (this.down3d?.drag) this.scene3d?.release?.();
      this.down3d = null;
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.mouse3d = null;
      this.tipMouse = null;
    });
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKey);
    // Будь-яке введення — кадри з повною частотою ще трохи (підсвітка, натиск, підказка).
    const hot = () => this.invalidate(INPUT_HOT_MS);
    for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave', 'wheel'])
      this.canvas.addEventListener(ev, hot, { passive: true });
    window.addEventListener('keydown', hot);
    window.addEventListener('resize', hot);
    this.unhot = () => {
      window.removeEventListener('keydown', hot);
      window.removeEventListener('resize', hot);
    };
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.tick(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private unhot: () => void = () => {};

  /**
   * Тік rAF: малювати лише коли треба (стан змінився, введення, анімація) і не частіше за ліміт; коли все стоїть —
   * `IDLE_FPS`. Схована вкладка — rAF стоїть сам (нічого не малюється й не декодується).
   */
  private tick(now: number): void {
    this.ticks++;
    const fps = phoneLike() ? FPS_PHONE : FPS_PC;
    const since = now - this.lastDraw;
    // −2 мс: rAF на 60 Гц приходить через 16,6 мс — кадр на 30 к/с через раз, а не через два.
    if (since < 1000 / fps - 2) return;
    const wanted = this.animated || now < this.hotUntil || this.drop !== null || listPan.gliding(now / 1000);
    if (!wanted && since < 1000 / (this.animatedSlow ? SLOW_FPS : IDLE_FPS) - 2) return;
    this.lastDraw = now;
    this.animated = false;
    this.animatedSlow = false;
    this.drawn++;
    this.render();
  }

  setPainter(p: Painter): void {
    this.invalidate(INPUT_HOT_MS);
    this.closeInput();
    this.modal = null;
    this.painter = p;
    this.hover = null;
    this.down = null;
    this.list = null;
    this.drop = null;
  }

  /** Розкрити випадний список під кнопкою (ComboBox, ColorBox). */
  openDrop(o: DropOpts): void {
    this.invalidate(INPUT_HOT_MS);
    this.list = null;
    // Телефон: список випадає з бічної кнопки, більший; межі — уся ширина екрана.
    const rr = this.plates && this.railsAt ? this.painter?.railRect?.(o.item) : null;
    this.dropOuter = !!rr;
    if (rr && this.railsAt) {
      // Збоку кнопки (до середини екрана й далі, до SIDE_DROP_W), на всю висоту — не залежить від місця кнопки.
      const a = this.railsAt;
      const gap = 6;
      const w = Math.min(SIDE_DROP_W, rr.left ? a.r1 - (rr.x + rr.w + gap) : rr.x - gap - a.l0);
      const x = rr.left ? rr.x + rr.w + gap : rr.x - gap - w;
      o = { ...o, big: true, place: { x, y: 6, w, h: RAIL_BAR_TOP - 12 } };
    }
    this.drop = new DropList(o);
  }

  /** Відкрити список варіантів. */
  openList(title: string, labels: string[], index: number, pick: (i: number) => void, swatches?: string[]): void {
    this.invalidate(INPUT_HOT_MS);
    const visible = Math.floor((LIST.h - 24) / rowHeight());
    this.list = { title, labels, swatches, index, scroll: Math.max(0, Math.min(index - (visible >> 1), labels.length - visible)), pick };
  }

  /**
   * Показати поле введення в логічному прямокутнику 640×480. `onInput` — на кожну зміну, `onEnter` — Enter.
   * Поле зникає при зміні екрана.
   */
  openModal(m: Modal): void {
    this.invalidate(INPUT_HOT_MS);
    this.list = null;
    this.drop = null;
    this.modal = m;
  }

  closeModal(): void {
    this.invalidate(INPUT_HOT_MS);
    this.modal = null;
  }

  openInput(x: number, y: number, w: number, h: number, value: string, maxLength: number, onInput: (v: string) => void, onEnter: () => void): void {
    this.closeInput();
    const el = document.createElement('input');
    el.type = 'text';
    el.value = value;
    el.maxLength = maxLength;
    el.autocomplete = 'off';
    el.spellcheck = false;
    Object.assign(el.style, {
      position: 'fixed', zIndex: '21', boxSizing: 'border-box', border: '1px solid #ffbb00', borderRadius: '0',
      background: 'rgba(0,0,0,0.75)', color: '#fff', padding: '0 4px', margin: '0', outline: 'none',
      font: '600 14px sans-serif', pointerEvents: 'auto',
    } as Partial<CSSStyleDeclaration>);
    el.addEventListener('input', () => {
      playSfx(SFX.type);
      onInput(el.value);
    });
    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        el.blur();
        onEnter();
      }
    });
    this.canvas.parentElement?.append(el);
    this.field = { el, x, y, w, h };
    this.placeInput();
  }

  closeInput(): void {
    this.field?.el.remove();
    this.field = null;
  }

  private placeInput(): void {
    const f = this.field;
    if (!f) return;
    const r = this.canvas.getBoundingClientRect();
    const { x, y, s } = this.rect;
    Object.assign(f.el.style, {
      left: `${r.left + x + f.x * s}px`, top: `${r.top + y + f.y * s}px`, width: `${f.w * s}px`, height: `${f.h * s}px`,
      fontSize: `${Math.max(12, Math.round(f.h * s * 0.6))}px`,
    });
  }

  destroy(): void {
    this.closeInput();
    cancelAnimationFrame(this.raf);
    this.unhot();
    window.removeEventListener('keydown', this.onKey);
    this.canvas.remove();
    this.safe.remove();
  }

  private resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) {
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
    }
    if (!this.safe.isConnected) document.body.append(this.safe);
    // Відступи читаються лише при зміні розміру (поворот, панелі браузера), не щокадру.
    // Бік бровки (оболонка, app/platform/notch.ts → `data-notch` на <html>): iOS у ландшафті дає однакові відступи
    // з обох боків — з протилежного від бровки боку відступ не потрібен, сцена й бічні кнопки зсуваються від бровки
    // (як у HT2). Поворот на 180° розміру не змінює — тому бік бровки теж у ключі.
    const notch = document.documentElement.dataset.notch ?? '';
    if (this.insetsFor !== `${cw}x${ch}:${notch}`) {
      const cs = getComputedStyle(this.safe);
      this.insets = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((v) => parseFloat(v) || 0);
      if (notch === 'left') this.insets[1] = 0;
      else if (notch === 'right') this.insets[3] = 0;
      this.insetsFor = `${cw}x${ch}:${notch}`;
    }
    const [t, r, b, l] = this.insets;
    const aw = Math.max(1, cw - l - r);
    const ah = Math.max(1, ch - t - b);
    // Телефон з бічними кнопками: під сценою — місце для збільшеної нижньої смуги (screen.ts RAIL_BAR_K).
    const sBar = Math.min(aw / W, ah / (H + RAIL_BAR_EXTRA));
    const bar = this.railsWanted() && (aw - W * sBar) / 2 / sBar - 12 >= RAIL_MIN_W;
    const hh = bar ? H + RAIL_BAR_EXTRA : H;
    const s = Math.min(aw / W, ah / hh);
    this.rect = { x: l + (aw - W * s) / 2, y: t + (ah - hh * s) / 2, s };
  }

  private render(): void {
    this.resize();
    if (this.mouse3d && !this.hover && !this.list) this.setCursor(this.scene3d?.hover(...this.mouse3d) || '');
    const time = (performance.now() - this.t0) / 1000;
    const fg = this.fg;
    fg.clearRect(0, 0, W, H);
    const m = this.tipMouse;
    const mouse = m ? { x: m.x, y: m.y, still: (performance.now() - m.t) / 1000 } : null;
    const rails = this.painter?.drawRails && !this.list && (!this.modal || this.modal.keepRails) ? this.railArea() : null;
    if (!this.list && !this.modal) {
      this.plates = !!rails;
      this.railsAt = rails;
    }
    const st: DrawState = { time, hover: this.hover, down: this.down?.hit.item ?? null, open: this.drop?.item ?? null, mouse, plates: !!rails, animate: this.animate, animateSlow: this.animateSlow };
    if (this.painter) this.hits = this.painter.draw(fg, st);
    if (this.drop && !this.dropOuter) this.drop.draw(fg);
    if (this.list) this.drawList(fg);
    if (this.modal) this.modal.draw(fg);
    const g = this.g;
    const dpr = this.canvas.width / Math.max(1, this.canvas.clientWidth);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#000';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const { x, y, s } = this.rect;
    // Підкладка 3D (машина) прозора в кадрі: чорне поле лише поза сценою (кімната меню — на весь екран).
    if (this.fullBleed()) g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    else g.clearRect(Math.round(x * dpr), Math.round(y * dpr), Math.round(W * s * dpr), Math.round(H * s * dpr));
    g.imageSmoothingEnabled = s * dpr < 1.5 || Math.abs(s * dpr - Math.round(s * dpr)) > 0.01;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.frame, Math.round(x * dpr), Math.round(y * dpr), Math.round(W * s * dpr), Math.round(H * s * dpr));
    const cover = this.cover();
    if (cover !== undefined) {
      this.animated = true;
      const cw = this.canvas.width, ch = this.canvas.height;
      g.fillStyle = '#000';
      g.fillRect(0, 0, cw, ch);
      const iw = cover ? Number((cover as { width: number }).width) : 0;
      const ih = cover ? Number((cover as { height: number }).height) : 0;
      if (cover && iw > 0 && ih > 0) {
        const k = Math.min(cw / iw, ch / ih);
        const dw = Math.round(iw * k), dh = Math.round(ih * k);
        g.imageSmoothingEnabled = true;
        g.drawImage(cover, Math.round((cw - dw) / 2), Math.round((ch - dh) / 2), dw, dh);
      }
      this.placeInput();
      this.onFrame?.(time);
      return;
    }
    if (rails && this.painter?.drawRails) {
      // Бічні кнопки — у координатах макета поверх усього (поза сценою); їхні зони — першими.
      g.setTransform(dpr * s, 0, 0, dpr * s, dpr * x, dpr * y);
      g.imageSmoothingEnabled = true;
      this.hits = [...this.painter.drawRails(g, st, rails), ...this.hits];
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
    if (this.drop && this.dropOuter) {
      g.setTransform(dpr * s, 0, 0, dpr * s, dpr * x, dpr * y);
      g.imageSmoothingEnabled = true;
      this.drop.draw(g);
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
    this.placeInput();
    this.onFrame?.(time);
  }

  private toLogical(e: PointerEvent | WheelEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left - this.rect.x) / this.rect.s, (e.clientY - r.top - this.rect.y) / this.rect.s];
  }

  /** Найближча зона: точне влучання, інакше в межах допуску (на телефоні кнопки дрібні). */
  private hitAt(x: number, y: number, touch: boolean): { hit: Hit; part: number } | null {
    // Допуск — ~14 css-пікселів на дотик (у логічних координатах більший, коли сцена зменшена: 740×360 → ×0.75).
    const slack = touch ? Math.max(10, 14 / this.rect.s) : 2;
    let best: Hit | null = null;
    let bestD = Infinity;
    for (const h of this.hits) {
      if (!touch && touchOnlyHit(h)) continue;
      const dx = x < h.x ? h.x - x : x > h.x + h.w ? x - h.x - h.w : 0;
      const dy = y < h.y ? h.y - y : y > h.y + h.h ? y - h.y - h.h : 0;
      const d = Math.hypot(dx, dy);
      if (d <= slack && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    if (!best) return null;
    // Повзунок налаштування (`CarSettingSlider`): частка ширини 0…1 — місце дотику. Список: ліворуч від роздільника
    // (зона підпису) — 1, крок по колу; праворуч — 0, розкрити список (0x4c6af0).
    const part = best.item.id.endsWith('CarSettingSlider') ? Math.max(0, Math.min(1, (x - best.x) / best.w))
      : best.split !== undefined && x < best.split ? 1
      : 0;
    return { hit: best, part };
  }

  private onDown = (e: PointerEvent): void => {
    e.preventDefault();
    const [x, y] = this.toLogical(e);
    if (this.modal) {
      this.canvas.setPointerCapture(e.pointerId);
      return this.modal.down(x, y);
    }
    if (this.list) {
      this.listDrag = { y, scroll: this.list.scroll, moved: false };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (this.drop) {
      if (this.drop.down(x, y)) {
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }
      // Повз список — закрити; натиск іде далі, на інший елемент (крім самої кнопки списку).
      const own = this.drop.item;
      this.drop = null;
      playSfx(SFX.listClose);
      if (this.hitAt(x, y, e.pointerType !== 'mouse')?.hit.item === own) return;
    }
    const h = this.hitAt(x, y, e.pointerType !== 'mouse');
    if (h?.hit.drag) {
      this.dragHit = h.hit;
      this.canvas.setPointerCapture(e.pointerId);
      h.hit.drag(x, y, 0);
      return;
    }
    // Список, що тягнеться пальцем (fe/dragScroll.ts): поки не зрушив за поріг — звичайний дотик.
    const pan = panFor(h?.hit, e.pointerType !== 'mouse');
    if (listPan.down(pan, axisCoord(pan, x, y), e.timeStamp / 1000)) {
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {}
    }
    this.down = h;
    this.hover = h?.hit.item ?? null;
    this.down3d = h ? null : { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, drag: false };
  };

  private setCursor(c: string): void {
    if (c === this.cursor) return;
    this.cursor = c;
    this.canvas.style.cursor = c;
  }

  private onMove = (e: PointerEvent): void => {
    const [x, y] = this.toLogical(e);
    if (this.modal) return this.modal.move(x, y);
    if (this.list && this.listDrag) {
      const dy = y - this.listDrag.y;
      if (Math.abs(dy) > 4) this.listDrag.moved = true;
      this.list.scroll = this.clampScroll(this.listDrag.scroll - dy / rowHeight());
      return;
    }
    if (this.drop) return this.drop.move(x, y, e.pointerType === 'mouse');
    if (this.dragHit) return this.dragHit.drag!(x, y, 1);
    if (listPan.move(listPan.coord(x, y), e.timeStamp / 1000, PAN_SLOP_CSS / this.rect.s)) {
      this.down = null;
      return;
    }
    // Над сценою (не над кнопкою): рух далі за поріг кліку — перетягування камери, а не натискання.
    const d3 = this.down3d;
    if (d3 && this.scene3d?.drag && (d3.drag || Math.hypot(e.clientX - d3.x, e.clientY - d3.y) >= TAP_SLOP)) {
      if (!d3.drag) {
        d3.drag = true;
        // Захоплення — щоб рух за межами канви не губився (синтетичні події його не мають).
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch {}
      }
      this.scene3d.drag((e.clientX - d3.lx) / this.rect.s, (e.clientY - d3.ly) / this.rect.s);
      d3.lx = e.clientX;
      d3.ly = e.clientY;
      return;
    }
    if (e.pointerType === 'mouse' && !this.list) {
      const hv = this.hitAt(x, y, false)?.hit.item ?? null;
      if (hv && hv !== this.hover) playSfx(SFX.hover);
      this.hover = hv;
      this.mouse3d = [x, y];
      // Відлік підказки — від останнього руху миші (0x4c7a40 оновлює час на кожну подію).
      this.tipMouse = { x, y, t: performance.now() };
      this.setCursor((!hv && this.scene3d?.hover(...this.mouse3d)) || '');
    }
  };

  private onUp = (e: PointerEvent): void => {
    const [x, y] = this.toLogical(e);
    if (this.modal) return this.modal.up(x, y);
    if (this.list) {
      const drag = this.listDrag;
      this.listDrag = null;
      if (drag?.moved) return;
      this.listTap(x, y);
      return;
    }
    if (this.dragHit) {
      const dh = this.dragHit;
      this.dragHit = null;
      return dh.drag!(x, y, 2);
    }
    if (this.drop) {
      const r = this.drop.up(x, y);
      if (typeof r === 'number') {
        const d = this.drop;
        this.drop = null;
        playSfx(SFX.press);
        d.pick(r);
      }
      return;
    }
    if (listPan.up(listPan.coord(x, y), e.timeStamp / 1000)) return;
    const d = this.down;
    this.down = null;
    if (isPanBackground(d?.hit)) return;
    const d3 = this.down3d;
    this.down3d = null;
    if (d3?.drag) this.scene3d?.release?.();
    else if (d3 && Math.hypot(e.clientX - d3.x, e.clientY - d3.y) < TAP_SLOP) {
      this.scene3d?.tap(x, y, e.pointerType !== 'mouse');
    }
    if (!d) return;
    const h = this.hitAt(x, y, e.pointerType !== 'mouse');
    if (h && h.hit.item === d.hit.item) {
      playSfx(pressSound(h.hit.item, d.part));
      h.hit.run(d.part);
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.drop) {
      e.preventDefault();
      return this.drop.wheel(e.deltaY);
    }
    if (!this.list) return;
    e.preventDefault();
    this.list.scroll = this.clampScroll(this.list.scroll + Math.sign(e.deltaY) * 3);
  };

  private onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' && e.key !== 'Backspace') return;
    if (e.target instanceof HTMLInputElement) return;
    if (this.modal) this.modal.cancel();
    else if (this.drop) {
      this.drop = null;
      playSfx(SFX.listClose);
    } else if (this.list) {
      this.list = null;
      playSfx(SFX.listClose);
    } else this.onBack?.();
  };

  private visibleRows(): number {
    return Math.floor((LIST.h - 24) / rowHeight());
  }

  private clampScroll(s: number): number {
    if (!this.list) return 0;
    return Math.max(0, Math.min(s, Math.max(0, this.list.labels.length - this.visibleRows())));
  }

  private listTap(x: number, y: number): void {
    const l = this.list!;
    if (x < LIST.x || x > LIST.x + LIST.w || y < LIST.y || y > LIST.y + LIST.h) {
      this.list = null;
      playSfx(SFX.listClose);
      return;
    }
    const row = Math.floor((y - LIST.y - 22) / rowHeight() + l.scroll);
    if (y > LIST.y + 22 && row >= 0 && row < l.labels.length) {
      this.list = null;
      playSfx(SFX.press);
      l.pick(row);
    }
  }

  private drawList(g: CanvasRenderingContext2D): void {
    const l = this.list!;
    const f = this.listFont();
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(0, 0, W, H);
    const grad = g.createLinearGradient(0, LIST.y, 0, LIST.y + LIST.h);
    grad.addColorStop(0, 'rgba(40,40,44,0.96)');
    grad.addColorStop(1, 'rgba(12,12,14,0.96)');
    g.fillStyle = grad;
    g.fillRect(LIST.x, LIST.y, LIST.w, LIST.h);
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.strokeRect(LIST.x + 0.5, LIST.y + 0.5, LIST.w - 1, LIST.h - 1);
    f.draw(g, l.title, LIST.x + 8, LIST.y + 4, '#bc0000');
    g.fillStyle = 'rgba(188,0,0,0.9)';
    g.fillRect(LIST.x + 4, LIST.y + 20, LIST.w - 8, 1);
    g.save();
    g.beginPath();
    g.rect(LIST.x, LIST.y + 22, LIST.w, LIST.h - 24);
    g.clip();
    const first = Math.floor(l.scroll);
    const rows = this.visibleRows() + 1;
    for (let k = first; k < Math.min(l.labels.length, first + rows); k++) {
      const ry = LIST.y + 22 + (k - l.scroll) * rowHeight();
      if (k === l.index) {
        g.fillStyle = 'rgba(255,187,0,0.18)';
        g.fillRect(LIST.x + 2, ry, LIST.w - 4, rowHeight());
      }
      let tx = LIST.x + 10;
      const sw = l.swatches?.[k];
      if (sw) {
        g.fillStyle = sw;
        g.fillRect(tx, ry + 3, 24, rowHeight() - 6);
        tx += 30;
      }
      f.draw(g, l.labels[k], tx, ry + Math.round((rowHeight() - f.height) / 2), k === l.index ? '#ffbb00' : '#ffffff');
    }
    g.restore();
    // Смуга прокручування.
    const vis = this.visibleRows();
    if (l.labels.length > vis) {
      const th = Math.max(16, ((LIST.h - 24) * vis) / l.labels.length);
      const ty = LIST.y + 22 + ((LIST.h - 24 - th) * l.scroll) / (l.labels.length - vis);
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillRect(LIST.x + LIST.w - 5, ty, 3, th);
    }
  }
}

/**
 * Звук натиску (реверс 0x4c6c38/0x4c6c99/0x4d0900): списки (ComboBox, ColorBox) — крок ◂▸ — натиск, середина —
 * розкрити список; повзунки налаштувань ◂▸ — свій звук; решта — натиск.
 */
function pressSound(it: LayItem, part: number): number {
  const id = it.id;
  if (id === 'NFS5.ComboBoxSlider' || id === 'NFS5.ColorBox' || id === 'NFS5.ComboBox') return part === 0 ? SFX.listOpen : SFX.press;
  if (id === 'NFS5.CarSettingSlider' || id === 'NFS5.Slider') return SFX.slider;
  return SFX.press;
}
