/**
 * Особистості водіїв-суперників `FEData/Data/nfs5.per` (реверс `0x4e3160`, `0x40b650`; re/notes/nfs5/drive.md
 * «Випадковість суперників»): записи по 0x2C Б — номер, текст імені, група складності 0…2 і вісім float:
 * SKILL і RANGE для «повільних» (крутих), «середніх», «швидких» ділянок і типові (DEFAULT).
 */
export interface Personality {
  id: number;
  /** Номер тексту імені (рядки 18000… — ГІПОТЕЗА: `hud.loc`/`festrings`). */
  nameId: number;
  /** Група складності 0…2 (0 — найповільніші). */
  group: number;
  /** SKILL: [повільні, середні, швидкі, типові]. */
  skill: [number, number, number, number];
  /** RANGE (розкид ±): у тому ж порядку. */
  range: [number, number, number, number];
}

const SIZE = 0x2c;

export function parsePer(d: Uint8Array): Personality[] {
  if (d.length % SIZE) throw new Error(`nfs5.per: розмір ${d.length} не кратний 0x2C`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: Personality[] = [];
  for (let o = 0; o < d.length; o += SIZE) {
    const f = (k: number) => v.getFloat32(o + 0xc + 4 * k, true);
    out.push({
      id: v.getInt32(o, true),
      nameId: v.getInt32(o + 4, true),
      group: v.getInt32(o + 8, true),
      skill: [f(0), f(2), f(4), f(6)],
      range: [f(1), f(3), f(5), f(7)],
    });
  }
  return out;
}

/** N особистостей з групи складності, випадково без повторів (швидка гонка, `0x4e3160`). */
export function pickPersonalities(list: Personality[], group: number, n: number, random: () => number = Math.random): Personality[] {
  const pool = list.filter((p) => p.group === group);
  const out: Personality[] = [];
  for (let i = 0; i < n && pool.length; i++) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  // Записів у групі менше, ніж суперників, — далі по колу з уже взятих.
  for (let i = out.length; i < n && out.length; i++) out.push(out[i % out.length]);
  return out;
}
