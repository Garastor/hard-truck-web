/**
 * Рядки меню NFS5 (`FEData/Locale/festrings.loc`, `hud.loc`; сигнатура `LOCH`). Docs/nfs5/formats.md.
 *
 * `LOCH`: u32 розмір заголовка (0x2C), u32 1, u32 кількість мов (7: англійська, французька, німецька, італійська,
 * іспанська, шведська, португальська), u32 × мови — зсуви блоків `LOCL`. Далі `LOCI`: u32 розмір, u32 кількість,
 * 8 Б нулів, пари u16 (номер рядка `stringID`, індекс). Блок мови `LOCL`: u32 розмір, u32 0, u32 кількість, u32 ×
 * кількість — зсуви рядків від початку блоку; рядки з нулем у кінці, кодування cp1252.
 */

export interface Loc {
  languages: number;
  /** Рядок за номером (stringID) мовою lang (0 — англійська) чи null. */
  get(id: number, lang?: number): string | null;
  /** Усі номери рядків. */
  ids(): number[];
}

export function parseLoc(d: Uint8Array): Loc {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const tag = (o: number) => String.fromCharCode(...d.subarray(o, o + 4));
  if (tag(0) !== 'LOCH') throw new Error(`LOC: сигнатура ${tag(0)}`);
  const head = v.getUint32(4, true);
  const languages = v.getUint32(12, true);
  const blocks: number[] = [];
  for (let i = 0; i < languages; i++) blocks.push(v.getUint32(16 + i * 4, true));
  if (tag(head) !== 'LOCI') throw new Error('LOC: немає LOCI');
  const count = v.getUint32(head + 8, true);
  const index = new Map<number, number>();
  for (let i = 0; i < count; i++) index.set(v.getUint16(head + 16 + i * 4, true), v.getUint16(head + 18 + i * 4, true));
  const dec = new TextDecoder('windows-1252');
  const cache = new Map<number, string>();
  return {
    languages,
    ids: () => [...index.keys()],
    get(id, lang = 0) {
      const k = index.get(id);
      const b = blocks[lang];
      if (k === undefined || b === undefined) return null;
      const key = lang * 65536 + id;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      if (tag(b) !== 'LOCL') throw new Error(`LOC: мова ${lang} без LOCL`);
      const n = v.getUint32(b + 12, true);
      if (k >= n) return null;
      const p = b + v.getUint32(b + 16 + k * 4, true);
      let e = p;
      while (e < d.length && d[e]) e++;
      const s = dec.decode(d.subarray(p, e));
      cache.set(key, s);
      return s;
    },
  };
}
