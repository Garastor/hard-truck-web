/**
 * Просте меню NFS5 (своє, українською): режим, траса, машина, колір. Власник — координаційна сесія (гілка
 * nfs5-stage0); оригінальні меню з FEData — окрема сесія й окремий модуль.
 */
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';

/** Заготовка: поки меню немає — переглядач. */
export async function runMenu(ctx: GameContext, source: FileSource): Promise<void> {
  return (await import('./viewer')).runViewer(ctx, source);
}
