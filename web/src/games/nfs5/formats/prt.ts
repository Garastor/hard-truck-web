/**
 * `FEData/Data/nfs5.prt` — деталі машин (ремонт і тюнінг): 683 записи по 0x168 Б.
 * - 0x000 u32 — номер деталі; 0x004 u16 — рядок назви `festrings` (5000…5302, опис — +500); 0x008 — модель (`356`, `356A`, `911 (964)`, `Boxster`…);
 * - 0x026 i16 — тип: 1 двигун (двигун, вихлоп, турбіна…), 2 гальма, 3 коробка, 4 пружини, 5 амортизатори,
 *   6 аеродинаміка (спойлер, обтічники), 7 кузовні панелі (двері, капот), 8 стабілізатори, 9 шини, 10 зовнішній
 *   вигляд (кузов, диски, дах);
 * - 0x028 — назва (`Engine`, `Exhaust`…); 0x046 i16 — рік; 0x048 — маски 10 зон пошкодження (u8, *гіпотеза*);
 * - 0x05C i32 — ціна ($ у рік деталі); 0x060 f32 — якість 70…100; 0x164 f32 — збережене пошкодження (у файлі 0);
 * - 0x08C i16 — кількість змін вигляду, з 0x08E записи по 6 Б: i16 вид (0 — геометрія моделі, 1 — слот текстури),
 *   i16 номер, i16 тип (варіант). Оригінал (0x49c4c0) пише їх у таблицю стилю машини `cfg+0x32C[номер + вид·0x3C]`
 *   поверх `[styleN]` `.tpg` (0x43ae50) — бампери, спойлери, «качиний хвіст», диски, дах (render/carParts.ts).
 * Реверс — `re/notes/nfs5/fe.md`, «Знос і ремонт».
 */

export const PRT_RECORD = 0x168;

/** Зміна вигляду від деталі: геометрія (`geometry`) чи слот текстури (`texture`) `slot` отримує варіант `type`. */
export interface PartLook {
  kind: 'geometry' | 'texture';
  slot: number;
  type: number;
}

export interface PartRecord {
  id: number;
  /** Рядок назви `festrings` (`!partname`); опис — `nameId + 500`. */
  nameId: number;
  model: string;
  type: number;
  name: string;
  year: number;
  masks: number[];
  price: number;
  quality: number;
  damage: number;
  /** Зміни вигляду (0x8C), порожньо — деталь машину не змінює. */
  looks: PartLook[];
}

/** Найбільше записів вигляду: з 0x8E до 0xBE (з 0xC0 — параметри фізики); у файлі — до 4. */
const MAX_LOOKS = 8;

const dec = new TextDecoder('windows-1252');

function str(d: Uint8Array, o: number, n: number): string {
  let e = o;
  while (e < o + n && d[e]) e++;
  return dec.decode(d.subarray(o, e));
}

export function parsePrt(d: Uint8Array): PartRecord[] {
  if (d.length % PRT_RECORD !== 0) throw new Error(`nfs5.prt: розмір ${d.length} не кратний ${PRT_RECORD}`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: PartRecord[] = [];
  for (let o = 0; o < d.length; o += PRT_RECORD) {
    out.push({
      id: v.getUint32(o, true),
      nameId: v.getUint16(o + 4, true),
      model: str(d, o + 0x08, 0x1e),
      type: v.getInt16(o + 0x26, true),
      name: str(d, o + 0x28, 0x1e),
      year: v.getInt16(o + 0x46, true),
      masks: Array.from(d.subarray(o + 0x48, o + 0x52)),
      price: v.getInt32(o + 0x5c, true),
      quality: v.getFloat32(o + 0x60, true),
      damage: v.getFloat32(o + 0x164, true),
      looks: partLooks(v, o),
    });
  }
  return out;
}

function partLooks(v: DataView, o: number): PartLook[] {
  const n = Math.max(0, Math.min(MAX_LOOKS, v.getInt16(o + 0x8c, true)));
  const out: PartLook[] = [];
  for (let k = 0; k < n; k++) {
    const e = o + 0x8e + k * 6;
    out.push({ kind: v.getInt16(e, true) ? 'texture' : 'geometry', slot: v.getInt16(e + 2, true), type: v.getInt16(e + 4, true) });
  }
  return out;
}
