/**
 * Точки міліції траси `Track/Cops/<траса>.cop` (етап 5; власний розбір, поля — ГІПОТЕЗИ):
 * u32 кількість N, далі N записів по 5 × i32: [a, позиція, b, напрямок, c]. Позиції здебільшого зростають (100, 300, 500…; на autobahn — не всюди); на
 * autobahn доходять до 4100 при 3165 зрізах — тож це не номер зрізу (одиниці не з'ясовано);
 * «напрямок» 1, 0 чи −1 (−1 — alps, skidpad; 0 — autobahn) — імовірно, з якого боку чи куди стоїть машина. a, b, c — 0/1 (не розібрано:
 * увімкнено / бік дороги / режим?). Використання в грі (засідка, погоня) не розібрано.
 */
export interface CopSpot {
  a: number;
  slice: number;
  b: number;
  dir: number;
  c: number;
}

export function parseCop(d: Uint8Array): CopSpot[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const n = v.getUint32(0, true);
  if (4 + n * 20 !== d.length) throw new Error(`COP: ${n} записів, файл ${d.length} Б`);
  const out: CopSpot[] = [];
  for (let i = 0; i < n; i++) {
    const o = 4 + i * 20;
    const g = (k: number) => v.getInt32(o + k * 4, true);
    out.push({ a: g(0), slice: g(1), b: g(2), dir: g(3), c: g(4) });
  }
  return out;
}
