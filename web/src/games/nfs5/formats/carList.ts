/**
 * Список машин `FEData/Data/nfs5.car` (сесія «Їзда» бере з нього зв'язок моделі з фізикою й звуком): 109 записів по
 * 1648 Б, рядки ASCII з нулем на сталих зсувах. Решта запису (числа після 0x1d0 — ціни, характеристики для меню?) не
 * розібрана. Файл у встановленій грі — з патча спільноти 2025 (ті самі записи, що в оригіналі — гіпотеза).
 *
 * | Зсув | Що |
 * |---|---|
 * | 0x002 | назва для гравця («'50 356 1100 Coupé Ferdinand») |
 * | 0x034 | родина (356, 911…) |
 * | 0x04d | ідентифікатор («1950356Coupe11») |
 * | 0x07f | модель `CarModel/<модель>.crp` |
 * | 0x0b1 | фізика `Simulation/CarData/<sim>.sim` |
 * | 0x0e3 | ? («356-08») |
 * | 0x147 | логотип |
 * | 0x179 | звук двигуна `Sounds/<банк>.viv` (sd1b…) |
 * | 0x1b4 | кузов (Coupé), 0x1c2 — двигун (1100) |
 */

export const CAR_RECORD = 1648;

export interface CarRecord {
  name: string;
  family: string;
  id: string;
  model: string;
  sim: string;
  sound: string;
  body: string;
  engine: string;
}

export function parseCarList(raw: Uint8Array): CarRecord[] {
  if (raw.length % CAR_RECORD !== 0) throw new Error(`nfs5.car: довжина ${raw.length} не кратна ${CAR_RECORD}`);
  const str = (o: number, max: number) => {
    let e = o;
    while (e < o + max && raw[e] !== 0) e++;
    // latin1 (é у «Coupé»)
    return String.fromCharCode(...raw.subarray(o, e));
  };
  const out: CarRecord[] = [];
  for (let b = 0; b < raw.length; b += CAR_RECORD) {
    out.push({
      name: str(b + 0x02, 0x32),
      family: str(b + 0x34, 0x19),
      id: str(b + 0x4d, 0x32),
      model: str(b + 0x7f, 0x32),
      sim: str(b + 0xb1, 0x32),
      sound: str(b + 0x179, 0x32),
      body: str(b + 0x1b4, 0x0e),
      engine: str(b + 0x1c2, 0x20),
    });
  }
  return out;
}
