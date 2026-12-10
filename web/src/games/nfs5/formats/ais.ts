/**
 * Характер машини-суперника `Simulation/AICarData/*.ais` (304 Б = 0x130; реверс `Porsche.exe` `0x49ca30`,
 * re/notes/nfs5/drive.md): 0x00 — назва (32 Б), 0x20 — 24 float: дальність погляду вперед у зрізах за індексом
 * швидкості `round(|v|·0,2·f63)`; 0x80 — 40 float: цільова швидкість, м/с, за індексом кривизни (спадає); решта 0.
 */
export const AIS_SIZE = 0x130;

export interface AiSpec {
  name: string;
  /** Дальність погляду, зрізів (24). */
  look: number[];
  /** Цільова швидкість, м/с, за індексом кривизни (40). */
  speed: number[];
}

export function parseAis(raw: Uint8Array): AiSpec {
  if (raw.length !== AIS_SIZE) throw new Error(`AIS: довжина ${raw.length}, очікувано ${AIS_SIZE}`);
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const end = raw.indexOf(0);
  const name = String.fromCharCode(...raw.subarray(0, Math.min(end < 0 ? 32 : end, 32)));
  const f = (o: number, n: number) => Array.from({ length: n }, (_, i) => v.getFloat32(o + i * 4, true));
  return { name, look: f(0x20, 24), speed: f(0x80, 40) };
}
