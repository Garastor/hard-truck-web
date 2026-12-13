/**
 * Імена суперників, як в оригіналі: кожен суперник — запис особистості `FEData/Data/nfs5.per` (formats/per.ts), його
 * поле +4 — номер рядка імені в `FEData/Locale/festrings.loc` (18000…18027 і 2500…2505, мова 0 — англійська: Stroller,
 * Ranger, … Dylan…Backlash). Імена — власні, не перекладаємо.
 *
 * Хто з ким: швидкі перегони — особистості випадково без повторів з групи складності (`0x4e3160`, без повторів за
 * записом, не за іменем: у групі 2 записи 24/25 обидва «Billy», 27/28 — «Frank», 29/30 — «Rolf», тож двоє однакових
 * імен можливі й в оригіналі); кар'єра — водії події `nfs5.trn` (31…37 — Dylan, Parise, Steele, Wingnut, Leadfoot,
 * Amazon, Backlash). Мережева гра: гравці — зі своїми іменами, боти — з особистостями, які роздав господар
 * (`NetBot.driver`), тож імена ботів однакові в усіх.
 *
 * Де видно: таблиця результатів заїзду (`Racer.name`), табло мережевої гри.
 */
import type { FileSource } from '@shared/source';
import { parseLoc, type Loc } from '../formats/loc';
import type { Personality } from '../formats/per';

export const NAMES_FILE = 'FEData/Locale/festrings.loc';

/** Ім'я суперника за особистістю; без неї чи без рядка — «Суперник N» (N з 1). */
export function opponentName(loc: Loc | null, p: Personality | undefined, i: number): string {
  const s = p && loc ? loc.get(p.nameId)?.trim() : '';
  return s || `Суперник ${i + 1}`;
}

/** Імена всіх суперників заїзду (тексти — з `festrings.loc`; файлу немає — запасні імена). */
export async function opponentNames(source: FileSource, list: (Personality | undefined)[]): Promise<string[]> {
  const loc = list.some(Boolean) ? await source.read(NAMES_FILE).then(parseLoc).catch(() => null) : null;
  return list.map((p, i) => opponentName(loc, p, i));
}
