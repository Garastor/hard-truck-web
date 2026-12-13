/**
 * Коментатор заїзду: `GameData/Speech/zzzxeng.viv` (BIGF, 163 файли) — фрази англійською, кожна — окремий банк
 * BNKl (formats/bnk.ts, звук 0). Які фрази до якої події — таблиця `oneshots.txt` у тому ж архіві (і копія `oneshots`):
 * групи `#Phrase_k<Подія>`, під кожною — список файлів у лапках. Умов у таблиці немає — їх ставить код (реверс,
 * re/notes/nfs5/drive.md «Коментатор»). Під час заїзду оригінал говорить ЛИШЕ на перетині лінії кола гравцем
 * (`0x4277d0`, кільце, не фінішний перетин) — посеред кола, при обгонах, мовчить; місце в підсумку — після фінішу.
 *  - kCountdown: 3, 2, 1, «вперед» — за номером (`0x414ff0`);
 *  - лінія кола — `lapCalls`; фініш — `finishCalls`.
 * Фрази не накладаються: нова чекає кінця попередньої (черга — до 6, як кільце оригіналу, що відкидає надлишок).
 */
import { parseBnk } from '../formats/bnk';
import type { Viv } from '../formats/viv';
import { declick } from './declick';

export const SPEECH_FILE = 'Speech/zzzxeng.viv';

/** `oneshots.txt` → група (без `#Phrase_k`) → назви файлів (у нижньому регістрі). */
export function parseOneshots(text: string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  let cur: string[] | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const g = /^#Phrase_k(\w+)/.exec(line);
    if (g) groups.set(g[1], (cur = []));
    else if (cur) {
      const f = /^"([^"]+)"/.exec(line);
      if (f) cur.push(f[1].toLowerCase());
    }
  }
  return groups;
}

/** Фраза: група `oneshots.txt` і номер у ній. */
export type Phrase = [group: string, index: number];

/** Стан гравця на перетині лінії кола (`0x4277d0`). */
export interface LapLine {
  /** Пройдено кіл (N ≥ 1), усього кіл. */
  done: number;
  laps: number;
  /** Машин у заїзді, місце гравця (з 1). */
  cars: number;
  place: number;
  /**
   * Відрив, цілі секунди (`0x435460`): найбільший серед суперників (відстань до гравця вздовж траси / швидкість);
   * > 0 — лідер попереду на стільки, < 0 — гравець лідирує на стільки.
   */
  gap: number;
  /** Швидкість гравця, м/с (фрази відриву — лише понад 13,39). */
  speed: number;
  /** Щойно пройдене коло — найкраще в заїзді (з другого кола). */
  bestLap: boolean;
}

/** Поріг швидкості для фраз відриву, м/с (`0x5b2df8`). */
export const GAP_SPEED = 13.39;

/**
 * Відрив у цілих секундах (`0x435460`): для кожного суперника — відстань уздовж траси до гравця (м; в оригіналі зрізи ×
 * 6 — ГІПОТЕЗА, що це метри) / швидкість: суперник позаду — max(½ v гравця, v суперника), попереду — max(½ v суперника,
 * v гравця); з відкиданням дробу. Найбільше серед суперників; гравець не швидше 13,39 м/с — 0.
 */
export function raceGap(me: { progress: number; car: { speed: number } }, others: readonly { progress: number; car: { speed: number } }[]): number {
  const vp = me.car.speed;
  if (vp <= GAP_SPEED) return 0;
  let gap = -Infinity;
  for (const o of others) {
    const d = o.progress - me.progress, vo = o.car.speed;
    const v = d <= 0 ? Math.max(0.5 * vp, vo) : Math.max(0.5 * vo, vp);
    gap = Math.max(gap, Math.trunc(d / v));
  }
  return Number.isFinite(gap) ? gap : 0;
}

/**
 * Фрази перетину лінії кола, у порядку черги (`0x4277d0`): kLap (номер пройденого кола, набір 1 чи 2 навмання —
 * третій оригінал не вживає); при 2 машинах — kPositionRel за перевагою; при більше 2 — kLapPosition (місце, набір
 * навмання; 8-ме — «8th» чи «last») і kLapTimeBehind (відставання від лідера, до 12 с; набір навмання; номер = секунди,
 * тож «1sec» не звучить — як в оригіналі); kBestLap (з 2-го кола, найкраще); kFinalLap (почалось останнє коло).
 * Фінішний перетин — без фраз.
 */
export function lapCalls(l: LapLine, random: () => number = Math.random): Phrase[] {
  const out: Phrase[] = [];
  if (l.done < 1 || l.done >= l.laps) return out;
  const r = () => (random() < 0.5 ? 0 : 1);
  if (l.done <= 8) out.push(['Lap', l.done - 1 + 8 * r()]);
  const fast = l.speed > GAP_SPEED;
  if (l.cars === 2) {
    if (fast) {
      const lead = -l.gap;
      const i = lead >= 31 ? 0 : lead >= 13 ? 1 : lead >= 7 ? 2 : lead >= 1 ? 9 - lead : lead >= -4 ? 9 : 10;
      out.push(['PositionRel', i]);
    }
  } else if (l.cars > 2) {
    const p = l.place - 1;
    out.push(['LapPosition', (p === 7 && r() ? 8 : p) + 9 * r()]);
    if (fast && l.gap > 0) out.push(['LapTimeBehind', Math.min(12, l.gap) + 13 * r()]);
  }
  if (l.bestLap && l.done >= 2) out.push(['BestLap', Math.floor(random() * 4)]);
  if (l.done === l.laps - 1) out.push(['FinalLap', Math.floor(random() * 6)]);
  return out;
}

/**
 * Фрази підсумку після фінішу (`0x41d050`): kRacePlacing — 1-ше «you won» чи «you placed 1st», 8-ме — «8th» чи
 * «last» (навмання), інші — за місцем; kLostRace — якщо останній і машин більше 1.
 */
export function finishCalls(place: number, cars: number, random: () => number = Math.random): Phrase[] {
  const out: Phrase[] = [];
  if (place < 1 || place > 8) return out;
  out.push(['RacePlacing', place === 1 ? (random() < 0.5 ? 0 : 1) : place === 8 ? (random() < 0.5 ? 8 : 9) : place]);
  if (place === cars && cars > 1) out.push(['LostRace', random() < 0.5 ? 0 : 1]);
  return out;
}

export class Commentator {
  private queue: string[] = [];
  private busy = false;
  private readonly cache = new Map<string, AudioBuffer | null>();
  readonly table: Map<string, string[]>;

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
    private readonly viv: Viv,
    private readonly random: () => number = Math.random,
  ) {
    const t = viv.get('oneshots.txt') ?? viv.get('oneshots');
    this.table = parseOneshots(t ? new TextDecoder('latin1').decode(t) : '');
  }

  private buffer(name: string): AudioBuffer | null {
    if (this.cache.has(name)) return this.cache.get(name)!;
    let buf: AudioBuffer | null = null;
    try {
      const raw = this.viv.get(name);
      if (raw) {
        const bank = parseBnk(raw);
        const s = bank.sounds.find((x) => x);
        if (s) {
          const pcm = bank.decode(s);
          buf = this.ctx.createBuffer(1, pcm.length, s.rate);
          buf.copyToChannel(declick(pcm, s.rate), 0);
        }
      }
    } catch (e) {
      console.warn(`Фраза ${name} не декодувалась`, e);
    }
    this.cache.set(name, buf);
    return buf;
  }

  /** Фраза групи за номером (поза межами — нічого). */
  private pick(group: string, index: number): void {
    const name = this.table.get(group)?.[index];
    if (name) this.say(name);
  }

  /** Сказати фразу (назва файлу в архіві). */
  say(name: string): void {
    if (this.queue.length >= 6) return;
    this.queue.push(name);
    if (!this.busy) this.next();
  }

  private next(): void {
    const name = this.queue.shift();
    if (!name) {
      this.busy = false;
      return;
    }
    const buf = this.buffer(name);
    if (!buf) return this.next();
    this.busy = true;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.out);
    src.onended = () => this.next();
    src.start();
  }

  /** Відлік: 3, 2, 1 і «вперед» (n = 0). */
  countdown(n: number): void {
    if (n >= 0 && n <= 3) this.pick('Countdown', 3 - n);
  }
  /** Гравець перетнув лінію кола (не фінішну). */
  lapLine(l: LapLine): void {
    for (const [g, i] of lapCalls(l, this.random)) this.pick(g, i);
  }
  /** Фініш гравця: підсумок місця. */
  finish(place: number, cars: number): void {
    for (const [g, i] of finishCalls(place, cars, this.random)) this.pick(g, i);
  }
}
