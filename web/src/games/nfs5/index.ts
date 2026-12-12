import type { GameModule } from '@shared/gameContext';
import { NFS5_FILES, nfs5DevSource } from './files';

/** Need for Speed: Porsche Unleashed (2000) — етап 0, переглядач трас і машин (Docs/nfs5/plan.md). */
export const nfs5: GameModule = {
  files: NFS5_FILES,
  devSource: nfs5DevSource,
  // Телефон — без MSAA (як «Баланс» HT2: на щільному екрані майже не видно, а коштує відеопам'яті); ПК — як вирішить
  // оболонка за якістю (Docs/nfs5/look.md «Продуктивність на телефоні»).
  antialias: () => (matchMedia('(pointer: coarse)').matches ? false : null),
  // Фон і шрифти картки вибору — з меню гри (FEData): заставка ери M1 і шрифти Univers.
  selectArt: async () => (await import('./fe/selectArt')).selectArt(),
  run: async (ctx) => (await import('./app')).runNfs5(ctx),
};
