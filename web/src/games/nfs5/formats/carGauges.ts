import { CAR_RECORD } from './carDb';

/**
 * Прилади машини в базі меню `FEData/Data/nfs5.car` (записи по 1648 Б, той самий порядок, що `parseCarDb`).
 * Фронтенд передає їх грі через `fe_out.txt` (`speedostylekmh`, `tachstartangle`, `car[n].tach0rpm`…;
 * re/notes/nfs5/look.md §6ж). Зсуви — від початку запису:
 * - 0x2F0 4 × f32 — стрілки салону: тахометр tach0rpm + tach1000rpm·об/хв/1000, спідометр speedo0km +
 *   speedo100km·м/с·0,144 (обертів шкали; суглоби 11 і 12, 0x438440);
 * - 0x300, 0x30C, 0x318 — табло: спідометр км/год, спідометр миль/год, тахометр; по 6 × u16: стиль (номер шкали у
 *   `speedK`/`speedM`/`tach.fsh`), поділок N, стиль стрілки, i16 початковий кут (°), градусів на поділку × 1000,
 *   точка обертання стрілки (пікс від її основи).
 */
export interface DialSpec {
  style: number;
  units: number;
  needle: number;
  startAngle: number;
  degreesPerUnit: number;
  pivot: number;
}

export interface CarGauges {
  tach0: number;
  tach1000: number;
  speedo0: number;
  speedo100: number;
  kmh: DialSpec;
  mph: DialSpec;
  tach: DialSpec;
}

function dial(v: DataView, o: number): DialSpec {
  return {
    style: v.getUint16(o, true),
    units: v.getUint16(o + 2, true),
    needle: v.getUint16(o + 4, true),
    startAngle: v.getInt16(o + 6, true),
    degreesPerUnit: v.getUint16(o + 8, true) / 1000,
    pivot: v.getUint16(o + 10, true),
  };
}

export function parseCarGauges(d: Uint8Array): CarGauges[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: CarGauges[] = [];
  for (let o = 0; o + CAR_RECORD <= d.length; o += CAR_RECORD) {
    out.push({
      tach0: v.getFloat32(o + 0x2f0, true),
      tach1000: v.getFloat32(o + 0x2f4, true),
      speedo0: v.getFloat32(o + 0x2f8, true),
      speedo100: v.getFloat32(o + 0x2fc, true),
      kmh: dial(v, o + 0x300),
      mph: dial(v, o + 0x30c),
      tach: dial(v, o + 0x318),
    });
  }
  return out;
}

/**
 * Кути стрілок салону (радіани для `setCockpit`: додатний — проти годинникової, як дивиться водій) за обертами й
 * швидкістю (м/с): значення гри — частки оберту шкали, за годинниковою (ГІПОТЕЗА щодо одиниць і напрямку —
 * перевірено на вигляд: нуль 993 — ліворуч унизу, максимум — праворуч унизу).
 */
export function cockpitNeedles(g: CarGauges, rpm: number, speed: number): { 11: number; 12: number } {
  const tach = g.tach0 + g.tach1000 * rpm * 0.001;
  const speedo = g.speedo0 + g.speedo100 * speed * 0.144;
  return { 11: -tach * Math.PI * 2, 12: -speedo * Math.PI * 2 };
}
