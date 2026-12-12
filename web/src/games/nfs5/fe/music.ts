/**
 * Музика NFS5 (`GameData/Music/zzzymus.viv`, 28 потоків EA ASF — formats/asf.ts): меню `menu01…05`, перегони
 * `game01…14`, після гонки — `win01…04` (перемога), `lose01…04` (поразка), `vic01` (кінець ери/турніру, *гіпотеза*).
 *
 * Файл необов'язковий (`NFS5_EXTRAS` у files.ts): без нього все працює мовчки. Архів 117 МБ читається один раз: з нього копіюються лише потрібні сторінці треки (меню — 5 × ~5 МБ; їзда — 3
 * випадкові `game` + `win`/`lose`), решта звільняється. Трек декодується повністю перед грою (~5 млн відліків,
 * десятки мс) в AudioBuffer; по закінченні — наступний трек списку. Гучність — `musicVolume` у `nfs5.fe.v1`
 * (0…1; звуки гри — `soundVolume`, їх застосовує їзда).
 *
 * Використання: меню — `initMusic(source)`, `playMusic('menu')`; їзда — те саме з `'race'`, після фінішу
 * `playMusic(won ? 'win' : 'lose')`, на паузі `pauseMusic()`/`resumeMusic()`, на виході `stopMusic()`.
 * Браузер не грає звук до першого дотику: контекст відновлюється на першому pointerdown/keydown.
 */
import type { FileSource } from '@shared/source';
import { decodeAsf } from '../formats/asf';
import { parseViv } from '../formats/viv';

export type MusicKind = 'menu' | 'race' | 'win' | 'lose' | 'victory';

export const MUSIC_FILE = 'Music/zzzymus.viv';
const SETTINGS_KEY = 'nfs5.fe.v1';
const PREFIX: Record<MusicKind, string> = { menu: 'menu', race: 'game', win: 'win', lose: 'lose', victory: 'vic' };
/** Скільки треків перегонів тримати в пам'яті сторінки. */
const RACE_TRACKS = 3;

/** Гучності з налаштувань меню (0…1). */
export function volumes(): { music: number; sound: number } {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as { musicVolume?: number; soundVolume?: number };
    return { music: s.musicVolume ?? 0.6, sound: s.soundVolume ?? 1 };
  } catch {
    return { music: 0.6, sound: 1 };
  }
}

const shuffle = <T>(a: T[]): T[] => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

let source: FileSource | null = null;
let ctx: AudioContext | null = null;
let gain: GainNode | null = null;
/** Стиснені треки за видом: [ім'я, байти]. */
const tracks = new Map<MusicKind, [string, Uint8Array][]>();
let loading: Promise<void> | null = null;
let wanted: MusicKind[] = [];
let playing: { kind: MusicKind; node: AudioBufferSourceNode; index: number } | null = null;
let volume = volumes().music;
let paused = false;
/** Архіву немає (необов'язковий файл — NFS5_EXTRAS) чи він не читається: більше не пробувати. */
let unavailable = false;

/** Звідки читати архів (FileSource гри). Повторний виклик нічого не робить. */
export function initMusic(src: FileSource): void {
  source ??= src;
}

function audio(): { ctx: AudioContext; gain: GainNode } {
  if (!ctx) {
    ctx = new AudioContext();
    gain = ctx.createGain();
    gain.gain.value = volume;
    gain.connect(ctx.destination);
    const resume = () => {
      if (ctx?.state === 'suspended' && !paused) void ctx.resume();
    };
    for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, resume, { capture: true });
  }
  return { ctx, gain: gain! };
}

/** Прочитати архів і залишити треки потрібних видів. */
async function ensure(kinds: MusicKind[]): Promise<void> {
  const need = kinds.filter((k) => !tracks.has(k));
  if (!need.length || !source) return;
  const raw = await source.read(MUSIC_FILE);
  const viv = parseViv(raw);
  for (const k of need) {
    let list = viv.entries.filter((e) => e.name.toLowerCase().startsWith(PREFIX[k]));
    if (k === 'race') list = shuffle(list).slice(0, RACE_TRACKS);
    else list.sort((a, b) => a.name.localeCompare(b.name));
    // Копія (slice), щоб 117 МБ архіву звільнились.
    tracks.set(k, list.map((e) => [e.name, raw.slice(e.offset, e.offset + e.size)]));
  }
}

function startTrack(kind: MusicKind, index: number): void {
  const list = tracks.get(kind);
  if (!list?.length) return;
  const { ctx: c, gain: g } = audio();
  const [, bytes] = list[index % list.length];
  // Одразу в канали буфера (без проміжних масивів — удвічі менше пам'яті на піку); декодується лише трек, що грає.
  let buf: AudioBuffer | null = null;
  decodeAsf(bytes, (info) => {
    buf = c.createBuffer(info.channels, Math.max(1, info.samples), info.rate);
    return Array.from({ length: info.channels }, (_, k) => buf!.getChannelData(k));
  });
  if (!buf) return;
  const node = c.createBufferSource();
  node.buffer = buf;
  node.connect(g);
  const one = kind === 'win' || kind === 'lose' || kind === 'victory';
  node.onended = () => {
    if (playing?.node !== node) return;
    playing = null;
    if (!one) startTrack(kind, index + 1);
  };
  playing = { kind, node, index };
  node.start();
}

/**
 * Грати музику виду `kind` (меню і перегони — по колу, перемога/поразка — один трек). Той самий вид, що вже
 * грає, не перезапускається. Помилки (немає файлу) — тихо: музика необов'язкова.
 */
export async function playMusic(kind: MusicKind): Promise<void> {
  wanted = [kind];
  if (unavailable || playing?.kind === kind) return;
  stopNode();
  const kinds: MusicKind[] = kind === 'race' ? ['race', 'win', 'lose', 'victory'] : [kind];
  try {
    loading = (loading ?? Promise.resolve()).then(() => ensure(kinds));
    await loading;
  } catch (e) {
    unavailable = true;
    loading = null;
    console.info('NFS5: музики немає — граємо без неї', e);
    return;
  }
  if (wanted[0] !== kind || playing) return;
  const list = tracks.get(kind);
  if (!list?.length) return;
  startTrack(kind, Math.floor(Math.random() * list.length));
}

function stopNode(): void {
  const p = playing;
  playing = null;
  if (!p || !ctx) return;
  const g = ctx.createGain();
  // Коротке згасання, щоб не клацало.
  p.node.disconnect();
  p.node.connect(g).connect(gain!);
  g.gain.setValueAtTime(1, ctx.currentTime);
  g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
  p.node.stop(ctx.currentTime + 0.45);
}

/** Зупинити музику. */
export function stopMusic(): void {
  wanted = [];
  stopNode();
}

/** Пауза гри: призупинити весь звуковий контекст музики. */
export function pauseMusic(): void {
  paused = true;
  void ctx?.suspend();
}

export function resumeMusic(): void {
  paused = false;
  void ctx?.resume();
}

/** Гучність музики 0…1 (діє одразу; збереження в налаштуваннях — справа меню). */
export function setMusicVolume(v: number): void {
  volume = Math.max(0, Math.min(1, v));
  if (gain && ctx) gain.gain.setTargetAtTime(volume, ctx.currentTime, 0.05);
}

/** Що грає зараз (для перевірок): вид і ім'я треку. */
export function nowPlaying(): { kind: MusicKind; name: string } | null {
  if (!playing) return null;
  const list = tracks.get(playing.kind) ?? [];
  return { kind: playing.kind, name: list[playing.index % list.length]?.[0] ?? '' };
}
