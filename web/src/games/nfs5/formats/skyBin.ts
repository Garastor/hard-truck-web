/**
 * Налаштування неба й атмосфери траси `Track/Sky/<траса>.bin` (у `Porsche.exe` — `CSkyCnfig`, версія 9, 29148 Б;
 * без файлу — `default.bin`, версія 7). Реверс — re/notes/nfs5/look.md §1. Числа little-endian; кути — в обертах.
 *
 * Атмосфера змінюється вздовж траси: «доріжки» ключів за номером слайса (точки траси — записи `Si` CRP), між
 * ключами — лінійна інтерполяція (з переходом через кінець кола).
 */

export interface SkyHorizon {
  /** Поворот циліндра горизонту, оберти. */
  rotation: number;
  /** Зсув стовпця в `hzcl` (колір вершин сегмента). */
  colorOffset: number;
  /** Сітка тайлів у текстурі `horz` (стовпці × рядки). */
  cols: number;
  rows: number;
  /** Низ і висота циліндра (радіус 400). */
  bottom: number;
  height: number;
  /** На кожен з 16 сегментів: номер тайла й дзеркальність по U. */
  tiles: { tile: number; flip: boolean }[];
}

export interface SkyDome {
  /** Поворот купола навколо Y, оберти. */
  rotation: number;
  /** Сторона квадрата сітки 16×16 вершин. */
  size: number;
  /** y = height − curvature·(a² + b²), усе × scale. */
  curvature: number;
  height: number;
  scale: number;
  /** Сонце в площині купола (a, b); обидва ≈ 0 — сонця немає. */
  sun: [number, number] | null;
}

/** Колір тла кадру для рівня якості (low, medium, high, amazing). */
export interface SkyBackground {
  /** Брати колір туману неба з доріжки атмосфери. */
  useSkyFog: boolean;
  /** RGB 0–255 для регіонів погоди A і B (змішуються вагою доріжки A/B). */
  a: [number, number, number];
  b: [number, number, number];
}

/** Ключ доріжки атмосфери. Кольори — RGB 0–255. */
export interface SkyAtmosphereKey {
  slice: number;
  /** Густини туману EXP (f = exp(−ρ·d)) неба й світу; у файлі — кубічні корені. */
  skyFogCbrt: number;
  worldFogCbrt: number;
  skyFog: [number, number, number];
  worldFog: [number, number, number];
  /** Опади (гіпотеза: 1 — дощ, 2 — сніг/мряка) і гроза (імовірність блискавки). */
  precip1: number;
  storm: number;
  precip2: number;
}

export interface SkyBin {
  version: number;
  horizon: SkyHorizon;
  dome: SkyDome;
  /** За рівнем 0–3; null — рівень не задано. */
  backgrounds: (SkyBackground | null)[];
  /** Ключі ваги регіону погоди B (0 — лише A, 1 — лише B). */
  weather: { slice: number; w: number }[];
  atmosphere: SkyAtmosphereKey[];
}

const MAX_KEYS = 400;

export function parseSkyBin(data: Uint8Array): SkyBin {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const f = (o: number) => v.getFloat32(o, true);
  const i = (o: number) => v.getInt32(o, true);
  const version = i(0);
  if (version !== 9) throw new Error(`Sky .bin: версія ${version} (підтримано 9; default.bin v7 — не потрібен)`);
  const horizon: SkyHorizon = {
    rotation: f(0x04),
    colorOffset: i(0x08),
    cols: i(0x0c),
    rows: i(0x10),
    bottom: f(0x14),
    height: f(0x18),
    tiles: Array.from({ length: 16 }, (_, k) => ({ tile: data[0x1c + 2 * k], flip: data[0x1d + 2 * k] !== 0 })),
  };
  const sx = f(0xcdc);
  const sz = f(0xce0);
  const dome: SkyDome = {
    rotation: f(0x3c),
    size: f(0x40),
    curvature: f(0x44),
    height: f(0x48),
    scale: f(0xce4),
    sun: Math.abs(sx) <= 0.02 && Math.abs(sz) <= 0.02 ? null : [sx, sz],
  };
  const backgrounds = [0, 1, 2, 3].map((lv): SkyBackground | null => {
    const o = 0xce8 + lv * 0x3c;
    if (!i(o)) return null;
    return {
      useSkyFog: i(o + 4) !== 0,
      a: [f(o + 8), f(o + 12), f(o + 16)],
      b: [f(o + 20), f(o + 24), f(o + 28)],
    };
  });
  const weather: { slice: number; w: number }[] = [];
  for (let k = 0; k < MAX_KEYS; k++) {
    const slice = i(0xddc + 8 * k);
    if (slice < 0) break;
    weather.push({ slice, w: f(0xde0 + 8 * k) });
  }
  // Колір туману — u32 D3DCOLOR (у пам'яті байти B, G, R, A).
  const color = (o: number): [number, number, number] => [data[o + 2], data[o + 1], data[o]];
  const atmosphere: SkyAtmosphereKey[] = [];
  for (let k = 0; k < MAX_KEYS; k++) {
    const o = 0x1a5c + 0x30 * k;
    const slice = i(o);
    if (slice < 0) break;
    atmosphere.push({
      slice,
      skyFogCbrt: f(o + 0x04),
      worldFogCbrt: f(o + 0x08),
      skyFog: color(o + 0x10),
      worldFog: color(o + 0x14),
      precip1: f(o + 0x18),
      storm: f(o + 0x1c),
      precip2: f(o + 0x20),
    });
  }
  return { version, horizon, dome, backgrounds, weather, atmosphere };
}

/** Пара ключів навколо слайса s (з переходом через кінець кола з `slices` слайсів) і частка t від першого. */
export function keyPair<K extends { slice: number }>(keys: K[], s: number, slices: number): { a: K; b: K; t: number } | null {
  if (!keys.length) return null;
  let ia = keys.length - 1;
  for (let k = 0; k < keys.length; k++) if (keys[k].slice <= s) ia = k;
  const ib = (ia + 1) % keys.length;
  const a = keys[ia];
  const b = keys[ib];
  let span = b.slice - a.slice;
  let d = s - a.slice;
  if (span <= 0) span += slices;
  if (d < 0) d += slices;
  return { a, b, t: span > 0 ? Math.min(1, Math.max(0, d / span)) : 0 };
}

/** Вага регіону B у слайсі (менше двох ключів — як у грі: {0: 0, 4: 1}). */
export function weatherAt(bin: SkyBin, s: number, slices: number): number {
  const keys = bin.weather.length >= 2 ? bin.weather : [{ slice: 0, w: 0 }, { slice: 4, w: 1 }];
  const p = keyPair(keys, s, slices)!;
  return p.a.w + (p.b.w - p.a.w) * p.t;
}

export interface Atmosphere {
  skyFog: number;
  worldFog: number;
  skyFogColor: [number, number, number];
  worldFogColor: [number, number, number];
  precip1: number;
  storm: number;
  precip2: number;
}

/**
 * Атмосфера в слайсі: густина = (lerp ∛)³; колір — lerp каналів, але якщо густина наступного ключа ≤ 3e-6 — колір
 * поточного (не змішувати з «порожнім» чорним).
 */
export function atmosphereAt(bin: SkyBin, s: number, slices: number): Atmosphere {
  const p = keyPair(bin.atmosphere, s, slices);
  if (!p) return { skyFog: 0, worldFog: 0, skyFogColor: [0, 0, 0], worldFogColor: [0, 0, 0], precip1: 0, storm: 0, precip2: 0 };
  const { a, b, t } = p;
  const lerp = (x: number, y: number) => x + (y - x) * t;
  const dens = (x: number, y: number) => lerp(x, y) ** 3;
  const col = (x: [number, number, number], y: [number, number, number], next: number): [number, number, number] =>
    next ** 3 <= 3e-6 ? x : [lerp(x[0], y[0]), lerp(x[1], y[1]), lerp(x[2], y[2])];
  return {
    skyFog: dens(a.skyFogCbrt, b.skyFogCbrt),
    worldFog: dens(a.worldFogCbrt, b.worldFogCbrt),
    skyFogColor: col(a.skyFog, b.skyFog, b.skyFogCbrt),
    worldFogColor: col(a.worldFog, b.worldFog, b.worldFogCbrt),
    precip1: lerp(a.precip1, b.precip1),
    storm: lerp(a.storm, b.storm),
    precip2: lerp(a.precip2, b.precip2),
  };
}
