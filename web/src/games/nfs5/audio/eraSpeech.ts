/**
 * Мовлення кінця ери (екран `endofera`): фраза коментатора з `Speech/zzzxeng.viv`, група `#Phrase_kEraComplete`
 * таблиці `oneshots.txt` — 0 `Era-ClassictoGolden`, 1 `Era-GoldentoModern`, 2 `Era-CEvoModecomplet` (за щойно
 * закритою ерою, як 0x4fd3d0 оригіналу, звук «Congrats_Speech»). Банк — BNKl, EA-XA (formats/bnk.ts).
 *
 * Для меню: `const speech = await loadEraSpeech(source)` (null — архіву немає), потім на вході в екран
 * `speech?.play(ctx, out, era)`; `stop()` — при виході з екрана.
 */
import { parseBnk } from '../formats/bnk';
import { parseViv } from '../formats/viv';
import { parseOneshots, SPEECH_FILE } from './commentator';
import { declick } from './declick';

/** Запасні назви, якщо в архіві немає таблиці. */
const ERA_FILES = ['era-classictogolden.bnk', 'era-goldentomodern.bnk', 'era-cevomodecomplet.bnk'];

export interface EraSpeech {
  /** PCM фрази ери 0…2 (моно) і частота; null — немає. */
  pcm(era: number): { samples: Float32Array<ArrayBuffer>; rate: number } | null;
  /** Програти фразу ери 0…2 у `out` (типово — `ctx.destination`). Повертає джерело (для зупинки) чи null. */
  play(ctx: BaseAudioContext, era: number, out?: AudioNode): AudioBufferSourceNode | null;
}

/** Розібрати архів мовлення (байти `Speech/zzzxeng.viv`). */
export function eraSpeech(raw: Uint8Array): EraSpeech {
  const viv = parseViv(raw);
  const t = viv.get('oneshots.txt') ?? viv.get('oneshots');
  const group = (t ? parseOneshots(new TextDecoder('latin1').decode(t)) : new Map<string, string[]>()).get('EraComplete');
  const names = group?.length === 3 ? group : ERA_FILES;
  const cache = new Map<number, { samples: Float32Array<ArrayBuffer>; rate: number } | null>();
  const pcm = (era: number) => {
    if (cache.has(era)) return cache.get(era)!;
    let r: { samples: Float32Array<ArrayBuffer>; rate: number } | null = null;
    const bytes = names[era] ? viv.get(names[era]) : null;
    if (bytes) {
      const bank = parseBnk(bytes);
      const s = bank.sounds.find((x) => x);
      if (s) r = { samples: bank.decode(s), rate: s.rate };
    }
    cache.set(era, r);
    return r;
  };
  return {
    pcm,
    play(ctx, era, out) {
      const p = pcm(era);
      if (!p) return null;
      const buf = ctx.createBuffer(1, p.samples.length, p.rate);
      buf.copyToChannel(declick(Float32Array.from(p.samples), p.rate), 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(out ?? ctx.destination);
      src.start();
      return src;
    },
  };
}

/** Прочитати й розібрати `Speech/zzzxeng.viv` з джерела файлів гри (немає файлу — null). */
export async function loadEraSpeech(source: { read(path: string): Promise<Uint8Array> }): Promise<EraSpeech | null> {
  try {
    return eraSpeech(await source.read(SPEECH_FILE));
  } catch {
    return null;
  }
}
