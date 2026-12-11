/**
 * Завдання «Factory Driver» NFS5 (`FEData/Data/nfs5.fac`) — 34 записи по 240 Б, без заголовка (вступ + 3 рівні по
 * 10…12 завдань). Розбір — сесія «Меню оригіналу» (re/notes/nfs5/fe.md); *гіпотеза* — без перевірки в оригіналі.
 *
 * Запис:
 * - 0x00 u32 рядок брифінгу (`festrings`, текст з `%s` — ім'я гравця); 0x08 u32 рівень (1…3);
 * - 0x0C u32 рядок «рівень пройдено»; 0x10 u32 машина-нагорода рівня (`nfs5.car` 221…223, група 3 — службові машини
 *   з власною фарбою; збігається з текстами підвищення 3191/3342/3495: Carrera RS '73, Boxster, 996 Turbo);
 * - 0x1C u16 номер завдання в рівні, 0x1E u16 вид (0…5, *гіпотеза*: 0/3 — перегони, 2 — доставка, 4 — розвороти,
 *   5 — конуси на майданчику);
 * - 0x20 u16 траса (`nfs5.trk`), 0x22 u16 кола (0 — без кіл), 0x24 u16 код завдання, 0x26 u16 прапорці (*невідомо*);
 * - 0x3F — ім'я (`1m01`) = картинка `FEData/Factory/<ім'я>.fsh`;
 * - 0x58 6 × u32 — рядки повідомлень (успіх, невдача… *гіпотеза*);
 * - 0x70 u16 машина (`nfs5.car`; збігається з текстом брифінгу), 0x72 u16 кількість, далі список (*невідомо*);
 * - 0xC2 u16 ліміт часу, с (збігається з текстом: 26 с, 32 с, 50 с…);
 * - 0xD0 u16 1 — перегони з суперниками, 0xD2 u16 *невідомо* (1), з 0xD4 — пари u16 (водій, машина) до нуля:
 *   1…4 суперники (2m07 — троє, 3m09 — четверо на машині 170).
 * - Розкладка конусів і об'єктів завдання — `GameData/Track/<траса>_st<код>.scn` (код 0x24; `skidpad_st11.scn` — 1m01;
 *   текст `GEOM_ELEMENT`: позиція, матриця 3×3, параметри) — для їзди, меню не читає.
 */

export const FAC_RECORD = 240;

export interface FacMission {
  index: number;
  /** Ім'я й картинка (`0M01`, `1m01`…). */
  name: string;
  level: number;
  briefId: number;
  levelDoneId: number;
  /** Номер у рівні (1…12) і вид (*гіпотеза*). */
  number: number;
  kind: number;
  track: number;
  laps: number;
  messages: number[];
  car: number;
  /** Ліміт часу, с. */
  timeLimit: number;
  /** Суперник у перегонах: машина (`nfs5.car`) першого, або null. */
  rivalCar: number | null;
  /** Усі суперники: водій (*невідомо*, номер) і машина (`nfs5.car`). */
  rivals: { driver: number; car: number }[];
  /** Код завдання (`<траса>_st<код>.scn`; 0 — без розкладки, звичайні перегони). */
  code: number;
  /** Машина-нагорода за рівень (`nfs5.car`). */
  prizeCar: number;
}

const dec = new TextDecoder('latin1');

export function parseFac(d: Uint8Array): FacMission[] {
  if (d.length % FAC_RECORD !== 0) throw new Error(`nfs5.fac: розмір ${d.length} не кратний ${FAC_RECORD}`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: FacMission[] = [];
  for (let o = 0, index = 0; o < d.length; o += FAC_RECORD, index++) {
    const u16 = (x: number) => v.getUint16(o + x, true);
    const u32 = (x: number) => v.getUint32(o + x, true);
    const rivals: { driver: number; car: number }[] = [];
    if (u16(0xd0) === 1)
      for (let k = 0xd4; k + 4 <= 0xf0 && (u16(k) || u16(k + 2)); k += 4) rivals.push({ driver: u16(k), car: u16(k + 2) });
    let e = o + 0x3f;
    while (e < o + 0x50 && d[e]) e++;
    out.push({
      index,
      name: dec.decode(d.subarray(o + 0x3f, e)),
      level: u32(8),
      briefId: u32(0),
      levelDoneId: u32(0xc),
      number: u16(0x1c),
      kind: u16(0x1e),
      track: u16(0x20),
      laps: u16(0x22),
      messages: Array.from({ length: 6 }, (_, i) => u32(0x58 + i * 4)).filter((x) => x),
      car: u16(0x70),
      timeLimit: u16(0xc2),
      rivalCar: rivals[0]?.car ?? null,
      rivals,
      code: u16(0x24),
      prizeCar: u32(0x10),
    });
  }
  return out;
}
