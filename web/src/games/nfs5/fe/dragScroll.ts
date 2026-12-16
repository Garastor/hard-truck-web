/**
 * Прокрутка списків меню перетягуванням пальцем (своє, для телефона; в оригіналі — лише стрілки `ARup`/`A2up` і
 * колесо). Списки-дерева деталей (`drawTree` у fe/index.ts: крамниця, угоди, налаштування, вживані) позначають свої
 * зони натискання ціллю прокрутки (`withPan`); fe/view.ts віддає сюди натиск, рух і відпускання:
 * - натиск на рядку чи порожньому місці списку — ще дотик (вибір рядка, як раніше);
 * - рух далі за поріг (`slop`, логічні пікселі) — прокрутка: вибору не буде, вершина списку йде за пальцем
 *   (рядок за рядком — дерево малює цілі рядки, дробова частина накопичується);
 * - відпускання після прокрутки — інерція: швидкість останніх ~0,1 с, згасання e^(−4t), зупинка нижче 1 рядка/с;
 *   новий натиск інерцію зупиняє.
 * Стрілки праворуч і тягнення змінюють ту саму вершину (`PanTarget`), тож ідуть синхронно.
 * Горизонтальні цілі (`axis: 'x'`) — шкала часу хроніки: та сама механіка по x, повзунок років іде синхронно;
 * `touchOnly` — лише палець (мишею — як раніше: зони без прокрутки, порожнє місце не перехоплює наведення).
 */
import type { Hit } from './screen';

/** Список, що гортається: вершина (номер першого видимого рядка) і її межа. */
export interface PanTarget {
  key: string;
  /** Висота рядка, логічні пікселі. */
  rowH: number;
  get(): number;
  set(top: number): void;
  /** Найбільша вершина (рядків − видимих). */
  max(): number;
  /** Вісь тягнення (типово y); для x «рядок» — колонка, тягнення вліво — далі. */
  axis?: 'x' | 'y';
  /** Лише дотик (pointerType ≠ mouse). */
  touchOnly?: boolean;
}

/** Поріг тягнення, логічні пікселі (view.ts переводить зі ~8 css-пікселів). */
export const PAN_SLOP = 6;
const DECAY = 4;
const STOP = 1;
const SAMPLE = 0.1;

interface Press {
  target: PanTarget;
  y0: number;
  pos0: number;
  moved: boolean;
  samples: { y: number; t: number }[];
}

export class DragScroll {
  private press: Press | null = null;
  private glide: { target: PanTarget; pos: number; vel: number; t: number } | null = null;

  /** Натиск (t — секунди): true — у списку (тягнення можливе). */
  down(target: PanTarget | undefined, y: number, t: number): boolean {
    this.glide = null;
    this.press = target ? { target, y0: y, pos0: target.get(), moved: false, samples: [{ y, t }] } : null;
    return !!target;
  }

  /** Рух: true — іде прокрутка (дотик скасовано). */
  move(y: number, t: number, slop = PAN_SLOP): boolean {
    const p = this.press;
    if (!p) return false;
    if (!p.moved && Math.abs(y - p.y0) <= slop) return false;
    p.moved = true;
    p.samples.push({ y, t });
    while (p.samples.length > 2 && t - p.samples[0].t > SAMPLE) p.samples.shift();
    const pos = clamp(p.pos0 - (y - p.y0) / p.target.rowH, p.target.max());
    p.target.set(Math.round(pos));
    return true;
  }

  /** Відпускання: true — була прокрутка (вибору рядка немає); тоді — інерція. */
  up(y: number, t: number): boolean {
    const p = this.press;
    this.press = null;
    if (!p?.moved) return false;
    p.samples.push({ y, t });
    const a = p.samples.find((s) => t - s.t <= SAMPLE) ?? p.samples[0];
    const dt = t - a.t;
    const vel = dt > 0.01 ? -(y - a.y) / dt / p.target.rowH : 0;
    const pos = clamp(p.pos0 - (y - p.y0) / p.target.rowH, p.target.max());
    if (Math.abs(vel) > STOP) this.glide = { target: p.target, pos, vel, t };
    return true;
  }

  /** Координата руху за віссю натиснутої цілі. */
  coord(x: number, y: number): number {
    return this.press?.target.axis === 'x' ? x : y;
  }

  /** Скасування (pointercancel). */
  cancel(): void {
    this.press = null;
  }

  /** Чи котиться список за інерцією (меню малює кадри з повною частотою). */
  gliding(t: number): boolean {
    // Список не малюється (інший екран) — інерцію покинуто.
    if (this.glide && t - this.glide.t > 0.3) this.glide = null;
    return !!this.glide;
  }

  /** Чи йде тягнення. */
  get dragging(): boolean {
    return !!this.press?.moved;
  }

  /** Крок інерції списку key (кличе малювання списку щокадру). */
  step(key: string, t: number): void {
    const g = this.glide;
    if (!g || g.target.key !== key) return;
    const dt = Math.min(0.1, Math.max(0, t - g.t));
    g.t = t;
    g.pos = clamp(g.pos + g.vel * dt, g.target.max());
    g.vel *= Math.exp(-DECAY * dt);
    g.target.set(Math.round(g.pos));
    if (Math.abs(g.vel) < STOP || g.pos <= 0 || g.pos >= g.target.max()) this.glide = null;
  }
}

const clamp = (v: number, max: number) => Math.max(0, Math.min(v, Math.max(0, max)));

/** Спільна прокрутка списків меню. */
export const listPan = new DragScroll();

const PAN = Symbol('pan');
const BG = Symbol('panBackground');
/** Зона натискання з ціллю прокрутки; background — порожнє місце списку (дотик нічого не робить). */
export function withPan(hit: Hit, target: PanTarget, background = false): Hit {
  (hit as Hit & { [PAN]?: PanTarget })[PAN] = target;
  if (background) (hit as Hit & { [BG]?: true })[BG] = true;
  return hit;
}
/** Порожнє місце списку — без звуку й дії на дотик. */
export function isPanBackground(hit: Hit | undefined | null): boolean {
  return !!hit && !!(hit as Hit & { [BG]?: true })[BG];
}
/** Ціль прокрутки зони для цього вводу (touchOnly — лише палець). */
export function panFor(hit: Hit | undefined | null, touch: boolean): PanTarget | undefined {
  const t = panOf(hit);
  return t && (touch || !t.touchOnly) ? t : undefined;
}
/** Зона, якої для миші немає (порожнє місце цілі лише для дотику). */
export function touchOnlyHit(hit: Hit): boolean {
  return isPanBackground(hit) && !!panOf(hit)?.touchOnly;
}
/** Координата натиску для цілі (x — горизонтальна). */
export const axisCoord = (t: PanTarget | undefined, x: number, y: number): number => (t?.axis === 'x' ? x : y);
/** Ціль прокрутки зони (якщо є). */
export function panOf(hit: Hit | undefined | null): PanTarget | undefined {
  return hit ? (hit as Hit & { [PAN]?: PanTarget })[PAN] : undefined;
}
