/**
 * Коментатор заїзду: `GameData/Speech/zzzxeng.viv` (BIGF, 163 файли) — фрази англійською, кожна — окремий банк
 * BNKl (formats/bnk.ts, звук 0). Які фрази до якої події — таблиця `oneshots.txt` у тому ж архіві (і копія `oneshots`):
 * групи `#Phrase_k<Подія>`, під кожною — список файлів у лапках. Умов і ймовірностей у таблиці немає: номер у групі
 * вибирає гра (з назв файлів видно варіанти — `youin1st…8th`, `youinlast` тощо). Порт вибирає так (ГІПОТЕЗА):
 *  - kCountdown: 3, 2, 1, «вперед» — за номером;
 *  - kLap: три набори по 8 (1st…8th) — випадковий набір, номер — коло; kFinalLap — випадкова з групи;
 *  - kLapPosition: два набори по 9 (1st…8th, last) — випадковий набір, номер — місце (останній — «last»);
 *  - kRacePlacing: 0 — перемога, 1…8 — місце, 9 — останній; kLostRace — інколи після фінішу не першим.
 * Фрази не накладаються: нова чекає кінця попередньої (черга до 2, решта відкидається).
 */
import { parseBnk } from '../formats/bnk';
import type { Viv } from '../formats/viv';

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
          buf.copyToChannel(pcm, 0);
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
  private any(group: string): void {
    const list = this.table.get(group);
    if (list?.length) this.say(list[Math.floor(this.random() * list.length)]);
  }

  /** Сказати фразу (назва файлу в архіві). */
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
    if (n >= 0 && n <= 3) this.pick('Countdown', 3 - n);
  }
  /** Почалось коло lap (2…8); останнє — «фінальне». */
  lap(lap: number, laps: number): void {
    if (lap === laps) return this.any('FinalLap');
    const sets = Math.floor((this.table.get('Lap')?.length ?? 0) / 8);
    if (lap >= 1 && lap <= 8 && sets) this.pick('Lap', Math.floor(this.random() * sets) * 8 + lap - 1);
  }
  /** Місце під час гонки (cars — усього машин). */
  place(place: number, cars: number): void {
    const i = place === cars && cars > 1 ? 8 : place - 1;
    if (i >= 0 && i <= 8) this.pick('LapPosition', (this.random() < 0.5 ? 0 : 9) + i);
  }
  /** Фініш гравця. */
  finish(place: number, cars: number): void {
    if (place === 1) return this.pick('RacePlacing', 0);
    this.pick('RacePlacing', place === cars ? 9 : place);
    if (this.random() < 0.5) this.any('LostRace');
  }
}
