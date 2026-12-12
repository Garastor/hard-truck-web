/**
 * «імпорт файлів гри…» (опції меню): повторний імпорт файлів гри поверх наявних — потрібен після оновлення набору
 * файлів порту (напр., ролики меню `FEData/Movies/*.mad`). Екран імпорту — оболонки (`ctx.showImport`); після
 * імпорту сторінка перезавантажується, щоб джерела файлів і кеші меню взяли нові файли.
 */
import type { GameContext } from '@shared/gameContext';

export async function reimportGameFiles(ctx: GameContext): Promise<void> {
  if (await ctx.showImport(true)) location.reload();
}
