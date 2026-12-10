/**
 * Макети екранів меню NFS5 (`FEData/Layouts/*.lay`) — текст INI: `[section.N]` по елементу. Docs/nfs5/formats.md.
 *
 * Секція 0 — сам екран (`REAL.BLACK_640x480`): `screen=` — підкладка (`ID_MOVIEOVAL` → `ScreenMovieOval.lay`,
 * `ID_SCREEN` → `screenempty.lay`…), `room=` — 3D-кімната позаду (`ID_GARAGE`, `ID_TRACK`). Далі — елементи: `id=` клас
 * (`NFS5.PICTURE`, `NFS5.GOTOBUTTON`, `REAL.LABEL`, `NFS5.ComboBoxSlider`…), `pos=x,y` — лівий верхній кут у
 * координатах 640×480, `size`, `stringID` (рядок `festrings.loc`), `shapePathName`/`shapeIndex` (картинка FSH, номер
 * з 0), `flip` (біт 1 — дзеркально по x, 2 — по y), `fontPathName`, `destination` (екран переходу), `callback`,
 * `accessor` (яке значення гри показує/змінює елемент). Порядок секцій — порядок малювання.
 */

export interface LayItem {
  /** Номер секції. */
  index: number;
  /** Клас елемента (`NFS5.GOTOBUTTON`…). */
  id: string;
  name: string;
  /** Усі ключі секції як є. */
  props: Map<string, string>;
}

export interface Layout {
  screen: LayItem;
  items: LayItem[];
}

/** Розібрати `.lay`. Ключі — як у файлі (регістр зберігається), значення без пробілів по краях. */
export function parseLay(data: Uint8Array | string): Layout {
  const text = typeof data === 'string' ? data : new TextDecoder('latin1').decode(data);
  const sections: LayItem[] = [];
  let cur: LayItem | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';')) continue;
    const m = /^\[section\.(\d+)\]$/i.exec(line);
    if (m) {
      cur = { index: Number(m[1]), id: '', name: '', props: new Map() };
      sections.push(cur);
      continue;
    }
    if (line.startsWith('[')) {
      cur = null;
      continue;
    }
    const eq = line.indexOf('=');
    if (!cur || eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    cur.props.set(key, value);
    if (key === 'id') cur.id = value;
    else if (key === 'name') cur.name = value;
  }
  const screen = sections.find((s) => s.index === 0);
  if (!screen) throw new Error('LAY: немає секції 0');
  return { screen, items: sections.filter((s) => s !== screen) };
}

/** Пара чисел `x,y` (порожнє чи відсутнє — null). */
export function layPair(item: LayItem, key: string): [number, number] | null {
  const v = item.props.get(key);
  if (!v) return null;
  const [a, b] = v.split(',').map((s) => Number(s.trim()));
  if (!Number.isFinite(a)) return null;
  return [a, Number.isFinite(b) ? b : 0];
}

/** Число (порожнє — fallback); підтримує `0x…`. */
export function layNum(item: LayItem, key: string, fallback = 0): number {
  const v = item.props.get(key);
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Колір ARGB `0xAARRGGBB` → CSS `rgba()`. */
export function layColor(item: LayItem, key: string, fallback = 'rgba(0,0,0,0)'): string {
  const v = item.props.get(key);
  if (!v) return fallback;
  return argbCss(Number(v) >>> 0);
}

export function argbCss(c: number): string {
  return `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${(((c >>> 24) & 255) / 255).toFixed(3)})`;
}
