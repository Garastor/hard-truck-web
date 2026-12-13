/**
 * Що показувати після фінішу гравця (drive.ts). Оригінал після фінішу веде машину сам (камера), показує оверлей
 * підсумків (`0x426c90` → `0x41d050`: місце, рекорди) і з нього — вихід у меню з результатом. Порт: таблиця
 * результатів — коли фінішували всі або через 3 с після фінішу гравця, разом із кнопкою «далі» (вихід у меню, результат
 * уже записано); тест-драйв — одразу вихід через 3 с. Раніше кнопки не було — гравець лишався на трасі (баг з телефона).
 */
export type FinishStage = 'racing' | 'wait' | 'results' | 'exit';

/** Затримка таблиці після фінішу гравця, с. */
export const RESULTS_DELAY = 3;

export function finishStage(o: { testDrive: boolean; finish: number | null; raceTime: number; allDone: boolean }): FinishStage {
  if (o.finish === null) return 'racing';
  const late = o.raceTime - o.finish > RESULTS_DELAY;
  if (o.testDrive) return late ? 'exit' : 'wait';
  return o.allDone || late ? 'results' : 'wait';
}
