/**
 * Екран меню NFS5 з макета `.lay`: малює елементи в координатах 640×480 (оригінал) і збирає зони натискання.
 * Порядок малювання — від останньої секції до першої (у `bottombar.lay` чорна смуга — остання секція, кнопки — над
 * нею; *висновок з макетів*): спершу підкладка екрана (`screen=`), потім сам екран. Екран з 3D-кімнатою (`3DCAR`)
 * прозорий — під ним рендерер гри малює машину, напівпрозорі шари меню лягають зверху.
 *
 * Що звідки:
 * - `PICTURE` — картинка FSH (`shapePathName`, `shapeIndex`), `flip` біт 1 — дзеркально по x, 2 — по y, `pos` —
 *   лівий верхній кут (перевірено на рамці `ScreenMovieOval.lay`: дзеркальні половини сходяться в 320);
 * - `GOTOBUTTON` — червона смуга `width×height` кольору `maincolor` (під пальцем — `hovercolor`, вимкнена —
 *   `disabledcolor`) з білим текстом ліворуч, тінь `dropshadow`, «ніжки» `stemleftheight`/`stemrightheight` — тонкі
 *   темні лінії вниз від країв смуги (звірено зі знімками оригіналу; колір тексту під пальцем — *гіпотеза*);
 * - `HEADER` — назва екрана вгорі ліворуч, білим (знімки оригіналу);
 * - `ComboBoxSlider`/`ColorBox` — смуга, як у кнопки: підпис білим ліворуч, значення праворуч світлим (в оригіналі темно-червоне — на телефоні не прочитати); торкання — список варіантів (`selectionboxmaxheight`), краї —
 *   ±1;
 * - `GOURAUDBOX` — кути `cUL/cUR/cBL/cBR` (ARGB), `GLINTYLINE`, `Rectangle`, `OutlineRectangle`, `GlintyRectangle`;
 * - `BOTTOMBARBUTTON` — значок з кадрів (`startframe…endframe`, під пальцем — `hoverstartframe…`), `posx/posy`,
 *   `picoffy`, `align` (1 — від правого краю), текст `stringID` поряд через `space`.
 */
import { argbCss, layNum, layPair, type LayItem, type Layout } from '../formats/lay';
import type { FeAssets, FeShapes } from './assets';
import type { FeFont } from './font';
import type { FeStrings } from './strings';

export const W = 640;
export const H = 480;

export interface Choice {
  labels: string[];
  index: number;
  /** Колір-зразок для кожного варіанта (ColorBox). */
  swatches?: string[];
  /** Пункт, який кроки ◂▸ пропускають («custom...» у ColorBox, 0x4b95a0). */
  skip?: number;
  /** Заголовки груп розкритого списку перед пунктом `at` (ера, клас — 0x4f3510); `sub` — підзаголовок. */
  headers?: { at: number; text: string; sub?: boolean }[];
  /** Ліва колонка розкритого списку (рік «'59»); тоді `labels` — решта назви. */
  years?: string[];
  /** Підпис закритого поля, якщо відрізняється від пункту списку (модель +0x34 замість повної назви). */
  short?: string[];
  /** Квадратик кольору перед роком (машини гаража, 0x4f5d10). */
  marks?: (string | undefined)[];
}

/** Що екран знає про гру: значення `accessor`, дії кнопок, власні тексти. */
export interface Bindings {
  /** Варіанти списку для `accessor` (ComboBoxSlider, ColorBox). */
  choice?(accessor: string): Choice | null;
  select?(accessor: string, index: number): void;
  /** Значення смужки `GouraudIndicatorBar` за її `othersource` (порожнє — за `accessor`), 0…1 (null — не малювати). */
  level?(source: string): number | null;
  /** Стан прапорця `CheckBox` за `boolAccessor`. */
  flag?(accessor: string): boolean;
  /** Перемкнути прапорець `CheckBox`. */
  toggle?(accessor: string): void;
  /** Текст `AccessorWatch`. */
  watch?(accessor: string): string;
  /** Натиснуто кнопку переходу чи нижньої панелі. */
  press(item: LayItem): void;
  /** Чи доступна кнопка (недоступна — `disabledcolor`, без натискання). */
  enabled?(item: LayItem): boolean;
  /** Кнопка у стані «вибрана» (колір hovercolor без відблиску; сімейство хроніки — 0x5077d0). */
  selected?(item: LayItem): boolean;
  /** Перекрити текст елемента (власні пункти, «скоро»). */
  text?(item: LayItem): string | null;
  /** Перекрити рядок підказки елемента (власні пункти). */
  helpText?(item: LayItem): string | null;
  /** Чи показувати елемент. */
  visible?(item: LayItem): boolean;
  /** Підкладка під овалом/машиною: прямокутник у координатах 640×480. */
  underlay?(g: CanvasRenderingContext2D, item: LayItem, x: number, y: number, w: number, h: number): void;
  /** Тло екрана прозоре (за меню — 3D-кімната, fe/menuRoom.ts). */
  transparent?(): boolean;
  /** Додаткове малювання поверх (картинки трас тощо). */
  overlay?(g: CanvasRenderingContext2D, time: number): void;
  /** Підставити в текст ім'я гравця тощо (`%s` у текстах Factory Driver). */
  format?(text: string): string;
  /**
   * Свої віджети, яких painter не знає (портрети, ліцензія, карта завдання, список гравців, поле імені): малює
   * сам і додає зони натискання в `hits`.
   */
  custom?(g: CanvasRenderingContext2D, item: LayItem, x: number, y: number, hits: Hit[], st: DrawState): void;
}

export interface Hit {
  x: number;
  y: number;
  w: number;
  h: number;
  item: LayItem;
  /** Частина: 1 — зона підпису списку (крок по колу), 0 — решта; повзунок — частка ширини 0…1. */
  run(part: number): void;
  /** Список: x роздільника між підписом і значенням. */
  split?: number;
  help: string;
  /**
   * Перетягування (повзунок і картинка хроніки): натиск у зоні — фаза 0, рух — 1, відпускання — 2; x, y — логічні
   * координати. Замість `run` після відпускання.
   */
  drag?(x: number, y: number, phase: 0 | 1 | 2): void;
}

/** Ресурси, потрібні для малювання макета (завантажуються наперед, малювання — синхронне). */
export interface Prepared {
  layouts: Layout[];
  /** Підкладка-овал екрана (`Screen*Oval.lay`, кільце навколо кнопок): на телефоні з бічними кнопками не малюється. */
  oval?: Layout;
  shapes: Map<string, FeShapes>;
  fonts: Map<string, FeFont>;
}

/** Підкладка екрана за `screen=` секції 0. */
const SCREEN_LAYOUT: Record<string, string> = {
  ID_MOVIEOVAL: 'ScreenMovieOval',
  ID_SCREEN: 'screenempty',
  ID_FULLOVAL: 'ScreenFullOval',
  ID_OPTIONOVAL: 'ScreenOptionOval',
  ID_DARKOVAL: 'ScreenDarkOval',
};

/** Шрифти за замовчуванням (у макетах не вказані; *гіпотеза* за рядками `Porsche.exe`). */
export const FONT_BUTTON = 'Univers11b.ffn';
export const FONT_SMALL = 'Univers8b.ffn';
export const FONT_HEADER = 'Univers17b.ffn';
export const FONT_HELP = 'Univers8b.ffn';
/** Запасний дрібний шрифт: довгі тексти, що не влазять у поле (українські брифінги довші за англійські). */
export const FONT_TINY = 'Univers7b.ffn';
/** Підказка: затримка й проявлення, с (128 і 64 такти таймера, 128 = 1 с — гіпотеза), ширина переносу. */
const TIP_DELAY = 1;
const TIP_FADE = 0.5;
const TIP_WRAP = 310;

/** Перенос слів за шириною. */
export function wrap(f: FeFont, text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/)) {
    const t = line ? `${line} ${w}` : w;
    if (line && f.measure(t) > width) {
      out.push(line);
      line = w;
    } else line = t;
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

/** Кнопка списку (ComboBox.ctr): підпис і значення. */
export const FONT_COMBO_LABEL = 'UniversC11b.ffn';
export const FONT_COMBO_VALUE = 'UniversC11m.ffn';

/** Усі макети, картинки й шрифти, потрібні для екрана (з підкладкою й нижньою панеллю). */
export async function prepare(assets: FeAssets, layout: Layout, extraLayouts: string[] = []): Promise<Prepared> {
  const layouts = [layout];
  const under = SCREEN_LAYOUT[layout.screen.props.get('screen') ?? ''];
  const oval = under && /oval/i.test(under) ? await assets.layout(under) : undefined;
  if (under) layouts.push(oval ?? (await assets.layout(under)));
  for (const n of extraLayouts) layouts.push(await assets.layout(n));
  const shapeNames = new Set<string>(['BackButton.fsh', 'racebutton.fsh', 'weeicons.fsh']);
  if (layouts.some((l) => l.items.some((i) => i.id === 'NFS5.POPUPCIRCLE'))) shapeNames.add('PopUp.fsh');
  const fontNames = new Set<string>([FONT_BUTTON, FONT_SMALL, FONT_HEADER, FONT_HELP, FONT_TINY, FONT_COMBO_LABEL, FONT_COMBO_VALUE]);
  for (const l of layouts)
    for (const it of l.items) {
      const s = it.props.get('shapePathName');
      if (s) shapeNames.add(s);
      const f = it.props.get('fontPathName');
      if (f) fontNames.add(f);
    }
  const shapes = new Map<string, FeShapes>();
  const fonts = new Map<string, FeFont>();
  await Promise.all([
    ...[...shapeNames].map(async (n) => shapes.set(n.toLowerCase(), await assets.shapes(n))),
    ...[...fontNames].map(async (n) => fonts.set(n.toLowerCase(), await assets.font(n))),
  ]);
  return { layouts, shapes, fonts, oval };
}

export interface DrawState {
  time: number;
  /** Елемент під пальцем/мишею. */
  hover: LayItem | null;
  /** Натиснутий зараз. */
  down: LayItem | null;
  /** Список, розкритий зараз (кнопка золота). */
  open?: LayItem | null;
  /** Миша: де стоїть курсор (640×480) і скільки секунд не рухається над `hover` — для підказки. */
  mouse?: { x: number; y: number; still: number } | null;
  /**
   * Телефон (власна адаптація, не з оригіналу): кнопки й списки сцени та овал підкладки не малюються — усе роблять
   * бічні кнопки у вільних смугах обабіч сцени (`drawRails`); значення списку — на його бічній кнопці.
   */
  plates?: boolean;
  /** Кадр щось анімує (відблиски, анімовані кнопки, підказка) — викликати, щоб меню малювало й наступний (fe/view.ts). */
  animate?: () => void;
  /** Повільна анімація (відблиск, що біжить рамкою) — кадри рідше (fe/view.ts `SLOW_FPS`). */
  animateSlow?: () => void;
}

/** Вільні смуги обабіч сцени в координатах макета: ліва [l0, l1], права [r0, r1] (x < 0 і x > 640). */
export interface RailArea {
  l0: number;
  l1: number;
  r0: number;
  r1: number;
}

/** Псевдоелемент для `bar` бічних кнопок: з тінню, без ніжок. */
const BAR_RAIL: LayItem = { index: -1, id: 'NFS5.RAIL', name: 'ID_RAIL', props: new Map([['dropshadow', '1']]) };

/** Неактивна бічна кнопка (як `disabledcolor` кнопок оригіналу — напівпрозора). */
const RAIL_OFF = 0x60bc0000;
/**
 * Нижня смуга (`bottombar.lay`, 24 пікселі) на телефоні — у RAIL_BAR_K раз більша й на всю ширину екрана: значки
 * оригіналу замалі для пальця (власна адаптація). «Назад» і «вихід» — біля країв екрана, решта — на своїх місцях.
 */
export const RAIL_BAR_K = 1.5;
/** Верх нижньої смуги (як в оригіналі, `bottombar.lay`: 0,456); збільшена росте донизу — за межі сцени. */
export const RAIL_BAR_TOP = 456;
/** На скільки збільшена смуга виходить за низ сцени 640×480 (view.ts зменшує сцену, щоб вона влізла). */
export const RAIL_BAR_EXTRA = (H - RAIL_BAR_TOP) * (RAIL_BAR_K - 1);
/** Бічні кнопки: висота в одиницях макета (×масштаб сцени — css-пікселі; 44 ≈ 34 css на 812×375), проміжок. */
const RAIL_H = 64;
const RAIL_MIN_H = 30;
const RAIL_GAP = 6;
/** Зона перебору по колу на правому краю бічної кнопки списку. */
const RAIL_CYCLE_W = 30;
/** Підпис бічної кнопки — шрифт кнопок, збільшений. */
const RAIL_FONT_K = 1.45;
/** Значення списку під назвою на бічній кнопці. */
const RAIL_VALUE_K = 1.3;

/** Малює екран і повертає зони натискання. */
export class ScreenPainter {
  private gouraud = new Map<LayItem, HTMLCanvasElement>();
  /** Кнопки й списки, замінені бічними кнопками в останньому кадрі (`plates`) — їх малює `drawRails`. */
  private railed: { it: LayItem; hit: Hit; combo: boolean; off?: boolean; value?: string }[] = [];
  /** Нижня смуга, відкладена з кадру сцени на телефоні (`plates`) — її малює `drawRails`, збільшеною. */
  private barLayout: Layout | null = null;
  /** Де намальовано бічну кнопку елемента (список розкривається від неї). */
  private railRects = new Map<LayItem, { x: number; y: number; w: number; h: number; left: boolean }>();

  /** Бічна кнопка елемента в останньому кадрі (координати макета) чи null. */
  railRect(it: LayItem): { x: number; y: number; w: number; h: number; left: boolean } | null {
    return this.railRects.get(it) ?? null;
  }

  constructor(
    private prep: Prepared,
    private strings: FeStrings,
    private bind: Bindings,
  ) {}

  font(name: string | undefined, fallback = FONT_BUTTON): FeFont {
    return this.prep.fonts.get((name ?? fallback).toLowerCase()) ?? this.prep.fonts.get(fallback.toLowerCase())!;
  }

  private shapes(name: string): FeShapes | null {
    return this.prep.shapes.get(name.toLowerCase()) ?? null;
  }

  private str(item: LayItem): string {
    const own = this.bind.text?.(item);
    if (own != null) return own;
    const id = layNum(item, 'stringID', 0);
    const t = id ? this.strings.get(id) : '';
    return this.bind.format ? this.bind.format(t) : t;
  }

  private help(item: LayItem): string {
    const own = this.bind.helpText?.(item);
    if (own != null) return own;
    const id = layNum(item, 'helptext', 0);
    return id ? this.strings.get(id) : '';
  }

  draw(g: CanvasRenderingContext2D, st: DrawState): Hit[] {
    const hits: Hit[] = [];
    this.railed = [];
    const [main, ...under] = this.prep.layouts;
    if (main.items.some((it) => it.id === 'NFS5.3DCAR') || this.bind.transparent?.()) g.clearRect(0, 0, W, H);
    else {
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
    }
    this.barLayout = null;
    for (const l of under) {
      if (st.plates && l.items.some((it) => it.id === 'NFS5.BOTTOMBARBUTTON')) {
        this.barLayout = l;
        continue;
      }
      for (let k = l.items.length - 1; k >= 0; k--) this.item(g, l.items[k], st, hits);
    }
    // Текст з переносом — окремим проходом зверху: у брифінгах Factory Driver секція тексту йде перед градієнтними
    // панелями (missionbrief.lay), і за порядком секцій панель накрила б текст.
    const late = (it: LayItem) => it.id === 'NFS5.WORDWRAPACCESSORWATCH' || it.id === 'NFS5.WORDWRAPCONTROL';
    for (let k = main.items.length - 1; k >= 0; k--) if (!late(main.items[k])) this.item(g, main.items[k], st, hits);
    for (let k = main.items.length - 1; k >= 0; k--) if (late(main.items[k])) this.item(g, main.items[k], st, hits);
    this.bind.overlay?.(g, st.time);
    // Підказка `helptext` (0x4c7f50): «бульбашка» над курсором, коли миша постояла над елементом 128 тактів (~1 с),
    // проявляється за 64 (~0,5 с); тло біле з непрозорістю до 75 %, чорна рамка й текст Univers8b, перенос за 310.
    // Лише миша (на дотику курсора немає).
    const h = !st.open && st.mouse && st.hover && hits.find((x) => x.item === st.hover)?.help;
    // Підказка ще не проявилась повністю — кадри потрібні (поки миша стоїть, введення їх не дає).
    if (h && st.mouse && st.mouse.still < TIP_DELAY + TIP_FADE) st.animate?.();
    if (h && st.mouse && st.mouse.still >= TIP_DELAY) {
      const a = Math.min(1, (st.mouse.still - TIP_DELAY) / TIP_FADE);
      const f = this.font(FONT_HELP);
      const lines = wrap(f, h, TIP_WRAP);
      const tw = Math.max(...lines.map((l) => f.measure(l)));
      const th = lines.length * f.height;
      let x = st.mouse.x;
      if (x + tw + 8 > W) x = W - 4 - tw;
      const y = Math.max(0, st.mouse.y - th - 4);
      g.fillStyle = `rgba(255,255,255,${0.75 * a})`;
      g.fillRect(x, y, tw + 8, th + 4);
      g.strokeStyle = `rgba(0,0,0,${a})`;
      g.strokeRect(x + 0.5, y + 0.5, tw + 7, th + 3);
      g.globalAlpha = a;
      lines.forEach((l, i) => f.draw(g, l, Math.round(x + 4), Math.round(y + 2 + i * f.height), '#000000'));
      g.globalAlpha = 1;
    }
    return hits;
  }

  private item(g: CanvasRenderingContext2D, it: LayItem, st: DrawState, hits: Hit[]): void {
    if (this.bind.visible && !this.bind.visible(it)) return;
    const pos = layPair(it, 'pos') ?? [0, 0];
    const [x, y] = pos;
    switch (it.id) {
      case 'NFS5.PICTURE':
      case 'NFS5.AnimatingPicture': {
        const sh = this.shapes(it.props.get('shapePathName') ?? '');
        const s = sh?.get(layNum(it, 'shapeIndex', 0));
        if (s) drawFlipped(g, s.canvas, x, y, layNum(it, 'flip', 0));
        break;
      }
      case 'NFS5.CheckBox': {
        // Прапорець (repair.lay): картинка `onIndex`/`offIndex` з `shapePathName`, натискання перемикає `boolAccessor`.
        const acc = it.props.get('boolAccessor') ?? '';
        const on = this.bind.flag?.(acc) ?? false;
        const s = this.shapes(it.props.get('shapePathName') ?? '')?.get(layNum(it, on ? 'onIndex' : 'offIndex', 0));
        const [w, h] = layPair(it, 'size') ?? [15, 13];
        if (s) g.drawImage(s.canvas, x, y);
        // Зона натискання — із запасом: прапорець 15×13 замалий для пальця.
        if (this.bind.toggle) hits.push({ x: x - 6, y: y - 3, w: w + 12, h: h + 6, item: it, help: this.help(it), run: () => this.bind.toggle!(acc) });
        break;
      }
      case 'NFS5.POPUPCIRCLE': {
        // Світле овальне тло вікон-повідомлень (Factory Driver): чверть `PopUp.fsh` (207×175), віддзеркалена в чотири
        // боки навколо центру овалу екрана (320,274 — як внутрішній овал FullOval; *заміряно*).
        const q = this.shapes('PopUp.fsh')?.get(0)?.canvas;
        if (!q) break;
        const cx = 320;
        const cy = 274;
        drawFlipped(g, q, cx - q.width, cy - q.height, 0);
        drawFlipped(g, q, cx, cy - q.height, 1);
        drawFlipped(g, q, cx - q.width, cy, 2);
        drawFlipped(g, q, cx, cy, 3);
        break;
      }
      case 'NFS5.MOVIECIRCLE':
      case 'NFS5.3DCAR': {
        const [w, h] = layPair(it, 'size') ?? [W, H];
        this.bind.underlay?.(g, it, x, y, w, h);
        break;
      }
      case 'NFS5.Rectangle': {
        const [w, h] = layPair(it, 'size') ?? [0, 0];
        g.fillStyle = argbCss(layNum(it, 'color', 0) >>> 0);
        g.fillRect(x, y, w || 1, h || 1);
        break;
      }
      case 'NFS5.OutlineRectangle': {
        const [w, h] = layPair(it, 'size') ?? [0, 0];
        g.strokeStyle = argbCss(layNum(it, 'color', 0) >>> 0);
        g.lineWidth = 1;
        g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        break;
      }
      case 'NFS5.GlintyRectangle': {
        const w = layNum(it, 'width', 0);
        const h = layNum(it, 'height', 0);
        g.strokeStyle = 'rgba(255,255,255,0.18)';
        g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        glint(g, x, y, w, 1, st, it.index);
        break;
      }
      case 'NFS5.GLINTYLINE': {
        const [w, h] = layPair(it, 'size') ?? [1, 1];
        g.fillStyle = argbCss(layNum(it, 'color', 0) >>> 0);
        g.fillRect(x, y, w, h);
        glint(g, x, y, w, h, st, it.index);
        break;
      }
      case 'NFS5.GOURAUDBOX': {
        const [w, h] = layPair(it, 'size') ?? [0, 0];
        if (w > 0 && h > 0) g.drawImage(this.gouraudCanvas(it, w, h), x, y);
        break;
      }
      case 'REAL.LABEL':
      case 'NFS5.NonLocalizedLabel': {
        const f = this.font(it.props.get('fontPathName'), FONT_SMALL);
        const t = this.str(it);
        const align = layNum(it, 'align', 0);
        // align 1 — по центру (підписи в carcompare на x 321), 2 — правим краєм до x (locationQK: 429 перед значенням на 435).
        const tx = align === 1 ? x - f.measure(t) / 2 : align === 2 ? x - f.measure(t) : x;
        f.draw(g, t, tx, y, it.props.has('foreColor') ? argbCss(layNum(it, 'foreColor') >>> 0) : '#ffffff');
        break;
      }
      case 'NFS5.AccessorWatch': {
        const f = this.font(it.props.get('fontPathName'), FONT_SMALL);
        const t = this.bind.watch?.(it.props.get('accessor') ?? '') ?? '';
        const align = layNum(it, 'align', 0);
        const tx = align === 1 ? x - f.measure(t) / 2 : align === 2 ? x - f.measure(t) : x;
        f.draw(g, t, tx, y, it.props.has('foreColor') ? argbCss(layNum(it, 'foreColor') >>> 0) : '#ffffff');
        break;
      }
      case 'NFS5.WORDWRAPACCESSORWATCH':
      case 'NFS5.WORDWRAPCONTROL': {
        // Текст з переносом слів у полі `size` (опис події в tournament.lay); align 1 — рядки по центру поля.
        // WORDWRAPCONTROL — текст `stringID` (Factory Driver), ACCESSORWATCH — значення `accessor`.
        const t = it.id === 'NFS5.WORDWRAPCONTROL' ? this.str(it) : this.bind.watch?.(it.props.get('accessor') ?? '') ?? '';
        const [w, h] = layPair(it, 'size') ?? [300, 60];
        const wrap = (f: FeFont) => {
          const out: string[] = [];
          for (const word of t.split(/\s+/).filter(Boolean)) {
            const last = out[out.length - 1];
            if (last !== undefined && f.measure(`${last} ${word}`) <= w - 8) out[out.length - 1] = `${last} ${word}`;
            else out.push(word);
          }
          return out;
        };
        let f = this.font(it.props.get('fontPathName'), FONT_SMALL);
        let lines = wrap(f);
        if (lines.length * (f.height + 1) > h) {
          f = this.font(FONT_TINY, FONT_SMALL);
          lines = wrap(f);
        }
        const step = f.height + 1;
        const color = it.props.has('foreColor') ? argbCss(layNum(it, 'foreColor') >>> 0) : '#ffffff';
        // Тінь — текст лягає і на темну, і на світлу частину градієнтних панелей (брифінги Factory Driver).
        const shadow = !it.props.has('foreColor');
        lines.slice(0, Math.max(1, Math.floor(h / step))).forEach((ln, k) => {
          const tx = Math.round(layNum(it, 'align', 0) === 1 ? x + (w - f.measure(ln)) / 2 : x);
          if (shadow) f.draw(g, ln, tx + 1, y + k * step + 1, 'rgba(0,0,0,0.9)');
          f.draw(g, ln, tx, y + k * step, color);
        });
        break;
      }
      case 'NFS5.ACCOUNTTHING': {
        // Рахунок гравця в нижній панелі (кар'єра): значення — `watch('Account.Cash')`, праворуч від підпису.
        const t = this.bind.watch?.('Account.Cash') ?? '';
        if (t) this.font(FONT_SMALL).draw(g, t, x, y + 5, '#ffbb00');
        break;
      }
      case 'NFS5.GouraudIndicatorBar': {
        // Смужка-показник (carcompare): градієнт c0 → c50 → c100 уздовж смуги, заповнена частка — значення
        // `othersource`; goingleft=1 — росте від правого краю.
        const v = this.bind.level?.(it.props.get('othersource') || (it.props.get('accessor') ?? ''));
        if (v == null) break;
        const [w, h] = layPair(it, 'size') ?? [100, 6];
        const fw = Math.round(w * Math.max(0, Math.min(1, v)));
        const fx = layNum(it, 'goingleft', 0) ? x + w - fw : x;
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(x, y, w, h);
        if (fw <= 0) break;
        if (layNum(it, 'hasshadow', 0)) {
          g.fillStyle = 'rgba(0,0,0,0.6)';
          g.fillRect(fx + 1, y + 1, fw, h);
        }
        const grad = g.createLinearGradient(x, 0, x + w, 0);
        grad.addColorStop(0, argbCss(layNum(it, 'c0', 0) >>> 0));
        grad.addColorStop(0.5, argbCss(layNum(it, 'c50', 0) >>> 0));
        grad.addColorStop(1, argbCss(layNum(it, 'c100', 0) >>> 0));
        g.fillStyle = grad;
        g.fillRect(fx, y, fw, h);
        break;
      }
      case 'NFS5.HEADER': {
        const f = this.font(FONT_HEADER);
        const t = this.str(it);
        const w = f.measure(t);
        // Оригінал: угорі ліворуч (знімки гаража й швидкої гонки), не по центру — там вкладки епох.
        void w;
        f.draw(g, t, 7, 5, 'rgba(0,0,0,0.8)');
        f.draw(g, t, 6, 4, '#ffffff');
        break;
      }
      case 'NFS5.GOTOBUTTON':
        this.button(g, it, x, y, st, hits);
        break;
      case 'NFS5.ComboBoxSlider':
      case 'NFS5.ColorBox':
        this.combo(g, it, x, y, st, hits);
        break;
      case 'NFS5.BOTTOMBARBUTTON':
        this.bottomButton(g, it, st, hits);
        break;
      default:
        this.bind.custom?.(g, it, x, y, hits, st);
        break;
    }
  }

  private gouraudCanvas(it: LayItem, w: number, h: number): HTMLCanvasElement {
    let c = this.gouraud.get(it);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const gg = c.getContext('2d')!;
    const img = gg.createImageData(w, h);
    const col = (k: string) => {
      const v = layNum(it, k, 0) >>> 0;
      return [(v >>> 16) & 255, (v >>> 8) & 255, v & 255, (v >>> 24) & 255];
    };
    const [ul, ur, bl, br] = [col('cUL'), col('cUR'), col('cBL'), col('cBR')];
    for (let yy = 0; yy < h; yy++) {
      const v = h > 1 ? yy / (h - 1) : 0;
      for (let xx = 0; xx < w; xx++) {
        const u = w > 1 ? xx / (w - 1) : 0;
        const o = (yy * w + xx) * 4;
        for (let k = 0; k < 4; k++)
          img.data[o + k] = (ul[k] * (1 - u) + ur[k] * u) * (1 - v) + (bl[k] * (1 - u) + br[k] * u) * v;
      }
    }
    gg.putImageData(img, 0, 0);
    this.gouraud.set(it, c);
    return c;
  }

  private button(g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, st: DrawState, hits: Hit[]): void {
    const w = layNum(it, 'width', 152);
    const h = layNum(it, 'height', 18);
    const f = this.font(it.props.get('fontPathName'));
    const t = this.str(it);
    const on = this.bind.enabled ? this.bind.enabled(it) : true;
    const hot = st.hover === it && on;
    const sel = on && !!this.bind.selected?.(it);
    // Телефон: видима кнопка з підписом — табличка, натискати — бічною кнопкою.
    // Телефон: кнопки сцени не малюються — усе роблять бічні кнопки (неактивна — бліда, без натискання).
    if (st.plates && t && (layNum(it, 'maincolor', 0xffbc0000) >>> 24) > 0) {
      const hit: Hit = { x, y, w, h, item: it, help: this.help(it), run: () => this.bind.press(it) };
      this.railed.push({ it, hit, combo: false, off: !on });
      return;
    }
    const argb = !on ? layNum(it, 'disabledcolor', 0x30ff0000) : hot || sel ? layNum(it, 'hovercolor', 0xffffbb00) : layNum(it, 'maincolor', 0xffbc0000);
    bar(g, it, x, y, w, h, argb >>> 0);
    if (hot) glint(g, x, y, w, 1, st, it.index);
    const ty = y + Math.round((h - f.height) / 2);
    f.draw(g, t, x + 7, ty + 1, 'rgba(0,0,0,0.6)');
    f.draw(g, t, x + 6, ty, on ? '#ffffff' : 'rgba(255,255,255,0.45)');
    if (on) hits.push({ x, y, w, h, item: it, help: this.help(it), run: () => this.bind.press(it) });
  }

  private combo(g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, st: DrawState, hits: Hit[]): void {
    // Закрита кнопка списку (0x4c5810): червона смуга (під курсором чи розкрита — золота 0xFFFFBB00), підпис білим
    // ліворуч, чорний роздільник за ним, значення чорним праворуч до x+w−12, ▼ (`weeicons.fsh` кадр 14); у ColorBox
    // замість значення — зразок 20×10. Стрілок ◂▸ немає: зона підпису перебирає варіанти по колу (0x4c6af0).
    const w = layNum(it, 'width', 152);
    const h = layNum(it, 'height', 18);
    const acc = it.props.get('accessor') ?? '';
    const ch = this.bind.choice?.(acc) ?? null;
    const label = this.str(it);
    const small = layNum(it, 'usesmallfont', 0) === 1;
    const lf = this.font(small ? FONT_SMALL : FONT_COMBO_LABEL);
    const vf = this.font(small ? FONT_SMALL : FONT_COMBO_VALUE);
    const nolabel = layNum(it, 'nolabel', 0);
    const hot = st.hover === it || st.open === it;
    const plate = !!st.plates && !!ch && ch.labels.length > 0;
    if (plate) {
      // Телефон: список не малюється в сцені — бічна кнопка з підписом і значенням.
      this.railed.push({
        it, combo: true, value: (ch.short ?? ch.labels)[ch.index] ?? '',
        hit: { x, y, w, h, item: it, help: '', run: (part) => this.comboRun(it, acc, ch, part) },
      });
      return;
    }
    bar(g, it, x, y, w, h, (hot ? layNum(it, 'hovercolor', 0xffffbb00) : layNum(it, 'maincolor', 0xffbc0000)) >>> 0);
    if (hot) glint(g, x, y, w, 1, st, it.index);
    const split = nolabel === 0 && label ? Math.round(lf.measure(label)) + 6 : 0;
    if (nolabel !== 3 && label) {
      const ly = y + Math.round((h - lf.height) / 2);
      lf.draw(g, label, x + 5, ly, '#ffffff');
    }
    if (split > 0) {
      g.fillStyle = '#000';
      g.fillRect(x + split, y, 1, h);
    }
    const down = this.icon('BarD');
    const aw = down ? down.width : 10;
    if (down) g.drawImage(down, x + w - aw - 3, y + Math.round((h - down.height) / 2));
    else tri(g, x + w - 8, y + h / 2, 1, '#000');
    const value = ch ? (ch.short ?? ch.labels)[ch.index] ?? '' : '';
    const sw = ch?.swatches?.[ch.index];
    if (sw) {
      g.fillStyle = sw;
      g.fillRect(x + w - 40, y + 4, 20, 10);
      g.strokeStyle = '#000';
      g.strokeRect(x + w - 39.5, y + 4.5, 19, 9);
    } else if (nolabel !== 2 && value) {
      const right = x + w - 12;
      const maxW = right - (x + split + 4);
      // Обрізання з трикрапкою — ширину міряти разом із нею.
      let shown = value;
      if (vf.measure(shown) > maxW) {
        let cut = value;
        while (cut.length > 1 && vf.measure(`${cut.trimEnd()}…`) > maxW) cut = cut.slice(0, -1);
        shown = `${cut.trimEnd()}…`;
      }
      if (maxW > 4) vf.draw(g, shown, Math.round(right - vf.measure(shown)), y + Math.round((h - vf.height) / 2), '#000000');
    }
    g.strokeStyle = '#000';
    g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    if (ch && ch.labels.length > 0) {
      const hit: Hit = {
        x, y, w, h, item: it, help: this.help(it), split: split > 0 ? x + split : undefined,
        run: (part) => this.comboRun(it, acc, ch, part),
      };
      hits.push(hit);
    }
  }

  /** Натиск на список: 1 — наступний варіант по колу (0x4bc690, «custom...» пропускається), 0 — розкрити. */
  private comboRun(it: LayItem, acc: string, ch: NonNullable<ReturnType<NonNullable<Bindings['choice']>>>, part: number): void {
    if (part === 1) {
      const n = ch.labels.length;
      let i = (ch.index + 1) % n;
      if (i === ch.skip && n > 1) i = (i + 1) % n;
      this.bind.select?.(acc, i);
    } else this.bind.press(it);
  }

  /**
   * Бічні кнопки телефона (власна адаптація): для кожної таблички — червона кнопка у вільній смузі (ліній-зв'язків
   * немає: користувачеві не сподобались). Сторона — за положенням таблички; якщо всі з одного боку (кнопки по центру) —
   * порівну за порядком згори. Кнопка списку відкриває той самий список; права зона «▸» — наступний варіант по колу.
   * `g` — у координатах макета (x < 0 і x > 640 — поза сценою). Повертає зони натискання.
   */
  drawRails(g: CanvasRenderingContext2D, st: DrawState, area: RailArea): Hit[] {
    const hits: Hit[] = [];
    this.railRects.clear();
    const barLay = this.barLayout;
    if (barLay) this.drawBar(g, st, area, barLay, hits);
    const items = [...this.railed].sort((a, b) => a.hit.y - b.hit.y || a.hit.x - b.hit.x);
    if (!items.length) return hits;
    const cx = (r: { hit: Hit }) => r.hit.x + r.hit.w / 2;
    let left = items.filter((r) => cx(r) < W / 2);
    let right = items.filter((r) => cx(r) >= W / 2);
    if (items.length >= 3 && Math.abs(left.length - right.length) > 2) {
      const half = Math.ceil(items.length / 2);
      left = items.slice(0, half);
      right = items.slice(half);
    }
    const f = this.font(FONT_BUTTON);
    const column = (list: typeof items, x0: number, x1: number, onLeft: boolean) => {
      const w = x1 - x0;
      if (!list.length || w < 40) return;
      const top = 8;
      const bottom = barLay ? RAIL_BAR_TOP - 6 : H - 8;
      const n = list.length;
      // Рівномірно на всю висоту смуги (як на розмітці користувача), у порядку табличок згори — лінії не перетинаються.
      const slot = (bottom - top) / n;
      const h = Math.max(RAIL_MIN_H, Math.min(RAIL_H, slot - RAIL_GAP));
      const ys = list.map((_, i) => top + slot * i + (slot - h) / 2);
      list.forEach((r, i) => {
        const y = Math.round(ys[i]);
        const it = r.it;
        this.railRects.set(it, { x: x0, y, w, h, left: onLeft });
        const hot = st.hover === it || st.open === it;
        const sel = !!this.bind.selected?.(it);
        bar(g, BAR_RAIL, x0, y, w, h, (r.off ? RAIL_OFF : hot || sel ? 0xffffbb00 : 0xffbc0000) >>> 0);
        if (hot && !r.off) glint(g, x0, y, w, 1, st, it.index);
        const cyc = r.combo ? RAIL_CYCLE_W : 0;
        // Підпис: назва поля (у кнопки — її текст), збільшений шрифт; не влазить — два рядки, далі трикрапка.
        const label = this.str(it).replace(/:\s*$/, '');
        const value = r.value ? r.value : '';
        // Найдовше слово має влізти: інакше шрифт менший (до 0,8 звичайного).
        // Зі значенням назва — в один рядок, тож міряти всю назву.
        const word = value ? f.measure(label) : Math.max(...label.split(/\s+/).map((s) => f.measure(s)));
        const k = Math.max(0.8, Math.min(RAIL_FONT_K, (w - 14 - cyc) / Math.max(1, word)));
        const maxW = (w - 14 - cyc) / k;
        const lines = wrap(f, label, maxW);
        const shown = lines.slice(0, value ? 1 : h >= f.height * k * 2 + 6 ? 2 : 1);
        if (lines.length > shown.length) {
          let t = shown[shown.length - 1];
          while (t.length > 1 && f.measure(`${t.trimEnd()}…`) > maxW) t = t.slice(0, -1);
          shown[shown.length - 1] = `${t.trimEnd()}…`;
        }
        g.save();
        const vf = this.font(FONT_COMBO_VALUE);
        const vh = value ? vf.height * RAIL_VALUE_K + 1 : 0;
        g.translate(x0 + 8, y + (h - f.height * k * shown.length - vh) / 2);
        g.scale(k, k);
        shown.forEach((t, k) => {
          f.draw(g, t, 1, 1 + k * f.height, 'rgba(0,0,0,0.6)');
          f.draw(g, t, 0, k * f.height, r.off ? 'rgba(255,255,255,0.45)' : '#ffffff');
        });
        g.restore();
        if (value) {
          // Значення списку — під назвою, жовте (як золота кнопка оригіналу), з трикрапкою.
          const vw = (w - 14 - cyc) / RAIL_VALUE_K;
          let v = value;
          if (vf.measure(v) > vw) {
            while (v.length > 1 && vf.measure(`${v.trimEnd()}…`) > vw) v = v.slice(0, -1);
            v = `${v.trimEnd()}…`;
          }
          const vy = Math.round(y + (h - f.height * k - vh) / 2 + f.height * k + 1);
          g.save();
          g.translate(x0 + 8, vy);
          g.scale(RAIL_VALUE_K, RAIL_VALUE_K);
          vf.draw(g, v, 1, 1, 'rgba(0,0,0,0.6)');
          vf.draw(g, v, 0, 0, '#ffdd55');
          g.restore();
        }
        if (cyc) {
          const sx = x0 + w - cyc;
          g.fillStyle = 'rgba(0,0,0,0.6)';
          g.fillRect(sx, y + 4, 1, h - 8);
          g.save();
          g.translate(sx + cyc / 2 - 1, y + h / 2);
          g.scale(1.6, 1.6);
          tri(g, 0, 0, 1, '#ffffff');
          g.restore();
          hits.push({ x: sx, y, w: cyc, h, item: it, help: '', run: () => r.hit.run(1) });
        }
        if (!r.off) hits.push({ x: x0, y, w: w - cyc, h, item: it, help: '', run: () => r.hit.run(0) });
      });
    };
    column(left, area.l0, area.l1, true);
    column(right, area.r0, area.r1, false);
    return hits;
  }

  // ——— Частини меню для панелей на весь екран (net/codes.ts): той самий вигляд, координати — css-пікселі ———

  private backdropCanvas: HTMLCanvasElement | null = null;
  /** Підкладка цього екрана (`screen=`, без кнопок і нижньої смуги) — на весь прямокутник w×h, зайве обрізано. */
  backdrop(g: CanvasRenderingContext2D, w: number, h: number): void {
    if (!this.backdropCanvas) {
      const c = (this.backdropCanvas = document.createElement('canvas'));
      c.width = W;
      c.height = H;
      const cg = c.getContext('2d')!;
      for (const l of this.prep.layouts.slice(1)) {
        if (l.items.some((it) => it.id === 'NFS5.BOTTOMBARBUTTON')) continue;
        for (let k = l.items.length - 1; k >= 0; k--) this.item(cg, l.items[k], { time: 0, hover: null, down: null }, []);
      }
    }
    const k = Math.max(w / W, h / H);
    g.drawImage(this.backdropCanvas, (w - W * k) / 2, (h - H * k) / 2, W * k, H * k);
  }

  /** «Назад» нижньої смуги (`bottombar.lay`) лівим верхнім кутом у x, y, у k раз більше; повертає розмір. */
  backButton(g: CanvasRenderingContext2D, x: number, y: number, k: number, down: boolean): { w: number; h: number } {
    const it = this.prep.layouts.flatMap((l) => l.items).find((i) => i.name === 'ID_BACKBUTTON');
    if (!it) return { w: 0, h: 0 };
    const hits: Hit[] = [];
    g.save();
    g.translate(x - layNum(it, 'posx', 0) * k, y - (layNum(it, 'posy', 0) + layNum(it, 'picoffy', 0)) * k);
    g.scale(k, k);
    this.bottomButton(g, it, { time: 0, hover: down ? it : null, down: down ? it : null }, hits);
    g.restore();
    return { w: (hits[0]?.w ?? 0) * k, h: (hits[0]?.h ?? 0) * k };
  }

  /** Кнопка меню: червона, вибрана чи натиснута — жовта, неактивна — бліда (як бічні кнопки телефона). */
  panelButton(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, text: string, look: 'on' | 'hot' | 'off', k: number): void {
    bar(g, BAR_RAIL, x, y, w, h, look === 'off' ? RAIL_OFF : look === 'hot' ? 0xffffbb00 : 0xffbc0000);
    const f = this.font(FONT_BUTTON);
    const fit = Math.min(k, (w - 16) / Math.max(1, f.measure(text)));
    g.save();
    g.translate(x + 8, y + (h - f.height * fit) / 2);
    g.scale(fit, fit);
    f.draw(g, text, 1, 1, 'rgba(0,0,0,0.6)');
    f.draw(g, text, 0, 0, look === 'off' ? 'rgba(255,255,255,0.45)' : '#ffffff');
    g.restore();
  }

  /** Картинка з `weeicons.fsh` за назвою (▼ списку, стрілки прокрутки). */
  icon(name: string): HTMLCanvasElement | null {
    const sh = this.shapes('weeicons.fsh');
    if (!sh) return null;
    const i = sh.fsh.images.findIndex((im) => im.name === name);
    return i >= 0 ? sh.get(i)?.canvas ?? null : null;
  }

  /**
   * Збільшена нижня смуга телефона: чорне тло на всю ширину екрана, елементи `bottombar.lay` — у RAIL_BAR_K раз
   * більші навколо верху смуги посередині (320, 456), донизу — за межі сцени; «назад» (posx < 100) — до лівого краю екрана, «вихід» (> 540) — до правого.
   */
  private drawBar(g: CanvasRenderingContext2D, st: DrawState, area: RailArea, bar: Layout, hits: Hit[]): void {
    const k = RAIL_BAR_K;
    g.fillStyle = '#000';
    g.fillRect(area.l0 - 6, RAIL_BAR_TOP, area.r1 - area.l0 + 12, H + RAIL_BAR_EXTRA - RAIL_BAR_TOP);
    const map = (x: number) => W / 2 + (x - W / 2) * k;
    for (let n = bar.items.length - 1; n >= 0; n--) {
      const it = bar.items[n];
      if (it.id === 'NFS5.Rectangle') continue;
      const ax = it.id === 'NFS5.BOTTOMBARBUTTON' ? layNum(it, 'posx', 0) : (layPair(it, 'pos') ?? [0, 0])[0];
      const dx = ax < 100 ? area.l0 - map(ax) : ax > 540 ? area.r1 - map(ax) : 0;
      const own: Hit[] = [];
      g.save();
      g.translate(dx + W / 2 - (W / 2) * k, RAIL_BAR_TOP * (1 - k));
      g.scale(k, k);
      this.item(g, it, st, own);
      g.restore();
      for (const h of own) hits.push({ ...h, x: dx + map(h.x), y: RAIL_BAR_TOP + (h.y - RAIL_BAR_TOP) * k, w: h.w * k, h: h.h * k });
    }
  }

  private bottomButton(g: CanvasRenderingContext2D, it: LayItem, st: DrawState, hits: Hit[]): void {
    const sh = this.shapes(it.props.get('shapePathName') ?? '');
    if (!sh) return;
    const hot = st.hover === it;
    const pressed = st.down === it;
    const k = pressed ? 'hovermousedown' : hot ? 'hover' : '';
    const a = layNum(it, `${k}startframe`, 0);
    const b = layNum(it, `${k}endframe`, a);
    const ticks = layNum(it, `${k}totalticks`, 0);
    // Тіки — *гіпотеза*: 60 за секунду; кадри по колу.
    const n = b - a + 1;
    // Кадр спрайта триває ticks/n тактів (60 за с): довший за 1/20 с — досить повільної частоти меню.
    if (n > 1 && ticks > 0) (ticks / n / 60 >= 0.05 ? st.animateSlow : st.animate)?.();
    const frame = n > 1 && ticks > 0 ? a + (Math.floor((st.time * 60) / Math.max(1, ticks / n)) % n) : a;
    const s = sh.get(frame) ?? sh.get(a);
    if (!s) return;
    const px = layNum(it, 'posx', 0);
    const py = layNum(it, 'posy', 0) + layNum(it, 'picoffy', 0);
    const align = layNum(it, 'align', 0);
    const t = this.str(it);
    const f = this.font(FONT_SMALL);
    const space = layNum(it, 'space', 0);
    const tw = t ? f.measure(t) : 0;
    const iw = s.image.width;
    const ih = s.image.height;
    // align 0 — значок від posx, текст праворуч; 1 — те саме («✕ exit», як на знімках оригіналу), але вся група
    // прилягає правим краєм тексту до posx.
    const ix = align === 1 ? px - tw - (t ? space : 0) - iw : px;
    // Верх значка — posy + picoffy (кадри оригіналу: значки 20×20 лежать у чорній смузі 456…480, верх ~458; раніше
    // порт підіймав їх на 6 пікселів — над смугою).
    const iy = py;
    drawFlipped(g, s.canvas, ix, iy, layNum(it, 'flip', 0));
    let x0 = ix;
    let x1 = ix + iw;
    if (t) {
      const tx = ix + iw + space;
      f.draw(g, t, tx, iy + Math.round((ih - f.height) / 2), hot ? '#ffbb00' : '#d8d8d8');
      x0 = Math.min(x0, tx);
      x1 = Math.max(x1, tx + tw);
    }
    hits.push({ x: x0, y: iy, w: x1 - x0, h: ih, item: it, help: this.help(it), run: () => this.bind.press(it) });
  }
}

/** Картинка з віддзеркаленням (`flip`: 1 — x, 2 — y). */
export function drawFlipped(g: CanvasRenderingContext2D, c: CanvasImageSource & { width: number; height: number }, x: number, y: number, flip: number): void {
  if (!flip) {
    g.drawImage(c, x, y);
    return;
  }
  g.save();
  g.translate(x + (flip & 1 ? c.width : 0), y + (flip & 2 ? c.height : 0));
  g.scale(flip & 1 ? -1 : 1, flip & 2 ? -1 : 1);
  g.drawImage(c, 0, 0);
  g.restore();
}

/** Відблиск, що біжить уздовж лінії (у оригіналі — «glinty»; швидкість і вигляд — *гіпотеза*). */
/**
 * Смуга кнопки оригіналу: колір `argb` згори світліший, донизу темніший, темний торець праворуч, тінь (`dropshadow`)
 * і «ніжки» (`stemleftheight`/`stemrightheight`) — тонкі темні лінії вниз від країв.
 */
function bar(g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, w: number, h: number, argb: number): void {
  const a = ((argb >>> 24) & 255) / 255;
  const r = (argb >>> 16) & 255;
  const gr = (argb >>> 8) & 255;
  const b = argb & 255;
  const c = (k: number) => `rgba(${Math.min(255, Math.round(r * k))},${Math.min(255, Math.round(gr * k))},${Math.min(255, Math.round(b * k))},${a})`;
  const stemL = layNum(it, 'stemleftheight', 0);
  const stemR = layNum(it, 'stemrightheight', 0);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  if (stemL > 0) g.fillRect(x, y + h, 1, stemL);
  if (stemR > 0) g.fillRect(x + w - 1, y + h, 1, stemR);
  if (layNum(it, 'dropshadow', 0) > 0) {
    g.fillStyle = `rgba(0,0,0,${0.6 * a})`;
    g.fillRect(x + 2, y + 2, w, h);
  }
  const grad = g.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, c(1.25));
  grad.addColorStop(0.45, c(1));
  grad.addColorStop(1, c(0.55));
  g.fillStyle = grad;
  g.fillRect(x, y, w, h);
  g.fillStyle = `rgba(0,0,0,${0.35 * a})`;
  g.fillRect(x + w - 3, y, 3, h);
  g.fillStyle = `rgba(255,255,255,${0.25 * a})`;
  g.fillRect(x, y, w - 3, 1);
}

function glint(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, st: DrawState, seed: number): void {
  const horizontal = w >= h;
  const len = horizontal ? w : h;
  if (len < 8) return;
  st.animateSlow?.();
  const time = st.time;
  const period = 2.4 + (seed % 5) * 0.37;
  const p = ((time + seed * 0.61) % period) / period;
  const c = p * (len + 60) - 30;
  const grad = horizontal ? g.createLinearGradient(x + c - 30, 0, x + c + 30, 0) : g.createLinearGradient(0, y + c - 30, 0, y + c + 30);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(x, y, Math.max(1, w), Math.max(1, h));
}

function tri(g: CanvasRenderingContext2D, x: number, y: number, dir: number, color: string): void {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x + dir * 2.5, y);
  g.lineTo(x - dir * 1.5, y - 3.5);
  g.lineTo(x - dir * 1.5, y + 3.5);
  g.closePath();
  g.fill();
}
