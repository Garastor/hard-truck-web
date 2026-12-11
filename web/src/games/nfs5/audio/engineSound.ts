/**
 * Звук двигуна NFS5: шари з банку машини (`Sounds/<sound>.viv` → `.bnk`), мікшовані за таблицями `CRDl`
 * (formats/bnk.ts): `.ect` — під газом, `.elt` — без газу (у кабіні — `.cct`/`.clt`, поки не вживаються).
 *
 * Як працює (власна реалізація; ГІПОТЕЗИ позначено):
 * - вісь таблиць — 512 точок обертів від холостих (800) до обмежувача (redline + 50) — ГІПОТЕЗА;
 * - гучність шару — крива таблиці (0…127) × частка газу (для `.ect`) чи × (1 − газ) (для `.elt`);
 * - висота: кожен шар звучить «рідно» на обертах свого піку гучності, далі швидкість відтворення ∝ обертам —
 *   ГІПОТЕЗА (числа «висоти» таблиці ≈ індекс/4 — спільна шкала обертів; тег 0x07 «нота» поки не вживається);
 * - петлі — з тегів 0x86/0x87 банку; без петлі — увесь звук.
 */
import type { Bnk, CrdLayer } from '../formats/bnk';

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Оберти, на яких шар звучить без зміни висоти. */
  baseRpm: number;
}

export class EngineSound {
  private readonly voices = new Map<number, Voice>();
  private readonly out: GainNode;
  private load = 0;

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    bank: Bnk,
    private readonly on: CrdLayer[],
    private readonly off: CrdLayer[],
    private readonly idle: number,
    private readonly max: number,
    volume = 0.55,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = volume;
    this.out.connect(destination);
    for (const l of [...on, ...off]) {
      if (this.voices.has(l.sound)) continue;
      const s = bank.sounds[l.sound];
      if (!s || s.channels !== 1) continue;
      const pcm = bank.decode(s);
      const buf = ctx.createBuffer(1, pcm.length, s.rate);
      buf.copyToChannel(pcm, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      if (s.loopStart !== null && s.loopEnd !== null && s.loopEnd > s.loopStart) {
        src.loopStart = s.loopStart / s.rate;
        src.loopEnd = (s.loopEnd + 1) / s.rate;
      }
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(this.out);
      src.start();
      // Пік гучності шару (за обома таблицями) — його «рідні» оберти.
      let peak = 0;
      let at = 0;
      for (const t of [...on, ...off]) {
        if (t.sound !== l.sound) continue;
        for (let i = 0; i < 512; i++) if (t.volume[i] > peak) (peak = t.volume[i]), (at = i);
      }
      this.voices.set(l.sound, { src, gain, baseRpm: this.rpmAt(at) });
    }
  }

  private rpmAt(i: number): number {
    return this.idle + (i / 511) * (this.max - this.idle);
  }

  /** Щокадру: оберти й газ 0…1 (dt — для згладжування газу). */
  update(rpm: number, throttle: number, dt: number): void {
    this.load += (throttle - this.load) * Math.min(1, dt * 8);
    const i = Math.max(0, Math.min(511, Math.round(((rpm - this.idle) / (this.max - this.idle)) * 511)));
    const sum = new Map<number, number>();
    for (const l of this.on) sum.set(l.sound, (sum.get(l.sound) ?? 0) + (l.volume[i] / 127) * this.load);
    for (const l of this.off) sum.set(l.sound, (sum.get(l.sound) ?? 0) + (l.volume[i] / 127) * (1 - this.load));
    const t = this.ctx.currentTime;
    for (const [id, v] of this.voices) {
      v.gain.gain.setTargetAtTime(Math.min(1, sum.get(id) ?? 0), t, 0.03);
      v.src.playbackRate.setTargetAtTime(Math.max(0.3, Math.min(3, Math.max(rpm, this.idle) / v.baseRpm)), t, 0.03);
    }
  }

  /** Стан для налагодження: гучність і швидкість кожного шару. */
  state(): { sound: number; gain: number; rate: number }[] {
    return [...this.voices].map(([sound, v]) => ({ sound, gain: v.gain.gain.value, rate: v.src.playbackRate.value }));
  }

  dispose(): void {
    for (const v of this.voices.values()) {
      v.src.stop();
      v.src.disconnect();
    }
    this.out.disconnect();
  }
}
