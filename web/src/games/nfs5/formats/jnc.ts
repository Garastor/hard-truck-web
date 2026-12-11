/**
 * Ваги гілок на вузлах розвилок траси `Track/<траса>.jnc` (читає `0x481080`): записи по 36 Б — u32 номер вузла й
 * 8 float — вага кожної гілки вузла по порядку (зайві — 0). Вузли й порядок гілок будує сама гра з кінців сегментів
 * зрізів (`race/junctions.ts`); файл лише замінює типові ваги, якщо кількість записів збігається з кількістю вузлів.
 */
export const JNC_RECORD = 36;

export interface JncNode {
  id: number;
  /** Ваги гілок вузла (8, по порядку гілок). */
  weights: number[];
}

export function parseJnc(raw: Uint8Array): JncNode[] {
  if (raw.length % JNC_RECORD !== 0) throw new Error(`JNC: довжина ${raw.length} не кратна ${JNC_RECORD}`);
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out: JncNode[] = [];
  for (let o = 0; o < raw.length; o += JNC_RECORD) {
    out.push({ id: v.getInt32(o, true), weights: Array.from({ length: 8 }, (_, k) => v.getFloat32(o + 4 + k * 4, true)) });
  }
  return out;
}
