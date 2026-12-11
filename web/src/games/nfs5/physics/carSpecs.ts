/**
 * Яка фізика (`Simulation/CarData/<sim>.sim`) і який звук двигуна (`Sounds/<банк>.viv`) у машини — із запису бази
 * меню `FEData/Data/nfs5.car` (formats/carDb.ts). Тут — лише список файлів `.sim` (щоб знати, що вантажити наперед)
 * і вибір запису: модель `.crp` + стиль кузова (один `.crp` — кілька машин: купе, кабріолет…).
 */
import type { CarRecord } from '../formats/carDb';

/** Усі `Simulation/CarData/*.sim` гри (регістр — як на диску; тест звіряє з текою). */
export const NFS5_SIMS = [
  '356Acabrio13', '356Acabrio16', '356AcabrioS13', '356AcabrioS16', '356Aconv16', '356AconvS16', '356Acoupe13',
  '356Acoupe16', '356AcoupeS13', '356AcoupeS16', '356Aspeed16', '356AspeedS16', '356Bcabrio16', '356BcabrioS16',
  '356BcabrioS9016', '356Bcoupe16', '356BcoupeGS20', '356BcoupeS16', '356BcoupeS9016', '356Bhard16', '356BhardS16',
  '356BhardS9016', '356Broad16', '356BroadS16', '356BroadS9016', '356cabrio11', '356cabrio13', '356cabrio15',
  '356cabrioS13', '356cabrioS15', '356coupe11', '356coupe13', '356coupe15', '356coupeS13', '356coupeS15', '550Arace',
  '901carreraRS27', '901coupe20', '901coupe24', '901coupeS20', '901targa20', '901targaS20', '901targaS24', '914coupe17',
  '914coupe18', '914coupe20', '928coupeGTS54', '930Tcoupe30', '930Tcoupe33', '935race', '944Tcabrio25', '944Tcoupe25',
  '944TcoupeS25', '944cabrioS230', '944coupe25', '944coupeS25', '959coupe29', '964cabrio36', '964cabrio436',
  '964coupe36', '964coupe436', '964targa36', '964targa436', '965Tcoupe33', '965Tcoupe36', '9936coupe36',
  '9936coupe436', '993Tcoupe36', '993cabrio36', '993cabrio436', '993coupe36', '993coupe436', '993coupe4S36',
  '993coupeS36', '993targa36', '996Tcoupe36', '996cabrio34', '996cabrio434', '996coupe34', '996coupe434', 'GT1race',
  'GT2race', 'GT3race', 'boxster25', 'boxsterS32', 'default',
] as const;

const SIM_BY_LOWER = new Map<string, string>(NFS5_SIMS.map((s) => [s.toLowerCase(), s]));

/** Шлях `.sim` за іменем з бази (регістр — як у файлі; невідомий — `default.sim`, як робить гра). */
export function simPath(sim: string | null | undefined): string {
  const name = (sim && SIM_BY_LOWER.get(sim.toLowerCase())) ?? 'default';
  return `Simulation/CarData/${name}.sim`;
}

/**
 * Запис машини: за номером (якщо меню його дало), інакше — модель `.crp` і стиль кузова `.tpg`; далі перший запис
 * моделі. Машини без запису (міліція, трафік) — null (фізика `default.sim`).
 */
export function pickCar(db: CarRecord[], crp: string, style: number, id?: number): CarRecord | null {
  if (id !== undefined) {
    const r = db.find((c) => c.id === id);
    if (r) return r;
  }
  const model = db.filter((c) => c.crp.toLowerCase() === crp.toLowerCase());
  return model.find((c) => c.style === style && c.name.startsWith("'")) ?? model.find((c) => c.style === style) ?? model[0] ?? null;
}

/** Банки звуку двигуна `GameData/Sounds/<звук>.viv` (поле `sound` запису nfs5.car; `…16.viv` — не вживаються). */
export const NFS5_ENGINE_SOUNDS = [
  'sd1a', 'sd1b', 'sd1c', 'sd2', 'sd3a', 'sd3b', 'sd4a', 'sd4b', 'sd5', 'sd6a', 'sd6b', 'sd7a', 'sd7b', 'sd8a', 'sd8b',
  'sd8c', 'sd9', 'sdxa', 'sdxb', 'sdxc',
] as const;

/** Усі `Simulation/AICarData/*.ais` (характер суперника для моделі; регістр — як на диску). */
export const NFS5_AIS = [
  '356', '356A', '356B', '550a', '901', '914', '928', '930t', '935', '944', '959', '964', '965t', '993', '993t', '996',
  '996t', 'Gt1', 'Gt2', 'Gt3', 'boxster', 'default',
] as const;

/**
 * `.ais` для машини: за іменем `.sim` (турбо `…T…` → `930t`/`965t`/`993t`/`996t`), моделлю `.crp` чи сімейством
 * (ГІПОТЕЗА: в оригіналі ім'я — `cfg+0x2a8`, джерело не розібрано); невідоме — `default.ais`.
 */
export function aisPath(crp: string, sim?: string | null, family?: string | null): string {
  const has = (n: string) => NFS5_AIS.find((a) => a.toLowerCase() === n.toLowerCase());
  const s = (sim ?? '').toLowerCase();
  const turbo = /^(930|965|993|996)t/.exec(s);
  const base = crp.toLowerCase().replace(/_\d+$/, '');
  const name =
    (turbo && has(`${turbo[1]}t`)) || has(base) || has(`${base}a`) || (family && has(family)) || (s && has(s.slice(0, 3))) || 'default';
  return `Simulation/AICarData/${name}.ais`;
}
