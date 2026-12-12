/**
 * Вигляд машини від встановлених деталей тюнінгу (`nfs5.prt`, поле 0x8C — `PartLook`): бампери й пороги
 * (`Front Dam / Rear Dam`), «качиний хвіст» і антикрила (`Spoiler`), диски (`Rims`), дах Boxster (`Roof`).
 *
 * Як в оригіналі (re/notes/nfs5/look.md §6я): у машини таблиця стилю на 120 значень — 60 номерів геометрії (`Base`
 * +0x44 статті) і 60 слотів текстур (`textureK` у `.tpg`, +0x3C). Спершу її заповнює `[styleN]` `.tpg` (0x437b00), потім
 * деталі машини по черзі (0x49c4c0 пише `cfg+0x32C`, 0x43ae50 копіює значення ≥ 0) — пізніша деталь перекриває
 * попередню. Стаття моделі видима, коли її тип = значенню таблиці для її геометрії; картинка `.tpg` з `textureK` — коли
 * слот має її тип. У порту геометрії — `TpgStyle.types`, слоти — `CarLook.options` (render/crpScene.ts).
 *
 * Тип 0 геометрії без статті — «деталі немає» (так стилі ховають антикрило, люк): «Spoiler» 964/993 з (6, 0) прибирає
 * штатне антикрило `SpoilerW`, бо ставить своє на кришку (`TrunkOut1/2`, геометрія 16).
 * Відступ (запобіжник): ненульовий варіант, якого в моделі немає (деталь `356A` типу 1 у 356 A без `SkirtF1`), чи слот
 * текстури без картинок цього варіанта не застосовується — інакше бампер чи диски зникли б зовсім. ГІПОТЕЗА: оригінал
 * такої деталі машині не продає.
 */
import type { Crp } from '../formats/crp';
import type { PartLook, PartRecord } from '../formats/prt';
import type { Tpg, TpgStyle } from '../formats/tpg';

/** Стиль із деталями: геометрії → тип і слоти текстур → варіант (для `buildCar(…, style, …, { options })`). */
export interface PartsStyle {
  style: TpgStyle | null;
  options: Map<number, number>;
}

/** Зміни вигляду деталей за номерами (порядок — як на машині: пізніша перекриває попередню). */
export function partLooks(ids: readonly number[] | undefined | null, parts: readonly PartRecord[] | ReadonlyMap<number, PartRecord>): PartLook[] {
  if (!ids?.length) return [];
  const byId = parts instanceof Map ? parts : new Map((parts as readonly PartRecord[]).map((p) => [p.id, p]));
  return ids.flatMap((id) => byId.get(id)?.looks ?? []);
}

/** Чи змінює деталь вигляд машини. */
export const isVisualPart = (p: PartRecord): boolean => p.looks.length > 0;

/** Слоти текстур стилю `.tpg` (`textureK`/`typeK` у `[styleN]`; `TpgStyle.types` бере лише `geometryK`). */
export function styleTextures(tpg: Tpg, styleIndex: number): Map<number, number> {
  const out = new Map<number, number>();
  const sec = tpg.ini.get(`style${styleIndex + 1}`);
  const count = Number(sec?.get('count') ?? 0);
  for (let j = 1; j <= count; j++) {
    if (sec!.has(`geometry${j}`)) continue;
    const slot = sec!.get(`texture${j}`);
    if (slot !== undefined) out.set(Number(slot), Number(sec!.get(`type${j}`) ?? 0));
  }
  return out;
}

/** Варіанти слотів текстур, для яких у `.tpg` є картинки (`file<N>.<ім'я>`: `textureK`/`typeK`). */
function textureVariants(tpg: Tpg): Map<number, Set<number>> {
  const have = new Map<number, Set<number>>();
  for (const [name, sec] of tpg.ini) {
    if (!/^file\d+\./.test(name)) continue;
    const count = Number(sec.get('count') ?? 0);
    for (let j = 1; j <= count; j++) {
      const slot = sec.get(`texture${j}`);
      if (slot === undefined) continue;
      const set = have.get(Number(slot)) ?? new Set<number>();
      set.add(Number(sec.get(`type${j}`) ?? 0));
      have.set(Number(slot), set);
    }
  }
  return have;
}

/** Типи статей моделі за номером геометрії. */
function geometryVariants(crp: Crp): Map<number, Set<number>> {
  const have = new Map<number, Set<number>>();
  for (const a of crp.articles) {
    if (!a.base) continue;
    const set = have.get(a.base.geometry) ?? new Set<number>();
    set.add(a.base.type);
    have.set(a.base.geometry, set);
  }
  return have;
}

/**
 * Стиль `styleIndex` `.tpg` з накладеними змінами деталей `looks` (по черзі). Без змін — той самий об'єкт стилю й
 * слоти стилю, тож машина без деталей збирається як раніше.
 */
export function partsStyle(crp: Crp, tpg: Tpg, styleIndex: number, looks: readonly PartLook[]): PartsStyle {
  const base = tpg.styles[styleIndex] ?? tpg.styles[0] ?? null;
  const options = styleTextures(tpg, tpg.styles[styleIndex] ? styleIndex : 0);
  if (!looks.length) return { style: base, options };
  const geo = geometryVariants(crp);
  const tex = textureVariants(tpg);
  let types: Map<number, number> | null = null;
  for (const l of looks) {
    if (l.type < 0) continue;
    if (l.kind === 'texture') {
      if (tex.get(l.slot)?.has(l.type)) options.set(l.slot, l.type);
    } else if (l.type === 0 || geo.get(l.slot)?.has(l.type)) {
      types ??= new Map(base?.types ?? []);
      types.set(l.slot, l.type);
    }
  }
  return { style: types ? { name: base?.name ?? '', types } : base, options };
}
