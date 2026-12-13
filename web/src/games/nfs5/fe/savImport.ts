/**
 * Профіль оригіналу (`SaveData/*.sav`, formats/sav.ts) → гравець порту (fe/profiles.ts). Порт зберігає прогрес у
 * своєму форматі (`nfs5.players.v1`); оригінальний профіль лише читається й перекладається:
 *
 * - ім'я, портрет (8 «не вибрано» → 0), 8 власних кольорів ARGB → 0xRRGGBB (0 — порожня клітинка);
 * - «Еволюція»: гроші, ера (`Tournament.era` 521…523 → 0…2), лічильники пройдених подій (`+0xD3C` образу `nfs5.trn`),
 *   вибрана подія; гараж; ринок вживаних машин;
 * - машина: номер `nfs5.car`, кольори (точний збіг з палітрою моделі → номер палітри, інакше — власний колір),
 *   пакет смуг, гоночний номер, пробіг, перемоги, ціна купівлі, встановлені деталі, налаштування гаража, знос груп;
 * - Factory Driver: виконані завдання (`+0xE8` образу `nfs5.fac`), найкращий час (`+0xEA` / 64 с — *гіпотеза*),
 *   звання за пройденими рівнями. Службові машини оригінал уже поставив у гараж.
 *
 * Не переноситься (*спрощення*): незавершена подія з частиною заїздів (порт почне її заново), склад деталей
 * (`PartsMarket`), серія нокауту, налаштування меню (`accessor`), список пісень.
 */
import type { CarRecord, CarRgb } from '../formats/carDb';
import type { FacMission } from '../formats/fac';
import type { PartRecord } from '../formats/prt';
import { carInfo, SAV_FAC_RECORD, SAV_TRN_RECORD, type Sav, type SavCar } from '../formats/sav';
import type { TrnEvent } from '../formats/trn';
import { newCareer, type CareerState, type OwnedCar } from './career';
import { newFactory, type FactoryState } from './factory';
import type { Profile } from './profiles';
import { GROUP_TYPES, GROUPS, type Wear } from './repair';
import { set as setTuning, GEAR_ROWS, TUNING_KEYS, type Tuning, type TuningKey } from './tuning';
import type { UsedCar } from './usedCars';

/** Ери «Еволюції» в `Tournament.era`: рядки festrings 521…523. */
const ERA0 = 521;
/** Порядок 17 налаштувань машини в образі (`+0x6D0`, re/notes/nfs5/save.md). */
const SETUP_KEYS: (TuningKey | null)[] = ['downforceF', 'downforceR', 'brakeBias', 'rideHeight', 'suspension', 'steeringToe', 'shockRate', 'tireF', 'tireR'];

export interface SavGameData {
  cars: CarRecord[];
  parts: PartRecord[];
  events: TrnEvent[];
  missions: FacMission[];
}

const rgb = (argb: number) => argb & 0xffffff;
const same = (c: CarRgb, argb: number) => ((c.r << 16) | (c.g << 8) | c.b) === rgb(argb);

/** Знос груп за пошкодженням встановлених деталей (середнє в групі, 0…100). */
function wearOf(c: SavCar, parts: Map<number, PartRecord>): Wear | undefined {
  const out: Wear = {};
  for (const g of GROUPS) {
    const d = c.installed.filter((p) => GROUP_TYPES[g].includes(parts.get(p.id)?.type ?? -1)).map((p) => p.damage);
    const v = d.length ? d.reduce((a, b) => a + b, 0) / d.length : 0;
    if (v > 0) out[g] = Math.round(Math.min(100, v) * 10) / 10;
  }
  return Object.keys(out).length ? out : undefined;
}

function tuningOf(setup: number[]): Tuning | undefined {
  let t: Tuning = {};
  SETUP_KEYS.forEach((k, i) => {
    if (k && Number.isFinite(setup[i])) t = setTuning(t, k, setup[i]);
  });
  const g = Array.from({ length: GEAR_ROWS }, (_, n) => setup[9 + n] ?? 0);
  if (g.some((x) => x)) t.gears = g.map((x) => Math.round(x * 1000) / 1000);
  return TUNING_KEYS.some((k) => t[k] !== undefined) || t.gears ? t : undefined;
}

export function importCar(c: SavCar, cars: Map<number, CarRecord>, parts: Map<number, PartRecord>): OwnedCar | null {
  const i = carInfo(c);
  const rec = cars.get(i.id);
  if (!rec) return null;
  const own: OwnedCar = { carId: i.id, color: 0, paid: i.paid };
  const body = rec.palette.findIndex((p) => same(p.body, i.ext));
  const custom: NonNullable<OwnedCar['custom']> = {};
  if (body >= 0) own.color = body;
  else custom.body = rgb(i.ext);
  const s1 = rec.palette.findIndex((p) => same(p.s1, i.s1));
  if (s1 >= 0) own.s1 = s1;
  else custom.s1 = rgb(i.s1);
  const s2 = rec.palette.findIndex((p) => same(p.s2, i.s2));
  if (s2 >= 0) own.s2 = s2;
  else custom.s2 = rgb(i.s2);
  const int = rec.interior.findIndex((x) => same(x, i.int));
  if (int >= 0) own.interior = int;
  else custom.int = rgb(i.int);
  if (Object.keys(custom).length) own.custom = custom;
  if (i.pkg) own.pkg = i.pkg;
  if (i.decal >= 0) own.decal = i.decal;
  if (i.mileage) own.miles = i.mileage;
  if (i.wins) own.wins = i.wins;
  if (c.installed.length) own.parts = c.installed.map((p) => p.id);
  const t = tuningOf(i.setup);
  if (t) own.tuning = t;
  const w = wearOf(c, parts);
  if (w) own.wear = w;
  const z = i.zones.map((x) => (Number.isFinite(x) ? Math.max(0, Math.min(100, Math.round(x))) : 0));
  if (z.some((x) => x > 0)) own.zones = z;
  return own;
}

function importCareer(s: Sav, d: SavGameData, cars: Map<number, CarRecord>, parts: Map<number, PartRecord>): CareerState | null {
  const t = s.tournament;
  const v = new DataView(t.image.buffer, t.image.byteOffset, t.image.byteLength);
  const completed: Record<number, number> = {};
  for (let e = 0; e < Math.min(d.events.length, t.image.length / SAV_TRN_RECORD); e++) {
    const n = v.getUint16(e * SAV_TRN_RECORD + 0xd3c, true);
    if (n) completed[e] = n;
  }
  const garage = s.player.cars.map((c) => importCar(c, cars, parts)).filter((c): c is OwnedCar => !!c);
  // Новий профіль (вступ кар'єри не показано, нічого не куплено й не пройдено) — кар'єра порту почнеться з вступу.
  if (!s.player.careerIntro && !garage.length && !Object.keys(completed).length) return null;
  const c = newCareer(s.player.name);
  c.cash = s.player.money;
  c.era = Math.max(0, Math.min(2, t.era - ERA0));
  c.garage = garage;
  c.current = garage.length ? 0 : -1;
  c.completed = completed;
  c.selected = t.event >= 0 && t.event < d.events.length ? t.event : 0;
  const market: UsedCar[] = [];
  for (const car of s.used.cars) {
    const own = importCar(car, cars, parts);
    if (!own) continue;
    const i = carInfo(car);
    market.push({
      carId: own.carId, color: own.color, asking: i.asking, mileage: i.mileage, wins: i.wins, ...(own.wear ? { wear: own.wear } : {}),
      ...(own.zones ? { zones: own.zones } : {}), ...(own.parts ? { parts: own.parts } : {}),
    });
  }
  c.market = market;
  // Склад деталей гравця (`PartsMarket`): номер — u32 @0 запису (пошкодження +0x164 порт не зберігає — *відступ*).
  const stockIds = s.parts.map((r) => new DataView(r.buffer, r.byteOffset, r.byteLength).getUint32(0, true)).filter((id) => parts.has(id));
  if (stockIds.length) c.parts = stockIds;
  return c;
}

function importFactory(s: Sav, all: FacMission[]): FactoryState | null {
  const v = new DataView(s.missions.buffer, s.missions.byteOffset, s.missions.byteLength);
  const n = Math.min(all.length, s.missions.length / SAV_FAC_RECORD);
  const done = Array.from({ length: n }, (_, i) => v.getUint16(i * SAV_FAC_RECORD + 0xe8, true) !== 0);
  if (!s.player.factWelcome && !done.some(Boolean)) return null;
  const f = newFactory();
  let next = done.indexOf(false);
  if (next < 0) next = n;
  f.next = next;
  for (let i = 0; i < n; i++) {
    const t = v.getUint16(i * SAV_FAC_RECORD + 0xea, true);
    if (done[i] && t) f.best[i] = t / 64;
  }
  if (done[0]) f.rank = 1;
  for (const lvl of new Set(all.map((m) => m.level))) {
    const idx = all.map((m, i) => (m.level === lvl ? i : -1)).filter((i) => i > 0);
    if (idx.length && idx.every((i) => done[i])) f.rank = Math.max(f.rank, Math.min(4, lvl + 1));
  }
  f.selected = Math.min(next, all.length - 1);
  return f;
}

/** Профіль оригіналу → гравець порту. */
export function importSav(s: Sav, d: SavGameData): Profile {
  const cars = new Map(d.cars.map((c) => [c.id, c]));
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const colors = s.player.colors.map((c) => (c ? rgb(c) : null));
  return {
    name: s.player.name || 'гравець',
    picture: s.player.portrait < 8 ? s.player.portrait : 0,
    career: importCareer(s, d, cars, parts),
    factory: importFactory(s, d.missions),
    ...(colors.some((c) => c !== null) ? { colors } : {}),
  };
}
