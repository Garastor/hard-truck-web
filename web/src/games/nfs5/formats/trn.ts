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
 * - 0x0DC u32 внесок за участь; 0x0EC 8 × u32 — призи за підсумкове місце в турнірі;
 * - 0x10C u16 *невідомо* (168…170 — номери гоночних машин), 0x114 u32 — кількість суперників (7);
 * - 0x118 7 × 88 Б — суперники: u16 номер водія, u16 *невідомо*, u16 кількість, далі список (*невідомо*), кольори;
 * - 0x39C u32 — кількість заїздів, з 0x3A0 — заїзди по 0xA4 Б: u16 траса (`nfs5.trk`), u16 кола (0 — не кільцева), u32 назад (1),
 *   8 × u32 призи за місце в заїзді, u32 *невідомо* (бонус?), f32 сила суперників 0.5…1.0 (*гіпотеза*).
 */

export const TRN_RECORD = 3392;
const RACE_BASE = 0x3a0;
const RACE_SIZE = 0xa4;

export interface TrnRace {
  /** Номер траси в `nfs5.trk` (8…34). */
  track: number;
  /** Кола на кільцевих трасах Монако (0 — траса без кіл). */
  laps: number;
  reverse: boolean;
  /** Призи за 1…8 місце в заїзді. */
  prizes: number[];
  /** *Невідомо*: 750…5000 або 0 (бонус за коло чи перемогу?). */
  bonus: number;
  /** Сила суперників 0.5…1.0 (*гіпотеза*). */
  skill: number;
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
  /** Призи за підсумкові 1…8 місця турніру. */
  prizes: number[];
  opponents: number;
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
    out.push({
      index, id: u32(0), era: u32(4),
      shortId: u32(0x20), nameId: u32(0x24), descId: u32(0x28), restrictionId: u32(0x2c),
      cars, entryFee: u32(0xdc), prizes: prizes(0xec), opponents: u32(0x114), races,
    });
  }
  return out;
}
