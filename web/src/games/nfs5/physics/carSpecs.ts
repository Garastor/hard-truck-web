/**
 * Яка фізика (`Simulation/CarData/<sim>.sim`) і який звук двигуна (`Sounds/<банк>.viv`) у моделі машини — витяг із
 * `FEData/Data/nfs5.car` (formats/carList.ts; перший запис моделі, купе — якщо є). Таблиця тут, бо dev-сервер віддає
 * лише `GameData/` (FEData — у сесії «Меню»); тест `drive.test.ts` звіряє її з файлом. Машини без запису (`cop356`,
 * `postship`, трафік) — `default.sim`.
 */
export const CAR_SPECS: Record<string, [sim: string, sound: string]> = {
  '356_1': ['356coupe11', 'sd1b'],
  '356a': ['356Acoupe13', 'sd1b'],
  '356b': ['356Bcoupe16', 'sd1a'],
  '901': ['901coupe20', 'sd4b'],
  '914': ['914coupe17', 'sd1c'],
  cop930: ['930Tcoupe30', 'sd4b'],
  '930': ['930Tcoupe33', 'sd4b'],
  '944': ['944coupe25', 'sd8c'],
  '964': ['964coupe436', 'sd4a'],
  '993': ['993coupe36', 'sd3a'],
  boxster: ['Boxster25', 'sd7b'],
  '996': ['996coupe34', 'sd7b'],
  '550': ['550Arace', 'sd2'],
  '935': ['935race', 'sd6a'],
  gt1: ['GT1race', 'sd6b'],
  cop930_german: ['930Tcoupe30', 'sd4b'],
  '959': ['959coupe29', 'sd4a'],
  '928': ['928coupeGTS54', 'sd9'],
  gt2: ['GT2race', 'sd6a'],
  gt3: ['GT3race', 'sd6b'],
  cop993: ['993Tcoupe36', 'sd5'],
  cop993_german: ['993Tcoupe36', 'sd5'],
  fboxster: ['Boxster25', 'sd7b'],
  f901: ['901carreraRS27', 'sd4b'],
  f996: ['996Tcoupe36', 'sd7a'],
};

/** Файл фізики машини (шлях від GameData/). */
export function simPath(model: string): string {
  const s = CAR_SPECS[model]?.[0];
  return `CarData/${s || 'default'}.sim`;
}

/** Банк звуку двигуна (ім'я без `.viv`) або null. */
export function soundBank(model: string): string | null {
  return CAR_SPECS[model]?.[1] ?? null;
}
