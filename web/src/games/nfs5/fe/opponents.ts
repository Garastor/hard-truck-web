/**
 * Кількість суперників меню «одиночна гра» (`nfs5.fe.v1`): у «вільній їзді» й «швидких перегонах» — свій вибір, обидва
 * пам'ятаються між входами й перезавантаженням (користувач: «вибираю суперників, виходжу… і суперників знов 0»).
 * Вільна їзда без збереженого вибору — 0 (сама їзда; режим власний, в оригіналі його немає), перегони — останній
 * ненульовий вибір, типово 7.
 */
export interface OpponentPrefs {
  opponents: number;
  /** Останній ненульовий вибір у перегонах. */
  lastOpponents?: number;
  /** Зараз — «вільна їзда». */
  freeMode?: boolean;
  /** Вибір у «вільній їзді». */
  freeOpponents?: number;
}

/** Вибір у списку «суперників». */
export function pickOpponents(s: OpponentPrefs, i: number): void {
  if (s.freeMode) s.freeOpponents = i;
  else {
    if (i === 0 && s.opponents > 0) s.lastOpponents = s.opponents;
    if (i > 0) s.lastOpponents = i;
  }
  s.opponents = i;
}

/** Вхід у «вільну їзду». */
export function enterFree(s: OpponentPrefs): void {
  if (!s.freeMode && s.opponents > 0) s.lastOpponents = s.opponents;
  s.freeMode = true;
  s.opponents = s.freeOpponents ?? 0;
}

/** Вхід у «швидкі перегони»: true — значення змінилося. */
export function enterQuick(s: OpponentPrefs): boolean {
  if (!s.freeMode && s.opponents > 0) return false;
  if (s.freeMode) s.freeOpponents = s.opponents;
  s.freeMode = false;
  s.opponents = s.lastOpponents || 7;
  return true;
}
