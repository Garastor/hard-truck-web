/**
 * Звуковий банк EA `BNKl` (`Sounds/sd*.viv` → `sd*.bnk`, `SND_coll.bnk`, `fesfx.bnk`) і таблиці перехресного
 * мікшування двигуна `CRDl` (`sd*.ect|elt|cct|clt`). Власний розбір; формат — re/notes/nfs5/drive.md («Звук»).
 *
 * BNKl (little-endian): `BNKl`, u16 версія (4), u16 кількість звуків N, u32 розмір заголовка, u32 розмір даних,
 * u32 −1; далі N × u32 — зсув заголовка `PT\0\0` звуку i від позиції самого поля (0 — порожній слот).
 * Заголовок PT — теги: байт тегу, байт довжини, значення big-endian тієї довжини; 0xFC–0xFE — без даних, 0x8A —
 * кінець розділу, 0xFF — кінець. Теги: 0x80 версія (1), 0x82 канали (типово 1), 0x83 кодек (типово EA-XA v2 для
 * PC), 0x84 частота (типово 22050), 0x85 кількість відліків, 0x86 початок петлі, 0x87 кінець петлі (останній
 * відлік), 0x88 зсув даних від початку банку; 0x07 — «нота» запису (MIDI, ГІПОТЕЗА: основний тон), 0x06, 0x0A, 0x0E,
 * 0x10, 0x13 — параметри відтворення (не розібрані); 0xA0 — кодек даних: 8 — PCM s16 LE, 9 — PCM s8 (знаковий),
 * немає — EA-XA v2 (мова `Speech/zzzxeng.viv` — переважно s8 11025 Гц, шари двигуна `sd*.viv` — усі три; перевірено
 * гладкістю сигналу й тим, що звуки банку лежать упритул). У банках мови з s8 зсув 0x88 удвічі більший за розмір
 * заголовка й дані за ним не вміщаються у файл — тоді дані беруться відразу за заголовком (ГІПОТЕЗА, усі 156 банків).
 *
 * EA-XA v2 (моно): кадри по 28 відліків. Байт кадру 0xEE — несжатий кадр: 2 × s16 BE історія, 28 × s16 BE
 * (61 байт). Інакше — ADPCM: старші 4 біти — пара коефіцієнтів, молодші + 8 — зсув, 14 байт півбайтів (старший
 * перший), 15 байт.
 */

export interface BnkSound {
  /** Номер слота в банку. */
  index: number;
  rate: number;
  channels: number;
  codec: number;
  samples: number;
  /** Петля у відліках (null — без петлі). */
  loopStart: number | null;
  loopEnd: number | null;
  /** «Нота» запису (тег 0x07) чи null. */
  note: number | null;
  /** Кодек даних (тег 0xA0): 8 — PCM s16 LE, 9 — PCM s8, −1 — EA-XA v2. */
  codec2: number;
  /** Зсув даних у банку. */
  dataOffset: number;
  tags: Map<number, number>;
}

export interface Bnk {
  /** Звуки за номером слота (порожні слоти — null). */
  sounds: (BnkSound | null)[];
  /** Декодувати звук у float −1…1 (лише моно EA-XA v2). */
  decode(s: BnkSound): Float32Array<ArrayBuffer>;
}

export function parseBnk(d: Uint8Array): Bnk {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const magic = String.fromCharCode(d[0], d[1], d[2], d[3]);
  if (magic !== 'BNKl') throw new Error(`BNK: сигнатура ${magic}`);
  const count = v.getUint16(6, true);
  const headerSize = v.getUint32(8, true);
  const sounds: (BnkSound | null)[] = [];
  for (let i = 0; i < count; i++) {
    const field = 20 + 4 * i;
    const rel = v.getUint32(field, true);
    if (rel === 0) {
      sounds.push(null);
      continue;
    }
    const tags = parsePt(d, field + rel);
    const get = (t: number, def: number) => tags.get(t) ?? def;
    const codec2 = get(0xa0, -1);
    const samples = get(0x85, 0);
    let dataOffset = get(0x88, 0);
    const bytes = codec2 === 8 ? 2 * samples : codec2 === 9 ? samples : Math.ceil(samples / 28) * 15;
    if (dataOffset + bytes > d.length && headerSize + bytes <= d.length) dataOffset = headerSize;
    sounds.push({
      index: i,
      rate: get(0x84, 22050),
      channels: get(0x82, 1),
      codec: get(0x83, -1),
      samples,
      loopStart: tags.has(0x86) ? tags.get(0x86)! : null,
      loopEnd: tags.has(0x87) ? tags.get(0x87)! : null,
      note: tags.has(0x07) ? tags.get(0x07)! : null,
      codec2,
      dataOffset,
      tags,
    });
  }
  return {
    sounds,
    decode: (s) => {
      if (s.channels !== 1) throw new Error(`BNK: звук ${s.index} — ${s.channels} канали`);
      if (s.codec2 === 8) return decodePcm16(d, s.dataOffset, s.samples);
      if (s.codec2 === 9) return decodePcm8(d, s.dataOffset, s.samples);
      return decodeEaXaV2(d, s.dataOffset, s.samples);
    },
  };
}

function parsePt(d: Uint8Array, o: number): Map<number, number> {
  if (d[o] !== 0x50 || d[o + 1] !== 0x54) throw new Error(`BNK: немає заголовка PT на ${o}`);
  o += 4;
  const tags = new Map<number, number>();
  for (;;) {
    const t = d[o++];
    if (t === 0xff) break;
    if (t >= 0xfc && t <= 0xfe) continue;
    const len = d[o++];
    if (t === 0x8a) {
      o += len;
      continue;
    }
    let val = 0;
    for (let k = 0; k < len; k++) val = val * 256 + d[o + k];
    o += len;
    if (!tags.has(t)) tags.set(t, val);
  }
  return tags;
}

/** PCM s16 little-endian, n відліків з позиції o. */
export function decodePcm16(d: Uint8Array, o: number, n: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  for (let k = 0; k < n && o + 2 * k + 1 < d.length; k++) out[k] = (((d[o + 2 * k + 1] << 8) | d[o + 2 * k]) << 16 >> 16) / 32768;
  return out;
}

/** PCM s8 (знаковий), n відліків з позиції o. */
export function decodePcm8(d: Uint8Array, o: number, n: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  for (let k = 0; k < n && o + k < d.length; k++) out[k] = ((d[o + k] << 24) >> 24) / 128;
  return out;
}

const XA_COEF1 = [0, 240, 460, 392];
const XA_COEF2 = [0, 0, -208, -220];

/** EA-XA v2, моно: n відліків з позиції o. */
export function decodeEaXaV2(d: Uint8Array, o: number, n: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  let h1 = 0;
  let h2 = 0;
  let k = 0;
  const s16 = (p: number) => ((d[p] << 8) | d[p + 1]) << 16 >> 16;
  while (k < n && o < d.length) {
    const fi = d[o];
    if (fi === 0xee) {
      h1 = s16(o + 1);
      h2 = s16(o + 3);
      for (let i = 0; i < 28 && k < n; i++) out[k++] = s16(o + 5 + 2 * i) / 32768;
      o += 61;
      continue;
    }
    const c1 = XA_COEF1[(fi >> 4) & 3];
    const c2 = XA_COEF2[(fi >> 4) & 3];
    const shift = (fi & 15) + 8;
    for (let i = 0; i < 28 && k < n; i++) {
      const b = d[o + 1 + (i >> 1)];
      const nib = i & 1 ? b & 15 : b >> 4;
      let s = ((nib << 28) >> shift) + c1 * h1 + c2 * h2;
      s = (s + 0x80) >> 8;
      if (s > 32767) s = 32767;
      else if (s < -32768) s = -32768;
      out[k++] = s / 32768;
      h2 = h1;
      h1 = s;
    }
    o += 15;
  }
  return out;
}

/** Шар двигуна з таблиці CRD: звук банку й криві гучності та «обертів» (0…127) по 512 точках. */
export interface CrdLayer {
  sound: number;
  volume: Uint8Array;
  pitch: Uint8Array;
}

/**
 * Таблиця `CRDl` (`.ect` — двигун під газом, `.elt` — без газу; `.cct`/`.clt` — те саме в кабіні): 0x20 байт
 * заголовка (числа не розібрані), з 0x20 — 8 номерів звуків банку (0xFF — немає), з 0x168 — для кожного шару
 * 512 байт гучності (0…127) і 512 байт «обертів» (0…127, ≈ індекс/4 — спільна шкала обертів). Вісь 512 точок —
 * оберти від холостих до найбільших (ГІПОТЕЗА). Шари 4–7 (якщо є) — ті самі криві для іншого набору звуків.
 */
export function parseCrd(d: Uint8Array): CrdLayer[] {
  const magic = String.fromCharCode(d[0], d[1], d[2], d[3]);
  if (magic !== 'CRDl') throw new Error(`CRD: сигнатура ${magic}`);
  const layers: CrdLayer[] = [];
  for (let i = 0; i < 8; i++) {
    const base = 0x168 + i * 0x400;
    if (base + 0x400 > d.length) break;
    const sound = d[0x20 + i];
    if (sound === 0xff) continue;
    layers.push({ sound, volume: d.subarray(base, base + 512), pitch: d.subarray(base + 512, base + 1024) });
  }
  return layers;
}
