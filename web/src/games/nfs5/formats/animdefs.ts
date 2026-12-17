/**
 * Визначення предметів траси `Track/animdefs.txt` (властивості всіх позначених тегом статей, не лише анімацій).
 * Текст: `SECTION:ANIM { tag=SIGN; collideType=kSmackable; audioType=kAudMetalSign; mass=80; }`, коментарі `//`
 * (і після заголовка розділу), розділи `SECTION:Audio` з вкладеним `SECTION:Sound` — звуки предметів.
 * Гра (`0x47eba0`, пошук за тегом `0x47ed90`) збиває лише `collideType=kSmackable` (раунд 31, реверс): решта —
 * нерухомі перешкоди (kCylinder — дерева, стовпи; kBox — ящики, стіни кінця) чи без колізії (0).
 *
 * Анімація предмета (`0x47dcf0` → `0x47e7c0`): `speed=` відкриває групу шматків для швидкості машини від цього
 * порогу, кожен `SECTION:PIECE { BaseGroup; QuatGroup; VertGroup; playbackrate; properties=LOOP|DIRECTED|LANDFLAT }`
 * (групи — 4-літерні коди статей `Base+0x44`; не більше 16 шматків). Предмет з анімацією не твердий: удар машини лише
 * запускає її й дає звук (`0x487290` → `0x4767d0`).
 */

export type CollideType = 'none' | 'cylinder' | 'box' | 'smackable';

/** Класи звуку удару (`AudioTypes` у шапці файлу; порядок — числове значення 0…12). */
export const AUDIO_TYPES = [
  'kAudSign', 'kAudMetalSign', 'kAudGlass', 'kAudWoodBox', 'kAudPylon', 'kAudTree', 'kAudBush', 'kAudCarBody',
  'kAudWood', 'kAudSnow', 'kAudIce', 'kAudEarth', 'kAudRock',
] as const;

export interface AnimDef {
  tag: string;
  collide: CollideType;
  /** Номер у `AUDIO_TYPES` (типово 0, kAudSign). */
  audio: number;
  /** Маса, кг (типово 10, як у `0x483320`). */
  mass: number;
  /** Усі пари `ключ=значення` розділу (ключі — малими літерами: у файлі і `CollideType`, і `collideType`). */
  props: Map<string, string>;
  /** Шматки анімації (вкладені `SECTION:PIECE`) у порядку файлу; порожньо — предмет без анімації. */
  pieces: AnimPiece[];
  /** Частка швидкості машини, яку дістають шматки (`velocityFactor` × 0,001, `0x47dcf0` → `+0x80`). */
  velocityFactor: number;
  /** Тіків (1/64 с) на кадр морфінгу вершин (`ticksPerVertFrame`, типово 8, `+0x88`). */
  ticksPerVertFrame: number;
}

export interface AnimPiece {
  /** Поріг швидкості групи, м/с (`speed=` перед шматком). */
  speed: number;
  /** Код статті-сітки (`BaseGroup`); null — сітка самого предмета. */
  base: string | null;
  /** Код статті з кадрами руху `An` (`QuatGroup`). */
  quat: string | null;
  /** Код статті з кадрами морфінгу `vt` (`VertGroup`). */
  vert: string | null;
  /** Кадрів на секунду ÷ 10 (`playbackrate`, типово 1: кадр — 0,1 с / rate). */
  rate: number;
  /** `LOOP` — по колу; інакше стає на останньому кадрі. */
  loop: boolean;
  /** `DIRECTED` — уся картина повернута за напрямом руху машини (у площині предмета). */
  directed: boolean;
  /** `LANDFLAT` — шматок на початку довернутий назад на той самий кут, до кінця — без доворота. */
  landflat: boolean;
}

const COLLIDE: Record<string, CollideType> = { kcylinder: 'cylinder', kbox: 'box', ksmackable: 'smackable' };

/** Пари `ключ=значення;` тексту (ключі малими літерами; повтори — усі, у порядку). */
function pairs(body: string): [string, string][] {
  const out: [string, string][] = [];
  for (const kv of body.split(';')) {
    const i = kv.indexOf('=');
    if (i > 0) out.push([kv.slice(0, i).trim().toLowerCase(), kv.slice(i + 1).trim()]);
  }
  return out;
}

/** Тіло розділу від відкривної дужки в `at` до парної закривної (з вкладеними розділами). */
function block(src: string, at: number): { body: string; end: number } | null {
  let depth = 0;
  for (let i = at; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return { body: src.slice(at + 1, i), end: i + 1 };
  }
  return null;
}

export function parseAnimDefs(text: string): Map<string, AnimDef> {
  const src = text.replace(/\/\/[^\n]*/g, '');
  const out = new Map<string, AnimDef>();
  const re = /SECTION:ANIM\s*\{/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const b = block(src, m.index + m[0].length - 1);
    if (!b) break;
    re.lastIndex = b.end;
    // Шматки й пари верхнього рівня — у порядку тексту: `speed=` діє на наступні шматки.
    const props = new Map<string, string>();
    const pieces: AnimPiece[] = [];
    let speed = 0;
    const part = /SECTION:PIECE\s*\{([^{}]*)\}|([^;{}]*);/g;
    for (let p = part.exec(b.body); p; p = part.exec(b.body)) {
      if (p[1] !== undefined) {
        if (pieces.length >= 16) continue;
        const kv = pairs(p[1]);
        const get = (k: string) => kv.find(([key]) => key === k)?.[1] ?? null;
        const flags = new Set(kv.filter(([k]) => k === 'properties').map(([, v]) => v.toUpperCase()));
        const rate = Number(get('playbackrate'));
        const code = (k: string) => get(k)?.toUpperCase() || null;
        pieces.push({
          speed, base: code('basegroup'), quat: code('quatgroup'), vert: code('vertgroup'),
          rate: Number.isFinite(rate) && rate > 0 ? rate : 1,
          loop: flags.has('LOOP'), directed: flags.has('DIRECTED'), landflat: flags.has('LANDFLAT'),
        });
      } else
        for (const [k, v] of pairs(p[2] + ';')) {
          if (k === 'speed') speed = Number(v) || 0;
          else props.set(k, v);
        }
    }
    const tag = props.get('tag');
    if (!tag) continue;
    const ct = (props.get('collidetype') ?? '').toLowerCase();
    const at = AUDIO_TYPES.findIndex((n) => n.toLowerCase() === (props.get('audiotype') ?? '').toLowerCase());
    const num = (k: string, def: number) => { const v = Number(props.get(k)); return props.has(k) && Number.isFinite(v) ? v : def; };
    const mass = num('mass', 10);
    out.set(tag, {
      tag, collide: COLLIDE[ct] ?? 'none', audio: Math.max(0, at), mass: mass > 0 ? mass : 10, props, pieces,
      velocityFactor: num('velocityfactor', 0) * 0.001,
      ticksPerVertFrame: Math.max(1, num('tickspervertframe', 8)),
    });
  }
  return out;
}
