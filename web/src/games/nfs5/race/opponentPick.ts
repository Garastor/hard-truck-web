/**
 * Машини суперників швидких перегонів і нокаутів — поле «авто суперників» (`OpponentCar.Car`, клас
 * FEOpponentCarAccessor; реверс re/notes/nfs5/fe.md «Зовнішність суперників»). Оригінал пропонує не машину, а правило
 * (festrings 640–645): «same car», «same era», «same class», «same era/class», «random car» — ера й клас машини
 * гравця. Генератор `0x4f4fa0` заповнює 7 слотів незалежно: для кожного — випадкова модель із пулу за правилом
 * (повтори дозволено, машина гравця теж може випасти), фарба — випадкова з палітри запису (у порту — drive.ts
 * `opponentPaint`). Порт додає після правил ще й вибір конкретної машини (свій відступ, був і раніше).
 */
import type { CarRecord } from '../formats/carDb';

/** Правила оригіналу в порядку списку (індекс = номер пункту `OpponentCar.Car`). */
export const OPPONENT_RULES = ['same', 'era', 'class', 'eraClass', 'random'] as const;
export type OpponentRule = (typeof OPPONENT_RULES)[number];

/** Підписи пунктів українською (оригінал: festrings 640, 642, 643, 644/645, 641). */
export const OPPONENT_RULE_LABELS: Record<OpponentRule, string> = {
  same: 'як у гравця',
  era: 'та сама ера',
  class: 'той самий клас',
  eraClass: 'ера й клас',
  random: 'будь-яка',
};

/** Слотів суперників у оригіналі (найбільше суперників у заїзді). */
export const OPPONENT_SLOTS = 7;

/**
 * Пул моделей суперників (`0x4f3e40`, `DAT_006919f0`): усі записи гравця (вид 0) з моделлю `.crp`, будь-якої групи —
 * зокрема варіанти кар'єри (група 1), гоночні (2) і копії Factory Driver (3). Трафік і міліція — ні.
 */
export function opponentPool(cars: readonly CarRecord[], hasModel: (crp: string) => boolean): CarRecord[] {
  return cars.filter((c) => c.kind === 0 && hasModel(c.crp.toLowerCase()));
}

/** Чи підходить запис під правило щодо машини гравця. */
export function matchesRule(rule: OpponentRule, c: CarRecord, player: CarRecord): boolean {
  switch (rule) {
    case 'same':
      return c.id === player.id;
    case 'era':
      return c.era === player.era;
    case 'class':
      return c.klass === player.klass;
    case 'eraClass':
      return c.era === player.era && c.klass === player.klass;
    case 'random':
      return true;
  }
}

/**
 * Номери записів `nfs5.car` для n суперників за правилом (`0x4f4fa0`): «як у гравця» — модель гравця; решта — r =
 * випадкове mod розмір усього пулу, і з підхожих береться r mod їх кількість (так в оригіналі — розподіл трохи
 * нерівномірний). Підхожих немає — машина гравця.
 */
export function pickOpponentCars(
  rule: OpponentRule,
  player: CarRecord,
  pool: readonly CarRecord[],
  n = OPPONENT_SLOTS,
  random: () => number = Math.random,
): number[] {
  if (rule === 'same') return Array(n).fill(player.id);
  const fit = pool.filter((c) => matchesRule(rule, c, player));
  if (!fit.length) return Array(n).fill(player.id);
  return Array.from({ length: n }, () => fit[Math.floor(random() * pool.length) % fit.length].id);
}
