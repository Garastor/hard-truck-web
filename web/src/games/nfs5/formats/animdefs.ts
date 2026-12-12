/**
 * Визначення предметів траси `Track/animdefs.txt` (властивості всіх позначених тегом статей, не лише анімацій).
 * Текст: `SECTION:ANIM { tag=SIGN; collideType=kSmackable; audioType=kAudMetalSign; mass=80; }`, коментарі `//`
 * (і після заголовка розділу), розділи `SECTION:Audio` з вкладеним `SECTION:Sound` — звуки предметів.
 * Гра (`0x47eba0`, пошук за тегом `0x47ed90`) збиває лише `collideType=kSmackable` (раунд 31, реверс): решта —
 * нерухомі перешкоди (kCylinder — дерева, стовпи; kBox — ящики, стіни кінця) чи без колізії (0).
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
}

const COLLIDE: Record<string, CollideType> = { kcylinder: 'cylinder', kbox: 'box', ksmackable: 'smackable' };

export function parseAnimDefs(text: string): Map<string, AnimDef> {
  const src = text.replace(/\/\/[^\n]*/g, '');
  const out = new Map<string, AnimDef>();
  const re = /SECTION:ANIM\s*\{([^{}]*)\}/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const props = new Map<string, string>();
    for (const kv of m[1].split(';')) {
      const i = kv.indexOf('=');
      if (i > 0) props.set(kv.slice(0, i).trim().toLowerCase(), kv.slice(i + 1).trim());
    }
    const tag = props.get('tag');
    if (!tag) continue;
    const ct = (props.get('collidetype') ?? '').toLowerCase();
    const at = AUDIO_TYPES.findIndex((n) => n.toLowerCase() === (props.get('audiotype') ?? '').toLowerCase());
    const mass = Number(props.get('mass'));
    out.set(tag, { tag, collide: COLLIDE[ct] ?? 'none', audio: Math.max(0, at), mass: Number.isFinite(mass) && mass > 0 ? mass : 10, props });
  }
  return out;
}
