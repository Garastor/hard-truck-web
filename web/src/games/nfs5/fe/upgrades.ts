/**
 * Покращення машини (екран `parts.lay`): деталі `nfs5.prt` моделі машини, кошик покупок і встановлення.
 *
 * - Слот деталі — тип + назва (`1|Turbo`, `3|Gear Box`, шини — `9|`): на машині в слоті одна деталь; куплена деталь
 *   заміняє встановлену в тому ж слоті (*гіпотеза*: правила оригіналу не розібрано).
 * - Встановлені деталі — `OwnedCar.parts` (номери `nfs5.prt`); немає — заводський набір (`carParts`).
 * - Продаються деталі моделі машини (`FAMILY_MODEL`), не новіші за рік кар'єри; ціна — з інфляцією (`inflatedPrice`).
 * - Як деталі змінюють їзду — на боці «Їзди» (поле `DriveOptions.parts`, погоджується).
 */
import type { CarRecord } from '../formats/carDb';
import type { PartRecord } from '../formats/prt';
import { carParts, modelOf } from './repair';

/** Українські назви слотів (назви `nfs5.prt` — англійські). */
const SLOT_UK: Record<string, string> = {
  '1|Air Intake': 'повітрозабірник',
  '1|Carbs': 'карбюратори',
  '1|Computer Chip': 'блок керування',
  '1|Engine (Standard)': 'двигун (серійний)',
  '1|Engine': 'двигун',
  '1|Exhaust': 'вихлоп',
  '1|Flywheel': 'маховик',
  '1|Fuel Injector': 'форсунки',
  '1|Intercooler': 'інтеркулер',
  '1|Supercharger': 'нагнітач',
  '1|Throttle Body': 'дросель',
  '1|Turbo': 'турбіна',
  '2|Brakes': 'гальма',
  '3|Gear Box': 'коробка передач',
  '3|Shifter': 'куліса',
  '4|Springs': 'пружини',
  '5|Shocks': 'амортизатори',
  '6|Front Dam / Rear Dam': 'спойлери спереду й ззаду',
  '6|Spoiler': 'антикрило',
  '7|Body': 'полегшений кузов',
  '7|Doors': 'полегшені двері',
  '7|Hood': 'полегшений капот',
  '8|Sway Bars': 'стабілізатори',
  '9|': 'шини',
  '10|Body': 'кузов',
  '10|Rims': 'диски',
  '10|Roof': 'дах',
};

export const slotOf = (p: PartRecord) => `${p.type}|${p.name}`;

/** Назва деталі українською (невідомий слот — назва з файлу). */
export const partLabel = (p: PartRecord) => SLOT_UK[slotOf(p)] ?? (p.name || `деталь ${p.type}`);

/** Деталі на машині: збережені номери, інакше заводський набір. */
export function installedParts(car: CarRecord, ids: number[] | undefined, parts: PartRecord[], stock?: Map<number, number[]>): PartRecord[] {
  if (ids?.length) {
    const byId = new Map(parts.map((p) => [p.id, p]));
    const own = ids.map((i) => byId.get(i)).filter((p): p is PartRecord => !!p);
    if (own.length) return own;
  }
  return carParts(car, parts, stock);
}

/**
 * Деталі для їзди (`DriveOptions.parts`): номери всього встановленого набору (заводські й куплені, до 20 — слоти
 * `car+0x768`). Моделі без своїх деталей у `nfs5.prt` (959, 928, GT2, GT3) — порожньо: оригінал їм деталей не застосовує.
 */
export function driveParts(car: CarRecord, ids: number[] | undefined, parts: PartRecord[], stock?: Map<number, number[]>): number[] {
  const model = modelOf(car);
  if (!parts.some((p) => p.model === model)) return [];
  return installedParts(car, ids, parts, stock).slice(0, 20).map((p) => p.id);
}

/** Що продається для машини в рік `year`: деталі її моделі, не новіші за рік; за типом, назвою, ціною. */
export function shopParts(car: CarRecord, parts: PartRecord[], year: number): PartRecord[] {
  const model = modelOf(car);
  return parts
    .filter((p) => p.model === model && p.year <= year)
    .sort((a, b) => a.type - b.type || a.name.localeCompare(b.name) || a.price - b.price || a.id - b.id);
}

/** Встановити куплені деталі: кожна заміняє деталь того ж слоту. Повертає номери деталей машини. */
export function install(installed: PartRecord[], bought: PartRecord[]): number[] {
  const bySlot = new Map<string, PartRecord>();
  const extra: PartRecord[] = [];
  for (const p of installed) {
    if (bySlot.has(slotOf(p))) extra.push(p);
    else bySlot.set(slotOf(p), p);
  }
  for (const p of bought) bySlot.set(slotOf(p), p);
  // Дублі слоту в заводському наборі лишаються, доки слот не замінено покупкою.
  return [...bySlot.values(), ...extra.filter((p) => !bought.some((b) => slotOf(b) === slotOf(p)))].map((p) => p.id);
}
