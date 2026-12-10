/**
 * Стиснення RefPack (QFS) — файли EA з сигнатурою `10 FB` (CRP, FSH, частина VIV). Docs/nfs5/formats.md.
 *
 * Заголовок: 2 байти прапорців (`xx FB`; біт 0x80 першого байта — розміри 4-байтові, 0x01 — є ще й стиснений
 * розмір), далі розмір розпакованих даних (big-endian, 3 чи 4 байти). Далі команди: кожна копіює кілька байтів
 * як є, а потім — відрізок уже розпакованого (довжина, відстань назад).
 */

/** Чи стиснені дані RefPack (за сигнатурою). */
export function isRefPack(d: Uint8Array): boolean {
  return d.length >= 5 && d[1] === 0xfb && (d[0] & 0x3e) === 0x10;
}

/** Розпакувати RefPack; не стиснені дані повертаються як є. */
export function unrefpack(d: Uint8Array): Uint8Array {
  if (!isRefPack(d)) return d;
  const big = (d[0] & 0x80) !== 0;
  const n = big ? 4 : 3;
  let p = 2 + (d[0] & 0x01 ? n : 0);
  let size = 0;
  for (let i = 0; i < n; i++) size = size * 256 + d[p++];
  const out = new Uint8Array(size);
  let o = 0;
  const copy = (count: number) => {
    out.set(d.subarray(p, p + count), o);
    p += count;
    o += count;
  };
  for (;;) {
    if (p >= d.length) throw new Error('RefPack: дані обірвано');
    const c = d[p];
    let plain: number;
    let len = 0;
    let dist = 0;
    if (c < 0x80) {
      const a = d[p + 1];
      p += 2;
      plain = c & 3;
      dist = ((c & 0x60) << 3) + a + 1;
      len = ((c >> 2) & 7) + 3;
    } else if (c < 0xc0) {
      const a = d[p + 1];
      const b = d[p + 2];
      p += 3;
      plain = a >> 6;
      dist = ((a & 0x3f) << 8) + b + 1;
      len = (c & 0x3f) + 4;
    } else if (c < 0xe0) {
      const a = d[p + 1];
      const b = d[p + 2];
      const e = d[p + 3];
      p += 4;
      plain = c & 3;
      dist = ((c & 0x10) << 12) + (a << 8) + b + 1;
      len = ((c & 0x0c) << 6) + e + 5;
    } else if (c < 0xfc) {
      p += 1;
      copy(((c & 0x1f) << 2) + 4);
      continue;
    } else {
      p += 1;
      copy(c & 3);
      break;
    }
    copy(plain);
    if (dist > o) throw new Error('RefPack: посилання за початок даних');
    for (let i = 0; i < len; i++, o++) out[o] = out[o - dist];
  }
  if (o !== size) throw new Error(`RefPack: розпаковано ${o} байтів замість ${size}`);
  return out;
}
