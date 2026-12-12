/**
 * Потік EA ASF (музика NFS5): блоки `tag(4) u32 LE довжина (з заголовком)`:
 * - `SCHl` — заголовок: 'PT\0\0', далі пари «тег, довжина, значення BE» до 0xFF; 0xFD відкриває підзаголовок звуку:
 *   0x80 версія (1), 0x82 канали (2), 0x83 стиснення (немає → за версією), 0x84 частота (32000), 0x85 семплів;
 * - `SCCl` — кількість блоків даних; `SCDl` — дані; `SCEl` — кінець.
 * Стиснення версії 1 без 0x83 — EA-XA «R1»: блок даних = u32 семплів, u32 на канал зсув (від кінця цих полів), на
 * кожен канал — два s16 LE початкової історії й кадри по 28 семплів: байт (коефіцієнти «старші 4 біти», зсув
 * «молодші 4») + 14 байтів півбайтів. Перевірено декодуванням усіх 28 треків: довжина = 0x85, без перевантажень.
 */
export interface AsfInfo {
  rate: number;
  channels: number;
  samples: number;
  version: number;
  compression: number;
}

const tag = (d: Uint8Array, o: number) => String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]);

/** Розбір підзаголовка `SCHl` (дані починаються з 'PT\0\0'). */
function header(d: Uint8Array, start: number, end: number): AsfInfo {
  const info: AsfInfo = { rate: 22050, channels: 1, samples: 0, version: 0, compression: -1 };
  let q = start + 4;
  const arb = () => {
    const k = d[q++];
    let v = 0;
    for (let i = 0; i < k; i++) v = v * 256 + d[q++];
    return v;
  };
  while (q < end) {
    const t = d[q++];
    if (t === 0xff) break;
    if (t !== 0xfd) {
      arb();
      continue;
    }
    while (q < end) {
      const s = d[q++];
      if (s === 0xff) return info;
      const v = arb();
      if (s === 0x80) info.version = v;
      else if (s === 0x82) info.channels = v;
      else if (s === 0x83) info.compression = v;
      else if (s === 0x84) info.rate = v;
      else if (s === 0x85) info.samples = v;
    }
  }
  return info;
}

export function asfInfo(d: Uint8Array): AsfInfo {
  if (tag(d, 0) !== 'SCHl') throw new Error('ASF: немає SCHl');
  const len = new DataView(d.buffer, d.byteOffset).getUint32(4, true);
  return header(d, 8, len);
}

const COEF = [0, 240, 460, 392, 0, 0, -208, -220];

/**
 * Декодувати весь потік у Float32 по каналах (−1…1). `into` — куди писати (напр., канали AudioBuffer: без проміжної
 * копії — трек музики ≈ 60 МБ Float32 замість удвічі більше на піку); масиви ≥ `info.samples`.
 */
export function decodeAsf(d: Uint8Array, into?: (info: AsfInfo) => Float32Array[]): { info: AsfInfo; data: Float32Array[] } {
  const info = asfInfo(d);
  if (info.compression !== -1 || info.version !== 1) {
    throw new Error(`ASF: непідтримане стиснення (версія ${info.version}, тип ${info.compression})`);
  }
  const ch = info.channels;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const data = into ? into(info) : Array.from({ length: ch }, () => new Float32Array(info.samples));
  let at = 0;
  let pos = 0;
  while (pos + 8 <= d.byteLength) {
    const t = tag(d, pos);
    const len = v.getUint32(pos + 4, true);
    if (len < 8) break;
    if (t === 'SCEl') break;
    if (t === 'SCDl') {
      const body = pos + 8;
      const ns = v.getUint32(body, true);
      for (let c = 0; c < ch; c++) {
        let q = body + v.getUint32(body + 4 + 4 * c, true) + (ch + 1) * 4;
        let cur = v.getInt16(q, true);
        let prev = v.getInt16(q + 2, true);
        q += 4;
        const out = data[c];
        let w = at;
        for (let f = 0; f < Math.ceil(ns / 28); f++) {
          let byte = d[q++];
          const c1 = COEF[byte >> 4];
          const c2 = COEF[(byte >> 4) + 4];
          const sh = 20 - (byte & 15);
          for (let k = 0; k < 28; k++) {
            let nib: number;
            if (k & 1) nib = byte & 15;
            else {
              byte = d[q++];
              nib = byte >> 4;
            }
            let s = (((nib << 28) >> 28) * 2 ** sh + cur * c1 + prev * c2) / 256;
            s = Math.floor(s);
            if (s > 32767) s = 32767;
            else if (s < -32768) s = -32768;
            prev = cur;
            cur = s;
            if (w < info.samples && f * 28 + k < ns) out[w++] = s / 32768;
          }
        }
      }
      at += ns;
    }
    pos += len;
  }
  return { info, data };
}
