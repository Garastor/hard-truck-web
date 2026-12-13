/**
 * Сирена міліції в погоні (реверс `Porsche.exe` `0x4a7080/0x4a7660`; re/notes/nfs5/drive.md «Міліція»): звучить лише
 * в машини в погоні, гучність 127·(4900 − d)/4900, проба 6 чи 8 банку (дві по черзі; SuperCop — 9).
 * ГІПОТЕЗИ порту: банк — `Sounds/SND_coll.bnk` (проби 6 і 8 там — зациклені тони ≈ 0,35 с, 735…1378 Гц, як сирена;
 * 9 — коротший цикл); 4900 — квадрат відстані (70 м), тож гучність = 1 − d²/4900; перша машина в погоні — проба 6,
 * друга — 8 (більше двох сирен разом не звучить).
 */
import type { Bnk } from '../formats/bnk';

export const SIREN_FILE = 'Sounds/SND_coll.bnk';
const SAMPLES = [6, 8];
/** Квадрат відстані, на якій сирена стихає, м² (4900 оригіналу). */
const RANGE2 = 4900;

export class Siren {
  private readonly voices: { src: AudioBufferSourceNode; gain: GainNode }[] = [];

  constructor(ctx: AudioContext, out: AudioNode, bank: Bnk) {
    for (const n of SAMPLES) {
      const s = bank.sounds[n];
      if (!s || s.channels !== 1) continue;
      const pcm = bank.decode(s);
      const buf = ctx.createBuffer(1, pcm.length, s.rate);
      buf.copyToChannel(pcm, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      if (s.loopEnd && s.loopEnd > (s.loopStart ?? 0)) {
        src.loopStart = (s.loopStart ?? 0) / s.rate;
        src.loopEnd = s.loopEnd / s.rate;
      }
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(out);
      src.start();
      this.voices.push({ src, gain });
    }
  }

  /** Відстані до машин у погоні, м (найближчі перші). */
  update(dist: number[]): void {
    this.voices.forEach((v, i) => {
      const d = dist[i];
      v.gain.gain.value = d === undefined ? 0 : Math.max(0, 1 - (d * d) / RANGE2) * 0.6;
    });
  }

  stop(): void {
    // Мікрорампа до нуля, потім зупинка — без клацання посеред хвилі.
    for (const v of this.voices) {
      const t = v.src.context.currentTime;
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(v.gain.gain.value, t);
      v.gain.gain.linearRampToValueAtTime(0, t + 0.01);
      v.src.stop(t + 0.015);
    }
  }
}
