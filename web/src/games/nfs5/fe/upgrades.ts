/**
 * Покращення машини (екран `parts.lay`): деталі `nfs5.prt` моделі машини, кошик покупок і встановлення.
 *
 * - Слот деталі — тип + назва (`1|Turbo`, `3|Gear Box`, шини — `9|`): на машині в слоті одна деталь; куплена деталь
 *   заміняє встановлену в тому ж слоті (*гіпотеза*: правила оригіналу не розібрано).
 * - Встановлені деталі — `OwnedCar.parts` (номери `nfs5.prt`); немає — заводський набір (`carParts`).
 * - Продаються деталі зі списку сумісних машини (`CarRecord.compatParts`, `nfs5.car` +0x32E), не новіші за рік кар'єри,
 *   без службового кузова «Body» (`0x517d10`); ціна — з інфляцією (`inflatedPrice`). Усі списки — за типом, ціною й
 *   номером (`0x49c350`). 959 і 928 (копії деталей донора, відступ) — за моделлю.
 * - Як деталі змінюють їзду — на боці «Їзди» (поле `DriveOptions.parts`, погоджується).
 */
import type { CarRecord } from '../formats/carDb';
import type { PartRecord } from '../formats/prt';
import { carParts, donorStockOnly, GROUP_TYPES, GROUPS, isDonorCar, modelOf, type Group } from './repair';

/** Українські назви слотів (назви `nfs5.prt` — англійські). */
const SLOT_UK: Record<string, string> = {
  '1|Air Intake': 'повітрозабірник',
  '1|Carbs': 'карбюратори',
  '1|Computer Chip': 'блок керування',
  '1|Engine (Standard)': 'двигун (стандартний)',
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
 * Деталі для вартості (`0x4f8e50`: Σ встановлених − Σ заводських) і генерації ринку вживаних. Моделі без своїх деталей у
 * `nfs5.prt` (GT2, GT3) — порожньо, як в оригіналі: позичений набір `carParts` (для ремонту) у вартість не йде;
 * 959 і 928 — копії деталей (`PART_DONORS`, відступ).
 */
export function valueParts(car: CarRecord, ids: number[] | undefined, parts: PartRecord[], stock?: Map<number, number[]>): PartRecord[] {
  const model = modelOf(car);
  return parts.some((p) => p.model === model) ? installedParts(car, ids, parts, stock) : [];
}

/**
 * Деталі для їзди (`DriveOptions.parts`): номери всього встановленого набору (заводські й куплені, до 20 — слоти
 * `car+0x768`). Моделі без своїх деталей у `nfs5.prt` (GT2, GT3) — порожньо: оригінал їм деталей не застосовує. 959 і
 * 928 (копії деталей, відступ) — лише куплені, не заводський набір донора: без покупок машина їде, як в оригіналі.
 */
export function driveParts(car: CarRecord, ids: number[] | undefined, parts: PartRecord[], stock?: Map<number, number[]>): number[] {
  const model = modelOf(car);
  if (!parts.some((p) => p.model === model)) return [];
  const own = installedParts(car, ids, parts, stock);
  if (isDonorCar(car)) {
    const base = new Set(carParts(car, parts, stock).map((p) => p.id));
    return own.filter((p) => !base.has(p.id)).slice(0, 20).map((p) => p.id);
  }
  return own.slice(0, 20).map((p) => p.id);
}

/** Службовий запис кузова (тип 10, назва «Body»): оригінал не показує його ні в крамниці, ні на складі, ні в налаштуванні. */
export const isBodyStub = (p: PartRecord) => p.type === 10 && p.name === 'Body';

/** Порядок усіх списків деталей (`0x49c350`): тип, ціна (`nfs5.prt` +0x5C, без інфляції), номер. */
export const partOrder = (a: PartRecord, b: PartRecord) => a.type - b.type || a.price - b.price || a.id - b.id;

/**
 * Що продається для машини в рік `year` (`Parts.AllParts`, гілка каталогу, `0x517d10`): деталі зі списку сумісних машини
 * (`compatParts`), не новіші за рік, без «Body»; уже встановлене й куплене не ховається. 959 і 928 — копії деталей своєї
 * моделі (відступ).
 */
export function shopParts(car: CarRecord, parts: PartRecord[], year: number): PartRecord[] {
  const ok = (p: PartRecord) => fitsCar(car, p) && p.year <= year && !isBodyStub(p) && !(isDonorCar(car) && donorStockOnly(p));
  return parts.filter(ok).sort(partOrder);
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

// ── Склад деталей (екран «деталі» й налаштування) ──────────────────────────────────────────────────────────────

/** Група деталі в дереві й таблицях (як групи ремонту: типи 6 і 7 — «полегшення», 10 — «кузов»). */
export function partGroup(p: PartRecord): Group {
  return GROUPS.find((g) => GROUP_TYPES[g].includes(p.type)) ?? 'COSMETIC';
}

/** Рядки `festrings` заголовків груп дерева (2554…2562). */
export const GROUP_TITLE: Record<Group, number> = {
  ENGINE: 2554, BRAKES: 2555, TRANSMISSION: 2556, SUSPENSION: 2557, SHOCKS: 2558, BODYWORK: 2559, SWAYBARS: 2560,
  TIRES: 2561, COSMETIC: 2562,
};

/** Рядок дерева: заголовок групи чи деталь. */
export type GroupedRow<T> = { group: Group } | { item: T };

/** Деталі за групами в порядку груп оригіналу (двигун … кузов); у групі — порядок вхідного списку. */
export function groupRows<T>(items: T[], part: (x: T) => PartRecord): GroupedRow<T>[] {
  const out: GroupedRow<T>[] = [];
  for (const g of GROUPS) {
    const l = items.filter((x) => partGroup(part(x)) === g);
    if (!l.length) continue;
    out.push({ group: g });
    for (const x of l) out.push({ item: x });
  }
  return out;
}

/**
 * Назва деталі для списків: модель (без уточнення в дужках) і назва з `festrings`, як «356A Standard Flywheel».
 */
export function partTitle(p: PartRecord, str: (id: number) => string): string {
  const name = (p.nameId && str(p.nameId)) || partLabel(p);
  return `${p.model.replace(/\s*\(.*\)$/, '')} ${name}`;
}

/**
 * Обов'язкові слоти: без двигуна, гальм, коробки, пружин, амортизаторів і шин машина не їде (оригінал перед заїздом
 * пише «у машині бракує обов'язкових деталей», рядок 650). Порт не дає їх зняти — лише замінити (відступ).
 */
const REQUIRED_TYPES = new Set([1, 2, 3, 4, 5, 9]);
export const isRequired = (p: PartRecord) => REQUIRED_TYPES.has(p.type) && (p.type !== 1 || p.name.startsWith('Engine'));

/** Ціна продажу зі складу (`0x5182c0`): (100 − пошкодження)% ціни з інфляцією. */
export const partSellPrice = (pinf: number, damage = 0) => Math.trunc((pinf * (100 - damage)) / 100);

/** Чи підходить деталь машині (оригінал — список сумісних у записі машини `+0x332`; порт — модель, як крамниця). */
export const fitsCar = (car: CarRecord, p: PartRecord) => (isDonorCar(car) ? p.model === modelOf(car) : car.compatParts.includes(p.id));

/** Деталі машини (`installed`) і склад гравця (`spare`, спільний для всіх машин). */
export interface PartStock {
  installed: number[];
  spare: number[];
}

/** Без одного входження `id`. */
const withoutOne = (l: number[], id: number) => {
  const i = l.indexOf(id);
  return i < 0 ? l : [...l.slice(0, i), ...l.slice(i + 1)];
};

/** Угода списку, як в оригіналі: куплене лягає на склад (`0x5183c0`), продане зі складу зникає (`0x5182c0`). */
export function applyDeal(st: PartStock, bought: PartRecord[], sold: number[]): PartStock {
  let spare = st.spare;
  for (const id of sold) spare = withoutOne(spare, id);
  return { installed: st.installed, spare: [...spare, ...bought.map((p) => p.id)] };
}

/** Поставити деталь зі складу: заміняє деталь того ж слоту, та йде на склад. */
export function installSpare(st: PartStock, byId: Map<number, PartRecord>, p: PartRecord): PartStock {
  if (!st.spare.includes(p.id)) return st;
  const before = st.installed.map((id) => byId.get(id)).filter((q): q is PartRecord => !!q);
  const installed = install(before, [p]);
  const spare = withoutOne(st.spare, p.id);
  for (const q of before) if (!installed.includes(q.id)) spare.push(q.id);
  return { installed, spare };
}

/** Зняти деталь на склад (обов'язкові — ні). */
export function uninstallPart(st: PartStock, p: PartRecord): PartStock {
  if (isRequired(p) || !st.installed.includes(p.id)) return st;
  return { installed: st.installed.filter((id) => id !== p.id), spare: [...st.spare, p.id] };
}
