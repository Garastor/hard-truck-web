/**
 * Розблокування звуку на телефоні (iOS Safari). Браузер пускає звук AudioContext лише після жесту гравця, і
 * `resume()` діє лише в обробнику «справжнього» жесту: `touchend`, `click`, `pointerup`, `keydown` (не
 * `pointerdown`/`touchstart`). У NFS5 кілька контекстів (музика й звуки меню, ролики, заїзд), і кожен
 * розблоковував себе сам, часто з `pointerdown` чи вже після жесту — звук з'являвся «раптом», на якомусь
 * наступному переході меню. Тут — одне місце: кожен створений контекст запам'ятовується, і на кожен жест
 * усі призупинені відновлюються. Згорнули застосунок — контексти призупиняються, повернули — відновлюються.
 * До першого дотику звуку на iOS не буде ніяк (вступний ролик іде без звуку) — так влаштований браузер.
 */
const contexts = new Set<AudioContext>();
/** Контексти, які гра призупинила сама (пауза заїзду, пауза музики) — жест їх не будить. */
const held = new WeakSet<AudioContext>();
let installed = false;
let base: typeof AudioContext | null = null;

function resumeAll(): void {
  for (const c of contexts) {
    if (c.state === 'closed') contexts.delete(c);
    else if (c.state !== 'running' && !held.has(c)) void base!.prototype.resume.call(c).catch(() => undefined);
  }
}

export function installAudioUnlock(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const Base =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Base) return;
  base = Base;
  const Tracked = class extends Base {
    constructor(opts?: AudioContextOptions) {
      super(opts);
      contexts.add(this);
    }
    override suspend(): Promise<void> {
      held.add(this);
      return super.suspend();
    }
    override resume(): Promise<void> {
      held.delete(this);
      return super.resume();
    }
  };
  window.AudioContext = Tracked;
  for (const ev of ['touchend', 'click', 'pointerup', 'keydown'])
    window.addEventListener(ev, resumeAll, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return resumeAll();
    for (const c of contexts) if (c.state === 'running') void Base.prototype.suspend.call(c).catch(() => undefined);
  });
}
