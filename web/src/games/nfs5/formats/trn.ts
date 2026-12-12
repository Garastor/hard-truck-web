/**
 * Події кар'єри «Еволюція» NFS5 (`FEData/Data/nfs5.trn`) — 35 записів по 3392 Б, без заголовка. Розбір — сесія
 * «Меню оригіналу» (re/notes/nfs5/fe.md); поля без перевірки в оригіналі позначено *гіпотеза*.
 *
 * Запис:
 * - 0x000 u32 номер події (1…59; у межах ери зростає разом з роком машин — порядок проходження, *гіпотеза*);
 * - 0x004 u32 ера — номер рядка `festrings`: 521 класична, 522 золота, 523 сучасна, 524…526 — клубні події ер;
 * - 0x008 u32 *невідомо* (однакове в межах ери), 0x00C 6 × u16 — траси ери (номери `nfs5.trk`; *гіпотеза*);
 * - 0x020 4 × u32 рядки: коротка назва, назва, опис, обмеження машин;
 * - 0x030 до 86 × u16 — дозволені машини (номери `nfs5.car`, 0 — кінець);
 * - 0x0DC u32 внесок за участь; 0x0E2 u16 1 — клубна подія; 0x0E4 u16 2 — бонусна подія ери (не входить у «еру пройдено»);
 *   0x0E8 u8 вид заліку: 0 — за очками, 1 — за сумарним часом; 0x0E9 u8 *невідомо* (1 у частини клубних);
 *   0x0EC 8 × u32 — призи за підсумкове місце в турнірі (реверс 0x503660/0x503ad0, re/notes/nfs5/fe.md);
 * - 0x10C u16 *невідомо* (168…170 — номери гоночних машин), 0x114 u32 — кількість суперників (7);
 * - 0x118 7 × 88 Б — суперники: u16 водій (номер запису `nfs5.per`, 31…37), u16 машина (`nfs5.car`), u16 n, n × u16
 *   деталі (`nfs5.prt`: заводський набір машини), далі кольори (*не розібрано*);
 * - 0x39C u32 — кількість заїздів, з 0x3A0 — заїзди по 0xA4 Б: u16 траса (`nfs5.trk`), u16 кола (0 — не кільцева), u32 назад (1),
 *   8 × u32 призи за місце в заїзді, u32 бонус гравцеві за 1…3 місце (B, B/2, B/4; 0x503960), f32 сила суперників 0.5…1.0
 *   (*гіпотеза*); далі в пам'яті оригіналу — результати заїзду (у файлі нулі).
 */

export const TRN_RECORD = 3392;
const RACE_BASE = 0x3a0;
const RACE_SIZE = 0xa4;
const RIVAL_BASE = 0x118;
const RIVAL_SIZE = 88;

export interface TrnRace {
  /** Номер траси в `nfs5.trk` (8…34). */
  track: number;
  /** Кола на кільцевих трасах Монако (0 — траса без кіл). */
  laps: number;
  reverse: boolean;
  /** Призи за 1…8 місце в заїзді. */
  prizes: number[];
  /** *Невідомо*: 750…5000 або 0 (бонус за коло чи перемогу?). */
  /** Бонус гравцеві: 1-ше місце — повний, 2-ге — половина, 3-тє — чверть (0x503960). */
  bonus: number;
  /** Сила суперників 0.5…1.0 (*гіпотеза*). */
  skill: number;
}

/** Суперник події: водій (`nfs5.per` id), машина (`nfs5.car`) і її деталі (`nfs5.prt` id). */
export interface TrnRival {
  driver: number;
  car: number;
  parts: number[];
  /**
   * Фарба (A R G B, 0x4ebda0): кузов +0x34, смуги S1/S2 +0x38/+0x3C (оригінал їх не читає — передає пакет як колір),
   * салон +0x44; +0x50 — пакет смуг (оригінал не застосовує); номер +0x52 (−1 — без номера).
   */
  body: { r: number; g: number; b: number };
  s1: { r: number; g: number; b: number };
  s2: { r: number; g: number; b: number };
  interior: { r: number; g: number; b: number };
  stripes: number;
  number: number;
}

export interface TrnEvent {
  /** Номер запису (0…34). */
  index: number;
  id: number;
  /** Рядок ери (521…526). */
  era: number;
  /** Рядки: коротка назва, назва, опис, обмеження. */
  shortId: number;
  nameId: number;
  descId: number;
  restrictionId: number;
  /** Дозволені машини (номери `nfs5.car`). */
  cars: number[];
  entryFee: number;
  /** Клубна подія (0xE2 = 1): переграється скільки завгодно, проходження без умови місця. */
  club: boolean;
  /** Бонусна подія ери (0xE4 = 2: 550 A, 935 «Moby Dick», GT1). */
  bonusEvent: boolean;
  /** Залік за сумарним часом (0xE8 = 1), інакше — за очками. */
  byTime: boolean;
  /** Призи за підсумкові 1…8 місця турніру. */
  prizes: number[];
  opponents: number;
  /** 7 суперників (у кожній події заповнені всі). */
  rivals: TrnRival[];
  races: TrnRace[];
}

export function parseTrn(d: Uint8Array): TrnEvent[] {
  if (d.length % TRN_RECORD !== 0) throw new Error(`nfs5.trn: розмір ${d.length} не кратний ${TRN_RECORD}`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: TrnEvent[] = [];
  for (let o = 0, index = 0; o < d.length; o += TRN_RECORD, index++) {
    const u32 = (x: number) => v.getUint32(o + x, true);
    const cars: number[] = [];
    for (let x = 0x30; x < 0xdc; x += 2) {
      const c = v.getUint16(o + x, true);
      if (!c) break;
      cars.push(c);
    }
    const prizes = (x: number) => Array.from({ length: 8 }, (_, i) => u32(x + i * 4));
    const n = u32(0x39c);
    const races: TrnRace[] = [];
    for (let i = 0; i < n; i++) {
      const r = RACE_BASE + i * RACE_SIZE;
      races.push({
        track: v.getUint16(o + r, true),
        laps: v.getUint16(o + r + 2, true),
        reverse: u32(r + 4) === 1,
        prizes: prizes(r + 8),
        bonus: u32(r + 0x28),
        skill: v.getFloat32(o + r + 0x2c, true),
      });
    }
    const rivals: TrnRival[] = [];
    for (let k = 0; k < 7; k++) {
      const b = o + RIVAL_BASE + k * RIVAL_SIZE;
      const n = Math.min(20, v.getUint16(b + 4, true));
      const rgb = (q: number) => ({ r: d[q + 1], g: d[q + 2], b: d[q + 3] });
      rivals.push({
        driver: v.getUint16(b, true), car: v.getUint16(b + 2, true),
        parts: Array.from({ length: n }, (_, i) => v.getUint16(b + 6 + i * 2, true)),
        body: rgb(b + 0x34), s1: rgb(b + 0x38), s2: rgb(b + 0x3c), interior: rgb(b + 0x44),
        stripes: v.getInt16(b + 0x50, true), number: v.getInt16(b + 0x52, true),
      });
    }
    out.push({
      index, id: u32(0), era: u32(4),
      shortId: u32(0x20), nameId: u32(0x24), descId: u32(0x28), restrictionId: u32(0x2c),
      cars, entryFee: u32(0xdc), club: v.getUint16(o + 0xe2, true) === 1, bonusEvent: v.getUint16(o + 0xe4, true) === 2,
      byTime: d[o + 0xe8] === 1, prizes: prizes(0xec), opponents: u32(0x114), rivals, races,
    });
  }
  return out;
}
