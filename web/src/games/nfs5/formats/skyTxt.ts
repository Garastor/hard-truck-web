/**
 * Опис неба траси `Track/Sky/<Траса>.txt` (без файлу — `default.txt`). Текст: блоки `BEGIN … END`, по блоку на рівень
 * «Computer capability» (HIGH, MEDIUM, LOW). Усередині — коментарі `#` із назвою поля й рядки значень під ним:
 * рівень, тип (`MULTINORMAL` — до трьох шарів на регіон; `basic` — один шар; `ADDITIVE`), «чи закриває сонце», далі
 * два «регіони погоди» A і B (текстури карти неба, масштаби X/Y, рух, вітер, викривлення) і, для MULTINORMAL, три
 * текстури хмар на блок. У `basic` у регіоні ще «sky map alpha» і одна «cloud texture», масштаби X і Y — двома
 * рядками під одним заголовком. Docs/nfs5/formats.md.
 */

export interface SkyRegion {
  /** Текстури карти неба (імена в `<Траса>.fsh`; `none` — немає): MULTINORMAL — до трьох шарів, basic — одна. */
  maps: string[];
  /** basic: «sky map alpha» (`none`, `noise`…). */
  alpha: string | null;
  /** basic: текстура хмар регіону (`flat` — без хмар). */
  cloud: string | null;
  /** Масштаби повторення текстури по X і Y — на кожен шар. */
  scaleX: number[];
  scaleY: number[];
  /** «move ratio»: 0 — не рухається, 50 — швидко, 400 — повільно. */
  moveRatio: number;
  /** Вітер на кожен шар: сила 0–10, напрям у градусах (0 — північ, 90 — схід). */
  windSpeed: number[];
  windDir: number[];
  /** Викривлення UV: швидкість і частка. */
  warpSpeed: number;
  warpAmount: number;
}

export interface SkyLevel {
  /** HIGH / MEDIUM / LOW (великими). */
  capability: string;
  /** MULTINORMAL / BASIC / ADDITIVE (великими). */
  type: string;
  blocksSun: boolean;
  regions: SkyRegion[];
  /** MULTINORMAL: текстури хмар блоку (`flat`/`none` — без хмар). */
  clouds: string[];
}

const num = (s: string) => {
  const v = Number(s);
  return Number.isFinite(v) ? v : 0;
};

export function parseSkyTxt(text: string): SkyLevel[] {
  const levels: SkyLevel[] = [];
  let level: SkyLevel | null = null;
  let region: SkyRegion | null = null;
  let heading = '';
  let values: string[] = [];
  const flush = () => {
    if (!level || !heading || !values.length) return;
    const h = heading.toLowerCase();
    const r = region;
    if (h.includes('computer capability')) level.capability = values[0].toUpperCase();
    else if (h.includes('sky level type')) level.type = values[0].toUpperCase();
    else if (h.includes('block the sun')) level.blocksSun = values[0].toUpperCase() === 'YES';
    else if (/^sky map a?rgb/.test(h)) {
      region = { maps: values, alpha: null, cloud: null, scaleX: [], scaleY: [], moveRatio: 0, windSpeed: [], windDir: [], warpSpeed: 0, warpAmount: 0 };
      level.regions.push(region);
    } else if (h.includes('cloud textures')) level.clouds = values;
    else if (r) {
      if (h.includes('sky map alpha')) r.alpha = values[0];
      else if (h.includes('cloud texture')) r.cloud = values[0];
      else if (h.includes('x and y scale')) {
        r.scaleX = [num(values[0])];
        r.scaleY = [num(values[1] ?? values[0])];
      } else if (h.includes('x scale')) r.scaleX = values.map(num);
      else if (h.includes('y scale')) r.scaleY = values.map(num);
      else if (h.includes('move ratio')) r.moveRatio = num(values[0]);
      else if (h.includes('wind speed')) r.windSpeed = values.map(num);
      else if (h.includes('wind direction')) r.windDir = values.map(num);
      else if (h.includes('warp speed')) r.warpSpeed = num(values[0]);
      else if (h.includes('warp amount')) r.warpAmount = num(values[0]);
    }
    values = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const c = line.replace(/^#+/, '').trim();
      if (!c) continue;
      flush();
      heading = c;
      continue;
    }
    if (line === 'BEGIN') {
      level = { capability: '', type: '', blocksSun: false, regions: [], clouds: [] };
      region = null;
      heading = '';
      values = [];
      continue;
    }
    if (line === 'END') {
      flush();
      if (level) levels.push(level);
      level = null;
      heading = '';
      continue;
    }
    values.push(line);
  }
  return levels;
}

/** Блок для рівня якості: шуканий, інакше найвищий наявний. */
export function skyLevel(levels: SkyLevel[], capability = 'HIGH'): SkyLevel | null {
  const order = ['HIGH', 'MEDIUM', 'LOW'];
  const want = order.indexOf(capability);
  for (const c of [...order.slice(want), ...order.slice(0, want).reverse()]) {
    const l = levels.find((x) => x.capability === c);
    if (l) return l;
  }
  return levels[0] ?? null;
}
