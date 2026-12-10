import { matchRequired, type FileSet } from '@shared/gameStore';
import { httpSource, type FileSource } from '@shared/source';
import { CAR_SPECS } from './physics/carSpecs';

/**
 * Файли Need for Speed: Porsche Unleashed на пристрої (етап 0 — переглядач: траси й моделі машин). Шляхи — від
 * `GameData/` встановленої гри. Docs/nfs5/plan.md.
 */

/** Траси (`Track/<траса>.crp` — геометрія, `.fsh` — текстури). */
export const NFS5_TRACKS = [
  'alps', 'autobahn', 'canyon', 'castle', 'coastal', 'farmland', 'foothills', 'forest', 'industrial',
  'monaco1', 'monaco2', 'monaco3', 'monaco4', 'monaco5', 'skidpad',
] as const;

/** Моделі машин (`CarModel/<машина>.crp` з вбудованими текстурами, `.tpg` — сторінки текстур і стилі кузова). */
export const NFS5_CARS = [
  '356_1', '356a', '356b', '550', '901', '914', '928', '930', '935', '944', '959', '964', '993', '996', 'boxster',
  'cop356', 'cop356_german', 'cop930', 'cop930_german', 'cop993', 'cop993_german',
  'eas1', 'eas2', 'eas3', 'eas4', 'eas5', 'eas6', 'eas7', 'eas8', 'eas9', 'eas10', 'eas11',
  'eden1', 'eden2', 'eden3', 'eden4', 'eden5', 'f901', 'f996', 'fboxster', 'gt1', 'gt2', 'gt3', 'postship',
] as const;

/** Спільні текстури машин (`.tpg`: `fileN=shadow.fsh` з `global=`) — тіні коліс, скло салону, водій, верх кабріолета. */
export const NFS5_CAR_SHARED = ['Shadow.fsh', 'INTGLASS.FSH', 'Head.fsh', 'Suit.fsh', 'Cabrio.fsh'];

/** Імена файлів неба траси в `Track/Sky` (регістр — як у грі). */
export const NFS5_SKY: Record<string, { txt: string; fsh: string; bin: string }> = Object.fromEntries(
  NFS5_TRACKS.map((t) => {
    const cap = t[0].toUpperCase() + t.slice(1);
    if (t === 'alps') return [t, { txt: 'Alps.txt', fsh: 'Alps.fsh', bin: 'alps.bin' }];
    if (t === 'foothills') return [t, { txt: 'foothills.txt', fsh: 'foothills.fsh', bin: 'foothills.bin' }];
    if (t === 'forest') return [t, { txt: 'forest.txt', fsh: 'Forest.fsh', bin: 'Forest.bin' }];
    return [t, { txt: `${cap}.txt`, fsh: `${cap}.fsh`, bin: `${cap}.bin` }];
  }),
);

/**
 * Файли вигляду (небо, фарба `.clr`, розстановка об'єктів…) — список сесії «Вигляд» (гілка nfs5-look). Шляхи від
 * `GameData/`. Окремі списки — щоб паралельні гілки не правили ті самі рядки.
 */
export const NFS5_LOOK_FILES: string[] = [
  // Фарба (`.clr` є не в усіх машин: без нього — текстура як є).
  ...[
    '356_1', '356a', '356b', '550', '901', '914', '930', '935', '944', '959', '964', '993', '996', 'boxster', 'cop356',
    'cop930', 'cop930_german', 'cop993', 'cop993_german', 'eas3', 'eden2', 'f901', 'f996', 'fboxster', 'gt1', 'gt2',
    'gt3', 'postship',
  ].map((c) => `CarModel/${c}.clr`),
  // Небо (Track/Sky): опис шарів, текстури, налаштування атмосфери.
  ...Object.values(NFS5_SKY).flatMap((n) => [`Track/Sky/${n.txt}`, `Track/Sky/${n.fsh}`, `Track/Sky/${n.bin}`]),
  // Світло машини на трасі (`.map`) і текстури відблисків на кузові (`.env`).
  ...NFS5_TRACKS.flatMap((t) => [`Track/${t}.map`, `Track/${t}.env`]),
];

/** Траси з точкою старту (`Track/<траса>_fstart.scn`, `_bstart.scn`); кола Монако й skidpad — без них. */
const NFS5_START_TRACKS = NFS5_TRACKS.filter((t) => !/^monaco|^skidpad/.test(t));

/**
 * Файли їзди (фізика `.sim`, межі трас, траєкторії суперників, звуки…) — список сесії «Їзда» (гілка nfs5-drive).
 * Ключі — дві останні частини шляху (gameStore.matchRequired): `.sim` читаються як `Simulation/CarData/<sim>.sim`.
 */
export const NFS5_DRIVE_FILES: string[] = [
  ...NFS5_TRACKS.map((t) => `Track/${t}.edg`),
  ...NFS5_START_TRACKS.flatMap((t) => [`Track/${t}_fstart.scn`, `Track/${t}_bstart.scn`]),
  ...[...new Set([...Object.values(CAR_SPECS).map(([s]) => s), 'default'])].map((s) => `CarData/${s}.sim`),
];

/**
 * Файли меню (FEData…) — список сесії «Меню оригіналу». Шляхи `FEData/…` (dev-сервер: `/game5/FEData/`), імена — як
 * на диску (макети пишуть їх у довільному регістрі; fe/assets.ts шукає тут без урахування регістру). Плюс кольори
 * фарби `CarModel/*.clr` (GameData) — для вибору кольору.
 */
export const NFS5_MENU_FILES: string[] = [
  ...['CnstLyr.fsh', 'MovieOval.fsh', 'BackButton.fsh', 'racebutton.fsh', 'SpinARRW.fsh', 'Finallogos1.fsh',
    'Finallogos2.fsh', 'loadscrn.fsh', 'FullOval.fsh', 'C1.fsh', 'C2.fsh', 'E1.fsh', 'E2.fsh', 'G1.fsh', 'G2.fsh',
    'M1.fsh', 'M2.fsh', 'Univers10b.ffn', 'Univers11b.ffn', 'Univers14b.ffn', 'Univers17b.ffn', 'Univers20b.ffn',
    'Univers24b.ffn', 'Univers45b.FFN', 'Univers7b.ffn', 'Univers8b.ffn', 'UniversC11b.ffn', 'UniversC11m.ffn',
    'UniversC12b.ffn'].map((f) => `FEData/Art/${f}`),
  ...['GameSetup', 'ScreenMovieOval', 'screenempty', 'ScreenFullOval', 'ScreenOptionOval', 'ScreenDarkOval',
    'singleplayer', 'QuickRace', 'locationQK', 'settings', 'bottombar'].map((f) => `FEData/Layouts/${f}.lay`),
  'FEData/Locale/festrings.loc',
  'FEData/Data/nfs5.car',
  'FEData/Data/nfs5.trk',
  ...['Monaco1Sp', 'Monaco2Sp', 'Monaco3Sp', 'Monaco4Sp', 'Monaco5Sp', 'alpsSp', 'autobahnSp', 'canySp', 'castleSp',
    'coastalSp', 'farmSp', 'foothiSp', 'forestSp', 'industsp'].map((f) => `FEData/TrackArt/${f}.fsh`),
  ...['356_1', '356a', '356b', '550', '901', '914', '930', '935', '944', '959', '964', '993', '996', 'boxster', 'gt1',
    'gt2', 'gt3'].map((c) => `CarModel/${c}.clr`),
];

/** Усі потрібні файли (списки сесій можуть перетинатися — напр., `.clr` у вигляду й меню, тож без повторів). */
export const NFS5_REQUIRED: string[] = [...new Set([
  ...NFS5_TRACKS.flatMap((t) => [`Track/${t}.crp`, `Track/${t}.fsh`]),
  ...NFS5_CARS.flatMap((c) => [`CarModel/${c}.crp`, `CarModel/${c}.tpg`]),
  ...NFS5_CAR_SHARED.map((f) => `CarModel/${f}`),
  ...NFS5_LOOK_FILES,
  ...NFS5_DRIVE_FILES,
  ...NFS5_MENU_FILES,
])];

export const NFS5_FILES: FileSet<'nfs5'> = {
  game: 'nfs5',
  required: NFS5_REQUIRED,
  prefix: 'nfs5/',
  canonical: (path) => matchRequired(NFS5_REQUIRED, path),
};

/** Dev-сервер ПК: `GameData/` гри за `/game5/` (vite.config.ts). */
export const nfs5DevSource: FileSource = httpSource('/game5/');
