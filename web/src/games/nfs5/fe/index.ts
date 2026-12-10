/**
 * Оригінальні меню NFS5 з FEData (Docs/nfs5/plan.md, етап 4). Власник — сесія «Меню оригіналу» (гілка nfs5-fe).
 * Контракт: показати меню; коли гравець обрав заїзд — `start(opts)` (app.ts переходить у їзду), «Вихід» — `exit`.
 * Поки — заготовка: просте меню.
 */
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import type { DriveOptions } from '../drive';

export async function runFrontEnd(
  ctx: GameContext,
  source: FileSource,
  _start: (opts: Omit<DriveOptions, 'onExit'>) => void,
): Promise<void> {
  return (await import('../ui/menu')).runMenu(ctx, source);
}
