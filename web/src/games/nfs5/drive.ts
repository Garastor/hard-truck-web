/**
 * Їзда NFS5: траса, машина гравця, камери, керування, суперники, звук (Docs/nfs5/plan.md, етапи 1–3).
 * Власник модуля — сесія «Їзда» (гілка nfs5-drive). Контракт для меню (app.ts) — `DriveOptions` і `runDrive`.
 */
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';

export interface DriveOptions {
  /** Траса (NFS5_TRACKS). */
  track: string;
  /** Машина гравця (NFS5_CARS) і стиль кузова (номер з 0 у `.tpg`). */
  car: string;
  style: number;
  /** Колір фарби: номер секції `.clr` з 1 (0 — перший). */
  color: number;
  /** Напрямок траси: false — уперед, true — назад (`*_backwards.key`). */
  reverse: boolean;
  /** Кількість суперників (0 — вільна їзда). */
  opponents: number;
  /** Повернутися до меню. */
  onExit: () => void;
}

/** Запустити їзду. Поки — заготовка: сесія «Їзда» замінює її реалізацією. */
export async function runDrive(ctx: GameContext, _source: FileSource, opts: DriveOptions): Promise<void> {
  ctx.setStatus(`Їзда ще в роботі (${opts.track}, ${opts.car})`);
}
