/**
 * Звук двигуна NFS5: шари з банку машини (`Sounds/<sound>.viv` → `.bnk`), мікшовані за таблицями `CRDl`
 * (formats/bnk.ts). Реверс — re/notes/nfs5/drive.md «Звук двигуна» (`0x4aa050`, `0x4ac780`, `0x4ac290`):
 * - `.ect` — двигун **без газу** (пік кривої на холостих), `.elt` — **під газом**; по 8 шарів: звуки банку < 64
 *   (ззаду, вихлоп — ГІПОТЕЗА) і ≥ 64 (спереду); у кабіні — замість них `.cct`/`.clt` (по 4 шари, слоти 16–31);
 * - індекс у кривих 0…511 = ⌊416·оберти/червона зона⌋ (511 — 1,23 червоної зони); друга таблиця CRDl («оберти»)
 *   грою не читається;
 * - газ згладжено байтом 0…252: угору крок (T − s)/2 (≥ 1), униз (T − s)/8 (≥ 1) щотіку 32 Гц (частота — ГІПОТЕЗА);
 *   x6 = s/2 + s/128 + s/64 (≤ 128), на відсічці — як повний газ; множник шару — крива C (`0x5d1764`): C[128 − x6]
 *   для «без газу», C[x6] для «під газом»;
 * - три режими слухача за камерою (`0x627f3c`, `0x4aa050`): кабіна (камера 1, режим 0) — таблиці `.cct`/`.clt`,
 *   капот (камера 0, режим 1) і зовні (2, 3, 4, проліт — режим ≥ 2) — `.ect`/`.elt`; множник гучності й напрям
 *   режиму — `VIEW` (поля «Engine Audio» +0/+4/+8/+0xC/+0x1C);
 * - напрям: зовні x5 = 64·(1 + cos θ) (θ — між «вперед» машини й напрямом від слухача до машини), у кабіні й на
 *   капоті — стале з `VIEW`; звуки < 64 — × C[x5], ≥ 64 — × C[128 − x5] (слухач позаду чує вихлоп, попереду —
 *   двигун спереду), у кабіні й на капоті ще × 94/128 (стерео-розкид `0x4ac290`, у порту — моно);
 * - гучність шару v = min(127, ((крива·g1·g2) >> 3)·M >> 18), M = min(2047, P·множник режиму/64), P — від відстані
 *   слухача (2048/(d + 2)) і обертів;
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

/** Вид слухача: кабіна (режим 0, камера 1), капот (режим 1, камера 0), зовні (режим ≥ 2). */
export type EngineView = 'cabin' | 'hood' | 'outside';

/**
 * Множник гучності M і напрям x5 за режимом (`0x4ac780`: поля «Engine Audio» +8/+0xC — кабіна, +0/+4 — капот, +0x1C —
 * зовні). Числа — з памʼяті живої гри (nfs5.exe, усі камери, 2026-12-17); стартові значення в `0x4acc10` інші
 * (70/20, 50/0, 170) — хто їх переписує, не знайдено (ГІПОТЕЗА: однакові для всіх машин).
 */
export const VIEW: Record<EngineView, { gain: number; x5: number }> = {
  cabin: { gain: 115, x5: 0 },
  hood: { gain: 90, x5: 35 },
  outside: { gain: 226, x5: -1 },
};

/** Вид для звуку двигуна (`0x4aa050`): з кабіни — режим 0, з капота — 1, решта (ззаду, телекамери, проліт) — зовні. */
export function engineView(cam: string, flyover: boolean): EngineView {
  if (flyover) return 'outside';
  return cam === 'cockpit' ? 'cabin' : cam === 'hood' ? 'hood' : 'outside';
}

/**
 * Зріз фільтра звуків, крім двигуна (Гц): у кабіні 3000, інакше 0xFFFF — без фільтра (Infinity) (`0x4a98e0`/`0x4a9c10` → `0x565f00`
 * для камер < 2, крім 0, коли `0x443ee0` = 0; що саме бібліотека робить із числом — ГІПОТЕЗА: зріз НЧ-фільтра в Гц).
 */
export function cabinMuffle(view: EngineView): number {
  return view === 'cabin' ? 3000 : Infinity;
}

/** Слухач: вид, відстань до машини (м) і cos θ. */
export interface EngineListener {
  view: EngineView;
  distance: number;
  cos: number;
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Множник висоти з ноти й підстроювання банку. */
  tune: number;
  /** Крива гучності, чи це шар «під газом» і чи кабінний (`.cct`/`.clt`). */
  layers: { volume: Uint8Array; on: boolean; cabin: boolean }[];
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
  private readonly hasCabin: boolean;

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
    /** `.cct` — кабіна без газу, `.clt` — кабіна під газом (порожні — у кабіні ті самі `.ect`/`.elt`). */
    cabinOff: CrdLayer[] = [],
    cabinOn: CrdLayer[] = [],
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = volume;
    this.out.connect(destination);
    this.hasCabin = cabinOff.length > 0 && cabinOn.length > 0;
    for (const [list, isOn, cabin] of [[off, false, false], [on, true, false], [cabinOff, false, true], [cabinOn, true, true]] as const) {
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
        v.layers.push({ volume: l.volume, on: isOn, cabin });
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
    const mode = VIEW[listener.view];
    const x5 = mode.x5 >= 0 ? mode.x5 : Math.max(0, Math.min(128, Math.round(64 * (1 + listener.cos))));
    const cabin = listener.view === 'cabin' && this.hasCabin;
    const spread = listener.view !== 'outside';
    const red = Math.max(1, this.redline);
    const idx = Math.max(0, Math.min(511, Math.floor((416 * rpm) / red)));
    // Загальна гучність M (`0x4aa050`): відстань, підсилення на високих обертах, режим слухача.
    const att = 2048 / (Math.max(0, listener.distance) + 2);
    const pct = Math.max(0, Math.min(150, (rpm * 127) / (red + 2000 + (this.automatic() ? 1000 : 0))));
    const vol = ((att * 127) / 128) * Math.max(1, (pct + 40) / 128);
    const P = Math.floor((10710 * vol) / 16384);
    const M = Math.min(2047, Math.floor((P * mode.gain) / 64));
    const pitch = 1.25 * (Math.max(0, rpm) / red + 0.2);
    const t = this.ctx.currentTime;
    for (const v of this.voices.values()) {
      const g2 = v.front ? (spread ? (CURVE[128 - x5] * 94) >> 7 : CURVE[128 - x5]) : CURVE[x5];
      let level = 0;
      for (const l of v.layers) {
        if (l.cabin !== cabin) continue;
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
