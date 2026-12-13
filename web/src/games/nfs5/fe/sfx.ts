/**
 * Звуки меню NFS5 (`GameData/Sounds/fesfx.bnk`, formats/bnk.ts): кнопки, повзунки, перехід екрана. Який звук на яку
 * подію — реверс `Porsche.exe` (re/notes/nfs5/fe.md, «Звуки меню»), номери слотів банку — `FE_SFX`. Гучність —
 * «звуки» з налаштувань (`soundVolume`). `lilfesfx.bnk` — ті самі звуки в 16 кГц (для слабких машин) — не потрібен.
 */
import type { FileSource } from '@shared/source';
import { decodeEaXaV2, parseBnk, type Bnk, type BnkSound } from '../formats/bnk';
import { declick } from '../audio/declick';

export const FE_SFX_FILE = 'Sounds/fesfx.bnk';

/** Слоти `fesfx.bnk` за подіями (реверс `0x4aadb0` і 38 його викликів — re/notes/nfs5/fe.md, «Звуки меню»). */
export const SFX = {
  /** Перехід на новий екран (`0x4d2100`). */
  screen: 0,
  /** «Назад», коли є попередній екран (`0x4d5fb0`). */
  back: 1,
  /** Розкрити список ComboBox/ListBox. */
  listOpen: 2,
  /** Закрити список повз нього. */
  listClose: 3,
  /** «Назад» без попереднього екрана. */
  backRoot: 4,
  /** Натиск кнопки, крок значення списку, вибір пункту. */
  press: 5,
  /** Наведення (лише миша). */
  hover: 6,
  /** Повзунок ◂▸. */
  slider: 8,
  /** Символ у полі введення. */
  type: 9,
  sell: 10,
  buy: 11,
  /** Старт заїзду (і тест-драйву): випадковий із 20…24. */
  start: () => 20 + Math.floor(Math.random() * 5),
} as const;
/** Гучність оригіналу: 127·L²·85 >> 21 з 127 (L — «звуки» 0…127) ≈ 0,65·L². */
const LEVEL_MAX = 0.65;

let source: FileSource | null = null;
let bank: Promise<{ bnk: Bnk; raw: Uint8Array } | null> | null = null;
let ctx: AudioContext | null = null;
let gain: GainNode | null = null;
let volume = 1;
const buffers = new Map<number, AudioBuffer>();
/** Останній запуск кожного слота (мс) — щоб наведення, що мерехтить, не тріщало. */
const lastAt = new Map<number, number>();

/** `&mute` в адресі (тестові вкладки) — меню мовчить. */
const muted = () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('mute');

export function initSfx(src: FileSource, vol: number): void {
  if (muted()) return;
  source ??= src;
  setSfxVolume(vol);
}

/** v — «звуки» з налаштувань 0…1. */
export function setSfxVolume(v: number): void {
  const l = Math.max(0, Math.min(1, v));
  volume = LEVEL_MAX * l * l;
  if (gain) gain.gain.value = volume;
}

function load(): Promise<{ bnk: Bnk; raw: Uint8Array } | null> {
  bank ??= source ? source.read(FE_SFX_FILE).then((raw) => ({ bnk: parseBnk(raw), raw })).catch(() => null) : Promise.resolve(null);
  return bank;
}

/** Програти звук слота `index` банку (null/невідомий — тиша). */
export function playSfx(index: number | null | undefined): void {
  if (index === null || index === undefined || volume <= 0 || !source) return;
  const now = performance.now();
  if (now - (lastAt.get(index) ?? -1e9) < 60) return;
  lastAt.set(index, now);
  void load().then((b) => {
    const snd = b?.bnk.sounds[index];
    if (!b || !snd) return;
    if (!ctx) {
      ctx = new AudioContext();
      gain = ctx.createGain();
      gain.gain.value = volume;
      gain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume();
    let buf = buffers.get(index);
    if (!buf) {
      const chans = decodeChannels(b.raw, snd);
      buf = ctx.createBuffer(chans.length, snd.samples, snd.rate);
      chans.forEach((pcm, k) => buf!.copyToChannel(declick(pcm, snd.rate), k));
      buffers.set(index, buf);
    }
    const node = ctx.createBufferSource();
    node.buffer = buf;
    node.connect(gain!);
    node.start();
  });
}

/**
 * Канали звуку: звуки 0…9 банку — стерео EA-XA v2, канали окремими потоками: тег PT 0x88 — дані лівого, 0x89 —
 * правого (заміряно на `fesfx.bnk`: зсуви 1208 і 16103 у звуку 0). `Bnk.decode` знає лише моно.
 */
export function decodeChannels(raw: Uint8Array, s: BnkSound): Float32Array<ArrayBuffer>[] {
  const left = decodeEaXaV2(raw, s.dataOffset, s.samples);
  const right = s.channels > 1 ? s.tags.get(0x89) : undefined;
  return right !== undefined ? [left, decodeEaXaV2(raw, right, s.samples)] : [left];
}
