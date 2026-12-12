/**
 * Мікшер гучностей NFS5: окремі рівні музики в меню й у гонці, звуків кнопок меню, мотора, ефектів (удари, сирена)
 * і коментатора. Оригінал (`audioreal.lay`, accessor `Audio.<X>Level`) має п'ять рівнів — музика, ефекти (`Sfx`),
 * мотор (`Engine`), мова (`Speech`), оточення (`Ambient`); порт ділить музику на меню й гонку (прохання
 * користувача), оточення не має (таких звуків у порту немає).
 *
 * - Музика меню й звуки кнопок — як і раніше, `musicVolume`/`soundVolume` у `nfs5.fe.v1` (їх пише меню, fe/index.ts).
 * - Рівні гонки — свій ключ `nfs5.mix.v1`; немає — як старі загальні («музика» → гонка, «звуки» → мотор, ефекти,
 *   коментатор), тож без нових налаштувань звук гонки не змінюється.
 * - Заїзд (drive.ts) з'єднує звуки через шини `raceBuses` — по `GainNode` на групу.
 * - Меню (fe/index.ts): кнопки «музика» / «звуки» відкривають список каналів `mixRows`, вибір каналу — список
 *   гучностей 0…100 %.
 */

export type MixChannel = 'menuMusic' | 'raceMusic' | 'menuSfx' | 'engine' | 'effects' | 'speech';
/** Канали, що зберігаються в `nfs5.mix.v1` (решта — у `nfs5.fe.v1`). */
export type RaceChannel = 'raceMusic' | 'engine' | 'effects' | 'speech';
export type MixLevels = Record<MixChannel, number>;

export const MIX_KEY = 'nfs5.mix.v1';
const FE_KEY = 'nfs5.fe.v1';
const RACE: readonly RaceChannel[] = ['raceMusic', 'engine', 'effects', 'speech'];

/** Канали кнопки «музика» й «звуки» налаштувань, у порядку рядків списку. */
export const MIX_GROUPS: Record<'music' | 'sound', readonly MixChannel[]> = {
  music: ['menuMusic', 'raceMusic'],
  sound: ['menuSfx', 'engine', 'effects', 'speech'],
};

export const MIX_LABELS: Record<MixChannel, string> = {
  menuMusic: 'у меню',
  raceMusic: 'у гонці',
  menuSfx: 'кнопки меню',
  engine: 'мотор',
  effects: 'удари й сирена',
  speech: 'коментатор',
};

const clamp = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);

function read(key: string): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Усі рівні 0…1. */
export function mixLevels(): MixLevels {
  const fe = read(FE_KEY);
  const mix = read(MIX_KEY);
  const music = clamp(fe.musicVolume, 0.6);
  const sound = clamp(fe.soundVolume, 1);
  return {
    menuMusic: music,
    menuSfx: sound,
    raceMusic: clamp(mix.raceMusic, music),
    engine: clamp(mix.engine, sound),
    effects: clamp(mix.effects, sound),
    speech: clamp(mix.speech, sound),
  };
}

/** Записати рівень каналу гонки (меню й кнопки пише саме меню у `nfs5.fe.v1`). */
export function setRaceLevel(ch: RaceChannel, v: number): void {
  const mix = read(MIX_KEY);
  mix[ch] = clamp(v, 1);
  try {
    localStorage.setItem(MIX_KEY, JSON.stringify(mix));
  } catch {
    /* приватний режим */
  }
}

export const isRaceChannel = (ch: MixChannel): ch is RaceChannel => (RACE as readonly string[]).includes(ch);

/** Рядки списку кнопки: «у меню 60%» … */
export function mixRows(group: 'music' | 'sound', levels: MixLevels = mixLevels()): { channel: MixChannel; text: string; value: number }[] {
  return MIX_GROUPS[group].map((channel) => ({ channel, value: levels[channel], text: `${MIX_LABELS[channel]}: ${Math.round(levels[channel] * 100)}%` }));
}

/** Шини звуку заїзду: по `GainNode` на групу, усі — у `destination`. */
export interface RaceBuses {
  engine: GainNode;
  effects: GainNode;
  speech: GainNode;
}

export function raceBuses(ctx: AudioContext, levels: MixLevels = mixLevels()): RaceBuses {
  const bus = (v: number) => {
    const g = ctx.createGain();
    g.gain.value = v;
    g.connect(ctx.destination);
    return g;
  };
  return { engine: bus(levels.engine), effects: bus(levels.effects), speech: bus(levels.speech) };
}
