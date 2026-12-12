/**
 * Дані траси для їзди (сесія «Їзда»): зрізи дороги (`Si` у CRP траси), сцени `*.scn` (старт, фініш, камери, звуки) і
 * межі `*.edg`. Координати — як у файлах гри (y угору, z не дзеркалено); дзеркалить z той, хто будує сцену.
 *
 * **Зрізи** (додатковий запис CRP `Si`, 80 Б кожен, кількість — у записі): u32 (0); позиція vec3; угору vec3;
 * уперед vec3 (уздовж дороги, до наступного зрізу); убік vec3 (ліворуч у грі — після дзеркалення z праворуч);
 * u32 прапорці (0x18000 — звичайний, 0x38000 — дві смуги?, 0x1c000/0x1e000 — гіпотеза: розвилки); u32, u32
 * (кількість смуг? 1–3); 4 × f32 — ширини (ліворуч, праворуч, узбіччя ліворуч, праворуч; гіпотеза). Крок ≈ 6 м.
 * Другий запис `Si` (4 Б × кількість) — довжини **сегментів** у зрізах (Alps: 1795, 272, 22, 16; Autobahn — 46
 * сегментів): траса — мережа доріг, сегменти зрізів ідуть підряд, стикуються кінцями (відстань між кінцем одного й
 * початком іншого — до кількох метрів). Маршрут заїзду — race/route.ts.
 *
 * **Сцена** (`*.scn`, текст): елементи `TRIGGER_ELEMENT 5`, `GEOM_ELEMENT 5`, `CAMERA_ELEMENT 4`, `AUDIO_ELEMENT 4`:
 * позиція, матриця 3×3 рядками (рядок 0 — уперед, 1 — угору, 2 — убік; у тригерів старту — лінія старту поперек),
 * далі числа елемента й назва. Тригер `*_fstart.scn`: перший — старт (лінія — 2 точки на 5-му рядку), другий — фініш.
 * У `*_bstart.scn` тригери ті самі (старт — на фініші прямого заїзду), і рядок 0 матриці дивиться **за прямим**
 * напрямком — рух у зворотному заїзді проти нього.
 *
 * **Межі** (`*.edg`): u32 (контрольна сума?), далі записи по 28 Б: u32 (старший байт 0, решта — гіпотеза: хеш чи
 * номер) і два кінці відрізка vec3. Відрізки — межа, за яку машина не виїжджає (≈ 11 м від осі дороги на Alps);
 * багато відрізків повторено (кожен зріз — свої межі).
 */
import type { Crp } from './crp';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TrackSlice {
  pos: Vec3;
  up: Vec3;
  forward: Vec3;
  side: Vec3;
  flags: number;
  a: number;
  b: number;
  /** Ширини, м (гіпотеза: ліва й права смуги, ліве й праве узбіччя). */
  widths: [number, number, number, number];
}

export interface TrackSlices {
  slices: TrackSlice[];
  /** Довжини сегментів у зрізах, по порядку (сума = slices.length). */
  branches: number[];
}

const SLICE = 80;

/** Зрізи дороги з CRP траси (порожньо, якщо запису немає). */
export function parseSlices(crp: Crp): TrackSlices {
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const si = crp.misc.filter((m) => m.tag === 'Si');
  const main = si.find((m) => m.count > 0 && m.length === m.count * SLICE);
  if (!main) return { slices: [], branches: [] };
  const vec = (o: number): Vec3 => ({ x: v.getFloat32(o, true), y: v.getFloat32(o + 4, true), z: v.getFloat32(o + 8, true) });
  const slices: TrackSlice[] = [];
  for (let i = 0; i < main.count; i++) {
    const o = main.offset + i * SLICE;
    slices.push({
      pos: vec(o + 4),
      up: vec(o + 16),
      forward: vec(o + 28),
      side: vec(o + 40),
      flags: v.getUint32(o + 52, true),
      a: v.getUint32(o + 56, true),
      b: v.getUint32(o + 60, true),
      widths: [v.getFloat32(o + 64, true), v.getFloat32(o + 68, true), v.getFloat32(o + 72, true), v.getFloat32(o + 76, true)],
    });
  }
  const counts = si.find((m) => m !== main && m.count > 0 && m.length === m.count * 4);
  let branches = [main.count];
  if (counts) {
    const b = Array.from({ length: counts.count }, (_, k) => v.getUint32(counts.offset + k * 4, true));
    if (b.reduce((s, n) => s + n, 0) === main.count) branches = b;
  }
  return { slices, branches };
}

export interface ScnElement {
  kind: string;
  pos: Vec3;
  /** Рядки матриці 3×3 (у тригерів: 0 — уперед, 1 — угору, 2 — убік). */
  rows: [Vec3, Vec3, Vec3];
  /** Числові рядки після матриці (як є). */
  lines: number[][];
  /** Назва (текстовий рядок, якщо є). */
  label: string;
}

/** Сцена `*.scn`: елементи підряд, кожен — заголовок `<KIND>_ELEMENT n`, позиція, матриця, рядки чисел, назва. */
export function parseScn(text: string): ScnElement[] {
  const lines = text.split(/\r?\n/);
  const out: ScnElement[] = [];
  const nums = (s: string) => s.trim().split(/\s+/).filter(Boolean).map(Number);
  const isNum = (s: string) => /^\s*-?\d/.test(s) && nums(s).every((n) => Number.isFinite(n));
  let i = 0;
  while (i < lines.length) {
    const m = /^([A-Z]+)_ELEMENT\b/.exec(lines[i].trim());
    if (!m) {
      i++;
      continue;
    }
    const p = nums(lines[i + 1] ?? '');
    const r = nums(lines[i + 2] ?? '');
    i += 3;
    const rest: number[][] = [];
    let label = '';
    while (i < lines.length && !/_ELEMENT\b/.test(lines[i])) {
      const s = lines[i];
      if (s.trim() === '') {
        i++;
        if (rest.length) break;
        continue;
      }
      if (isNum(s)) rest.push(nums(s));
      else {
        label = s.trim();
        i++;
        break;
      }
      i++;
    }
    const vec = (k: number): Vec3 => ({ x: r[k] ?? 0, y: r[k + 1] ?? 0, z: r[k + 2] ?? 0 });
    out.push({ kind: m[1], pos: { x: p[0] ?? 0, y: p[1] ?? 0, z: p[2] ?? 0 }, rows: [vec(0), vec(3), vec(6)], lines: rest, label });
  }
  return out;
}

export interface TrackStart {
  /** Середина лінії старту. */
  pos: Vec3;
  forward: Vec3;
  /** Кінці лінії старту (поперек дороги). */
  line: [Vec3, Vec3];
  /**
   * Напрям руху зі старту, якщо тригер його задає: рядок `0 0 0 0  N x y z` з N ≠ 0 (castle/coastal/autobahn).
   * ГІПОТЕЗА за даними: вектор — уже напрям заїзду (у `_bstart` теж, без розвороту), і в `autobahn_fstart` він не
   * збігається з рядком 0 матриці (той дивиться поперек дороги). Без нього — null.
   */
  heading: Vec3 | null;
}

/** Тригери `*_fstart.scn`/`*_bstart.scn`: старт (перший) і фініш (другий, якщо є). */
export function parseStart(text: string): { start: TrackStart | null; finish: TrackStart | null } {
  const triggers = parseScn(text).filter((e) => e.kind === 'TRIGGER');
  const toStart = (e: ScnElement | undefined): TrackStart | null => {
    if (!e) return null;
    const ln = e.lines.find((l) => l.length === 6);
    const line: [Vec3, Vec3] = ln
      ? [{ x: ln[0], y: ln[1], z: ln[2] }, { x: ln[3], y: ln[4], z: ln[5] }]
      : [e.pos, e.pos];
    const hd = e.lines.find((l) => l.length === 8 && l[4] !== 0 && Math.hypot(l[5], l[7]) > 0.5);
    return { pos: e.pos, forward: e.rows[0], line, heading: hd ? { x: hd[5], y: hd[6], z: hd[7] } : null };
  };
  return { start: toStart(triggers[0]), finish: toStart(triggers[1]) };
}

export interface TrackEdge {
  a: Vec3;
  b: Vec3;
  tag: number;
}

const EDGE = 28;

/** Межі траси `*.edg` (повтори відрізків прибрано). */
export function parseEdges(raw: Uint8Array): TrackEdge[] {
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if ((raw.length - 4) % EDGE !== 0) throw new Error(`EDG: довжина ${raw.length} не кратна записам`);
  const n = (raw.length - 4) / EDGE;
  const out: TrackEdge[] = [];
  const seen = new Set<string>();
  const vec = (o: number): Vec3 => ({ x: v.getFloat32(o, true), y: v.getFloat32(o + 4, true), z: v.getFloat32(o + 8, true) });
  for (let i = 0; i < n; i++) {
    const o = 4 + i * EDGE;
    const a = vec(o + 4);
    const b = vec(o + 16);
    const k1 = `${a.x.toFixed(2)},${a.z.toFixed(2)}`;
    const k2 = `${b.x.toFixed(2)},${b.z.toFixed(2)}`;
    const key = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ a, b, tag: v.getUint32(o, true) });
  }
  return out;
}
