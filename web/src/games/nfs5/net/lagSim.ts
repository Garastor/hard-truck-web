/**
 * Налагодження мережевого заїзду: погана мережа на вході (Docs/nfs5/multiplayer.md «Як перевіряти»). Адреса
 * `?netlag=запізнення,розкид,втрати,кожні,розрив` — мс, ± мс, %, с, мс; `?netlag` без чисел — 100,80,10,5,700.
 * Кожен пакет машин приходить із запізненням (± розкид — тож і не по черзі), частина губиться, а раз на «кожні»
 * секунд зв'язок зникає на «розрив». Лише пакети машин (канал `fast`); події сесії — як були.
 */
export interface LagParams {
  delay: number;
  jitter: number;
  drop: number;
  every: number;
  gap: number;
}

export const LAG_DEFAULT: LagParams = { delay: 100, jitter: 80, drop: 10, every: 5, gap: 700 };

/** Розібрати `netlag`; null — вимкнено. */
export function parseLag(v: string | null): LagParams | null {
  if (v === null) return null;
  const n = v.split(',').map((x) => Number(x));
  const at = (i: number, d: number) => (Number.isFinite(n[i]) && v.split(',')[i] !== '' ? Math.max(0, n[i]) : d);
  const o = LAG_DEFAULT;
  return { delay: at(0, o.delay), jitter: at(1, o.jitter), drop: at(2, o.drop), every: at(3, o.every), gap: at(4, o.gap) };
}

export class LagSim {
  private readonly t0 = performance.now();

  constructor(
    readonly p: LagParams,
    private readonly deliver: (d: ArrayBuffer) => void,
    private readonly random: () => number = Math.random,
  ) {}

  static fromUrl(deliver: (d: ArrayBuffer) => void): LagSim | null {
    if (typeof location === 'undefined') return null;
    const p = parseLag(new URLSearchParams(location.search).get('netlag'));
    return p ? new LagSim(p, deliver) : null;
  }

  /** Чи зараз розрив (мс від старту). */
  inGap(ms: number): boolean {
    const { every, gap } = this.p;
    return every > 0 && gap > 0 && (ms % (every * 1000)) < gap;
  }

  push(d: ArrayBuffer): void {
    if (this.inGap(performance.now() - this.t0) || this.random() * 100 < this.p.drop) return;
    const wait = Math.max(0, this.p.delay + (this.random() * 2 - 1) * this.p.jitter);
    setTimeout(() => this.deliver(d), wait);
  }
}
