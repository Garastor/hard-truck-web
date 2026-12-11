/**
 * Коментатор заїзду: `GameData/Speech/zzzxeng.viv` (BIGF, 163 файли) — фрази англійською, кожна — окремий банк
 * BNKl (formats/bnk.ts, звук 0). Назви — за подією: відлік `sor-a-3/2/1/go`, коло `lap-2nd…lap-8th`, `lap-final`,
 * місце під час гонки `place-youin1st…8th`, фініш `place-youplace1st…8th`, перемога `place-youwonrace`.
 * Таблиця `oneshots.txt` (умови й імовірності фраз) не розбиралась — порт вибирає фразу за назвою сам (ГІПОТЕЗА).
 * Фрази не накладаються: нова чекає кінця попередньої (черга до 2, решта відкидається).
 */
import { parseBnk } from '../formats/bnk';
import type { Viv } from '../formats/viv';

export const SPEECH_FILE = 'Speech/zzzxeng.viv';

const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

export class Commentator {
  private queue: string[] = [];
  private busy = false;
  private readonly cache = new Map<string, AudioBuffer | null>();

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
    private readonly viv: Viv,
  ) {}

  private buffer(name: string): AudioBuffer | null {
    if (this.cache.has(name)) return this.cache.get(name)!;
    let buf: AudioBuffer | null = null;
    try {
      const raw = this.viv.get(`${name}.bnk`);
      if (raw) {
        const bank = parseBnk(raw);
        const s = bank.sounds.find((x) => x);
        if (s) {
          const pcm = bank.decode(s);
          buf = this.ctx.createBuffer(1, pcm.length, s.rate);
          buf.copyToChannel(pcm, 0);
        }
      }
    } catch (e) {
      console.warn(`Фраза ${name} не декодувалась`, e);
    }
    this.cache.set(name, buf);
    return buf;
  }

  /** Сказати фразу (назва без `.bnk`); urgent — без черги, перервати нічого не може (відлік). */
  say(name: string): void {
    if (this.queue.length >= 2) return;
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
    this.say(n > 0 ? `sor-a-${n}` : 'sor-a-go');
  }
  /** Почалось коло lap (2…8); останнє — «фінальне». */
  lap(lap: number, laps: number): void {
    if (lap === laps) this.say('lap-final');
    else if (lap >= 2 && lap <= 8) this.say(`lap-${ORD[lap - 1]}`);
  }
  /** Нове місце під час гонки. */
  place(place: number): void {
    if (place >= 1 && place <= 8) this.say(`place-youin${ORD[place - 1]}`);
  }
  /** Фініш гравця. */
  finish(place: number): void {
    this.say(place === 1 ? 'place-youwonrace' : `place-youplace${ORD[Math.min(7, place - 1)]}`);
  }
}
