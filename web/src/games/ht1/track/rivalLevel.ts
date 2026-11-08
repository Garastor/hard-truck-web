import type { PilotSkill } from '../engine/vehicle/autopilot';

/**
 * Рівень суперників — власне налаштування порту (в оригіналі вміння ШІ не налаштовується, параметрів у truck.ini
 * немає). Один на тестовий режим, кар'єру й мережеву гру (там — рівень господаря: автопілот суперників працює
 * в нього). Числа підібрано заїздами на Кільці (Docs/ht1/rivals.md).
 */
export type RivalLevel = 'easy' | 'normal' | 'hard' | 'pro';

export const RIVAL_LEVELS: { id: RivalLevel; title: string; skill: PilotSkill }[] = [
  { id: 'easy', title: 'легкі', skill: { cruise: 65, lateral: 2.2, decel: 2 } },
  { id: 'normal', title: 'середні', skill: { cruise: 95, lateral: 3.4, decel: 3.2 } },
  { id: 'hard', title: 'сильні', skill: { cruise: 115, lateral: 4, decel: 3.8 } },
  { id: 'pro', title: 'професіонали', skill: { cruise: 150, lateral: 5.2, decel: 4.8 } },
];

const KEY = 'ht.rivalLevel';
const DEFAULT: RivalLevel = 'normal';

export function loadRivalLevel(): RivalLevel {
  try {
    const v = localStorage.getItem(KEY);
    if (RIVAL_LEVELS.some((l) => l.id === v)) return v as RivalLevel;
  } catch {
    /* приватний режим */
  }
  return DEFAULT;
}

export function saveRivalLevel(level: RivalLevel): void {
  try {
    localStorage.setItem(KEY, level);
  } catch {
    /* приватний режим */
  }
}

/** Наступний рівень по колу (рядок у налаштуваннях перемикається тапом). */
export function nextRivalLevel(level: RivalLevel): RivalLevel {
  const i = RIVAL_LEVELS.findIndex((l) => l.id === level);
  return RIVAL_LEVELS[(i + 1) % RIVAL_LEVELS.length].id;
}

export const rivalLevelTitle = (level: RivalLevel) => RIVAL_LEVELS.find((l) => l.id === level)!.title;

/**
 * Вміння i-го суперника: у кожного трохи своя швидкість (±6 %), щоб не їхали колоною.
 */
export function rivalSkill(level: RivalLevel, i: number): PilotSkill {
  const base = RIVAL_LEVELS.find((l) => l.id === level)!.skill;
  const k = 0.94 + ((i * 7) % 13) / 100;
  return { cruise: base.cruise * k, lateral: base.lateral * (0.97 + ((i * 3) % 7) / 100), decel: base.decel };
}
