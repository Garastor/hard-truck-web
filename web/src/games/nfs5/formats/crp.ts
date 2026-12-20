/**
 * Моделі CRP — машини (`Car `) і траси (`Trak`), стиснені RefPack. Docs/nfs5/formats.md.
 *
 * Після розпакування: заголовок 16 байтів (ідентифікатор, u32 — 5 біт прапорця 0x1A і 27 біт кількості статей,
 * u32 кількість додаткових записів, u32 невідомо), таблиця статей (`Arti`: u32 довжина таблиці частин і зсув до неї —
 * обидва в рядках по 16 байтів, зсув від самого запису), таблиця додаткових записів (матеріали `mt`, вбудовані FSH
 * `sf`…; зсув у байтах від запису). Стаття — одна деталь (кузов, капот, ділянка траси) з частинами по 16 байтів:
 * u16 інфо, 2 символи тегу (`vt` вершини, `nm` нормалі, `uv`, `df` кольори кутів трикутників траси, `pr` трикутники,
 * `tr` матриця, `$n` відсікання), u8 невідомо + u24 довжина в байтах, u32 кількість, u32 зсув у байтах від запису.
 * Особливі частини — `Base` (тип деталі) і `Name` (ім'я).
 *
 * Інфо частин даних: молодші 4 біти — рівень (LOD), далі 8 біт — кадр анімації, старші 4 — пошкодження (8).
 * Інфо трикутників: старші 4 біти — LOD, молодші 12 — номер підсітки.
 */
import { unrefpack } from './refpack';

export interface CrpPart {
  tag: string;
  info: number;
  /** Довжина даних, байтів. */
  length: number;
  count: number;
  /** Абсолютний зсув даних у розпакованому файлі. */
  offset: number;
}

export interface CrpBase {
  /** Номер геометрії й тип (варіант) — стилі кузова в `.tpg` обирають тип для номера; 0 — типовий. */
  geometry: number;
  type: number;
}

export interface CrpArticle {
  name: string;
  base: CrpBase | null;
  parts: CrpPart[];
}

export interface CrpMisc {
  index: number;
  tag: string;
  length: number;
  count: number;
  offset: number;
}

export interface CrpMaterial {
  /** Опис («Normal», «Opaque», «CarExtEnv»…). */
  name: string;
  /** Машини: номер сторінки текстур з 0 (`.tpg`); траси: ці ж байти — ім'я текстури у FSH траси. */
  page: number;
  texture: string;
  /**
   * Сила відблиску (параметри екземпляра матеріалу машини, `mt`+0x120, id 7; 0 / 0,5 / 1): шари 0x8100–0x8102 беруть
   * рівень 0 (< 0,05), 1 (< 0,95) чи 2 — текстуру `FEDU`/`FE  `/`FESH` у меню, `SPC1–3` на трасі. Лише в машин.
   */
  specular?: number;
  /**
   * Змішування блоку стану EAGL (`mt`+0x10C → THRASH 0x38, re/notes/nfs5/look.md §6щ): 0 — SRCALPHA/INVSRCALPHA,
   * 1 — SRCALPHA/ONE (адитивне: плями й смуги світла гаража), 2 — ZERO/INVSRCALPHA, 3 — DESTCOLOR/ZERO.
   */
  blendMode?: number;
  /**
   * Відсікання блоку стану EAGL (`mt`+0x110, re/notes/nfs5/look.md §6щ): 1 — відсікати зворотні грані,
   * 0 — малювати обидва боки (скло, рамки й обідки кабріолетів, частина кузова й салону). Траси — з таблиці шарів
   * (`trackState`): у всіх матеріалів `*MatState` і `FakeSort` 0 (маркізи Монако `awn*`, огорожі, кущі).
   */
  cull?: number;
  /** Множники фону й сонця вершинного освітлення `R3DLightLayer` (`mt`+0x12C/+0x130; трубки ламп гаража — 20). */
  lightMul?: [number, number];
}

export interface Crp {
  kind: string;
  data: Uint8Array;
  articles: CrpArticle[];
  misc: CrpMisc[];
  materials: CrpMaterial[];
  /** Вбудовані FSH за номером файлу з `.tpg` (з 0). */
  fsh: Map<number, Uint8Array>;
}

/** Найкоротший матеріал (траси — 0x4C і довші, машини — 0x138); нам потрібні опис і текстура (до 0x2C). */
const MATERIAL_MIN = 0x2c;

export function parseCrp(raw: Uint8Array): Crp {
  const d = unrefpack(raw);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const str = (o: number, n: number) => String.fromCharCode(...d.subarray(o, o + n));
  const rev = (o: number, n: number) => str(o, n).split('').reverse().join('');
  const kind = rev(0, 4).trim();
  if (kind !== 'Car' && kind !== 'Trak') throw new Error(`CRP: сигнатура ${kind}`);
  const head = v.getUint32(4, true);
  const nArticles = head >>> 5;
  const nMisc = v.getUint32(8, true);
  const misc: CrpMisc[] = [];
  for (let i = 0; i < nMisc; i++) {
    const o = 16 + (nArticles + i) * 16;
    misc.push({
      index: v.getUint16(o, true),
      tag: rev(o + 2, 2),
      length: v.getUint32(o + 4, true) >>> 8,
      count: v.getUint32(o + 8, true),
      offset: o + v.getUint32(o + 12, true),
    });
  }
  const articles: CrpArticle[] = [];
  for (let a = 0; a < nArticles; a++) {
    const o = 16 + a * 16;
    if (rev(o, 4) !== 'Arti') throw new Error(`CRP: стаття ${a} без Arti`);
    const n = v.getUint32(o + 8, true);
    const table = o + v.getUint32(o + 12, true) * 16;
    const parts: CrpPart[] = [];
    let name = '';
    let base: CrpBase | null = null;
    for (let j = 0; j < n; j++) {
      const p = table + j * 16;
      const four = rev(p, 4);
      const special = four === 'Base' || four === 'Name';
      const part: CrpPart = {
        tag: special ? four : rev(p + 2, 2),
        info: special ? 0 : v.getUint16(p, true),
        length: v.getUint32(p + 4, true) >>> 8,
        count: v.getUint32(p + 8, true),
        offset: p + v.getUint32(p + 12, true),
      };
      if (part.offset + part.length > d.length) throw new Error(`CRP: частина ${part.tag} статті ${a} за межами файлу`);
      if (part.tag === 'Name') {
        const end = d.indexOf(0, part.offset);
        name = str(part.offset, Math.min(end < 0 ? part.length : end - part.offset, part.length));
      } else if (part.tag === 'Base') base = { geometry: d[part.offset + 0x44], type: d[part.offset + 0x45] };
      parts.push(part);
    }
    articles.push({ name, base, parts });
  }
  const materials = misc
    .filter((m) => m.tag === 'mt')
    .sort((a, b) => a.index - b.index)
    .map((m) => {
      if (m.length < MATERIAL_MIN) throw new Error('CRP: короткий матеріал');
      const nameEnd = d.indexOf(0, m.offset + 0x10);
      return {
        name: str(m.offset + 0x10, Math.min(16, nameEnd - m.offset - 0x10)),
        page: v.getInt32(m.offset + 0x28, true),
        texture: str(m.offset + 0x28, 4),
        ...(m.length >= 0x138
          ? {
              specular: v.getFloat32(m.offset + 0x120, true),
              blendMode: v.getInt32(m.offset + 0x10c, true),
              cull: v.getInt32(m.offset + 0x110, true),
              lightMul: [v.getFloat32(m.offset + 0x12c, true), v.getFloat32(m.offset + 0x130, true)] as [number, number],
            }
          : kind === 'Trak'
            ? trackState(v, m.offset, m.length)
            : {}),
      };
    });
  const fsh = new Map<number, Uint8Array>();
  for (const m of misc) if (m.tag === 'sf') fsh.set(m.index, d.subarray(m.offset, m.offset + m.length));
  return { kind, data: d, articles, misc, materials, fsh };
}

/**
 * Блок стану матеріалу траси (`*MatState`, `FakeSort`): після 0x4C — таблиця записів по 16 Б {шар, зсув, розмір, 0},
 * дані — одразу за таблицею (довжину таблиці видно з того, що останні дані закінчуються з кінцем `mt`). Блок стану —
 * запис розміром 0x18, розкладка як у машин (re/notes/nfs5/look.md §6щ): +4 змішування увімк., +8 режим, +0xC
 * відсікання. На всіх 15 трасах відсікання = 0 (обидва боки), режим 0. Матеріали без таблиці (`Opaque`, `Normal`,
 * `FullAmbient`, `UVAnimate`) — без блоку, `cull` не задано.
 */
function trackState(v: DataView, offset: number, length: number): { cull?: number } {
  for (let n = 1; 0x4c + 16 * n <= length; n++) {
    const base = 0x4c + 16 * n;
    let end = 0;
    let state = -1;
    let ok = true;
    for (let e = 0; e < n && ok; e++) {
      const o = offset + 0x4c + 16 * e;
      const at = v.getInt32(o + 4, true);
      const size = v.getInt32(o + 8, true);
      ok = v.getInt32(o + 12, true) === 0 && at >= 0 && size > 0;
      end = Math.max(end, at + size);
      if (size === 0x18) state = base + at;
    }
    if (ok && base + end === length) return state < 0 ? {} : { cull: v.getInt32(offset + state + 0xc, true) };
  }
  return {};
}

/** Сітка однієї підсітки (`pr`): трикутники без спільних вершин (кути йдуть підряд, по 3 на трикутник). */
export interface CrpMesh {
  material: number;
  /** x, y, z на кут — у системі гри (ліва, y угору). */
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array;
  /** Колір кута RGBA (траси — освітлення запечене в кольори). */
  colors: Uint8Array | null;
  /** Машини: повна різниця вм'ятини кута (`vt` з інфо | 0x8000, w = 0), система гри; null — деталь не мнеться. */
  damaged?: Float32Array | null;
  /** Машини: зона пошкоджень кута 0…9 (тег `dz`); null — немає. */
  zones?: Uint8Array | null;
}

/**
 * Зони вершин статті (тег `dz` рівня level): u32 кількість груп, групи по 3 × u32 (зона, кількість, початок у списку),
 * далі u32 номери вершин частини `vt`. Повертає зону на вершину (255 — без зони) чи null.
 */
export function vertexZones(crp: Crp, article: CrpArticle, level: number, vertices: number): Uint8Array | null {
  const dz = article.parts.find((p) => p.tag === 'dz' && p.info === level);
  if (!dz) return null;
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  const o = dz.offset;
  const groups = v.getUint32(o, true);
  const list = o + 4 + groups * 12;
  const out = new Uint8Array(vertices).fill(255);
  for (let g = 0; g < groups; g++) {
    const zone = v.getUint32(o + 4 + g * 12, true);
    const n = v.getUint32(o + 8 + g * 12, true);
    const start = v.getUint32(o + 12 + g * 12, true);
    for (let i = 0; i < n; i++) {
      const at = list + (start + i) * 4;
      if (at + 4 > o + dz.length) break;
      const vi = v.getUint32(at, true);
      if (vi < vertices) out[vi] = zone;
    }
  }
  return out;
}

const ROW_VERTEX = 0;
const ROW_NORMAL = 1;
const ROW_UV = 2;
const ROW_COLOR = 3;

/**
 * Кути трикутників для примітива (перший байт заголовка `pr`): 3 — список трикутників, 4 — список чотирикутників
 * (знаки, ящики: кути 0-1-2-3 по периметру), 1 — смуга трикутників (гіпотеза: рідкісні деталі на кшталт pickup).
 * null — невідомий примітив.
 */
export function triangulate(prim: number, n: number): number[] | null {
  const out: number[] = [];
  if (prim === 3) for (let k = 0; k + 2 < n; k += 3) out.push(k, k + 1, k + 2);
  else if (prim === 4) for (let k = 0; k + 3 < n; k += 4) out.push(k, k + 1, k + 2, k, k + 2, k + 3);
  else if (prim === 1) for (let k = 0; k + 2 < n; k++) out.push(...(k & 1 ? [k + 1, k, k + 2] : [k, k + 1, k + 2]));
  else return null;
  return out;
}

/** LOD трикутників — старші 4 біти інфо. */
export const meshLod = (p: CrpPart) => p.info >>> 12;

/** Сітки статті для рівня деталізації lod (машини: 1 — найдокладніша, «гаражна»; траси: 0). */
/**
 * Сітки статті рівня lod. `frame` — кадр морфінгу (водій, re/notes/nfs5/look.md §6с): вершини — частина `vt` з інфо
 * рівень | кадр << 4 (решта частин — з кадру 0); примітиви без такого кадру пропускаються.
 */
export function articleMeshes(crp: Crp, article: CrpArticle, lod: number, frame = 0): CrpMesh[] {
  const d = crp.data;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: CrpMesh[] = [];
  /** Частина даних тегу tag з інфо, рівним level (без анімації й пошкоджень). */
  const dataPart = (tag: string, level: number) => article.parts.find((p) => p.tag === tag && p.info === level) ?? null;
  for (const pr of article.parts) {
    if (pr.tag !== 'pr' || meshLod(pr) !== lod) continue;
    const o = pr.offset;
    const prim = d[o];
    const material = v.getUint16(o + 4, true);
    const nInfo = v.getInt32(o + 0x28, true);
    const nIndex = v.getInt32(o + 0x2c, true);
    const n = pr.count;
    const rows = new Map<number, { offset: number; level: number }>();
    for (let i = 0; i < nInfo; i++) {
      const r = o + 0x30 + i * 16;
      const kind = v.getUint16(r + 10, true);
      if (kind <= ROW_COLOR) rows.set(kind, { offset: v.getInt32(r + 4, true), level: v.getUint16(r + 12, true) });
    }
    // Індекси кутів (u8); без таблиць індексів кути йдуть підряд.
    const idxArea = o + 0x30 + nInfo * 16 + nIndex * 8;
    let vIdx: ArrayLike<number> | null = null;
    let uIdx: ArrayLike<number> | null = null;
    for (let i = 0; i < nIndex; i++) {
      const r = o + 0x30 + nInfo * 16 + i * 8;
      const tag = String.fromCharCode(d[r + 3], d[r + 2]);
      const at = idxArea + v.getInt32(r + 4, true);
      if (tag === 'Iv') vIdx = d.subarray(at, at + n);
      else if (tag === 'Iu') uIdx = d.subarray(at, at + n);
    }
    if (nIndex === 0) vIdx = uIdx = Array.from({ length: n }, (_, i) => i);
    const vr = rows.get(ROW_VERTEX);
    const vt = vr && dataPart('vt', vr.level | (frame << 4));
    if (!vr || !vt || !vIdx) continue;
    const corners = triangulate(prim, n);
    if (!corners) throw new Error(`CRP: невідомий тип примітива ${prim} (${article.name})`);
    const m = corners.length;
    const vBase = vt.offset + vr.offset;
    const vMax = (vt.offset + vt.length - vBase) / 16;
    for (let i = 0; i < n; i++) if (vIdx[i] >= vMax) throw new Error(`CRP: індекс вершини ${vIdx[i]} ≥ ${vMax} (${article.name})`);
    const positions = new Float32Array(m * 3);
    const vec3 = (out: Float32Array, base: number, idx: ArrayLike<number>) => {
      for (let k = 0; k < m; k++) {
        const p = base + idx[corners[k]] * 16;
        out[k * 3] = v.getFloat32(p, true);
        out[k * 3 + 1] = v.getFloat32(p + 4, true);
        out[k * 3 + 2] = v.getFloat32(p + 8, true);
      }
    };
    vec3(positions, vBase, vIdx);
    // Пошкодження: різниці вершин (той самий рядок у `vt` з інфо | 0x8000) і зони вершин (`dz`).
    let damaged: Float32Array | null = null;
    let zones: Uint8Array | null = null;
    const vtd = article.parts.find((p) => p.tag === 'vt' && p.info === (vr.level | 0x8000) && p.length === vt.length);
    const vz = vtd ? vertexZones(crp, article, vr.level, vt.length / 16) : null;
    if (vtd && vz) {
      vec3((damaged = new Float32Array(m * 3)), vtd.offset + vr.offset, vIdx);
      zones = new Uint8Array(m);
      const first = vr.offset / 16;
      for (let k = 0; k < m; k++) zones[k] = vz[first + vIdx[corners[k]]];
    }
    let normals: Float32Array | null = null;
    const nr = rows.get(ROW_NORMAL);
    const nm = nr && dataPart('nm', nr.level);
    if (nr && nm) vec3((normals = new Float32Array(m * 3)), nm.offset + nr.offset, vIdx);
    const uvs = new Float32Array(m * 2);
    const ur = rows.get(ROW_UV);
    const uv = ur && dataPart('uv', ur.level);
    if (ur && uv && uIdx) {
      const b = uv.offset + ur.offset;
      for (let k = 0; k < m; k++) {
        const p = b + uIdx[corners[k]] * 8;
        uvs[k * 2] = v.getFloat32(p, true);
        uvs[k * 2 + 1] = v.getFloat32(p + 4, true);
      }
    }
    let colors: Uint8Array | null = null;
    const cr = rows.get(ROW_COLOR);
    const df = cr && dataPart('df', cr.level);
    if (cr && df) {
      colors = new Uint8Array(m * 4);
      const b = df.offset + cr.offset;
      for (let k = 0; k < m; k++) {
        // Колір — на кут (без індексів), BGRA у файлі.
        const p = b + corners[k] * 4;
        colors[k * 4] = d[p + 2];
        colors[k * 4 + 1] = d[p + 1];
        colors[k * 4 + 2] = d[p];
        colors[k * 4 + 3] = d[p + 3];
      }
    }
    out.push({ material, positions, normals, uvs, colors, damaged, zones });
  }
  return out;
}

/** Матриця перетворення статті (`tr`, 4×4 по рядках) рівня level чи null. */
export function articleTransform(crp: Crp, article: CrpArticle, level: number): Float32Array | null {
  const tr = article.parts.find((p) => p.tag === 'tr' && p.info === level);
  if (!tr) return null;
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  return Float32Array.from({ length: 16 }, (_, i) => v.getFloat32(tr.offset + i * 4, true));
}
