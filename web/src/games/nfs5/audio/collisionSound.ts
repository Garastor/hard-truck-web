/**
 * Звуки ударів `Sounds/SND_coll.bnk` за оригіналом (`0x40f740` → `0x4a93c0` → `0x4a8e60`, re/notes/nfs5/drive.md
 * «Звуки ударів»): подія удару має категорію й індекс; індекс веде на трійку слотів банку, з якої грає випадковий,
 * не той самий, що минулого разу (у трійці 57 повтор дозволено). Висота — без змін; гучність — сила удару `0x430`:
 * 0x40 + сила·63/10, обрізано (повна ≈ від 10). За кадр — лише найгучніший удар.
 */
import type { Bnk } from '../formats/bnk';
import { declick } from './declick';

/** Перший слот трійки за класом звуку предмета (`animdefs` audioType 0…12, категорія 3). */
export const ITEM_SLOTS = [112, 115, 118, 121, 86, 83, 124, 48, 48, 51, 54, 54, 57];

export class CollisionSound {
  private readonly buffers = new Map<number, AudioBuffer | null>();
  private readonly last = new Map<number, number>();
  private pending: { base: number; gain: number } | null = null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
    private readonly bank: Bnk,
  ) {}

  /** Подія удару: перша трійка base, сила force (`0x430`; тихіші за 1,5 не звучать). */
  hit(base: number, force: number): void {
    if (force <= 1.5) return;
    const gain = Math.max(2, Math.min(63, (force * 63) / 10)) / 63;
    if (!this.pending || gain > this.pending.gain) this.pending = { base, gain };
  }

  /** Раз на кадр: зіграти найгучніший удар кадру. */
  flush(): void {
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    const prev = this.last.get(p.base);
    const choices = [0, 1, 2].map((k) => p.base + k).filter((s) => this.bank.sounds[s] && (s !== prev || p.base === 57));
    if (!choices.length) return;
    const slot = choices[Math.floor(Math.random() * choices.length)];
    this.last.set(p.base, slot);
    const buf = this.buffer(slot);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = p.gain;
    src.connect(g).connect(this.out);
    src.start();
  }

  private buffer(slot: number): AudioBuffer | null {
    if (this.buffers.has(slot)) return this.buffers.get(slot)!;
    const s = this.bank.sounds[slot];
    let b: AudioBuffer | null = null;
    if (s && s.channels === 1) {
      const pcm = this.bank.decode(s);
      b = this.ctx.createBuffer(1, pcm.length, s.rate);
      b.copyToChannel(declick(pcm, s.rate), 0);
    }
    this.buffers.set(slot, b);
    return b;
  }
}
