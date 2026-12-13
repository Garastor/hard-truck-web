/**
 * Розблокування звуку на телефоні (iOS Safari). Браузер пускає звук AudioContext лише після жесту гравця, і
 * `resume()` діє лише в обробнику «справжнього» жесту: `touchend`, `click`, `pointerup`, `keydown` (не
 * `pointerdown`/`touchstart`). У NFS5 кілька контекстів (музика й звуки меню, ролики, заїзд), і кожен
 * розблоковував себе сам, часто з `pointerdown` чи вже після жесту — звук з'являвся «раптом», на якомусь
 * наступному переході меню. Тут — одне місце: кожен створений контекст запам'ятовується, і на кожен жест
 * усі призупинені відновлюються. Згорнули застосунок — контексти призупиняються, повернули — відновлюються.
 * До першого дотику звуку на iOS не буде ніяк (вступний ролик іде без звуку) — так влаштований браузер.
 *
 * Без клацань (iPhone: «дзеленчання» в кінці звуків і на переходах меню ↔ гонка): обрив ненульового сигналу на iOS
 * чути як клацання чи дзеленчання.
 * - Перехід сторінки — через `leavePage`: гра спершу чекає, поки короткі звуки (кнопки, удари, фрази — не петлі,
 *   до `ONE_SHOT_MAX` с) дограють (не довше `WAIT_MAX_MS`), і лише тоді переходить на інший екран (прохання
 *   користувача: не затухання, а дочекатися звуку).
 * - Те, що саме не закінчується (петля двигуна, сирена, музика), знімається мікрорампою `FADE_MS` — на слух це не
 *   затухання, лише прибирає сходинку сигналу. Для цього в кожного контексту своя головна гучність: `destination`
 *   повертає `GainNode`, з'єднаний зі справжнім виходом; `suspend()`/`close()` спершу зводять її до нуля.
 */
/** Мікрорампа головної гучності перед зупинкою, мс. */
export const FADE_MS = 10;
/** Довший за це звук (музика, ролик) не чекаємо, с. */
export const ONE_SHOT_MAX = 4;
/** Найдовше чекання коротких звуків перед переходом, мс. */
export const WAIT_MAX_MS = 2500;
/** Короткі звуки, що зараз грають: джерело → проміс кінця. */
const oneShots = new Map<AudioBufferSourceNode, Promise<void>>();
/** Чекаємо лише на звуки контекстів, що справді грають (призупинений — звук не скінчиться ніколи). */
const playing = (src: AudioBufferSourceNode) => src.context.state === 'running';
const contexts = new Set<AudioContext>();
const masters = new WeakMap<AudioContext, GainNode>();
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Плавно до гучності v за FADE_MS (від поточного значення). */
function ramp(c: AudioContext, v: number): void {
  const g = masters.get(c);
  if (!g || c.state === 'closed') return;
  const t = c.currentTime;
  g.gain.cancelScheduledValues(t);
  g.gain.setValueAtTime(g.gain.value, t);
  g.gain.linearRampToValueAtTime(v, t + FADE_MS / 1000);
}

/** Дочекатися, поки дограють короткі звуки (не довше WAIT_MAX_MS). */
export async function oneShotsDone(): Promise<void> {
  const live = [...oneShots].filter(([src]) => playing(src)).map(([, p]) => p);
  if (!live.length) return;
  await Promise.race([Promise.all(live), wait(WAIT_MAX_MS)]);
}

/** Усі контексти сторінки — до тиші мікрорампою; проміс — коли вона дограла. */
export async function fadeAllAudio(): Promise<void> {
  let any = false;
  for (const c of contexts) {
    if (c.state !== 'running') continue;
    ramp(c, 0);
    any = true;
  }
  if (any) await wait(FADE_MS + 15);
}

/** Перехід на іншу адресу (меню ↔ гонка, повтор) без обриву звуку: дограти короткі звуки, зняти петлі, перейти. */
export function leavePage(url?: string): void {
  void oneShotsDone().then(fadeAllAudio).then(() => {
    if (url === undefined) location.reload();
    else location.href = url;
  });
}
/** Контексти, які гра призупинила сама (пауза заїзду, пауза музики) — жест їх не будить. */
const held = new WeakSet<AudioContext>();
let installed = false;
let base: typeof AudioContext | null = null;

function resumeAll(): void {
  for (const c of contexts) {
    if (c.state === 'closed') contexts.delete(c);
    else if (c.state !== 'running' && !held.has(c))
      void base!.prototype.resume.call(c).then(() => ramp(c, 1), () => undefined);
  }
}

export function installAudioUnlock(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const Base =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Base) return;
  base = Base;
  const realDest =
    Object.getOwnPropertyDescriptor(Base.prototype, 'destination')?.get ??
    (typeof BaseAudioContext !== 'undefined' ? Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination')?.get : undefined);
  if (!realDest) return;
  const dest = realDest as (this: AudioContext) => AudioDestinationNode;
  const Tracked = class extends Base {
    constructor(opts?: AudioContextOptions) {
      super(opts);
      contexts.add(this);
      const g = super.createGain();
      g.connect(dest.call(this) as AudioDestinationNode);
      masters.set(this, g);
    }
    // Короткі звуки запам'ятовуємо від start() до 'ended' — перехід сторінки чекає на них.
    override createBufferSource(): AudioBufferSourceNode {
      const src = super.createBufferSource();
      const start = src.start.bind(src);
      src.start = (when?: number, offset?: number, duration?: number) => {
        start(when, offset, duration);
        const b = src.buffer;
        if (!src.loop && b && b.duration <= ONE_SHOT_MAX)
          oneShots.set(src, new Promise((r) => src.addEventListener('ended', () => (oneShots.delete(src), r()), { once: true })));
      };
      return src;
    }
    // Усі звуки йдуть у головну гучність (вузол-посередник), не прямо на вихід.
    override get destination(): AudioDestinationNode {
      return (masters.get(this) ?? dest.call(this)) as unknown as AudioDestinationNode;
    }
    override async suspend(): Promise<void> {
      held.add(this);
      if (this.state === 'running') {
        ramp(this, 0);
        await wait(FADE_MS + 10);
      }
      return super.suspend();
    }
    override async resume(): Promise<void> {
      held.delete(this);
      await super.resume();
      ramp(this, 1);
    }
    override async close(): Promise<void> {
      if (this.state === 'running') {
        ramp(this, 0);
        await wait(FADE_MS + 10);
      }
      contexts.delete(this);
      return super.close();
    }
  };
  window.AudioContext = Tracked;
  for (const ev of ['touchend', 'click', 'pointerup', 'keydown'])
    window.addEventListener(ev, resumeAll, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return resumeAll();
    for (const c of contexts)
      if (c.state === 'running') {
        ramp(c, 0);
        void wait(FADE_MS + 10).then(() => (document.hidden ? Base.prototype.suspend.call(c) : ramp(c, 1))).catch(() => undefined);
      }
  });
  // Закриття чи перехід, що оминув `leavePage`, — хоча б почати затухання.
  window.addEventListener('pagehide', () => {
    for (const c of contexts) if (c.state === 'running') ramp(c, 0);
  });
}
