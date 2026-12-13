/**
 * Звук двигуна NFS5: шари з банку машини (`Sounds/<sound>.viv` → `.bnk`), мікшовані за таблицями `CRDl`
 * (formats/bnk.ts). Реверс — re/notes/nfs5/drive.md «Звук двигуна» (`0x4aa050`, `0x4ac780`, `0x4ac290`):
 * - `.ect` — двигун **без газу** (пік кривої на холостих), `.elt` — **під газом**; по 8 шарів: звуки банку < 64
 *   (ззаду, вихлоп — ГІПОТЕЗА) і ≥ 64 (спереду); `.cct`/`.clt` (кабіна) поки не вживаються;
 * - індекс у кривих 0…511 = ⌊416·оберти/червона зона⌋ (511 — 1,23 червоної зони); друга таблиця CRDl («оберти»)
 *   грою не читається;
 * - газ згладжено байтом 0…252: угору крок (T − s)/2 (≥ 1), униз (T − s)/8 (≥ 1) щотіку 32 Гц (частота — ГІПОТЕЗА);
 *   x6 = s/2 + s/128 + s/64 (≤ 128), на відсічці — як повний газ; множник шару — крива C (`0x5d1764`): C[128 − x6]
 *   для «без газу», C[x6] для «під газом»;
 * - напрям: x5 = 64·(1 + cos θ) (θ — між «вперед» машини й напрямом від слухача до машини), у кабіні 20; звуки < 64 —
 *   × C[x5], ≥ 64 — × C[128 − x5] (слухач позаду чує вихлоп, попереду — двигун спереду);
 * - гучність шару v = min(127, ((крива·g1·g2) >> 3)·M >> 18), M — від відстані слухача (2048/(d + 2)) і обертів;
 * - висота одна на всі шари: 1,25·(оберти/червона зона + 0,2) × 2^(((60 − нота 0x07)·100 + підстроювання 0x10)/1200).
 * Не відтворено: Доплер, перемикання (гучність × (1 + d84/f5)/2), звуки запуску й турбіни.
 */
import type { Bnk, BnkSound, CrdLayer } from '../formats/bnk';

/** Крива C[0…128] оригіналу (`0x5d1764`): опукла 0 → 127. */
const CURVE = [
  0, 3, 7, 10, 13, 16, 19, 22, 24, 27, 29, 31, 33, 35, 37, 39, 41, 43, 45, 46, 48, 50, 51, 53, 54, 55, 57, 58, 60, 61, 62, 63,
  65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 84, 85, 86, 87, 88, 88, 89, 90, 91, 91, 92,
  93, 94, 94, 95, 96, 96, 97, 98, 98, 99, 100, 100, 101, 101, 102, 103, 103, 104, 104, 105, 106, 106, 107, 107, 108, 108, 109,
  109, 110, 110, 111, 111, 112, 112, 113, 113, 114, 114, 115, 115, 116, 116, 117, 117, 118, 118, 119, 119, 119, 120, 120, 121,
  121, 122, 122, 122, 123, 123, 124, 124, 125, 125, 125, 126, 127, 127,
];

/** Слухач: у кабіні (режим 0) чи зовні — відстань до машини (м) і cos θ. */
export interface EngineListener {
  cockpit: boolean;
  distance: number;
  cos: number;
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Множник висоти з ноти й підстроювання банку. */
  tune: number;
  /** Крива гучності й чи це шар «під газом». */
  layers: { volume: Uint8Array; on: boolean }[];
  front: boolean;
}

/** Знакове значення тегу (довжину тегу парсер не зберігає: ≤ 1 байт чи 2 байти — ГІПОТЕЗА). */
function signedTag(v: number | undefined): number {
  if (v === undefined) return 0;
  if (v >= 0x8000) return v - 0x10000;
  if (v >= 0x80 && v < 0x100) return v - 0x100;
  return v;
}

export function voiceTune(s: BnkSound): number {
  const cents = (60 - (s.note ?? 60)) * 100 + signedTag(s.tags.get(0x10));
  return 2 ** (cents / 1200);
}

export class EngineSound {
  private readonly voices = new Map<number, Voice>();
  private readonly out: GainNode;
  /** Згладжений газ 0…252 (`0x6563c8`). */
  private s = 0;
  private acc = 0;

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    bank: Bnk,
    /** `.ect` — без газу. */
    off: CrdLayer[],
    /** `.elt` — під газом. */
    on: CrdLayer[],
    /** Червона зона (f21, `spec+0x94`). */
    private readonly redline: number,
    private readonly automatic: () => boolean = () => false,
    volume = 0.55,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = volume;
    this.out.connect(destination);
    for (const [list, isOn] of [[off, false], [on, true]] as const) {
      for (const l of list) {
        let v = this.voices.get(l.sound);
        if (!v) {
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
          v = { src, gain, tune: voiceTune(s), layers: [], front: l.sound >= 64 };
          this.voices.set(l.sound, v);
        }
        v.layers.push({ volume: l.volume, on: isOn });
      }
    }
  }

  /** Щокадру: оберти, газ 0…1, відсічка, слухач; dt — секунди. */
  update(rpm: number, throttle: number, cutting: boolean, listener: EngineListener, dt: number): void {
    // Згладжування газу — кроками 32 Гц.
    const T = Math.round(Math.max(0, Math.min(1, throttle)) * 252);
    this.acc += dt * 32;
    for (; this.acc >= 1; this.acc--) {
      const d = T - this.s;
      if (d > 0) this.s += Math.max(1, Math.trunc(d / 2));
      else if (d < 0) this.s += Math.min(-1, Math.trunc(d / 8));
    }
    const thr = cutting ? 127 : this.s >> 1;
    const x6 = Math.min(128, Math.max(0, thr + (thr >> 6) + (thr >> 5)));
    const x5 = listener.cockpit ? 20 : Math.max(0, Math.min(128, Math.round(64 * (1 + listener.cos))));
    const red = Math.max(1, this.redline);
    const idx = Math.max(0, Math.min(511, Math.floor((416 * rpm) / red)));
    // Загальна гучність M (`0x4aa050`): відстань, підсилення на високих обертах, режим слухача.
    const att = 2048 / (Math.max(0, listener.distance) + 2);
    const pct = Math.max(0, Math.min(150, (rpm * 127) / (red + 2000 + (this.automatic() ? 1000 : 0))));
    const vol = ((att * 127) / 128) * Math.max(1, (pct + 40) / 128);
    const P = Math.floor((10710 * vol) / 16384);
    const M = Math.min(2047, Math.floor((P * (listener.cockpit ? 70 : 170)) / 64));
    const pitch = 1.25 * (Math.max(0, rpm) / red + 0.2);
    const t = this.ctx.currentTime;
    for (const v of this.voices.values()) {
      const g2 = v.front ? CURVE[128 - x5] : CURVE[x5];
      let level = 0;
      for (const l of v.layers) {
        const g1 = l.on ? CURVE[x6] : CURVE[128 - x6];
        level = Math.max(level, Math.min(127, Math.floor((Math.floor((l.volume[idx] * g1 * g2) / 8) * M) / 262144)));
      }
      v.gain.gain.setTargetAtTime(level / 127, t, 0.03);
      v.src.playbackRate.setTargetAtTime(Math.max(0.05, Math.min(4, pitch * v.tune)), t, 0.03);
    }
  }

  /** Стан для налагодження: гучність і швидкість кожного шару. */
  state(): { sound: number; gain: number; rate: number }[] {
    return [...this.voices].map(([sound, v]) => ({ sound, gain: v.gain.gain.value, rate: v.src.playbackRate.value }));
  }

  dispose(): void {
    // Петлі не обриваємо посеред хвилі (на iPhone — клацання): мікрорампа виходу до нуля, зупинка після неї.
    const ctx = this.out.context, t = ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(this.out.gain.value, t);
    this.out.gain.linearRampToValueAtTime(0, t + 0.01);
    for (const v of this.voices.values()) v.src.stop(t + 0.015);
    setTimeout(() => {
      for (const v of this.voices.values()) v.src.disconnect();
      this.out.disconnect();
    }, 40);
  }
}
