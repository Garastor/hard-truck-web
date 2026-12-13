import { matchRequired, type FileSet } from '@shared/gameStore';
import { httpSource, type FileSource } from '@shared/source';
import { NFS5_AIS, NFS5_ENGINE_SOUNDS, NFS5_SIMS } from './physics/carSpecs';
import { VIEW_KEY_FILES } from './formats/viewKey';
import { COUNTDOWN_FILES } from './race/countdown';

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
/** Спільні файли машин; `carcmn.fsh` — сферичні карти відблисків (меню `FE  `/`FESH`, траса `SPC2`/`SPC3`; crpScene). */
export const NFS5_CAR_SHARED = ['Shadow.fsh', 'INTGLASS.FSH', 'Head.fsh', 'Suit.fsh', 'Cabrio.fsh', 'carcmn.fsh'];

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
 * Справжнє небо траси, якщо воно лежить поруч під іншою назвою. Farmland: `Farmland.*` у встановленій грі — копія неба
 * Canyon (md5 збігаються; заміна, бо небо Нормандії не працювало на сучасних системах), а оригінальне небо
 * (`MULTINORMAL`, карти st1a/sc1a) лежить як `1Farmland – копія.*` (тире U+2013, кирилиця). Файли гри не змінюються —
 * лише читаються; немає цього файла — `NFS5_SKY`.
 */
export const NFS5_SKY_ORIGINAL: Record<string, { txt: string; fsh: string; bin: string }> = {
  farmland: { txt: '1Farmland \u2013 копія.txt', fsh: '1Farmland \u2013 копія.fsh', bin: '1Farmland \u2013 копія.bin' },
};

/** Прочитати небо траси: спершу `NFS5_SKY_ORIGINAL`, інакше `NFS5_SKY`; null — неба немає. */
export async function readSkyFiles(
  source: { read(path: string): Promise<Uint8Array> },
  track: string,
): Promise<{ txt: Uint8Array; fsh: Uint8Array; bin: Uint8Array } | null> {
  for (const n of [NFS5_SKY_ORIGINAL[track], NFS5_SKY[track]]) {
    if (!n) continue;
    try {
      const [txt, fsh, bin] = await Promise.all([n.txt, n.fsh, n.bin].map((f) => source.read(`Track/Sky/${f}`)));
      return { txt, fsh, bin };
    } catch {
      // немає файла — наступний варіант
    }
  }
  return null;
}

/**
 * Файли вигляду (небо, фарба `.clr`, розстановка об'єктів…) — список сесії «Вигляд» (гілка nfs5-look). Шляхи від
 * `GameData/`. Окремі списки — щоб паралельні гілки не правили ті самі рядки.
 */
/** 3D-кімнати меню й картинки щита зали трас (render/feRoom.ts). */
export const FE_ROOM_FILES = [
  ...['dealer2a', 'dealer2b', 'dealer2c', 'factory', 'garage', 'track', 'trackwall', 'victory'].flatMap((n) => [
    `FEData/Models/${n}.crp`,
    `FEData/Models/${n}.tpg`,
  ]),
  ...['Monaco1', 'Monaco2', 'Monaco3', 'Monaco4', 'Monaco5', 'alps', 'autobahn', 'cany', 'castle', 'coastal', 'farm',
    'foothi', 'forest'].map((t) => `FEData/TrackArt/${t}Sp.fsh`),
  'FEData/TrackArt/industsp.fsh',
];

export const NFS5_LOOK_FILES: string[] = [
  // Сферична карта відблисків машини в меню («FE  », FEDU, FESH; crpScene SPHERE_MATERIALS, fe/car3d.ts).
  'CarModel/carcmn.fsh',
  // Фарба (`.clr` є не в усіх машин: без нього — текстура як є).
  ...[
    '356_1', '356a', '356b', '550', '901', '914', '930', '935', '944', '959', '964', '993', '996', 'boxster', 'cop356',
    'cop930', 'cop930_german', 'cop993', 'cop993_german', 'eas3', 'eden2', 'f901', 'f996', 'fboxster', 'gt1', 'gt2',
    'gt3', 'postship',
  ].map((c) => `CarModel/${c}.clr`),
  // Небо (Track/Sky): опис шарів, текстури, налаштування атмосфери.
  ...[...Object.values(NFS5_SKY), ...Object.values(NFS5_SKY_ORIGINAL)].flatMap((n) => [`Track/Sky/${n.txt}`, `Track/Sky/${n.fsh}`, `Track/Sky/${n.bin}`]),
  // Світло машини на трасі (`.map`) і текстури відблисків на кузові (`.env`).
  ...NFS5_TRACKS.flatMap((t) => [`Track/${t}.map`, `Track/${t}.env`]),
  // Частинки (дим шин, бризки, іскри) і спільні текстури ефектів (тінь SHAD, сліди SKDP, відблиски HEAD/GLAR).
  'Render/particle.ini', 'Render/carpart.ini', 'Render/particle.fsh', 'Render/common.fsh', 'Render/night.psh', 'Render/flare.dat',
  // Подряпини кузова (render/crpScene.ts scratchVariant): темна (D) і світла (L) фарба; у eas3 — лише L.
  ...[
    '356_1', '356a', '356b', '550', '901', '914', '930', '935', '944', '959', '964', '993', '996', 'boxster', 'cop356',
    'cop356_german', 'cop930', 'cop930_german', 'cop993', 'cop993_german', 'eas1', 'eas2', 'eas4', 'eas5', 'eas6',
    'eas7', 'eas8', 'eas9', 'eas10', 'eas11', 'eden1', 'eden2', 'eden3', 'eden4', 'eden5', 'f901', 'f996', 'fboxster',
    'gt1', 'gt2', 'gt3',
  ].flatMap((c) => [`CarModel/${c}D.fsh`, `CarModel/${c}L.fsh`]),
  'CarModel/928d.fsh', 'CarModel/928L.fsh', 'CarModel/eas3L.fsh',
  // Табло (ui/hud.ts): шкали, стрілки, підкладка, шрифти.
  // radar — значок машин мінікарти (без нього — запасна стрілка).
  ...['tach', 'speedK', 'speedM', 'needle', 'needle2', 'circletach', 'car', 'radar'].map((f) => `DashHud/${f}.fsh`),
  // Після фінішу: медаль табло підсумків (ui/billboards.ts) і панель повтору (ui/replayPanel.ts).
  ...['circlefull', 'circleoutline', 'congrats1', 'congrats3', 'congrats4', 'replay'].map((f) => `DashHud/${f}.fsh`),
  ...['UniversC12b', 'unviers9b'].map((f) => `DashHud/${f}.ffn`),
  // Дальність огляду за зрізами (formats/viewKey.ts).
  ...VIEW_KEY_FILES,
  // Відлік старту (race/countdown.ts).
  ...COUNTDOWN_FILES,
  // Фарба (render/carPaint.ts): пакети смуг, шрифти номерного знака й гоночного номера.
  'CarModel/packages.ini', 'CarModel/license.ffn', 'CarModel/RaceDecal.ffn',
  // Кінець ери (render/endOfEra.ts): дуги, що блимають, і рамка ролика (фони ер і MovieOval — у списку меню).
  ...['curves', 'curves2', 'movieline'].map((f) => `FEData/Art/${f}.fsh`),
  // 3D-кімнати меню й картинки щита зали трас (render/feRoom.ts).
  ...FE_ROOM_FILES,
];

/** Траси з точкою старту (`Track/<траса>_fstart.scn`, `_bstart.scn`); кола Монако й skidpad — без них. */
const NFS5_START_TRACKS = NFS5_TRACKS.filter((t) => !/^monaco|^skidpad/.test(t));

/**
 * Файли їзди (фізика `.sim`, межі трас, траєкторії суперників, звуки…) — список сесії «Їзда» (гілка nfs5-drive).
 * Ключі — дві останні частини шляху (gameStore.matchRequired): `.sim` читаються як `Simulation/CarData/<sim>.sim`.
 */
/** Сцени випробувань Factory Driver (`Track/<траса>_st<код>.scn`, код — `nfs5.fac` 0x24; race/mission.ts). */
export const NFS5_MISSION_SCENES = [
  'alps_st22', 'alps_st35', 'autobahn_st112', 'autobahn_st14', 'canyon_st111', 'canyon_st12', 'canyon_st19', 'canyon_st210', 'castle_st21', 'castle_st28', 'coastal_st16', 'farmland_st15', 'foothills_st25', 'foothills_st27', 'foothills_st36', 'forest_st33', 'industrial_st18', 'industrial_st23', 'industrial_st32', 'skidpad_st1', 'skidpad_st11', 'skidpad_st110', 'skidpad_st13', 'skidpad_st17', 'skidpad_st24', 'skidpad_st26', 'skidpad_st29', 'skidpad_st31', 'skidpad_st34', 'skidpad_st37',
];

export const NFS5_DRIVE_FILES: string[] = [
  ...NFS5_MISSION_SCENES.map((s) => `Track/${s}.scn`),
  // Коментатор (audio/commentator.ts).
  'Speech/zzzxeng.viv',
  ...NFS5_TRACKS.map((t) => `Track/${t}.edg`),
  // Ваги гілок розвилок (race/junctions.ts).
  ...NFS5_TRACKS.map((t) => `Track/${t}.jnc`),
  // Телекамери повторів (race/replayCameras.ts).
  ...NFS5_TRACKS.map((t) => `Track/${t}_cameras.scn`),
  ...NFS5_START_TRACKS.flatMap((t) => [`Track/${t}_fstart.scn`, `Track/${t}_bstart.scn`]),
  ...NFS5_SIMS.map((s) => `CarData/${s}.sim`),
  ...NFS5_AIS.map((s) => `AICarData/${s}.ais`),
  ...NFS5_ENGINE_SOUNDS.map((s) => `Sounds/${s}.viv`),
  // Сирена міліції (audio/siren.ts: проби 6 і 8).
  'Sounds/SND_coll.bnk',
  // Звуки меню (fe/sfx.ts): кнопки, списки, переходи, купівля, старт заїзду.
  'Sounds/fesfx.bnk',
  // Особистості суперників (formats/per.ts).
  'FEData/Data/nfs5.per',
];

/** Фото вітрини машин (`FEData/Showcase/<nfs5.car showcase>.fsh`). */
export const NFS5_SHOWCASE: string[] = [
  '356-01', '356-02', '356-03', '356-04', '356-05', '356-06', '356-08', '356-09', '356-10', '356-11', '356-12', '356-13',
  '356-14', '356-a07', '550-1', '901-01', '901-02', '901-03', '901-04', '901-05', '901-06', '901-07', '914-1', '924-1',
  '924-2', '924-3', '928-1', '928-2', '928-3', '930-1', '930-2', '935-1', '944-1', '944-2', '944-3', '944-4', '944-5',
  '959-1', '964-1', '964-2', '964-3', '965-1', '965-2', '968-1', '968-2', '968-4', '993-01', '993-02', '993-03', '993-04',
  '993-05', '993-06', '993-07', '993-08', '996-01', '996-02', '996-03', '996-04', '996-05', 'b1', 'bs-1', 'gt1-1',
  'gt2-1', 'Gt3-1',
];

/**
 * Тексти машин гравця `FEData/Locale/<nfs5.car locFile>.loc` (як `festrings.loc`): технічні дані — рядок 12 потужність,
 * 14 крутний момент, 16 розгін 0–60 миль/год (с), 18 максимальна швидкість (миль/год), 24 маса (кг). Екран порівняння.
 */
export const NFS5_CAR_LOCALE: string[] = [
  '1950356Cabrio11', '1950356Coupe11', '1951356Cabrio13', '1951356Coupe13', '1952356Cabrio15', '1952356Coupe15',
  '1953356Cabrio15s', '1953356Coupe15s', '1954356Cabrio13s', '1954356Coupe13s', '1956356ACabrio13',
  '1956356ACabrio13S', '1956356ACabrio16', '1956356ACabrio16S', '1956356ACoupe13', '1956356ACoupe13S',
  '1956356ACoupe16', '1956356ACoupe16S', '1956356ASpeedster16', '1956356ASpeedster16S', '1956550ASpyder',
  '1959356AConvertibleD16', '1959356AConvertibleD16s', '1960356BCabrio16', '1960356BCabrio16s',
  '1960356BCabrio16s90', '1960356BCoupe16', '1960356BCoupe16S', '1960356BCoupe16s90', '1960356BHardtop16',
  '1960356BHardtop16s', '1960356BHardtop16s90', '1960356BRoadster16', '1960356BRoadster16s', '1960356BRoadster16s90',
  '1962356B2000gs', '1967901Coupe20', '1967901Targa20', '1967901sCoupe20', '1967901sTarga20', '197091417',
  '1972901sCoupe24', '1972901sTarga24', '1973901CarreraRS', '197391420', '197491418', '1975930TurboCoupe30',
  '1978930TurboCoupe33', '1978935', '1982944Coupe25', '1987944sCoupe25s', '1987959Coupe29', '1988944TurboSCoupe25',
  '1989944s2Cabriolet30', '1989964Cabrio36', '1989964Carrera436', '1989964Targa36', '1990964Carrera2Cabrio36',
  '1990964Carrera2Coupe36', '1990964Carrera2Targa36', '1991944TurboCabriolet25T', '1991965TurboCoupe33',
  '1992928GTS54', '1993965TurboCoupe36', '1994993CarreraCabrio36', '1994993CarreraCoupe36', '1995911GT2',
  '1995993Carrera4Cabrio36', '1995993Carrera4Coupe36', '1995993TurboCoupe36', '1996993Carrera4Coupe36',
  '1996993Carrera4SCoupe36', '1996993CarreraCoupe36', '1996993CarreraTarga36', '1997993CarreraSCoupe',
  '1997Boxster25', '1998911GT1', '1998996CarreraCabrio34', '1998996CarreraCoupe34', '1999996Carrera4Cabrio34',
  '1999996Carrera4Coupe34', '2000911GT3Cup', '2000996TurboCoupe36', '2000Boxster32S',
];

/**
 * Картинки хроніки Porsche `FEData/Chron/<…>.fsh` (fe/chronicle.ts): `p` — фото, `M` — преса; сімейство, рік, номер.
 */
export const NFS5_CHRON: string[] = [
  'MA601a', 'MA602a', 'MA621a', 'MB001a', 'MB001b', 'MB002a', 'MB003a', 'MB651a', 'MB652a', 'MB721a', 'MB731a',
  'MB731b', 'MB732b', 'MB751a', 'MB891a', 'MB892a', 'MB901a', 'MB911a', 'MB931a', 'MB941a', 'MB941b', 'MB941c',
  'MB942a', 'MB942b', 'MB942c', 'MB951a', 'MB951b', 'MB952b', 'MB961a', 'MC001a', 'MC002a', 'MC871a', 'MC951a',
  'MD761a', 'MD762a', 'MD811a', 'MD811b', 'MD812a', 'MD821a', 'MD822a', 'MD871a', 'MD872a', 'MD881a', 'MD882a',
  'MD921a', 'MD922a', 'MD923a', 'MD924a', 'ME001a', 'ME701a', 'ME702a', 'ME781a', 'ME782a', 'ME801a', 'ME802a',
  'ME921a', 'ME971a', 'ME972a', 'ME973a', 'pA481a', 'pA501a', 'pA561a', 'pA561b', 'pA562a', 'pA562b', 'pA563b',
  'pA591a', 'pA592a', 'pA601a', 'pA602a', 'pA603a', 'pA621a', 'pA622a', 'pA623a', 'pB001a', 'pB001b', 'pB002a',
  'pB002b', 'pB003a', 'pB003b', 'pB004a', 'pB651a', 'pB652a', 'pB671a', 'pB721a', 'pB721b', 'pB731a', 'pB731b',
  'pB732a', 'pB732b', 'pB751a', 'pB752a', 'pB781a', 'pB782a', 'pB891a', 'pB892a', 'pB901a', 'pB901b', 'pB902a',
  'pB911a', 'pB912a', 'pB931a', 'pB932a', 'pB933a', 'pB941a', 'pB941b', 'pB941c', 'pB942a', 'pB942b', 'pB942c',
  'pB943c', 'pB951a', 'pB951b', 'pB952a', 'pB952b', 'pB953a', 'pB953b', 'pB954a', 'pB954b', 'pB961a', 'pB962a',
  'pB963a', 'pB964a', 'pB971a', 'pC001a', 'pC002a', 'pC003a', 'pC541a', 'pC542a', 'pC543a', 'pC781a', 'pC782a',
  'pC871a', 'pC872a', 'pC951a', 'pC952a', 'pC971a', 'pC972a', 'pC973a', 'pD761a', 'pD762a', 'pD811a', 'pD811b',
  'pD812a', 'pD812b', 'pD813b', 'pD821a', 'pD822a', 'pD823a', 'pD871a', 'pD872a', 'pD881a', 'pD882a', 'pD883a',
  'pD891a', 'pD911a', 'pD921a', 'pD922a', 'pD923a', 'pE001a', 'pE002a', 'pE003a', 'pE004a', 'pE701a', 'pE702a',
  'pE781a', 'pE782a', 'pE783a', 'pE801a', 'pE802a', 'pE921a', 'pE922a', 'pE923a', 'pE924a', 'pE971a', 'pE972a',
  'pE973a'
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
    'UniversC12b.ffn', 'curve4backgrd.fsh', 'optwht2.fsh', 'Extras.fsh', 'Chwhtblkbg.fsh', 'logoAn.fsh',
    'timeline.fsh', 'weeicons.fsh', 'ALLdrivr.fsh', 'FactoryPeople.fsh', 'License.fsh', 'License2.fsh', 'License3.fsh',
    'License4.fsh', 'LicenseShadow.fsh', 'leader.fsh', 'FDmaps.fsh', 'PopUp.fsh', 'careertabs.fsh',
    // Екран завантаження заїзду (ui/loading.ts): картинки ер, розмиті — з картою траси.
    'era0.fsh', 'era1.fsh', 'era2.fsh', 'era3.fsh', 'era0tr.fsh', 'era1tr.fsh', 'era2tr.fsh', 'era3tr.fsh'].map((f) => `FEData/Art/${f}`),
  ...['alps', 'autobahn', 'canyon', 'castle', 'coastal', 'farmland', 'foothills', 'forest', 'industrial', 'Monaco1',
    'Monaco2', 'Monaco3', 'Monaco4', 'Monaco5'].map((f) => `FEData/TrackArt/${f}.fsh`),
  ...['GameSetup', 'ScreenMovieOval', 'screenempty', 'ScreenFullOval', 'ScreenOptionOval', 'ScreenDarkOval',
    'singleplayer', 'QuickRace', 'locationQK', 'settings', 'bottombar', 'carcompare', 'trackrecords',
    'tournament', 'garage', 'dealership', 'prerace', 'chronicle', 'chroniclepicture', 'chroniclemedia',
    'factorydriver', 'missionbrief', 'missionmap', 'teamprofile', 'factwelcome', 'factfirst', 'firstlicense',
    'levelvictory', 'levelbadge', 'FactoryVictory', 'factdone', 'selectname', 'createplayer', 'knockout',
    'quickknockout', 'credits', 'repair', 'parts', 'usedcars', 'carsetup', 'paintshop', 'loadreplay',
    'showcase', 'showcasetabs', 'general', 'performance', 'chassis', 'glancestats',
  ].map((f) => `FEData/Layouts/${f}.lay`),
  // Карти завдань Factory Driver (назви — як `nfs5.fac`, великими: `1M01`).
  ...['0M01', ...[1, 2, 3].flatMap((l) => Array.from({ length: l === 2 ? 10 : 12 }, (_, i) => `${l}M${String(i + 1).padStart(2, '0')}`))]
    .map((f) => `FEData/Factory/${f}.fsh`),
  'FEData/Locale/festrings.loc',
  'FEData/Data/nfs5.car',
  'FEData/Data/nfs5.trk',
  'FEData/Data/nfs5.trn',
  'FEData/Data/nfs5.fac',
  'FEData/Data/nfs5.prt',
  ...['Monaco1Sp', 'Monaco2Sp', 'Monaco3Sp', 'Monaco4Sp', 'Monaco5Sp', 'alpsSp', 'autobahnSp', 'canySp', 'castleSp',
    'coastalSp', 'farmSp', 'foothiSp', 'forestSp', 'industsp'].map((f) => `FEData/TrackArt/${f}.fsh`),
  ...['356_1', '356a', '356b', '550', '901', '914', '930', '935', '944', '959', '964', '993', '996', 'boxster', 'gt1',
    'gt2', 'gt3', 'f901', 'f996', 'fboxster'].map((c) => `CarModel/${c}.clr`),
  ...NFS5_CAR_LOCALE.map((f) => `FEData/Locale/${f}.loc`),
  // Фото вітрини (`nfs5.car` 0xE3): дві світлини по чотири чверті (128/127 × 90/91).
  ...NFS5_SHOWCASE.map((f) => `FEData/Showcase/${f}.fsh`),
  ...NFS5_CHRON.map((f) => `FEData/Chron/${f}.fsh`),
];

/**
 * Необов'язкові файли (`FileSet.extras`): імпорт бере їх, якщо є, «Опції» рахують поряд із потрібними, але гра без
 * них запускається. Музика (fe/music.ts; 117 МБ — 28 потоків EA ASF): без неї меню й їзда просто мовчать.
 */
export const NFS5_EXTRAS: string[] = ['Music/zzzymus.viv'];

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
  extras: NFS5_EXTRAS,
  prefix: 'nfs5/',
  canonical: (path) => matchRequired(NFS5_REQUIRED, path) ?? matchRequired(NFS5_EXTRAS, path) ?? anyGameFile(path),
};

/** Теки `GameData/` — шлях читання гри починається з однієї з них. */
const GAMEDATA_DIRS = new Set(['CARMODEL', 'DASHHUD', 'MUSIC', 'RENDER', 'SIMULATION', 'SOUNDS', 'SPEECH', 'TRACK']);

/**
 * Решта файлів `GameData/` і `FEData/` — теж на пристрій (ключ `any/<шлях у нижньому регістрі>`). Списки вище — лише
 * те, без чого гра не стартує; меню, ролики, хроніка й заїзд читають і інші файли (`Track/animdefs.txt`,
 * `DashHud/radar.fsh`, `FEData/Movies/*.mad`…), а на телефоні є лише імпортоване: без цього — меню без роликів,
 * порожня хроніка, білий екран заїзду. Шлях з архіву чи теки (`…/GameData/Track/x`, `…/FEData/Art/y`) і шлях
 * читання гри (`Track/x`, `FEData/Art/y`) дають той самий ключ; інші теки гри (`media`, `SaveData`, `Drivers`, exe) — null.
 */
export function anyGameFile(path: string): string | null {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length) return null;
  const up = parts.map((p) => p.toUpperCase());
  const fe = up.lastIndexOf('FEDATA');
  const gd = up.lastIndexOf('GAMEDATA');
  let rel: string[];
  if (fe >= 0 && fe > gd) rel = ['FEData', ...parts.slice(fe + 1)];
  else if (gd >= 0) rel = parts.slice(gd + 1);
  else if (GAMEDATA_DIRS.has(up[0])) rel = parts;
  else return null;
  // Службові файли SourceSafe розробників (`vssver.scc`) — гра їх не читає.
  if (rel.length < 2 || up[up.length - 1] === 'VSSVER.SCC') return null;
  return `any/${rel.join('/').toLowerCase()}`;
}

/** Dev-сервер ПК: `GameData/` гри за `/game5/` (vite.config.ts). */
export const nfs5DevSource: FileSource = httpSource('/game5/');
