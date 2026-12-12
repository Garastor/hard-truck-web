/**
 * Golden-тести форматів меню NFS5 (FEData: FSH меню, шрифти .ffn, макети .lay, рядки .loc, бази nfs5.car/.trk) на
 * файлах гри (test/gameDirs.ts — NFS5_DIR). Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseFsh } from '@nfs5/formats/fsh';
import { parseFfn } from '@nfs5/formats/ffn';
import { layNum, layPair, parseLay } from '@nfs5/formats/lay';
import { parseLoc } from '@nfs5/formats/loc';
import { parseCarDb, playerCars } from '@nfs5/formats/carDb';
import { parseTrackDb } from '@nfs5/formats/trackDb';
import { carSpecs } from '@nfs5/formats/carSpecs';
import { parseTrn } from '@nfs5/formats/trn';
import { parseFac } from '@nfs5/formats/fac';
import { parsePrt } from '@nfs5/formats/prt';
import { parseBnk } from '@nfs5/formats/bnk';
import { decodeChannels, SFX } from '@nfs5/fe/sfx';
import { NFS5_CARS, NFS5_CAR_LOCALE, NFS5_CHRON, NFS5_TRACKS } from '@nfs5/files';
import { CHRON_FAMILIES, chronCellFiles, chronIndex, chronItems, chronRows, chronTableColumns } from '@nfs5/fe/chronicle';
import { FACTORY_UK } from '@nfs5/fe/factoryStrings';
import { NFS5_DIR } from '../gameDirs';

const GAME = NFS5_DIR;
const has = existsSync(join(GAME, 'FEData'));
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(join(GAME, dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(join(GAME, p)).isDirectory() ? files(p, ext) : ext.test(n) ? [p] : [];
  });
}

describe.skipIf(!has)('NFS5: формати меню (FEData)', () => {
  it('звуки меню fesfx.bnk: кожен слот подій (fe/sfx.ts) є й декодується', () => {
    const raw = read('GameData/Sounds/fesfx.bnk');
    const bnk = parseBnk(raw);
    const slots = [SFX.screen, SFX.back, SFX.listOpen, SFX.listClose, SFX.backRoot, SFX.press, SFX.hover, SFX.slider, SFX.type, SFX.sell, SFX.buy, 20, 21, 22, 23, 24];
    for (const k of slots) {
      const snd = bnk.sounds[k];
      expect(snd, `слот ${k}`).toBeTruthy();
      const chans = decodeChannels(raw, snd!);
      expect(chans.length).toBe(snd!.channels);
      for (const pcm of chans) expect(pcm.some((v) => Math.abs(v) > 0.01), `слот ${k} не тиша`).toBe(true);
    }
    expect(bnk.sounds[7]).toBeNull();
  });

  it('FSH: усі картинки меню (стиснені 0xF8/0xFB/0xED, палітра 0x29) читаються', () => {
    const list = files('FEData', /\.fsh$/i);
    expect(list.length).toBeGreaterThan(200);
    let images = 0;
    for (const p of list) {
      const fsh = parseFsh(read(p));
      for (const im of fsh.images) expect(im.rgba.length).toBe(im.width * im.height * 4);
      images += fsh.images.length;
    }
    expect(images).toBe(4380);
    // Фон ери: 20 шматків 128×128/96 складаються в 640×480.
    const m1 = parseFsh(read('FEData/Art/M1.fsh'));
    expect(m1.images.length).toBe(20);
    expect(Math.max(...m1.images.map((i) => i.x + i.width))).toBe(640);
    expect(Math.max(...m1.images.map((i) => i.y + i.height))).toBe(480);
    // Палітра 565: перший шматок не порожній і непрозорий.
    const drv = parseFsh(read('FEData/Art/ALLdrivr.fsh')).images[0];
    expect(drv.rgba[3]).toBe(255);
  });

  it('FFN: усі шрифти — символи в межах атласу, кирилиця cp1251', () => {
    const list = files('FEData/Art', /\.ffn$/i);
    expect(list.length).toBe(12);
    for (const p of list) {
      const f = parseFfn(read(p));
      expect(f.glyphs.get(0x41)).toBeTruthy(); // A
      expect(f.glyphs.get(0xc0)).toBeTruthy(); // А (cp1251)
      expect(f.width).toBe(240);
      expect(f.lineHeight).toBeGreaterThan(4);
    }
    const u17 = parseFfn(read('FEData/Art/Univers17b.ffn'));
    expect(u17.version).toBe(100);
    expect(u17.glyphs.size).toBe(159);
    expect(u17.glyphs.get(0x21)).toMatchObject({ w: 4, h: 15, x: 110, y: 90, advance: 7, dx: 2, dy: 2 });
  });

  it('LAY: усі макети розбираються; головне меню — 8 кнопок над овалом', () => {
    const list = files('FEData/Layouts', /\.lay$/i);
    expect(list.length).toBe(98);
    for (const p of list) {
      const lay = parseLay(read(p));
      expect(lay.screen.id).toBe('REAL.BLACK_640x480');
    }
    const main = parseLay(read('FEData/Layouts/GameSetup.lay'));
    expect(main.screen.props.get('screen')).toBe('ID_MOVIEOVAL');
    const buttons = main.items.filter((i) => i.id === 'NFS5.GOTOBUTTON');
    expect(buttons.length).toBe(8);
    expect(buttons.map((b) => layNum(b, 'stringID')).sort()).toEqual(
      [12402, 12403, 12404, 12405, 12406, 12407, 12409, 12413],
    );
    expect(layPair(buttons.find((b) => b.props.get('destination') === 'singleplayer')!, 'pos')).toEqual([152, 47]);
  });

  it('LOC: 7 мов, рядки меню', () => {
    const loc = parseLoc(read('FEData/Locale/festrings.loc'));
    expect(loc.languages).toBe(7);
    expect(loc.ids().length).toBe(2845); // 2846 записів, один номер повторюється
    expect(loc.get(12400)).toBe('main menu');
    expect(loc.get(12402, 2)).toBe('Einzelspieler');
    expect(loc.get(303)).toBe("Côte d'Azur");
    expect(loc.get(999999)).toBeNull();
  });

  it('nfs5.car: 109 машин; модель, стиль кузова й рік', () => {
    const cars = parseCarDb(read('FEData/Data/nfs5.car'));
    expect(cars.length).toBe(109);
    expect(cars[0]).toMatchObject({
      id: 76, name: "'50 356 1100 Cabriolet", crp: '356_1', body: 'Cabrio', open: true, style: 1, year: 1950,
      price: 11000, showcase: '356-14',
    });
    const players = playerCars(cars);
    expect(players.length).toBe(84);
    const models = new Set(NFS5_CARS.map((c) => c.toLowerCase()));
    for (const c of players) expect(models.has(c.crp.toLowerCase()), c.crp).toBe(true);
    // Стиль — номер секції [styleN] у .tpg мінус 1 (356 A 1600 Super Coupé → style10 «16SuperCoupe»).
    expect(cars.find((c) => c.name === "'56 356 A 1600 Super Coupé")?.style).toBe(9);
    // Палітра фарбування: 19 пар «кузов, S1, S2» і 5 кольорів салону (збігаються з секцією 1 `356_1.clr`).
    expect(cars[0].palette.length).toBe(19);
    expect(cars[0].palette[0]).toEqual({ body: { r: 243, g: 255, b: 204 }, s1: { r: 255, g: 0, b: 0 }, s2: { r: 0, g: 0, b: 0 } });
    expect(cars[0].interior.length).toBe(5);
    expect(cars[0].interior[0]).toEqual({ r: 98, g: 99, b: 100 });
    for (const c of players) expect(c.palette.length, c.name).toBeGreaterThan(0);
  });

  it('nfs5.trk: 15 трас, файли й картинки на місці', () => {
    const tracks = parseTrackDb(read('FEData/Data/nfs5.trk'));
    expect(tracks.length).toBe(15);
    expect(new Set(tracks.map((t) => t.file))).toEqual(new Set(NFS5_TRACKS));
    // Тест-драйв: траси, що відкриваються турнірами кар'єри (+0x6C = 3).
    expect(tracks.filter((t) => t.access === 3).map((t) => t.file).sort()).toEqual(
      ['alps', 'autobahn', 'canyon', 'castle', 'forest', 'industrial', 'monaco1', 'monaco2', 'monaco4', 'monaco5']);
    const art = new Set(readdirSync(join(GAME, 'FEData/TrackArt')).map((n) => n.toLowerCase()));
    for (const t of tracks) {
      expect(art.has(`${t.art.toLowerCase()}.fsh`), t.art).toBe(true);
      expect(art.has(`${t.artSmall.toLowerCase()}.fsh`), t.artSmall).toBe(true);
    }
    expect(tracks.find((t) => t.file === 'alps')?.nameId).toBe(305);
    // Трафік і міліція траси (+0x7C, +0x8A): номери записів nfs5.car; снігоочисник EAS4 (195) — лише alps і monaco2.
    expect(tracks.find((t) => t.file === 'forest')?.traffic).toEqual([202, 201, 200, 188, 190, 202, 201]);
    expect(tracks.find((t) => t.file === 'coastal')?.cops).toEqual([131, 219, 219, 131, 219]);
    expect(tracks.filter((t) => t.traffic.includes(195)).map((t) => t.file).sort()).toEqual(['alps', 'monaco2']);
  });

  it('тексти машин: у кожної машини гравця — свій .loc з технічними даними', () => {
    const cars = playerCars(parseCarDb(read('FEData/Data/nfs5.car')));
    const onDisk = new Map(readdirSync(join(GAME, 'FEData/Locale')).map((n) => [n.toLowerCase(), n]));
    const listed = new Set(NFS5_CAR_LOCALE.map((n) => `${n}.loc`.toLowerCase()));
    for (const c of cars) {
      const f = onDisk.get(`${c.locFile}.loc`.toLowerCase());
      expect(f, c.locFile).toBeTruthy();
      expect(listed.has(f!.toLowerCase()), f).toBe(true);
      const s = carSpecs(parseLoc(read(`FEData/Locale/${f}`)));
      for (const v of Object.values(s)) expect(v, `${c.name}`).toBeGreaterThan(0);
    }
    const a1600 = cars.find((c) => c.name === "'56 356 A 1600 Coupé")!;
    expect(carSpecs(parseLoc(read(`FEData/Locale/${onDisk.get(`${a1600.locFile}.loc`.toLowerCase())}`)))).toEqual({
      power: 60, torque: 81, accel: 16.5, topSpeed: 100, mass: 850,
    });
  });

  it('nfs5.trn: 35 подій кар\'єри — ери, машини, внески, призи, заїзди на відомих трасах', () => {
    const ev = parseTrn(read('FEData/Data/nfs5.trn'));
    expect(ev.length).toBe(35);
    const cars = new Set(parseCarDb(read('FEData/Data/nfs5.car')).map((c) => c.id));
    const tracks = new Set(parseTrackDb(read('FEData/Data/nfs5.trk')).map((t) => t.id));
    const loc = parseLoc(read('FEData/Locale/festrings.loc'));
    const en = (id: number) => loc.get(id);
    const partIds = new Set(parsePrt(read('FEData/Data/nfs5.prt')).map((p) => p.id));
    for (const e of ev) {
      expect(e.era).toBeGreaterThanOrEqual(521);
      expect(e.era).toBeLessThanOrEqual(526);
      expect(e.cars.length).toBeGreaterThan(0);
      for (const c of e.cars) expect(cars.has(c), `${e.index}: ${c}`).toBe(true);
      expect(e.races.length).toBeGreaterThan(0);
      for (const r of e.races) {
        expect(tracks.has(r.track), `${e.index}: ${r.track}`).toBe(true);
        expect(r.skill).toBeGreaterThan(0.4);
        expect(r.skill).toBeLessThanOrEqual(1);
      }
      for (const id of [e.shortId, e.nameId, e.descId, e.restrictionId]) expect(en(id), `${e.index}: ${id}`).toBeTruthy();
      expect(e.opponents).toBe(7);
      // Суперники: водії 31…37 (записи nfs5.per), машини з nfs5.car, деталі з nfs5.prt.
      expect(e.rivals.length).toBe(7);
      for (const r of e.rivals) {
        expect(r.driver).toBeGreaterThanOrEqual(31);
        expect(r.driver).toBeLessThanOrEqual(37);
        expect(cars.has(r.car), `${e.index}: суперник ${r.car}`).toBe(true);
        expect(r.parts.length).toBeGreaterThan(0);
        for (const p of r.parts) expect(partIds.has(p), `${e.index}: деталь ${p}`).toBe(true);
      }
    }
    expect(ev[0].rivals.map((r) => r.driver)).toEqual([31, 32, 33, 34, 35, 36, 37]);
    expect(ev[0].rivals[0]).toMatchObject({ driver: 31, car: 76, parts: [629, 42, 54, 50, 45, 27, 52, 56, 68, 39, 89] });
    // Фарба суперника (0x4ebda0): кузов 004396, смуги 00d2ff/ffffff, салон 626364, без пакета й номера.
    expect(ev[0].rivals[0]).toMatchObject({
      body: { r: 0x00, g: 0x43, b: 0x96 }, s1: { r: 0x00, g: 0xd2, b: 0xff }, s2: { r: 255, g: 255, b: 255 },
      interior: { r: 0x62, g: 0x63, b: 0x64 }, stripes: 0, number: -1,
    });
    expect(ev[17].rivals.map((r) => r.number)).toEqual([88, 7, 13, 29, 53, 68, 20]);
    expect(ev.filter((e) => e.era === 521).length).toBe(6);
    const first = ev[0];
    expect(en(first.nameId)).toBe('356 Challenge');
    expect(first.entryFee).toBe(0);
    expect(first.prizes).toEqual([5000, 4000, 3000, 2500, 2000, 1500, 1000, 500]);
    expect(first.races.map((r) => [r.track, r.reverse])).toEqual([[14, false], [8, false]]);
    expect(first.races[0].prizes[0]).toBe(4500);
    expect(ev[26].races.length).toBe(9);
  });

  it('nfs5.fac: у всіх 34 завдань — український брифінг, назва й текст кінця рівня', () => {
    const fac = parseFac(read('FEData/Data/nfs5.fac'));
    const loc = parseLoc(read('FEData/Locale/festrings.loc'));
    for (const m of fac) {
      expect(loc.get(m.briefId), `${m.name} англ. брифінг`).toBeTruthy();
      expect(FACTORY_UK[m.briefId], `${m.name} брифінг ${m.briefId}`).toBeTruthy();
      expect(FACTORY_UK[m.briefId + 1], `${m.name} назва ${m.briefId + 1}`).toBeTruthy();
      if (m.levelDoneId) expect(FACTORY_UK[m.levelDoneId], `${m.name} кінець рівня ${m.levelDoneId}`).toBeTruthy();
    }
  });

  it('nfs5.fac: 34 завдання Factory Driver — картинки, машини, траси, ліміти часу', () => {
    const fac = parseFac(read('FEData/Data/nfs5.fac'));
    expect(fac.length).toBe(34);
    const cars = new Set(parseCarDb(read('FEData/Data/nfs5.car')).map((c) => c.id));
    const tracks = new Set(parseTrackDb(read('FEData/Data/nfs5.trk')).map((t) => t.id));
    const pics = new Set(readdirSync(join(GAME, 'FEData/Factory')).map((n) => n.toLowerCase()));
    for (const m of fac) {
      expect(pics.has(`${m.name.toLowerCase()}.fsh`), m.name).toBe(true);
      expect(cars.has(m.car), m.name).toBe(true);
      expect(tracks.has(m.track), m.name).toBe(true);
      expect(m.timeLimit).toBeGreaterThan(0);
    }
    expect(fac.map((m) => m.level)).toEqual([1, ...Array(12).fill(1), ...Array(10).fill(2), ...Array(11).fill(3)].slice(0, 34));
    const m = fac.find((x) => x.name === '1m02')!;
    expect([m.car, m.timeLimit, m.track]).toEqual([126, 32, 34]);
    expect(fac.find((x) => x.name === '3m08')!.laps).toBe(3);
    expect(fac.filter((x) => x.rivalCar !== null).map((x) => x.name)).toEqual(['2m05', '2m07', '2m10', '3m06', '3m09', '3m11']);
    expect(fac.find((x) => x.name === '2m07')!.rivals.map((r) => r.car)).toEqual([158, 155, 158]);
    expect(fac.find((x) => x.name === '3m09')!.rivals.length).toBe(4);
    // Нагороди рівнів — службові машини 221…223 (тексти підвищення: Carrera RS, Boxster, 996 Turbo).
    expect([1, 2, 3].map((l) => fac.find((x) => x.level === l)!.prizeCar)).toEqual([222, 221, 223]);
    // Коди завдань — файли розкладки `<траса>_st<код>.scn`.
    expect(fac.find((x) => x.name === '1m01')!.code).toBe(11);
  });

  it('хроніка: таблиця timeline — мініатюри icons*.fsh, назви моделей, колонки й файли клітинок (0x507990)', () => {
    const idx356 = chronIndex(parseFsh(read('FEData/Chron/icons356.fsh')).images);
    expect(idx356.get(1962)!.p[0].text).toBe('356B CARRERA 2');
    expect(idx356.get(1956)!.p.map((t) => t.text)).toEqual(['356A', '356 A SPEEDSTER']);
    // 1956 має два варіанти — дві колонки.
    expect(chronTableColumns(idx356, 1955)).toEqual([
      { year: 1955, variant: 0 }, { year: 1956, variant: 0 }, { year: 1956, variant: 1 }, { year: 1957, variant: 0 }, { year: 1958, variant: 0 },
    ]);
    // Літери: race — C (550 Spyder 1954), 914/928/Boxster — E (914/4 1970).
    const fam = (cb: string) => CHRON_FAMILIES.find((f) => f.callback === cb)!;
    expect(chronIndex(parseFsh(read('FEData/Chron/iconsRace.fsh')).images).get(1954)!.p[0].text).toBe('550A SPYDER');
    expect(chronCellFiles(NFS5_CHRON, 'p', fam('RACEMODEL').letter, 1954, 0).length).toBeGreaterThan(0);
    expect(chronCellFiles(NFS5_CHRON, 'p', fam('914').letter, 1970, 0).length).toBeGreaterThan(0);
    expect(chronCellFiles(NFS5_CHRON, 'p', 'A', 1956, 0)).toEqual(['pA561a', 'pA562a']);
    expect(chronCellFiles(NFS5_CHRON, 'p', 'A', 1956, 1)).toEqual(['pA561b', 'pA562b', 'pA563b']);
  });

  it('хроніка: усі картинки Chron у списку, шматки складаються в рядки (період ширин)', () => {
    const onDisk = readdirSync(join(GAME, 'FEData/Chron')).filter((n) => /^[pM][A-E]\d{3}[a-z]\.fsh$/.test(n));
    expect(new Set(NFS5_CHRON.map((n) => `${n}.fsh`))).toEqual(new Set(onDisk));
    const items = chronItems(NFS5_CHRON);
    expect(items.length).toBe(NFS5_CHRON.length);
    expect(items[0]).toMatchObject({ file: 'pA481a', kind: 'p', family: 'A', year: 1948 });
    for (const n of NFS5_CHRON) {
      const fsh = parseFsh(read(`FEData/Chron/${n}.fsh`));
      const rows = chronRows(fsh.images);
      expect(rows.length, n).toBeGreaterThanOrEqual(2);
      for (const r of rows) {
        expect(r.length, n).toBe(rows[0].length);
        const w = r.reduce((a, t) => a + t.width, 0);
        expect(w, n).toBeGreaterThanOrEqual(400);
        expect(w, n).toBeLessThanOrEqual(700);
        expect(Math.max(...r.map((t) => t.height)) - Math.min(...r.map((t) => t.height)), n).toBeLessThanOrEqual(2);
      }
      if (n.startsWith('p')) for (const r of rows) expect(r.reduce((a, t) => a + t.width, 0), n).toBe(458);
    }
  });
});
