/**
 * Гравець порту → профіль оригіналу `<портрет><ім'я>.sav` (formats/sav.ts), щоб продовжити гру в Porsche.exe.
 * Зворотне до fe/savImport.ts. Файл збирається так само, як шаблон нового гравця оригіналу (`XXDefXX.sav` — це
 * рівно `nfs5.fac` і `nfs5.trn` гри + порожні блоки), і в нього вписується прогрес:
 *
 * - `Missions` — `nfs5.fac`, виконані завдання (`+0xE8` = 1), найкращий час (`+0xEA`, 1/64 с — *гіпотеза*);
 * - `Tournament` — `nfs5.trn` з лічильниками пройдених подій (`+0xD3C`), рік кар'єри, ера, вибрана подія;
 *   «кар'єру завершено» — коли пройдено всі головні події;
 * - `PlayerInfo` — гараж, гроші, портрет, ім'я (латиницею — шрифти оригіналу без кирилиці), прапорці вступів,
 *   власні кольори; `UsedCarMarket` — ринок порту;
 * - машина — копія запису `nfs5.car` + кольори ARGB, пакет, номер, пробіг, перемоги, ціна, налаштування (і їхня
 *   збережена копія), заводські й встановлені деталі; пошкодження деталі — знос її групи. Зони вигляду — 0
 *   (*спрощення*: порт їх між заїздами не зберігає);
 * - `accessor` — порожній (розмір 0: завантажувач 0x4b7fd0 одразу повертає успіх, налаштування меню — типові).
 *
 * Не переноситься: незавершена подія (у файлі — без результатів), склад деталей, нокаут, налаштування меню.
 */
import type { CarRecord } from '../formats/carDb';
import { CAR_RECORD } from '../formats/carDb';
import { SAV_CAR_IMAGE, SAV_FAC_RECORD, SAV_KNOCKOUT, SAV_TRN_RECORD, writeSav, type Sav, type SavCar } from '../formats/sav';
import { careerYear, type OwnedCar } from './career';
import type { Profile } from './profiles';
import { carParts, groupDamage, GROUP_TYPES, GROUPS, stockParts } from './repair';
import { sourcePartId } from '../physics/parts';
import { gearValue, GEAR_ROWS, value as tuningValue, type TuningKey } from './tuning';
import { installedParts } from './upgrades';
import { PRT_RECORD } from '../formats/prt';
import type { SavGameData } from './savImport';

/** Сирі файли гри, з яких збирається профіль. */
export interface SavRawData extends SavGameData {
  fac: Uint8Array;
  trn: Uint8Array;
  car: Uint8Array;
  /** `nfs5.prt` — записи складу деталей (`PartsMarket`) копіюються з нього; немає — склад порожній. */
  prt?: Uint8Array;
}

const ERA0 = 521;
const SETUP_KEYS: TuningKey[] = ['downforceF', 'downforceR', 'brakeBias', 'rideHeight', 'suspension', 'steeringToe', 'shockRate', 'tireF', 'tireR'];
/** Пісні CD-програвача нового профілю (як у шаблоні). */
const CD_DEFAULT = Array.from({ length: 14 }, (_, i) => i);

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ye', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'yi', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch',
  ш: 'sh', щ: 'shch', ь: '', ю: 'yu', я: 'ya', ё: 'yo', ы: 'y', э: 'e', ъ: '', "'": '', '’': '',
};

/** Ім'я латиницею (оригінал пише ім'я в ім'я файлу й малює шрифтом без кирилиці). */
export function latinName(name: string): string {
  let out = '';
  for (const ch of name) {
    const lo = ch.toLowerCase();
    const t = TRANSLIT[lo];
    if (t === undefined) out += ch.charCodeAt(0) < 128 ? ch : '';
    else out += lo !== ch && t ? t[0].toUpperCase() + t.slice(1) : t;
  }
  out = out.replace(/[\\/:*?"<>|]/g, '').trim();
  return out || 'Player';
}

/** Ім'я файлу профілю, як його складає оригінал (`%s%s.sav`: портрет + ім'я). */
export const savFileName = (p: Profile) => `${p.picture}${latinName(p.name)}.sav`;

const argb = (rgb: number) => (0xff000000 | (rgb & 0xffffff)) >>> 0;
const rgbOf = (c: { r: number; g: number; b: number } | undefined) => (c ? (c.r << 16) | (c.g << 8) | c.b : 0);

function carImage(
  own: OwnedCar,
  rec: CarRecord,
  raw: Uint8Array,
  d: SavRawData,
  stock: Map<number, number[]>,
  market: { asking: number } | null,
): SavCar {
  const img = new Uint8Array(SAV_CAR_IMAGE);
  img.set(raw, 4);
  const v = new DataView(img.buffer);
  const pal = rec.palette[own.color] ?? rec.palette[0];
  const c = own.custom ?? {};
  v.setUint32(0x674, c.body !== undefined ? argb(c.body) : argb(rgbOf(pal?.body)), true);
  v.setUint32(0x678, c.int !== undefined ? argb(c.int) : argb(rgbOf(rec.interior[own.interior ?? 0])), true);
  v.setUint32(0x67c, c.s1 !== undefined ? argb(c.s1) : argb(rgbOf((rec.palette[own.s1 ?? own.color] ?? pal)?.s1)), true);
  v.setUint32(0x680, c.s2 !== undefined ? argb(c.s2) : argb(rgbOf((rec.palette[own.s2 ?? own.color] ?? pal)?.s2)), true);
  v.setUint32(0x684, own.pkg ?? 0, true);
  v.setInt32(0x688, own.decal ?? -1, true);
  v.setUint32(0x68c, market?.asking ?? 0, true);
  v.setUint32(0x698, own.miles ?? 0, true);
  v.setUint32(0x69c, own.wins ?? 0, true);
  // +0x6A0: машина гравця (1), згенерована ринком (0) — *гіпотеза* за профілями оригіналу.
  img[0x6a0] = market ? 0 : 1;
  v.setUint32(0x6a4, own.paid >>> 0, true);
  // Зони пошкодження вигляду (`+0x6a8`, 10 × f32).
  own.zones?.slice(0, 10).forEach((z, k) => v.setFloat32(0x6a8 + 4 * k, z, true));
  const setup = [...SETUP_KEYS.map((k) => tuningValue(own.tuning, k)), ...Array.from({ length: GEAR_ROWS }, (_, n) => gearValue(own.tuning, n))];
  setup.forEach((x, k) => {
    v.setFloat32(0x6d0 + 4 * k, x, true);
    v.setFloat32(0x714 + 4 * k, x, true);
  });
  const dmg = (type: number) => {
    const g = GROUPS.find((x) => GROUP_TYPES[x].includes(type));
    return g ? groupDamage(own.wear, g) : 0;
  };
  return {
    image: img,
    // Копії деталей 959/928 (відступ порту) — номером оригіналу: у файлі гри своїх номерів немає.
    stock: carParts(rec, d.parts, stock).map((p) => ({ id: sourcePartId(p.id), damage: 0 })),
    installed: installedParts(rec, own.parts, d.parts, stock).map((p) => ({ id: sourcePartId(p.id), damage: dmg(p.type) })),
  };
}

/** Склад деталей гравця → записи `PartsMarket`: копії записів `nfs5.prt` (0x168 Б), пошкодження +0x164 — 0. */
function stockImage(ids: number[], prt: Uint8Array | undefined): Uint8Array[] {
  if (!prt) return [];
  const at = new Map<number, number>();
  const v = new DataView(prt.buffer, prt.byteOffset, prt.byteLength);
  for (let o = 0; o + PRT_RECORD <= prt.length; o += PRT_RECORD) at.set(v.getUint32(o, true), o);
  return ids.flatMap((id) => {
    const o = at.get(id);
    if (o === undefined) return [];
    const r = prt.slice(o, o + PRT_RECORD);
    new DataView(r.buffer).setFloat32(0x164, 0, true);
    return [r];
  });
}

/** Гравець порту → байти `.sav` оригіналу. */
export function exportSav(p: Profile, d: SavRawData): Uint8Array {
  const recs = new Map(d.cars.map((c) => [c.id, c]));
  const rawCar = new Map<number, Uint8Array>();
  for (let o = 0; o + CAR_RECORD <= d.car.length; o += CAR_RECORD) rawCar.set(d.car[o] | (d.car[o + 1] << 8), d.car.subarray(o, o + CAR_RECORD));
  const stock = stockParts(d.events);
  const cs = p.career;
  const fs = p.factory;
  const year = cs ? careerYear(cs, d.events, d.cars) : 1950;

  const cars = (list: { own: OwnedCar; asking: number | null }[]) =>
    list.flatMap(({ own, asking }) => {
      const rec = recs.get(own.carId);
      const raw = rawCar.get(own.carId);
      return rec && raw ? [carImage(own, rec, raw, d, stock, asking === null ? null : { asking })] : [];
    });

  const missions = d.fac.slice();
  if (fs) {
    const v = new DataView(missions.buffer);
    for (let i = 0; i < Math.min(fs.next, missions.length / SAV_FAC_RECORD); i++) {
      v.setUint16(i * SAV_FAC_RECORD + 0xe8, 1, true);
      const t = fs.best[i];
      if (t !== undefined) v.setUint16(i * SAV_FAC_RECORD + 0xea, Math.min(0xffff, Math.round(t * 64)), true);
    }
  }

  const trn = d.trn.slice();
  const tv = new DataView(trn.buffer);
  if (cs) for (const [e, n] of Object.entries(cs.completed)) if (+e * SAV_TRN_RECORD < trn.length) tv.setUint16(+e * SAV_TRN_RECORD + 0xd3c, Math.min(0xffff, n), true);
  const mainDone = !!cs && d.events.filter((e) => !e.club && !e.bonusEvent).every((e) => (cs.completed[e.index] ?? 0) > 0);

  const name = latinName(p.name);
  const s: Sav = {
    order: ['Missions', 'PartsMarket', 'Tournament', 'PlayerInfo', 'TrackRecords', 'UsedCarMarket', 'Personalities', 'Knockout', 'CDPlayer', 'accessor'],
    missions,
    parts: stockImage(cs?.parts ?? [], d.prt),
    tournament: {
      year, race: 0, event: cs?.selected ?? 0, era: ERA0 + (cs?.era ?? 0), raceNow: -1, eventNow: -1, finished: mainDone ? 1 : 0,
      image: trn,
    },
    player: {
      cars: cars((cs?.garage ?? []).map((own) => ({ own, asking: null }))),
      money: cs?.cash ?? 11000,
      portrait: p.picture,
      name,
      netName: name,
      careerIntro: cs ? 1 : 0,
      factWelcome: fs ? 1 : 0,
      factFirst: fs && fs.next > 0 ? 1 : 0,
      colors: Array.from({ length: 8 }, (_, k) => (p.colors?.[k] != null ? argb(p.colors[k]!) : 0)),
    },
    used: { year, cars: cars((cs?.market ?? []).map((m) => ({ own: { carId: m.carId, color: m.color, paid: 0, miles: m.mileage, wins: m.wins, wear: m.wear, ...(m.parts ? { parts: m.parts } : {}), ...(m.zones ? { zones: m.zones } : {}) }, asking: m.asking }))) },
    personalities: [],
    knockout: new Uint8Array(SAV_KNOCKOUT),
    cd: CD_DEFAULT,
    accessors: [],
  };
  return writeSav(s);
}
