/**
 * Опис машини `<машина>.tpg`: сторінки текстур (розміри, дзеркальні копії), які файли FSH на яких сторінках, стилі
 * кузова (купе, кабріолет — які варіанти деталей показувати). Docs/nfs5/formats.md.
 */
import { iniNum, parseIni, type Ini } from './ini';

export interface TpgPage {
  width: number;
  height: number;
  /** Сторінка — дзеркальна копія іншої (номер з 0) чи null. */
  mirrorOf: number | null;
}

export interface TpgFile {
  /** Ім'я файлу (exterior.fsh…) — номер у списку з 0 = номер вбудованого FSH у CRP. */
  name: string;
  /** Сторінка з 0. */
  page: number;
  /** Спільний файл гри (Shadow.fsh, Head.fsh… у CarModel) — номер, не вбудований. */
  global: number | null;
}

export interface TpgStyle {
  name: string;
  /** Номер геометрії → тип (варіант) деталі. */
  types: Map<number, number>;
}

export interface Tpg {
  pages: TpgPage[];
  files: TpgFile[];
  styles: TpgStyle[];
  ini: Ini;
}

export function parseTpg(data: Uint8Array): Tpg {
  const ini = parseIni(data);
  const nPages = iniNum(ini, 'header', 'numtpages', 0);
  const nFiles = iniNum(ini, 'header', 'numfiles', 0);
  const pages: TpgPage[] = [];
  for (let i = 1; i <= nPages; i++) {
    const s = `tpage${i}.details`;
    const src = iniNum(ini, s, 'sourcetpage', 0);
    pages.push({ width: iniNum(ini, s, 'width', 256), height: iniNum(ini, s, 'height', 256), mirrorOf: src > 0 ? src - 1 : null });
  }
  const files: TpgFile[] = [];
  for (let i = 1; i <= nFiles; i++) {
    const s = `file${i}.details`;
    const g = iniNum(ini, s, 'global', 0);
    files.push({ name: ini.get('header')?.get(`file${i}`) ?? '', page: iniNum(ini, s, 'tpage', i) - 1, global: g > 0 ? g : null });
  }
  const styles: TpgStyle[] = [];
  for (let i = 1; ini.has(`style${i}`); i++) {
    const s = `style${i}`;
    const types = new Map<number, number>();
    for (let j = 1; j <= iniNum(ini, s, 'count', 0); j++) types.set(iniNum(ini, s, `geometry${j}`, -1), iniNum(ini, s, `type${j}`, 0));
    styles.push({ name: ini.get(s)?.get('name') ?? `Стиль ${i}`, types });
  }
  return { pages, files, styles, ini };
}
