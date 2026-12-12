/**
 * «Файли гри» (опції меню → «файли гри…»): що вже є на пристрої й повторний імпорт — поверх наявних або з нуля
 * (спершу видалити всі файли Porsche Unleashed з IndexedDB). Потрібно після оновлення набору файлів порту (напр.,
 * ролики меню `FEData/Movies/*.mad`, хроніка). Вікно — HTML поверх меню (шар `ctx.overlay`), як «Файли гри» в HT2, але
 * власне. Після імпорту сторінка перезавантажується: джерела файлів і кеші меню беруть нові файли.
 */
import type { GameContext } from '@shared/gameContext';
import { removeFiles, storedFiles } from '@shared/gameStore';
import { NFS5_EXTRAS, NFS5_FILES, NFS5_REQUIRED } from '../files';

/** Модальне вікно з кнопками; повертає номер натиснутої. */
export function filesModal(overlay: HTMLElement, title: string, text: string, buttons: string[]): Promise<number> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.style.cssText =
      'position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    const box = document.createElement('div');
    box.style.cssText =
      'max-width:min(520px,92vw);max-height:90vh;overflow:auto;background:#141414;border:2px solid rgba(250,180,0,.6);' +
      'color:#e8e8e8;font:14px/1.4 system-ui,sans-serif;padding:14px 16px;border-radius:6px';
    const h = document.createElement('div');
    h.textContent = title;
    h.style.cssText = 'font-weight:700;font-size:16px;color:rgb(250,180,0);margin-bottom:8px';
    const p = document.createElement('div');
    p.textContent = text;
    p.style.cssText = 'white-space:pre-wrap;margin-bottom:12px';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end';
    buttons.forEach((label, i) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText =
        'min-height:40px;padding:6px 14px;border-radius:4px;border:1px solid rgba(250,180,0,.6);font:inherit;cursor:pointer;' +
        (i === 0 ? 'background:#b00000;color:#fff' : 'background:#2a2a2a;color:#e8e8e8');
      b.onclick = (e) => {
        e.stopPropagation();
        back.remove();
        resolve(i);
      };
      row.append(b);
    });
    // Дотики не мають доходити до меню під вікном.
    back.addEventListener('pointerdown', (e) => e.stopPropagation());
    box.append(h, p, row);
    back.append(box);
    overlay.append(back);
  });
}

/** Вікно «Файли гри»; після імпорту сторінка перезавантажується. */
export async function manageGameFiles(ctx: GameContext): Promise<void> {
  const have = await storedFiles().catch(() => new Set<string>());
  const prefix = NFS5_FILES.prefix;
  const count = (list: readonly string[]) => list.filter((f) => have.has(prefix + f)).length;
  const mine = [...have].filter((k) => k.startsWith(prefix));
  const movies = mine.filter((k) => /\/movies\/[^/]+\.mad$/i.test(k)).length;
  const status = [
    `Основні файли: ${count(NFS5_REQUIRED)} з ${NFS5_REQUIRED.length}`,
    `Музика: ${count(NFS5_EXTRAS)} з ${NFS5_EXTRAS.length}`,
    `Ролики меню (FEData/Movies): ${movies}`,
    `Усього файлів на пристрої: ${mine.length}`,
    '',
    '«Імпортувати» додасть файли чи замінить наявні (обрати теку гри чи архів). «З нуля» спершу видалить з пристрою всі файли Porsche Unleashed. Гравці й збереження лишаються.',
  ].join('\n');
  const i = await filesModal(ctx.overlay, 'Файли гри', status, ['Імпортувати', 'З нуля', 'Назад']);
  if (i === 2) return;
  if (i === 1) {
    const ok = await filesModal(ctx.overlay, 'Імпорт з нуля', 'Видалити всі файли гри з пристрою й обрати їх заново?', ['Видалити й обрати', 'Скасувати']);
    if (ok !== 0) return;
    await removeFiles(NFS5_FILES);
    // Без файлів гра не працює — вікно імпорту без «Скасувати».
    await ctx.showImport(false);
    location.reload();
    return;
  }
  if (await ctx.showImport(true)) location.reload();
}
