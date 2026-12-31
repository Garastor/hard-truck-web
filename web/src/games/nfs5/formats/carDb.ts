/**
 * База машин меню NFS5 (`FEData/Data/nfs5.car`) — записи по 1648 Б, без заголовка. Docs/nfs5/formats.md.
 *
 * Перевірене на файлі (зсуви від початку запису, рядки — cp1252 з нулем у кінці):
 * - 0x000 u16 — номер машини (76…223);
 * - 0x002 повна назва (`'50 356 1100 Cabriolet`; у машинах для продажу/вибору — з апострофа й року);
 * - 0x034 модель (`356 A`), 0x04D — файл опису `Locale/<…>.loc`, 0x07F — модель `CarModel/<…>.crp`,
 *   0x0B1 — фізика (`Simulation/CarData/<…>`, *гіпотеза*), 0x0E3 — картинка вітрини `Showcase/<…>.fsh`,
 *   0x115 — сімейство (`356`), 0x147 — логотип (`Art/<…>.fsh`), 0x179 — звук двигуна (`sd1b`, *гіпотеза*);
 * - 0x1B4 кузов (11 Б: `Coupé`, `Cabrio`, `Targa`…), 0x1BF u8 — відкритий верх (1 — кабріолет, родстер);
 * - 0x1C0 u8 — **стиль кузова** в `.tpg` (з 0: `[style N+1]`) — перевірено на 356 A/B, 901, 964, 993;
 * - 0x1C2 двигун (`1100`, `3.6 L`);
 * - 0x1F6 u16 — логотип: шматки 2k і 2k+1 у файлі логотипа (ліва й права половини напису), 0x1F8 u32 рік;
 * - 0x204 u32 група: 0/1 — серійні, 2 — гоночні (GT2, GT3), 3 — копії «Factory Driver» (`F901`…) (*гіпотеза*);
 * - 0x208 u32 ціна в доларах; 0x20C 52 × f32 — вартість за роками 1950…2001 у % ціни (колекційна цінність:
 *   '50 356 1100 — 100 … 83 у 1956 … 995 у 2001; формула вартості `0x4f8e50`, re/notes/nfs5/fe.md).
 * Трафік (`Eden 1 Traffic`, `EAS1`…) і міліція (`Cop …`) — у тій самій базі, без року в назві.
 */

export const CAR_RECORD = 1648;

export interface CarRecord {
  id: number;
  name: string;
  model: string;
  locFile: string;
  crp: string;
  sim: string;
  showcase: string;
  family: string;
  logo: string;
  /** Номер логотипа у файлі `logo` (картинки 2k і 2k+1). */
  logoIndex: number;
  sound: string;
  body: string;
  open: boolean;
  /** Стиль кузова в `.tpg` (з 0). */
  style: number;
  engine: string;
  year: number;
  /** u16 +0x202: останній рік продажу в салоні (салон кар'єри — рік моделі ≤ рік кар'єри ≤ цей, `0x4f3e40`). */
  saleEnd: number;
  /** u32 +0x1AC: клас — рядок festrings 501 CLASS 3 … 504 RACE CLASS (заголовки випадного списку, сортування). */
  klass: number;
  /** u32 +0x1B0: ера — рядок festrings 521 CLASSIC / 522 GOLDEN / 523 MODERN ERA. */
  era: number;
  /**
   * u32 +0x204: 0 — швидка гонка й кар'єра; 1 — лише кар'єра й мережа (у швидкій — лише з гаража); 2 — лише швидка
   * гонка й мережа (959, 928 GTS, GT2, GT3); 3 — копії Factory Driver (ніде в списках). Реверс 0x4f3e40.
   */
  group: number;
  price: number;
  /** Вартість за роками 1948…2000 у % ціни (53 числа, 0x20C; реверс 0x4f8e50: індекс = рік − 1948). */
  valueByYear: number[];
  /** Вид запису (u16 @0x1F4): 0 — машина гравця, 1 — трафік (`Eden`, `EAS`), 2 — міліція (`Cop …`). */
  kind: number;
  /**
   * Палітра фарбування (`paintshop.lay`; re/notes/nfs5/fe.md «Фарбування»): +0x3E6 i16 N, +0x3E8 N × 16 Б —
   * u32 (0 чи 0xCD, не розібрано), кузов, S1, S2 (байти A R G B). S1/S2 — пара до кожного кольору кузова.
   */
  palette: { body: CarRgb; s1: CarRgb; s2: CarRgb }[];
  /** Кольори салону: +0x528 i16 M, +0x52C M × 16 Б (колір @+4). */
  interior: CarRgb[];
  /**
   * Деталі, що підходять машині: +0x32E i16 N, +0x330 N × i16 номер `nfs5.prt` (у пам'яті гри запис зсунуто на 4 Б —
   * `+0x332`/`+0x334`; фільтр складу `0x517f70`). Порядок — як у файлі.
   */
  compatParts: number[];
  /** Заводський набір деталей: +0x3BC i16 N, +0x3BE N × i16 (усі — серед `compatParts`). */
  stockParts: number[];
}

export interface CarRgb {
  r: number;
  g: number;
  b: number;
}

/** Перший рік таблиці вартості. */
export const VALUE_YEAR0 = 1948;
/** Кількість років у таблиці вартості (1948…2000). */
export const VALUE_YEARS = 53;

const dec = new TextDecoder('windows-1252');

function str(d: Uint8Array, o: number, n: number): string {
  let e = o;
  while (e < o + n && d[e]) e++;
  return dec.decode(d.subarray(o, e));
}

/** Колір з чотирьох байтів A R G B. */
function argb(d: Uint8Array, o: number): CarRgb {
  return { r: d[o + 1], g: d[o + 2], b: d[o + 3] };
}

/** Список i16: лічильник у `o`, номери з `o + 2` (не більше `max`). */
function i16s(v: DataView, o: number, max: number): number[] {
  const n = Math.max(0, Math.min(max, v.getInt16(o, true)));
  return Array.from({ length: n }, (_, k) => v.getInt16(o + 2 + 2 * k, true));
}

export function parseCarDb(d: Uint8Array): CarRecord[] {
  if (d.length % CAR_RECORD !== 0) throw new Error(`nfs5.car: розмір ${d.length} не кратний ${CAR_RECORD}`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const cars: CarRecord[] = [];
  for (let o = 0; o < d.length; o += CAR_RECORD) {
    cars.push({
      id: v.getUint16(o, true),
      name: str(d, o + 0x02, 50),
      model: str(d, o + 0x34, 25),
      locFile: str(d, o + 0x4d, 50),
      crp: str(d, o + 0x7f, 50),
      sim: str(d, o + 0xb1, 50),
      showcase: str(d, o + 0xe3, 50),
      family: str(d, o + 0x115, 50),
      logo: str(d, o + 0x147, 50),
      logoIndex: v.getUint16(o + 0x1f6, true),
      sound: str(d, o + 0x179, 50),
      body: str(d, o + 0x1b4, 11),
      open: d[o + 0x1bf] === 1,
      style: d[o + 0x1c0],
      engine: str(d, o + 0x1c2, 16),
      year: v.getUint32(o + 0x1f8, true),
      saleEnd: v.getUint16(o + 0x202, true),
      klass: v.getUint32(o + 0x1ac, true),
      era: v.getUint32(o + 0x1b0, true),
      group: v.getUint32(o + 0x204, true),
      price: v.getUint32(o + 0x208, true),
      valueByYear: Array.from({ length: VALUE_YEARS }, (_, k) => v.getFloat32(o + 0x20c + 4 * k, true)),
      kind: v.getUint16(o + 0x1f4, true),
      palette: Array.from({ length: Math.max(0, Math.min(20, v.getInt16(o + 0x3e6, true))) }, (_, k) => {
        const e = o + 0x3e8 + 16 * k;
        return { body: argb(d, e + 4), s1: argb(d, e + 8), s2: argb(d, e + 12) };
      }),
      compatParts: i16s(v, o + 0x32e, 70),
      stockParts: i16s(v, o + 0x3bc, 20),
      interior: Array.from({ length: Math.max(0, Math.min(16, v.getInt16(o + 0x528, true))) }, (_, k) => argb(d, o + 0x52c + 16 * k + 4)),
    });
  }
  return cars;
}

/**
 * Заводські машини швидкої гонки й нокаутів (`GenericCar.Car`, 0x4f3e40): записи гравця з групою 0 чи 2, за ерою,
 * класом і роком (0x4f0f50 / 0x4f1d40). Варіанти моделі не зводяться — кожен запис окремо.
 */
export function quickRaceCars(cars: CarRecord[]): CarRecord[] {
  return byEraClass(
    cars.filter((c) => c.kind === 0 && (c.group === 0 || c.group === 2) && c.name.startsWith("'")),
    (c) => c,
  );
}

/**
 * Упорядкувати за ерою, класом і роком машини (рівні — у вихідному порядку). Список меню ставить заголовки ери й
 * класу щоразу, коли вони змінюються між сусідніми рядками, тож неупорядковані машини (гараж — у порядку купівлі)
 * давали другу групу «клас 2».
 */
export function byEraClass<T>(items: readonly T[], car: (t: T) => CarRecord): T[] {
  return items
    .map((t, i) => ({ t, c: car(t), i }))
    .sort((a, b) => a.c.era - b.c.era || a.c.klass - b.c.klass || a.c.year - b.c.year || a.i - b.i)
    .map((x) => x.t);
}

/** Машини, які гравець вибирає в меню: з роком у назві, не копії Factory Driver і не міліція. */
export function playerCars(cars: CarRecord[]): CarRecord[] {
  return cars.filter((c) => c.name.startsWith("'") && c.group !== 3);
}
