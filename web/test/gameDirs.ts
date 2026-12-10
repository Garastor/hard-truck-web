import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Оригінальні ігри для golden-тестів (Game/ — лише читати; без файлів тести пропускаються). HT_GAME_ROOT — інша тека
 * Game (напр., з git worktree — тека основної копії).
 */
const ROOT = process.env.HT_GAME_ROOT ?? resolve(import.meta.dirname, '..', '..', 'Game');
export const HT1_DIR = resolve(ROOT, 'Hard Truck');
export const HT2_DIR = resolve(ROOT, 'Hard Truck 2');

/**
 * Need for Speed: Porsche Unleashed (NFS5): NFS5_DIR, інакше Game/Porsche Unleashed (junction, як для HT2), інакше
 * встановлена гра на ПК розробника.
 */
const NFS5_LINK = resolve(ROOT, 'Porsche Unleashed');
export const NFS5_DIR = process.env.NFS5_DIR ?? (existsSync(NFS5_LINK) ? NFS5_LINK : 'D:/Games/Need For Speed - Porsche Unleashed');
