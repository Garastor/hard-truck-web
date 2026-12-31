/**
 * Оригінальні меню NFS5 з FEData (Docs/nfs5/plan.md, етап 4; власник — сесія «Меню оригіналу», гілка nfs5-fe).
 * Екрани — макети `FEData/Layouts/*.lay` (fe/screen.ts малює їх у 640×480), тексти — українською (fe/strings.ts),
 * машини й траси — `nfs5.car`/`nfs5.trk`. Коли гравець обрав заїзд — `start(opts)` (app.ts переходить у їзду).
 *
 * Перехід екранів: головне меню (`GameSetup`) → одиночна гра (`singleplayer`) → швидкі перегони (`QuickRace`) →
 * траса (`locationQK`), налаштування машини (`settings`). «Вільна їзда» — власна кнопка на екрані одиночної гри
 * (швидкі перегони без суперників). Кар'єра «Еволюція» (fe/career.ts): `tournament` — події ер, `garage`, салон
 * `dealership`, заїзди події `prerace`. Factory Driver, мережа, хроніка — «скоро».
 * Останній вибір — localStorage `nfs5.fe.v1`. Налагодження: `&screen=quick|single|location|settings`.
 */
import { listPan, withPan, type PanTarget } from './dragScroll';
import { needsTapToStart, tapToStart } from '../ui/tapToStart';
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import { initMusic, playMusic, setMusicVolume, stopMusic } from './music';
import { initSfx, playSfx, setSfxVolume, SFX } from './sfx';
import { MenuRoom, roomOf } from './menuRoom';
import { attachGarage } from './garageCursors';
import { useScreenColors } from '../render/screenColors';
import { deleteReplay, listReplays, refreshReplays, replayUrl, type ReplayMeta } from '../race/replay';
import { boxMovie, fullscreenMovies, hasMovies, MOVIES, ovalMovie, ovalMovieCycle, setMoviePlayer, stopBoxMovie, stopOvalMovie, stopStripMovie, stripMovie } from './movies';
import { moviePlayer } from '../render/movie';
import type { DriveOptions } from '../drive';
import type { TestDriveKind } from '../driveUrl';
import { NFS5_CARS, NFS5_CHRON } from '../files';
import { parseClr, type ClrColor, type ClrSection } from '../formats/clr';
import { byEraClass, playerCars, quickRaceCars, type CarRecord } from '../formats/carDb';
import { OPPONENT_RULES, OPPONENT_RULE_LABELS, OPPONENT_SLOTS, opponentPool, pickOpponentCars } from '../race/opponentPick';
import { carSpecs, type CarSpecs } from '../formats/carSpecs';
import { parseLoc, type Loc } from '../formats/loc';
import { layNum, layPair, type LayItem, type Layout } from '../formats/lay';
import type { TrackRecord } from '../formats/trackDb';
import { FeAssets, type FeShapes } from './assets';
import { fieldBackdrop, Car3d } from './car3d';
import { marketOrder, repriceMarket, usedZones } from './usedCars';
import { MIX_LABELS, isRaceChannel, mixLevels, mixRows, setRaceLevel } from '../audio/mixer';
import type { CarPaint } from '../render/carPaint';
import { FONT_BUTTON, FONT_SMALL, FONT_TINY, ScreenPainter, prepare, type Bindings, type Choice, type DrawState, type Hit } from './screen';
import { ConfirmBox } from './confirmBox';
import { FeStrings, OWN } from './strings';
import { FeView } from './view';
import type { FeNet, FeNetFactory } from '../net/hooks';
import { clearRecords, formatTime, loadRecords, recordsByTrack, replaceRecords } from './records';
import { mergeRecords, readTrackRecords, TRACK_RECORD, writeTrackRecords } from '../formats/trackRecords';
import { parseTrn, type TrnEvent } from '../formats/trn';
import { CHRON_FAMILIES, CHRON_FIRST_YEAR, chronCellFiles, chronIndex, chronTableColumns, composeChron, type ChronIndex } from './chronicle';
import {
  ERAS, buyCar, cannotEnter, careerYear, dealerCars, enter, forfeit, isBonus, isOpen, loadCareer, money, newCareer, nextEvent,
  buyUsed, renewMarket, saveCareer, sellCar, sellValue, settlePending, visibleEvents, CLUBS, type CareerState, type OwnedCar,
} from './career';
import {
  ACCESSOR_KEY, GEAR_ROWS, driveTuning, fraction, gearText, gearValue, setFraction, step, stepGear, valueText,
  type Tuning,
} from './tuning';
import {
  applyDeal, driveParts, GROUP_TITLE, groupRows, installedParts, installSpare, valueParts, isBodyStub, isRequired, partGroup, partOrder,
  fitsCar, partSellPrice, partTitle, shopParts, slotOf, uninstallPart, type PartStock,
} from './upgrades';
import { inflatedPrice } from './repair';
import type { PartRecord } from '../formats/prt';
import { enterFree, enterQuick, pickOpponents } from './opponents';
import { driveWear, stockParts, groupDamage, overallDamage, repairCost, repaired, totalCost, GROUPS, type Group } from './repair';
import { parseFac, type FacMission } from '../formats/fac';
import { parseSav } from '../formats/sav';
import { importSav } from './savImport';
import { reimportGameFiles } from './gameFiles';
import { exportSav, savFileName } from './savExport';
import { RANK_TITLE, finished as factoryFinished, newFactory, playable, settleMission, type FactoryState } from './factory';
import {
  MAX_PLAYERS, NAME_MAX, createPlayer, currentProfile, loadPlayers, nameProblem, removePlayer, savePlayers, updateProfile, type Profile,
} from './profiles';
import { loadKnockout, newKnockout, saveKnockout, settleKnockout, type KnockoutField, type KnockoutState } from './knockout';
import { parsePer, pickPersonalities } from '../formats/per';
import { colorList, intRgb, normSlots, pickColor, plateText, rgbInt, type ColorSlots, type Rgb } from './paint';
import { ColorEditor } from './colorEditor';
import { imageCanvas } from './assets';
import type { DrivePaint } from '../driveUrl';
import { leavePage } from '../audio/unlock';

const KEY = 'nfs5.fe.v1';

/** Звідки запущено тест-драйв — туди повертаємось після заїзду (0x4d3420). */
interface TestDriveBack {
  kind: TestDriveKind;
  dealer: number;
  color: number;
  used: number;
  ts: number;
}

interface Saved {
  /** Траса тест-драйву (вікна testdrive*.lay). */
  testDriveTrack?: string;
  testDriveBack?: TestDriveBack | null;
  car: number;
  /**
   * Машина з гаража профілю в швидких перегонах (`zMergedList`, частина «OWNED»): номер у `garage` кар'єри; немає —
   * заводська `car`.
   */
  owned?: number | null;
  /** Колір машини швидких перегонів — номер у палітрі `nfs5.car`; `customColor` (0xRRGGBB) — власний, перемагає. */
  color: number;
  customColor?: number | null;
  /** 8 власних кольорів без вибраного гравця (з гравцем — у профілі, як в оригіналі). */
  colorSlots?: (number | null)[];
  track: string;
  reverse: boolean;
  traffic: number;
  opponents: number;
  /** Останній вибір суперників (1…7) до «вільної їзди», яка ставить 0, — його повертає вхід у швидкі перегони. */
  lastOpponents?: number;
  /** Вхід через «вільну їзду» (а не «швидкі перегони»): суперники цього режиму — окремо, у `freeOpponents`. */
  freeMode?: boolean;
  /** Вибір суперників у «вільній їзді» (типово 0 — сама їзда); вхід у неї повертає саме його. */
  freeOpponents?: number;
  opponentCar: number;
  difficulty: number;
  transmission: number;
  abs: number;
  traction: number;
  roof: number;
  damage: number;
  // Керування на телефоні (екран «опції»; читає їзда).
  /**
   * Газ і гальмо праворуч, кермо ліворуч. Типово — навпаки (педалі ліворуч, кермо праворуч). Нова назва поля
   * (раніше `pedalsLeft`, типово праворуч), щоб старе збережене значення не тримало попередню розкладку.
   */
  pedalsRight: boolean;
  /** Кермо: кнопки чи нахил телефона. */
  steerMode: 'buttons' | 'tilt';
  /** Множник швидкості керма з кнопок / кута нахилу, 0.5…1.5. */
  steerSensitivity: number;
  /** Множник розміру сенсорних кнопок: 0.8, 1, 1.25. */
  buttonScale: number;
  /** Гучність музики й звуків гри 0…1 (музика — fe/music.ts, звуки застосовує їзда). */
  musicVolume: number;
  soundVolume: number;
  /** Камера на старті: 0 ззаду, 1 ззаду далеко, 2 з капота, 3 з кабіни (порядок CAMERAS у drive.ts). */
  camera: number;
  // Сторінка «екран» опцій (поля `display.lay` оригіналу: Display.SpeedUnits, Map, ScreenLayout, Damage; читає їзда).
  /** Одиниці швидкості на табло. */
  speedUnits: 'kmh' | 'mph';
  /** Мінікарта траси на табло. */
  hudMap: boolean;
  /** Розташування табло: за екраном, шкали внизу (телефон) чи як в оригіналі (`HudOptions.layout`). */
  hudLayout: 'auto' | 'phone' | 'original';
  /** Схема пошкоджень машини на табло. */
  hudDamage: boolean;
  /** Дальність огляду 0…3 (`Graphics.ViewDistance` оригіналу, 4 рівні; їзда: множник 0,5/0,67/0,83/1,0 дальності `.key`). */
  viewDistance: number;
  /** Друга машина на екрані порівняння (id з nfs5.car; 0 — наступна після вибраної). */
  compareCar: number;
  /** Суперників у нокауті (1…7). */
  koOpponents: number;
}

const DEFAULT: Saved = {
  car: 76, color: 0, track: 'alps', reverse: false, traffic: 1, opponents: 7, opponentCar: 0, difficulty: 1,
  transmission: 0, abs: 1, traction: 1, roof: 0, damage: 1,
  pedalsRight: false, steerMode: 'buttons', steerSensitivity: 1, buttonScale: 1, musicVolume: 0.6, soundVolume: 1, camera: 0,
  speedUnits: 'kmh', hudMap: true, hudLayout: 'auto', hudDamage: true, viewDistance: 3, compareCar: 0, koOpponents: 3,
};

/** Варіанти чутливості керма й розміру кнопок (опції). */
/** Внутрішній овал `ScreenFullOval` (за картинкою; *заміряно* на знімку) і його колір. */
const COMPARE_OVAL = { cx: 320, cy: 273, rx: 206, ry: 173 };
/** Вітрина: зміна світлини, с (*своє*: в оригіналі — не з'ясовано). */
const SHOWCASE_PHOTO_S = 5;
const COMPARE_BG = 0x112222;

const SENSITIVITY = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5];
const BUTTON_SCALE = [0.8, 1, 1.25];

/**
 * Опції (кнопка «опції...» нижньої панелі) — власний екран порту на макеті `settings.lay`: ті самі п'ять полів,
 * але з керуванням на телефоні замість налаштувань машини. В оригіналі опції — `Options.lay` з вкладками
 * (графіка, звук, контролери) для ПК; для телефона вони не підходять.
 */
const OPTION_FIELDS: Record<string, { accessor: string; label: keyof typeof OWN; help: keyof typeof OWN }> = {
  'Car.Transmission': { accessor: 'Opt.Pedals', label: 'optPedals', help: 'optPedalsHelp' },
  'Car.ABS': { accessor: 'Opt.Steer', label: 'optSteer', help: 'optSteerHelp' },
  'Car.Traction': { accessor: 'Opt.Sensitivity', label: 'optSens', help: 'optSensHelp' },
  'Car.Roof': { accessor: 'Opt.ButtonSize', label: 'optSize', help: 'optSizeHelp' },
  'Game.Damage': { accessor: 'Opt.Camera', label: 'optCamera', help: 'optCameraHelp' },
  // Немає в settings.lay — власні повзунки нижче «камери» (усі сім перерозставлено в optionsLayout).
  'Own.Music': { accessor: 'Opt.Music', label: 'optMusic', help: 'optMusicHelp' },
  'Own.Sound': { accessor: 'Opt.Sound', label: 'optSound', help: 'optSoundHelp' },
};
/**
 * Сторінка «екран» опцій — на тому ж `settings.lay`: чотири поля з `display.lay` оригіналу (назви — festrings
 * 11924, 11928, 11903, 11900), п'яте поле макета сховано.
 */
const DISPLAY_FIELDS: Record<string, { accessor: string; label: keyof typeof OWN; help: keyof typeof OWN }> = {
  'Car.Transmission': { accessor: 'Opt.Units', label: 'optUnits', help: 'optUnitsHelp' },
  'Car.ABS': { accessor: 'Opt.Map', label: 'optMap', help: 'optMapHelp' },
  'Car.Traction': { accessor: 'Opt.HudLayout', label: 'optHudLayout', help: 'optHudLayoutHelp' },
  'Car.Roof': { accessor: 'Opt.HudDamage', label: 'optHudDamage', help: 'optHudDamageHelp' },
  'Game.Damage': { accessor: 'Opt.ViewDistance', label: 'optViewDistance', help: 'optViewDistanceHelp' },
};
const HUD_LAYOUTS = ['auto', 'phone', 'original'] as const;
/** Кнопка переходу між сторінками опцій (поряд із «назад» макета, 280,407). */
const OPT_PAGE: LayItem = {
  index: 905, id: 'NFS5.GOTOBUTTON', name: 'ID_OWN_OPTPAGE',
  props: new Map([['pos', '366,407'], ['width', '110'], ['height', '18'], ['stringID', '0'], ['destination', 'display'],
    ['maincolor', '0xFFBC0000'], ['hovercolor', '0xffffBB00'], ['dropshadow', '1']]),
};

/** «імпорт файлів гри…» — повторний імпорт файлів гри (fe/gameFiles.ts; *власний пункт*), праворуч від кнопки сторінок. */
const GAME_FILES: LayItem = {
  index: 906, id: 'NFS5.GOTOBUTTON', name: 'ID_OWN_GAMEFILES',
  props: new Map([['pos', '486,407'], ['width', '140'], ['height', '18'], ['stringID', '0'],
    ['maincolor', '0xFFBC0000'], ['hovercolor', '0xffffBB00'], ['dropshadow', '1']]),
};

/** Гучність: 0…100 % кроком 10. */
const VOLUME = Array.from({ length: 11 }, (_, i) => i / 10);

function displayLayout(settings: Layout): Layout {
  const items: LayItem[] = [];
  for (const it of settings.items) {
    if (it.id === 'NFS5.CarLogo') continue;
    const acc = it.props.get('accessor') ?? '';
    if (it.id === 'NFS5.ComboBoxSlider' && !DISPLAY_FIELDS[acc]) continue;
    const f = DISPLAY_FIELDS[acc];
    if (!f) {
      items.push(it);
      continue;
    }
    const props = new Map(it.props);
    props.set('accessor', f.accessor);
    props.set('stringID', '0');
    props.set('helptext', '0');
    // П'ять полів рівно по панелі (200…365) кроком 31.
    props.set('pos', `${(it.props.get('pos') ?? '239,0').split(',')[0]},${206 + 31 * Object.keys(DISPLAY_FIELDS).indexOf(acc)}`);
    items.push({ ...it, name: `ID_OWN_${f.label}`, props });
  }
  const page = { ...OPT_PAGE, props: new Map(OPT_PAGE.props) };
  page.props.set('destination', 'options');
  items.unshift(page);
  items.push({ index: 901, id: 'NFS5.HEADER', name: 'ID_OWN_OPTIONSHEADER', props: new Map() });
  return { screen: settings.screen, items };
}

function optionsLayout(settings: Layout): Layout {
  const items: LayItem[] = [OPT_PAGE, GAME_FILES];
  for (const it of settings.items) {
    if (it.id === 'NFS5.CarLogo') continue;
    const f = OPTION_FIELDS[it.props.get('accessor') ?? ''];
    if (!f) {
      items.push(it);
      continue;
    }
    const props = new Map(it.props);
    props.set('accessor', f.accessor);
    props.set('stringID', '0');
    props.set('helptext', '0');
    items.push({ ...it, name: `ID_OWN_${f.label}`, props });
  }
  const last = settings.items.find((i) => i.props.get('accessor') === 'Game.Damage');
  if (last) {
    const [x, y] = (last.props.get('pos') ?? '239,333').split(',').map(Number);
    (['Own.Music', 'Own.Sound'] as const).forEach((key, k) => {
      const f = OPTION_FIELDS[key];
      const props = new Map(last.props);
      props.set('accessor', f.accessor);
      props.set('stringID', '0');
      props.set('helptext', '0');
      props.set('pos', `${x},${y + 30 * (k + 1)}`);
      items.unshift({ ...last, index: 910 + k, name: `ID_OWN_${f.label}`, props });
    });
    // Сім повзунків замість п'яти — рівно в межах панелі (200…365, як GOURAUDBOX/GLINTYLINE макета) кроком 25.
    const rows = items
      .filter((i) => i.id === 'NFS5.ComboBoxSlider' && i.name.startsWith('ID_OWN_'))
      .sort((a, b) => Number(a.props.get('pos')?.split(',')[1]) - Number(b.props.get('pos')?.split(',')[1]));
    rows.forEach((r, k) => {
      const props = new Map(r.props);
      props.set('pos', `${x},${208 + 25 * k}`);
      items[items.indexOf(r)] = { ...r, props };
    });
  }
  items.push({ index: 901, id: 'NFS5.HEADER', name: 'ID_OWN_OPTIONSHEADER', props: new Map() });
  return { screen: settings.screen, items };
}


function load(): Saved {
  try {
    return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT };
  }
}

function save(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* приватний режим */
  }
}

/** Кольори фарби з `.clr`: секції `[sectionN]`, колір 1 — основний, 2 — смуги (`stripepackage`). */
interface Paint {
  main: string;
  stripe: string;
  /** Секція `.clr` для фарбування 3D-машини (`buildCar(..., { paint: { section } })`). */
  section: ClrSection;
}

/** Варіанти фарби з `CarModel/<crp>.clr` (formats/clr.ts): свотч — color1, смуга — color2. */
function paints(sections: ClrSection[]): Paint[] {
  const css = (c: ClrColor | undefined) => (c ? `rgb(${c.r},${c.g},${c.b})` : 'rgb(128,128,128)');
  return sections.map((section) => ({ main: css(section.colors[0]), stripe: css(section.colors[1]), section }));
}

function nearest(values: number[], v: number): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (Math.abs(values[i] - v) < Math.abs(values[best] - v)) best = i;
  return best;
}

/** Ера машини для картинки в овалі (`C`, `G`, `E`, `M` + 1/2 — фони FEData/Art; межі років — *гіпотеза*). */
function eraLetter(year: number): string {
  return year < 1965 ? 'C' : year < 1978 ? 'G' : year < 1994 ? 'E' : 'M';
}
/** Номер ролика ери `er1…4pc-av.mad` за тими самими межами (*гіпотеза*). */
const eraMovie = (year: number) => 'CGEM'.indexOf(eraLetter(year)) + 1;

export async function runFrontEnd(
  ctx: GameContext,
  source: FileSource,
  startDrive: (opts: Omit<DriveOptions, 'onExit'>) => void,
  /**
   * Мережева гра (net/lobby.ts): лобі в екранах protocol/local/creategame/joingame; `screens` — відкрити ці екрани
   * одразу, без вступу (повернення із заїзду мережевої гри на тій самій сторінці).
   */
  more: { net?: FeNetFactory; screens?: string[] } = {},
): Promise<void> {
  ctx.setStatus('Завантаження меню…');
  initMusic(source);
  // Вступ inPC-av (25 МБ) читається заздалегідь, поки йде логотип EA, — інакше між ними ~3 с чорного екрана.
  // Прочитане віддається програвачу один раз і забувається (далі файл тримає кеш програвача).
  const early = new Map<string, Promise<Uint8Array>>();
  const preload = (path: string) => {
    if (!early.has(path)) early.set(path, source.read(path));
  };
  // Кадри меню малюються лише коли щось рухається (fe/view.ts): живий ролик — рух. `view` з'являється нижче.
  let animate: () => void = () => {};
  const playMad = moviePlayer({
    read: (path) => {
      const p = early.get(path);
      early.delete(path);
      return p ?? source.read(path);
    },
  });
  setMoviePlayer((path, opts) => {
    const h = playMad(path, opts);
    const frame = h.frame.bind(h);
    h.frame = () => {
      if (!h.ended) animate();
      return frame();
    };
    return h;
  });
  const start = (opts: Omit<DriveOptions, 'onExit'>) => {
    playSfx(SFX.start());
    stopMusic();
    stopOvalMovie();
    startDrive(opts);
  };
  const assets = new FeAssets(source);
  await assets.init();
  const strings = new FeStrings(assets.loc);
  const listFont = await assets.font(FONT_BUTTON);
  const smallFont = await assets.font(FONT_SMALL);
  // Вікно «так / ні» (0x5121b0): текст і кнопки.
  const [dialogFont, dialogButtonFont] = await Promise.all([assets.font('Univers10b.ffn'), assets.font('UniversC11m.ffn')]);
  /** Заголовки груп випадного списку (ера, клас) — Univers7b. */
  const tinyFont = await assets.font(FONT_TINY);
  /**
   * Вкладки епох над овалом на екранах кар'єри (знімки оригіналу: «CLASSIC ERA / 1950»): `careertabs.fsh` — три
   * бурштинові (255,187,0, α 0,2) трапеції-підсвітки, світиться ера кар'єри; підписи — festrings 521…523, рік — під
   * поточною. Положення — стик у стик над центром (за непрозорими краями картинок), *заміряно* на знімку.
   */
  const careerTabs = await assets.shapes('careertabs.fsh').catch(() => null);
  const TAB_X = [159, 263, 351];
  const TAB_TEXT_X = [213, 320, 427];
  const drawEraTabs = (g: CanvasRenderingContext2D) => {
    if (!cs || !careerTabs) return;
    g.save();
    g.beginPath();
    g.rect(0, 0, 640, 44);
    g.clip();
    const tab = careerTabs.get(Math.min(2, cs.era));
    if (tab) g.drawImage(tab.canvas, TAB_X[Math.min(2, cs.era)], 0);
    g.restore();
    ERAS.forEach((id, k) => {
      const t = strings.get(id);
      const on = k === cs!.era;
      smallFont.draw(g, t, Math.round(TAB_TEXT_X[k] - smallFont.measure(t) / 2), 5, on ? '#e8e8e8' : 'rgba(200,200,200,0.45)');
      if (on) {
        const y = String(careerYear(cs!, events, assets.cars));
        listFont.draw(g, y, Math.round(TAB_TEXT_X[k] - listFont.measure(y) / 2) + 1, 17, 'rgba(0,0,0,0.7)');
        listFont.draw(g, y, Math.round(TAB_TEXT_X[k] - listFont.measure(y) / 2), 16, '#e8c060');
      }
    });
  };
  const view = new FeView(ctx.overlay, () => listFont);
  animate = view.animate;
  // Кольори «як Direct3D» і в меню (кімнати, машина): без цього 3D проходило через sRGB і вицвітало (render/screenColors.ts).
  useScreenColors(ctx.renderer);
  const car3d = new Car3d(ctx.renderer, source);
  const car3dB = new Car3d(ctx.renderer, source);
  // 3D-кімната за овалом (room= макета); ролик кімнати перемоги — завжди er1 (look.md §6н).
  const menuRoom = new MenuRoom(ctx.renderer, source);
  menuRoom.movieFrame = () => ovalMovie(1)?.frame() ?? null;
  // Гараж: дверцята, капот, багажник і лупа салону — курсори й натискання поза кнопками (look.md §10ж).
  attachGarage(view, menuRoom, source);
  // Салон: стрілки ◀ ▶ (DEALERCARINC/DEC) і свайп по кімнаті (на телефоні) — сусідня машина з перельотом.
  const stepDealer = (d: -1 | 1) => {
    const n = dealerList().length;
    if (n) select('DealerCar.Car', (dealerIdx + (d > 0 ? 1 : n - 1)) % n);
  };
  menuRoom.onSwipe = (d) => {
    if (current !== 'dealer') return;
    playSfx(SFX.press);
    stepDealer(d);
  };
  // Налагодження: window.nfs5menu.room — кімната (id, frameMs, render), view.rect — прямокутник сцени.
  (window as unknown as { nfs5menu: unknown }).nfs5menu = { room: menuRoom, renderer: ctx.renderer, rect: () => view.rect, view, stats: () => assets.stats() };
  // Кімната меню — на весь екран (як заїзд); макет лишається 4:3 по центру.
  view.fullBleed = () => menuRoom.id !== null && !intro;
  // Бічні кнопки телефона — лише в меню: під час вступних роликів їх немає (з'являються після заставки).
  // Вступ (ролики на весь екран) — оголошено тут: кадр меню може прийти раніше, ніж код нижче дійде до вступу.
  let intro: ReturnType<typeof fullscreenMovies> = null;
  const railsWanted = view.railsWanted;
  view.railsWanted = () => !intro && railsWanted();
  // Вступні ролики — на весь екран у власних пропорціях (view.cover), не в сцену 640×480.
  let introFrame: CanvasImageSource | null = null;
  view.cover = () => (intro ? introFrame : undefined);
  /** Салон: номер машини, з яким кімната бачила її востаннє (для напрямку переїзду). */
  let roomDealerIdx = -1;
  /** Машина, для якої записано `roomDealerIdx` (переїзд рахується, коли в кімнату приходить нова). */
  let roomDealerCar: unknown = null;
  // Повтори заїздів (loadreplay.lay): список ReplayMeta (найновіші першими) і вибраний рядок.
  let replays: ReplayMeta[] = [];
  let replayIdx = 0;
  // Вітрина (showcase.lay): машина, тексти її .loc (Showcase.Text(N)) і відкрита вкладка (назва макета панелі).
  let showcaseCar: CarRecord | undefined;
  let showcaseLoc: Loc | null = null;
  let showcaseTab = 'general';
  /**
   * Макет вітрини: панелі в оригіналі — RADIOGROUP (`showcasetabs`) і PANEL (`general` тощо) поверх showcase.lay.
   * Тут — один макет: кнопки вкладок (TABBUTTON → GOTOBUTTON з callback `SHOWCASETAB:<панель>`), відкрита панель і решта.
   */
  const showcaseLayout = async (base: Layout): Promise<Layout> => {
    const [tabs, panel] = await Promise.all([assets.layout('showcasetabs'), assets.layout(showcaseTab)]);
    const tabItems = tabs.items
      .filter((i) => i.id === 'NFS5.TABBUTTON')
      .map((i) => ({
        ...i,
        id: 'NFS5.GOTOBUTTON',
        props: new Map([...i.props, ['callback', `SHOWCASETAB:${i.name.replace(/^ID_/, '').replace(/_button$/, '')}`], ['destination', '']]),
      }));
    const panelItems = panel.items.filter((i) => i !== panel.screen && i.id !== 'REAL.BLACK_640x480' && i.id !== 'NFS5.HEADER');
    return { screen: base.screen, items: [...tabItems, ...panelItems, ...base.items.filter((i) => i.id !== 'NFS5.RADIOGROUP' && i.id !== 'NFS5.PANEL')] };
  };
  ctx.setStatus(null);

  const s = load();
  // Дах кабріолета в гаражі: стан на старті й перемикання кліком — параметр `Car.Roof` (0x4bfdc0, 0x4c0f8b).
  menuRoom.roof = {
    get: () => s.roof !== 0,
    set: (down) => {
      s.roof = down ? 1 : 0;
      save(s);
    },
  };
  initSfx(source, s.soundVolume);
  const models = new Set<string>(NFS5_CARS.map((c) => c.toLowerCase()));
  const cars: CarRecord[] = playerCars(assets.cars).filter((c) => models.has(c.crp.toLowerCase()));
  const tracks: TrackRecord[] = assets.tracks.filter((t) => t.file !== 'skidpad');
  // Швидка гонка й нокаути: заводські записи груп 0 і 2 за ерою, класом і роком (0x4f3e40). Гараж профілю перед ними
  // (zMergedList, «OWNED») — ще ні.
  const quickCars: CarRecord[] = quickRaceCars(assets.cars).filter((c) => models.has(c.crp.toLowerCase()));
  const carIndex = () => Math.max(0, quickCars.findIndex((c) => c.id === s.car));
  /** Машини гаража профілю з моделями порту: номер у `garage`, запис, машина — за ерою й класом, як заводські. */
  const ownedList = () =>
    byEraClass(
      (cs?.garage ?? []).flatMap((o, i) => {
        const c = assets.cars.find((r) => r.id === o.carId);
        return c && models.has(c.crp.toLowerCase()) ? [{ i, o, c }] : [];
      }),
      (x) => x.c,
    );
  /** Вибрана в швидких перегонах машина з гаража (немає — заводська). */
  const pickedOwned = () => (s.owned !== undefined && s.owned !== null ? ownedList().find((x) => x.i === s.owned) : undefined);
  const car = () => pickedOwned()?.c ?? quickCars[carIndex()];
  // «Авто суперників» (race/opponentPick.ts): 0…4 — правила оригіналу (ера/клас машини гравця), далі — конкретна машина.
  const oppPool = opponentPool(assets.cars, (m) => models.has(m));
  const oppPick = (n = OPPONENT_SLOTS): { opponentCarId?: number; opponentCars?: number[] } => {
    const k = s.opponentCar, rules = OPPONENT_RULES.length;
    if (k >= rules) return quickCars[k - rules] ? { opponentCarId: quickCars[k - rules].id } : {};
    return k > 0 ? { opponentCars: pickOpponentCars(OPPONENT_RULES[k], car(), oppPool, n) } : {};
  };
  /** Колір кузова машини з гаража — квадратик у списку (0x4f5d10). */
  const ownedBody = (o: OwnedCar, c: CarRecord) =>
    o.custom?.body !== undefined ? `#${o.custom.body.toString(16).padStart(6, '0')}` : (() => {
      const b = (c.palette[o.color] ?? c.palette[0])?.body;
      return b ? `rgb(${b.r},${b.g},${b.b})` : undefined;
    })();
  /**
   * Розкритий список машин (0x4f3510 / 0x4f5d10): рік окремою колонкою, заголовки ер і класів; частини — `title`
   * («OWNED» / «FACTORY STOCK» злитого списку, 0x4f4ad0), у машин гаража — квадратик кольору. Закрите поле — модель.
   */
  const carsChoice = (parts: { title?: string; cars: CarRecord[]; marks?: (string | undefined)[] }[], index: number, lead: string[] = []): Choice => {
    const headers: { at: number; text: string; sub?: boolean }[] = [];
    const yr = (c: CarRecord) => (/^'\d\d/.test(c.name) ? c.name.slice(0, 3) : '');
    const labels = [...lead];
    const years = lead.map(() => '');
    const short = [...lead];
    const marks: (string | undefined)[] = lead.map(() => undefined);
    for (const part of parts) {
      const at0 = labels.length;
      if (part.title) headers.push({ at: at0, text: part.title });
      part.cars.forEach((c, i) => {
        const p = part.cars[i - 1];
        if (!p || p.era !== c.era) headers.push({ at: at0 + i, text: strings.get(c.era) });
        if (!p || p.era !== c.era || p.klass !== c.klass) headers.push({ at: at0 + i, text: strings.get(c.klass), sub: true });
        labels.push(yr(c) ? c.name.slice(3).trim() : c.name);
        years.push(yr(c));
        short.push(c.model || c.name);
        marks.push(part.marks?.[i]);
      });
    }
    return { labels, years, short, headers, index, ...(marks.some(Boolean) ? { marks } : {}) };
  };
  const quickChoice = (list: CarRecord[], index: number, lead: string[] = []): Choice => carsChoice([{ cars: list }], index, lead);
  const trackIndex = () => Math.max(0, tracks.findIndex((t) => t.file === s.track));
  const trackName = (t: TrackRecord) => strings.get(t.nameId);
  const trackByFile = (f: string) => assets.tracks.find((t) => t.file === f.toLowerCase());
  const trackById = (id: number) => assets.tracks.find((t) => t.id === id);
  const trackLabel = (f: string) => {
    const t = trackByFile(f);
    return t ? trackName(t) : f;
  };

  // Гравці (слоти збережень, fe/profiles.ts): у кожного — своя кар'єра й Factory Driver.
  const profile = (): Profile | null => currentProfile(loadPlayers());
  const playerName = () => profile()?.name ?? '';

  // Кар'єра «Еволюція»: події nfs5.trn і стан вибраного гравця (fe/career.ts).
  const events: TrnEvent[] = parseTrn(await assets.read('Data', 'nfs5.trn'));
  let cs: CareerState | null = loadCareer();
  // Factory Driver: завдання nfs5.fac і стан гравця (fe/factory.ts).
  const missions: FacMission[] = parseFac(await assets.read('Data', 'nfs5.fac'));
  let fs: FactoryState | null = profile()?.factory ?? null;
  const saveFactory = () => {
    const f = fs;
    if (f) updateProfile((p) => (p.factory = f));
  };
  // Нокаут: поточна серія (fe/knockout.ts).
  let ko: KnockoutState | null = loadKnockout();
  // Повернення з заїзду, запущеного з меню, — зарахувати результат і відкрити екран режиму.
  let backTo: 'career' | 'factory' | 'knockout' | null = null;
  if (ko && settleKnockout(ko, trackLabel)) backTo = 'knockout';
  else if (fs && settleMission(fs, missions, formatTime)) backTo = 'factory';
  else if (cs && settlePending(cs, events, assets.cars, trackLabel, assets.parts)) backTo = 'career';
  if (ko) saveKnockout(ko);
  if (fs) saveFactory();
  if (cs) saveCareer(cs);
  /** Після зміни гравця — його кар'єра й Factory Driver. */
  const reloadPlayer = () => {
    s.owned = null;
    cs = loadCareer();
    fs = profile()?.factory ?? null;
  };
  /** Тип списку подій: 0 — турніри ер, 1 — клубні події. */
  let evType = cs && CLUBS.includes(events[cs.selected]?.era as 524) ? 1 : 0;
  const eventList = () => (cs ? visibleEvents(cs, events).filter((e) => (CLUBS.includes(e.era as 524) ? 1 : 0) === evType) : []);
  const selEvent = (): TrnEvent | null => {
    const list = eventList();
    const next = cs ? nextEvent(cs, events) : null;
    return list.find((e) => e.index === cs?.selected) ?? (next && list.includes(next) ? next : null)
      ?? list.find((e) => cs && isOpen(cs, events, e) && !(cs.completed[e.index] > 0)) ?? list[0] ?? null;
  };
  const carById = (id: number) => assets.cars.find((c) => c.id === id);
  /** «Клас» салону й ринку, як «Modern 3» / «Classic 2» оригіналу: ера (521…523) і номер класу (501…503 — 3…1). */
  const classListing = (c: CarRecord) => {
    const era = OWN.eraShort[c.era - 521] ?? strings.get(c.era);
    return c.klass >= 501 && c.klass <= 503 ? `${era} ${504 - c.klass}` : `${era}, ${strings.get(c.klass).toLowerCase()}`;
  };
  /** Гараж профілю за ерою, класом і роком (`i` — номер у `garage`; машин, яких немає в nfs5.car, у списку немає). */
  const garageOrder = () =>
    byEraClass(
      (cs?.garage ?? []).flatMap((o, i) => {
        const c = carById(o.carId);
        return c ? [{ i, o, c }] : [];
      }),
      (x) => x.c,
    );
  /** Під поточним екраном — мережеве лобі (гараж, фарбування, опції… відкриті з нього). */
  const inLobby = () => stack.some((n) => n === 'mpcreate' || n === 'mpjoin');
  /**
   * Гараж, відкритий з мережевого лобі, показує вибір лобі — злитий список «ВЛАСНІ»/«ЗАВОДСЬКІ» (`zMergedList`), а не
   * лише машини кар'єри: заводську теж вибирають, бачачи її. Вибрано заводську — дії з власною машиною недоступні.
   */
  const lobbyFactory = () => inLobby() && !pickedOwned();
  const ownedCar = () => (cs && cs.current >= 0 && !lobbyFactory() ? cs.garage[cs.current] : undefined);
  const ownedRec = () => {
    const o = ownedCar();
    return o ? carById(o.carId) : undefined;
  };
  // Знос і ремонт (fe/repair.ts): прапорці QUICKFIX.<група> екрана ремонту, деталі й рік для цін.
  const quickfix = new Set<Group | 'OVERALL'>();
  const stock = stockParts(events);
  // Деталі для фізики їзди (`DriveOptions.parts`, `opponentParts`; «Їзда», physics/parts.ts): увесь встановлений набір.
  // Поле з'являється в DriveOptions гілки «Їзди» — тут об'єкт без типу поля, щоб збиралося й до злиття.
  const partsOption = (c: CarRecord, ids?: number[]): { parts?: number[] } => {
    const l = driveParts(c, ids, assets.parts, stock);
    return l.length ? { parts: l } : {};
  };
  // Набір k-го суперника — лише коли його машина та сама, що в записі події (підмінена випадковою — без деталей).
  const opponentPartsOption = (e: TrnEvent, cars: number[]): { opponentParts?: number[][] } => {
    const l = cars.map((id, k) => (e.rivals[k]?.car === id ? e.rivals[k].parts.slice(0, 20) : []));
    return l.some((x) => x.length) ? { opponentParts: l } : {};
  };
  const ownedParts = () => {
    const c = ownedRec();
    return c ? installedParts(c, ownedCar()?.parts, assets.parts, stock) : [];
  };
  /** Деталі для показу (список «встановлено», модель): без позиченого набору моделям без деталей у nfs5.prt (959, 928). */
  const shownParts = () => {
    const c = ownedRec();
    return c ? valueParts(c, ownedCar()?.parts, assets.parts, stock) : [];
  };
  /** Деталі машини гаража для вартості (`0x4f8e50`): встановлені й заводські. */
  const carPartsOf = (o: OwnedCar) => {
    const c = carById(o.carId);
    return c ? { installed: valueParts(c, o.parts, assets.parts, stock), stock: valueParts(c, undefined, assets.parts, stock) } : undefined;
  };
  // Покращення (parts.lay, fe/upgrades.ts): дерево «деталі для машини» / «склад деталей» (як в оригіналі — групи
  // двигун … кузов, гілки згортаються), вибрана деталь, список угод (купівля — мінус, продаж зі складу — плюс).
  type Deal = { p: PartRecord; sell: boolean };
  let partSel: { src: 'shop' | 'inv'; id: number } | null = null;
  let cart: Deal[] = [];
  let cartSel = -1;
  let shopOpen = false;
  let invOpen = false;
  /** Вибрана деталь у списку налаштувань (`Parts.InstallList`). */
  let setupSel: number | null = null;
  let partMapC: Map<number, PartRecord> | null = null;
  const partMap = () => (partMapC ??= new Map(assets.parts.map((p) => [p.id, p])));
  const sget = (id: number) => strings.get(id);
  /** Увесь склад гравця без «Body» (гілка «склад деталей» крамниці, `0x518b80`: без фільтра за машиною). */
  const storeParts = () => (cs?.parts ?? []).map((id) => partMap().get(id)).filter((p): p is PartRecord => !!p && !isBodyStub(p));
  /** Склад гравця — деталі зі списку сумісних вибраної машини (налаштування, `0x517f70`). */
  const spareParts = () => {
    const c = ownedRec();
    return c ? storeParts().filter((p) => fitsCar(c, p)) : [];
  };
  const pstock = (): PartStock => ({ installed: ownedParts().map((p) => p.id), spare: cs?.parts ?? [] });
  const isSpare = (id: number) => (cs?.parts ?? []).includes(id);
  const ownsPart = (id: number) => isSpare(id) || ownedParts().some((p) => p.id === id);
  const selPart = () => (partSel ? partMap().get(partSel.id) ?? null : null);
  const setupPart = () => (setupSel !== null && ownsPart(setupSel) ? partMap().get(setupSel) ?? null : null);
  const setStock = (st: PartStock) => {
    const o = ownedCar();
    if (!o) return;
    o.parts = st.installed;
    if (!cs) return;
    if (st.spare.length) cs.parts = st.spare;
    else delete cs.parts;
  };
  const partShop = () => {
    const c = ownedRec();
    return c ? shopParts(c, assets.parts, repairYear()) : [];
  };
  const partPrice = (p: PartRecord) => inflatedPrice(p, repairYear());
  const partSell = (p: PartRecord) => partSellPrice(partPrice(p));
  const dealPrice = (d: Deal) => (d.sell ? partSell(d.p) : -partPrice(d.p));
  const cartTotal = () => cart.reduce((t, d) => t + dealPrice(d), 0);
  const signed = (v: number) => (v < 0 ? `-${money(-v)}` : money(v));
  /** Чи доступна кнопка екрана «деталі» (`callback`, `destination`). */
  const partsButtonOn = (cb: string, dest: string): boolean => {
    const p = selPart();
    if (cb === 'BUYPARTCALLBACK') return partSel?.src === 'shop' && !!p && !ownsPart(p.id) && !cart.some((d) => d.p.id === p.id);
    if (cb === 'SELLPARTCALLBACK') return partSel?.src === 'inv' && !!p && isSpare(p.id) && !cart.some((d) => d.p.id === p.id);
    if (dest === 'partsdesc.lay') return !!p;
    if (cb === 'REMOVEITEMCALLBACK') return cartSel >= 0 && cartSel < cart.length;
    if (cb === 'CLEARLISTCALLBACK' || cb === 'PURCHASECALLBACK') return cart.length > 0;
    return true;
  };
  /** Кнопки налаштувань: «встановити» — вибрана деталь зі складу; «зняти» — встановлена необов'язкова; опис — будь-яка. */
  const setupButtonOn = (it: LayItem): boolean => {
    const p = setupPart();
    if (it.name === 'ID_INSTALLBUTTON') return !!p && isSpare(p.id);
    if (it.name === 'ID_UNINSTALLBUTTON') return !!p && !isSpare(p.id) && !isRequired(p);
    if (it.name === 'ID_PARTSDESC') return !!p;
    if (it.props.get('callback') === 'LOADSETTINGS') return !!ownedCar()?.savedTuning;
    return true;
  };
  /** Вживані: панель стану (`usedcardamage.lay`) чи деталей (`usedcarparts.lay`), як перемикають кнопки оригіналу. */
  let usedView: 'damage' | 'parts' = 'damage';
  /** Елементи вставлених панелей вживаних → панель. */
  const usedPanelOf = new Map<LayItem, 'damage' | 'parts'>();
  const usedPanelsAdded = new WeakSet<object>();
  const repairYear = () => (cs ? careerYear(cs, events, assets.cars) : 1950);
  /** `OwnedCars.Car(<ГРУПА>DAMAGE[COST])` (і `UsedCar.Car(…)` — машина ринку): стан 0…100 чи ціна ремонту. */
  const damageWatch = (acc: string): { cond: number; cost: number } | null => {
    const m = /^(OwnedCars|UsedCar)\.Car\((\w+?)DAMAGE(COST)?\)$/.exec(acc);
    if (!m) return null;
    const used = m[1] === 'UsedCar';
    const wear = used ? usedCar()?.wear : ownedCar()?.wear;
    const c = used ? usedRec() : ownedRec();
    if (!c || (used ? !usedCar() : !ownedCar())) return null;
    const g = m[2] as Group | 'OVERALL';
    if (g !== 'OVERALL' && !GROUPS.includes(g)) return null;
    const own = used ? installedParts(c, undefined, assets.parts, stock) : ownedParts();
    const d = g === 'OVERALL' ? overallDamage(wear) : groupDamage(wear, g);
    const cost = g === 'OVERALL' ? totalCost(wear, ['OVERALL'], own, repairYear()) : repairCost(wear, g, own, repairYear());
    return { cond: 100 - d, cost };
  };
  /** Заїзд, який показує екран «заїзди події» (-1 — поточний заїзд активної події чи перший). */
  let raceView = -1;
  const viewRace = (e: TrnEvent) =>
    raceView >= 0 && raceView < e.races.length ? raceView : cs?.active?.event === e.index ? cs.active.race : 0;
  let dealerIdx = 0;
  // Вживані машини (usedcars.lay, fe/usedCars.ts): вибрана машина ринку.
  let usedIdx = 0;
  const usedList = () => cs?.market ?? [];
  const usedCar = () => usedList()[Math.min(usedIdx, usedList().length - 1)];
  const usedOrder = () => marketOrder(usedList(), carById);
  /** Ціни ринку — вартість на поточний рік (`repriceMarket`). */
  const refreshMarket = () => {
    if (cs?.market) repriceMarket(cs.market, assets.cars, repairYear(), (c, ids) => valueParts(c, ids, assets.parts, stock));
  };
  const usedRec = () => {
    const u = usedCar();
    return u ? carById(u.carId) : undefined;
  };
  let dealerColor = 0;
  /** Колір салону машини в салоні Porsche (`DealerCar.IntColour`, список +0x528 `nfs5.car`). */
  let dealerInt = 0;
  const dealerList = () => (cs ? dealerCars(cs, events, cars) : []);
  const dealerCar = () => {
    const l = dealerList();
    return l[Math.min(dealerIdx, l.length - 1)];
  };
  /** Складність події за силою суперників заїздів (*гіпотеза*: 0.5…1.0 → 0…3). */
  const eventSkill = (e: TrnEvent) => e.races.reduce((a, r) => a + r.skill, 0) / e.races.length;
  const skillLevel = (k: number) => (k < 0.65 ? 0 : k < 0.8 ? 1 : k < 0.95 ? 2 : 3);
  const raceLabel = (e: TrnEvent, k: number) => {
    const r = e.races[k];
    const t = trackById(r.track);
    return `${k + 1}. ${t ? trackName(t) : r.track}${r.reverse ? `, ${OWN.backward}` : ''}${r.laps ? `, ${r.laps} кола` : ''}`;
  };
  const carLabel = (c: CarRecord) => c.name;
  /** Друга машина порівняння. */
  const car2 = () => cars.find((c) => c.id === s.compareCar) ?? cars[(cars.indexOf(car()) + 1) % cars.length];

  // Технічні дані машин (тексти FEData/Locale/<locFile>.loc) — для порівняння; вантажаться всі разом при вході.
  const specs = new Map<number, CarSpecs>();
  let specsLoading: Promise<void> | null = null;
  const loadSpecs = () =>
    (specsLoading ??= Promise.all(
      cars.map(async (c) => {
        const d = await assets.read('Locale', `${c.locFile}.loc`).catch(() => null);
        if (d) specs.set(c.id, carSpecs(parseLoc(d)));
      }),
    ).then(() => {}));
  /** Рядки порівняння (k — номер рядка макета): значення для показу й «краще — більше» для смужки. */
  const METRICS: ((x: CarSpecs) => number | null)[] = [
    (x) => x.accel,
    (x) => (x.topSpeed == null ? null : x.topSpeed * 1.609),
    (x) => x.power,
    (x) => (x.torque == null ? null : x.torque * 1.356),
    (x) => (x.power == null || !x.mass ? null : (x.power / x.mass) * 1000),
  ];
  const metric = (src: string): { v: number; level: number } | null => {
    const m = /^(\d)CarCompareCar([12])$/.exec(src);
    if (!m) return null;
    const k = Number(m[1]);
    const c = m[2] === '1' ? car() : car2();
    const x = specs.get(c.id);
    const v = x ? METRICS[k]?.(x) : null;
    if (v == null) return null;
    const all = [...specs.values()].map((y) => METRICS[k](y)).filter((u): u is number => u != null && u > 0);
    // Розгін: менше — краще (смужка = найкращий / цей); решта — частка від найбільшого серед машин гравця.
    const level = k === 0 ? Math.min(...all) / v : v / Math.max(...all);
    return { v, level };
  };

  const clrCache = new Map<string, Promise<Paint[]>>();
  const carPaints = (crp: string) => {
    let p = clrCache.get(crp.toLowerCase());
    if (!p) {
      p = source.read(`CarModel/${crp}.clr`).then((d) => paints(parseClr(d))).catch(() => []);
      clrCache.set(crp.toLowerCase(), p);
    }
    return p;
  };
  /**
   * Фарба 3D-машини за оригіналом (render/carPaint.ts): кузов — секція `.clr` кольору (чи палітра `nfs5.car`, якщо
   * `.clr` немає), смуги 1/2 і салон — вибрані у фарбуванні кольори палітри, пакет смуг, номерний знак — ім'я гравця.
   */
  const rgbOf = (c: { r: number; g: number; b: number } | undefined) => (c ? { r: c.r, g: c.g, b: c.b } : undefined);
  const carPaint = (c: CarRecord, color: number, o?: OwnedCar | null, custom?: number | null, interior = 0): CarPaint | null => {
    const pal = c.palette;
    const base = pal[Math.max(0, Math.min(color, pal.length - 1))];
    const own = o?.custom;
    const bodyV = custom ?? own?.body;
    const body = bodyV !== undefined && bodyV !== null ? intRgb(bodyV) : rgbOf(base?.body);
    if (!body) return null;
    const license = plateText(profile()?.name);
    // Без машини гаража (швидкі перегони, салон, тест-драйв): S1/S2 і салон — запис палітри 0, без смуг і номера
    // (0x4ee3b0: пакет 0, номер −1) — смуги й номер вибираються лише у фарбуванні кар'єри.
    if (!o) {
      const p0 = pal[0];
      return { colors: [body, rgbOf(p0?.s1) ?? body, rgbOf(p0?.s2) ?? body, rgbOf(c.interior[interior] ?? c.interior[0]) ?? body], package: 0, license, raceNumber: null };
    }
    const s1 = own?.s1 !== undefined ? intRgb(own.s1) : rgbOf(pal[o.s1 ?? color]?.s1) ?? body;
    const s2 = own?.s2 !== undefined ? intRgb(own.s2) : rgbOf(pal[o.s2 ?? color]?.s2) ?? body;
    const int = own?.int !== undefined ? intRgb(own.int) : rgbOf(c.interior[o.interior ?? 0]) ?? body;
    return { colors: [body, s1, s2, int], package: o.pkg ?? 0, license, raceNumber: o.decal ?? null };
  };
  /** Фарба машини швидких перегонів: машина з гаража — своя (колір, смуги, номер), заводська — вибраний колір. */
  const quickPaint = (): CarPaint | null => {
    const po = pickedOwned();
    return po ? carPaint(po.c, po.o.color, po.o) : carPaint(car(), s.color, null, s.customColor);
  };
  /** Фарба для заїзду (app.ts → `&paint=`): кольори, смуги, номер. */
  const drivePaint = (p: CarPaint | null): { paint?: DrivePaint } =>
    p?.colors && p.colors.length >= 4 ? { paint: { colors: p.colors.slice(0, 4), package: p.package ?? 0, raceNumber: p.raceNumber ?? null } } : {};

  /**
   * Списки кольорів ColorBox (fe/paint.ts): палітра `nfs5.car`, «custom...» і власні кольори гравця. Поле — що
   * показує й куди пише кожен список.
   */
  let colorSlots: ColorSlots = normSlots(profile()?.colors ?? s.colorSlots);
  const reloadSlots = () => (colorSlots = normSlots(profile()?.colors ?? s.colorSlots));
  const saveSlots = () => {
    const pl = loadPlayers();
    const p = currentProfile(pl);
    if (p) {
      p.colors = colorSlots.slice();
      savePlayers(pl);
    } else {
      s.colorSlots = colorSlots.slice();
      save(s);
    }
  };
  interface ColorField {
    palette: Rgb[];
    custom: boolean;
    get(): { index: number; rgb?: number | null };
    setIndex(i: number): void;
    setRgb(v: number): void;
  }
  const ownedColor = (key: 'body' | 's1' | 's2' | 'int', list: (c: CarRecord) => Rgb[], idx: (o: OwnedCar) => number, setIdx: (o: OwnedCar, i: number) => void): ColorField | null => {
    const c = ownedRec();
    const o = ownedCar();
    if (!c || !o) return null;
    const write = () => cs && saveCareer(cs);
    return {
      palette: list(c),
      custom: true,
      get: () => ({ index: idx(o), rgb: o.custom?.[key] }),
      setIndex: (i) => {
        setIdx(o, i);
        if (o.custom) delete o.custom[key];
        write();
      },
      setRgb: (v) => {
        o.custom = { ...o.custom, [key]: v };
        write();
      },
    };
  };
  const colorField = (acc: string): ColorField | null => {
    switch (acc) {
      case 'GenericCar.Colour':
        return {
          palette: car().palette.map((p) => p.body),
          custom: true,
          get: () => ({ index: s.color, rgb: s.customColor }),
          setIndex: (i) => {
            s.color = i;
            s.customColor = null;
            save(s);
          },
          setRgb: (v) => {
            s.customColor = v;
            save(s);
          },
        };
      case 'DealerCar.Colour': {
        const c = dealerCar();
        if (!c) return null;
        return { palette: c.palette.map((p) => p.body), custom: false, get: () => ({ index: dealerColor }), setIndex: (i) => (dealerColor = i), setRgb: () => {} };
      }
      case 'DealerCar.IntColour': {
        const c = dealerCar();
        if (!c) return null;
        return { palette: c.interior, custom: false, get: () => ({ index: dealerInt }), setIndex: (i) => (dealerInt = i), setRgb: () => {} };
      }
      case 'OwnedCar.ExtColour':
        return ownedColor('body', (c) => c.palette.map((p) => p.body), (o) => o.color, (o, i) => (o.color = i));
      case 'OwnedCar.S1Colour':
        return ownedColor('s1', (c) => c.palette.map((p) => p.s1), (o) => o.s1 ?? o.color, (o, i) => (o.s1 = i));
      case 'OwnedCar.S2Colour':
        return ownedColor('s2', (c) => c.palette.map((p) => p.s2), (o) => o.s2 ?? o.color, (o, i) => (o.s2 = i));
      case 'OwnedCar.IntColour':
        return ownedColor('int', (c) => c.interior, (o) => o.interior ?? 0, (o, i) => (o.interior = i));
    }
    return null;
  };
  /** Картинка площини відтінок×насиченість редактора (`COLB`, `FEData/Art/weeicons.fsh`). */
  let colorPlane: HTMLCanvasElement | null = null;
  let weeIcons: FeShapes | null = null;
  const weeIcon = (name: string) => {
    const i = weeIcons ? weeIcons.fsh.images.findIndex((im) => im.name === name) : -1;
    return i >= 0 ? weeIcons!.get(i)?.canvas ?? null : null;
  };
  void assets.shapes('weeicons.fsh').then((sh) => {
    weeIcons = sh;
    const im = sh.fsh.get('COLB');
    if (im) colorPlane = imageCanvas(im);
  }).catch(() => {});
  /** Пункт списку кольорів: палітра, власний колір або редактор «custom...» під полем `it`. */
  const pickListColor = (it: LayItem, acc: string, i: number): void => {
    const f = colorField(acc);
    if (!f) return;
    const p = pickColor(i, f.palette.length, colorSlots);
    if (p.kind === 'palette') return f.setIndex(p.index);
    if (p.kind === 'slot') return f.setRgb(p.rgb);
    reloadSlots();
    const prev = f.get();
    const [x, y] = layPair(it, 'pos') ?? [0, 0];
    const cur = prev.rgb ?? rgbInt(f.palette[Math.max(0, Math.min(f.palette.length - 1, prev.index))] ?? { r: 128, g: 128, b: 128 });
    view.openModal(new ColorEditor({
      field: { x, y, w: layNum(it, 'width', 162), h: layNum(it, 'height', 18) },
      title: strings.get(610), ok: strings.get(702), cancel: strings.get(703),
      color: cur, slots: colorSlots, plane: colorPlane, titleFont: smallFont, buttonFont: listFont,
      apply: (v) => {
        f.setRgb(v);
        saveSlots();
      },
      revert: () => {
        if (prev.rgb !== undefined && prev.rgb !== null) f.setRgb(prev.rgb);
        else f.setIndex(prev.index);
        saveSlots();
      },
      close: () => view.closeModal(),
      sound: () => playSfx(SFX.press),
    }));
  };
  // Колір — номер у палітрі `nfs5.car` вибраної машини: поза палітрою — перший.
  const refreshPaints = async () => {
    if (s.color >= car().palette.length) s.color = 0;
  };
  await refreshPaints();
  const refreshDealerPaints = async () => {
    const c = dealerCar();
    if (c && dealerColor >= c.palette.length) dealerColor = 0;
    if (c && dealerInt >= c.interior.length) dealerInt = 0;
  };
  const selEventFresh = () => {
    if (cs) cs.selected = -1;
    return selEvent();
  };

  // Фон овалу (замість відео `demoloop`): картинка ери вибраної машини, варіант 1 чи 2.
  const variant = 1 + Math.floor(Math.random() * 2);
  const eraShapes = new Map<string, Promise<FeShapes>>();
  let eraReady: { letter: string; shapes: FeShapes } | null = null;
  const loadEra = (letter: string) => {
    if (!eraShapes.has(letter)) eraShapes.set(letter, assets.shapes(`${letter}${variant}.fsh`));
    void eraShapes.get(letter)!.then((sh) => {
      if (eraLetter(car().year) === letter) eraReady = { letter, shapes: sh };
    });
  };
  loadEra(eraLetter(car().year));

  // Логотипи машин і карти трас — підвантажуються на льоту.
  const logos = new Map<string, FeShapes | null>();
  const getShapes = (name: string, dir = 'Art'): FeShapes | null => {
    const key = `${dir}/${name}`.toLowerCase();
    if (!logos.has(key)) {
      logos.set(key, null);
      void assets.shapes(name, dir).then((sh) => logos.set(key, sh)).catch(() => {});
    }
    return logos.get(key) ?? null;
  };

  /** Синтетична кнопка (власний пункт меню в стилі GOTOBUTTON). */
  const ownButton = (name: string, x: number, y: number, w: number): LayItem => ({
    index: 900, id: 'NFS5.GOTOBUTTON', name,
    props: new Map([['pos', `${x},${y}`], ['width', String(w)], ['height', '18'], ['maincolor', '0xFFBC0000'], ['hovercolor', '0xffffBB00']]),
  });
  const FREE = ownButton('ID_OWN_FREERIDE', 243, 230, 152);
  /** Вибір завдання на екрані «заводський пілот» — на вільній сходинці 428,95 (як ComboBoxSlider). */
  const MISSION_PICK: LayItem = {
    index: 902, id: 'NFS5.ComboBoxSlider', name: 'ID_OWN_MISSION',
    props: new Map([['pos', '428,95'], ['width', '162'], ['height', '18'], ['accessor', 'Factory.Mission'], ['stringID', '0']]),
  };
  const KO_NEW = ownButton('ID_OWN_KONEW', 9, 143, 152);
  /** «профіль з файлу…» на екрані гравців (selectname) — імпорт `SaveData/*.sav` оригіналу (*власний пункт*). */
  const SAV_IMPORT = ownButton('ID_OWN_SAVIMPORT', 9, 344, 152);
  /** «профіль у файл…» — експорт вибраного гравця в `.sav` оригіналу (*власний пункт*). */
  const SAV_EXPORT = ownButton('ID_OWN_SAVEXPORT', 9, 368, 152);

  // Factory Driver: вибране завдання, хто дає брифінг, команда (профілі 3501…: ім'я, посада, вік, опис).
  const mission = (): FacMission | null => (fs ? missions[Math.min(fs.selected, missions.length - 1)] ?? null : null);
  const missionTitle = (m: FacMission) => strings.get(m.briefId + 1);
  /** Обличчя `FactoryPeople.fsh` для профілів команди 0…5 (Дітер, Біллі, Франк, Стефані, Клаус, Рольф). */
  const TEAM_FACE = [2, 0, 3, 1, 4, 5];
  const TEAM = ['Dieter', 'Billy', 'Frank', 'Stephanie', 'Klaus', 'Rolf'];
  /**
   * Хто дає брифінг: в оригінальному тексті «I'm Frank» / «Klaus and I» тощо, інакше Дітер (керівник команди) —
   * *гіпотеза*: поля оповідача в `nfs5.fac` не знайдено.
   */
  const narrator = (m: FacMission): number => {
    const en = assets.loc.get(m.briefId) ?? '';
    // «Thanks for helping me out on that bet with Frank» — Стефані.
    if (/bet with Frank/.test(en)) return 3;
    const k = TEAM.findIndex((n) => new RegExp(`I[’']m ${n}\\b|${n} and I\\b`).test(en));
    return k >= 0 ? k : 0;
  };
  let teamIdx = 0;
  /** Машина-нагорода, яку показує екран FactoryVictory. */
  const prizeCar = () => (fs?.prizes[0] !== undefined ? carById(fs.prizes[0]) : undefined);

  /** Список машин гаража, відкритого з мережевого лобі, — злитий, як у самому лобі. */
  const listAcc = (acc: string) => {
    const base = acc.replace(/\(.*\)$/, '');
    return base === 'OwnedCars.Car' && current === 'garage' && inLobby() ? 'zMergedList.Car' : base;
  };
  const choice = (acc: string): Choice | null => {
    const base = listAcc(acc);
    switch (base) {
      case 'zMergedList.Car': {
        // Злитий список (0x4f45c0): спершу машини гаража профілю («OWNED», зі своєю фарбою), далі заводські.
        const own = ownedList();
        const po = pickedOwned();
        const idx = po ? own.findIndex((x) => x.i === po.i) : own.length + carIndex();
        if (!own.length) return quickChoice(quickCars, carIndex());
        return carsChoice([
          { title: strings.get(570), cars: own.map((x) => x.c), marks: own.map((x) => ownedBody(x.o, x.c)) },
          { title: strings.get(571), cars: quickCars },
        ], idx);
      }
      case 'GenericCar.Car':
        return quickChoice(quickCars, carIndex());
      case 'GenericCar2.Car':
        return { labels: cars.map(carLabel), index: Math.max(0, cars.indexOf(car2())) };
      case 'Tournament.EventType':
        return { labels: [strings.get(470), OWN.careerClub], index: evType };
      case 'Tournament.Tournament': {
        const l = eventList();
        const e = selEvent();
        return {
          labels: l.map((x) => `${strings.get(x.nameId)}${cs && !isOpen(cs, events, x) ? ` (${OWN.careerLockedShort})` : cs && cs.completed[x.index] ? ' +' : ''}`),
          index: Math.max(0, e ? l.indexOf(e) : 0),
        };
      }
      case 'OwnedCars.Car': {
        // Список гаража — як «машина» одиночної гри (carsChoice): за ерою, класом і роком, заголовки ер і класів,
        // квадратик кольору (ВІДСТУП на прохання користувача — однаково з одиночною грою; чи групує гараж оригіналу,
        // не звірено). Вибір — номер у `garage`.
        const l = garageOrder();
        if (!l.length) return { labels: [OWN.careerEmptyGarage], index: 0 };
        return carsChoice(
          [{ cars: l.map((x) => x.c), marks: l.map((x) => ownedBody(x.o, x.c)) }],
          Math.max(0, l.findIndex((x) => x.i === cs!.current)),
        );
      }
      case 'UsedCar.Car': {
        // Ринок — як гараж і «машина» одиночної гри: за ерою, класом і роком, заголовки ер і класів, квадратик
        // кольору (ВІДСТУП на прохання користувача: в оригіналі — у порядку появи на ринку). Вибір — номер у `market`.
        const l = usedOrder();
        if (!l.length) return null;
        return carsChoice(
          [{ cars: l.map((x) => x.c), marks: l.map((x) => ownedBody({ carId: x.u.carId, color: x.u.color, paid: 0 }, x.c)) }],
          Math.max(0, l.findIndex((x) => x.i === Math.min(usedIdx, usedList().length - 1))),
        );
      }
      case 'DealerCar.Car': {
        const l = dealerList();
        return { labels: l.map((c) => `${c.name} — ${money(c.price)}`), index: Math.min(dealerIdx, l.length - 1) };
      }
      case 'OwnedCar.ExtColour':
      case 'OwnedCar.S1Colour':
      case 'OwnedCar.S2Colour':
      case 'OwnedCar.IntColour':
      case 'DealerCar.Colour':
      case 'DealerCar.IntColour': {
        // Кольори за оригіналом (fe/paint.ts): палітра `nfs5.car` (кузов, смуги 1/2 — пари до кузова, салон — окремий
        // список +0x528), далі «custom...» і власні кольори (у салоні дилера — лише палітра, `allowcustom=0`).
        const f = colorField(acc);
        if (!f || !f.palette.length) return null;
        return colorList(f.palette, colorSlots, f.custom, f.get(), (i) => `${strings.get(15008)} ${i + 1}`, strings.get(611));
      }
      case 'OwnedCar.PackageNum': {
        // Смуги — окремо від кольору: «без смуг» і пакети 1…7 (`packages.ini`, рядки 620…627).
        const o = ownedCar();
        if (!o) return null;
        return { labels: OWN.paintPackages, index: Math.min(o.pkg ?? 0, OWN.paintPackages.length - 1) };
      }
      case 'Tournament.RemainingTracks': {
        const e = selEvent();
        return e ? { labels: e.races.map((_, k) => raceLabel(e, k)), index: viewRace(e) } : null;
      }
      case 'Opt.Pedals':
        return { labels: OWN.optPedalsValues, index: s.pedalsRight ? 0 : 1 };
      case 'Opt.Steer':
        return { labels: OWN.optSteerValues, index: s.steerMode === 'tilt' ? 1 : 0 };
      case 'Opt.Sensitivity':
        return { labels: SENSITIVITY.map((v) => `${Math.round(v * 100)}%`), index: nearest(SENSITIVITY, s.steerSensitivity) };
      case 'Opt.ButtonSize':
        return { labels: OWN.optSizeValues, index: nearest(BUTTON_SCALE, s.buttonScale) };
      case 'Opt.Camera':
        return { labels: OWN.optCameraValues, index: s.camera };
      case 'Opt.Units':
        return { labels: OWN.optUnitsValues, index: s.speedUnits === 'mph' ? 1 : 0 };
      case 'Opt.Map':
        return { labels: OWN.optOnOff, index: s.hudMap ? 1 : 0 };
      case 'Opt.HudLayout':
        return { labels: OWN.optHudLayoutValues, index: Math.max(0, HUD_LAYOUTS.indexOf(s.hudLayout)) };
      case 'Opt.HudDamage':
        return { labels: OWN.optOnOff, index: s.hudDamage ? 1 : 0 };
      case 'Opt.ViewDistance':
        return { labels: OWN.optViewDistanceValues, index: Math.min(3, Math.max(0, s.viewDistance ?? 3)) };
      case 'Opt.Music':
        return { labels: VOLUME.map((v) => `${Math.round(v * 100)}%`), index: nearest(VOLUME, s.musicVolume) };
      case 'Opt.Sound':
        return { labels: VOLUME.map((v) => `${Math.round(v * 100)}%`), index: nearest(VOLUME, s.soundVolume) };
      case 'GenericCar.Colour': {
        const f = colorField(acc)!;
        return colorList(f.palette, colorSlots, true, f.get(), (i) => `${strings.get(15008)} ${i + 1}`, strings.get(611));
      }
      case 'Track1.Track':
      case 'LoopedTrack.Track':
        return { labels: tracks.map(trackName), index: trackIndex() };
      case 'Track1.Direction':
        return { labels: [OWN.forward, OWN.backward], index: s.reverse ? 1 : 0 };
      case 'Track1.Traffic':
        return { labels: OWN.trafficLevels, index: Math.max(0, Math.min(3, s.traffic)) };
      case 'Factory.Mission':
        return {
          labels: missions.map((m, i) => `${m.name} ${missionTitle(m)}${fs && !playable(fs, i) ? ` (${OWN.careerLockedShort})` : fs?.best[i] !== undefined ? ' +' : ''}`),
          index: fs?.selected ?? 0,
        };
      case 'Game.NumKOOpponents':
        return { labels: ['1', '2', '3', '4', '5', '6', '7'], index: Math.max(0, s.koOpponents - 1) };
      case 'Game.NumOpponents':
        return { labels: Array.from({ length: 8 }, (_, i) => (i ? String(i) : `0 — ${OWN.freeRide.replace('...', '')}`)), index: s.opponents };
      case 'OpponentCar.Car':
        return quickChoice(quickCars, Math.min(s.opponentCar, quickCars.length + OPPONENT_RULES.length - 1), OPPONENT_RULES.map((r) => OPPONENT_RULE_LABELS[r]));
      case 'Game.Difficutly':
        return { labels: OWN.difficulty, index: s.difficulty };
      case 'Car.Transmission':
        return { labels: ['автомат', 'ручна'], index: s.transmission };
      case 'Car.ABS':
        return { labels: ['вимк.', 'увімк.'], index: s.abs };
      case 'Car.Traction':
        return { labels: ['вимк.', 'увімк.'], index: s.traction };
      case 'Car.Roof':
        // `Car.Roof` ≠ 0 — дах складено (0x4bfdc0: стан даху 255 → останній кадр морфа, re/notes/nfs5/look.md §6ю).
        return car().open ? { labels: ['піднятий', 'опущений'], index: s.roof } : { labels: ['—'], index: 0 };
      case 'Game.Damage':
        return { labels: ['вимк.', 'вигляд', 'повні'], index: s.damage };
      default:
        return null;
    }
  };

  const select = (acc: string, i: number): void => {
    const base = listAcc(acc);
    switch (base) {
      case 'zMergedList.Car':
      case 'GenericCar.Car': {
        const own = base === 'zMergedList.Car' ? ownedList() : [];
        if (i < own.length) {
          s.owned = own[i].i;
          if (cs) cs.current = own[i].i;
          void refreshPaints();
          loadEra(eraLetter(car().year));
          break;
        }
        s.owned = null;
        s.car = quickCars[i - own.length]?.id ?? s.car;
        s.color = 0;
        s.customColor = null;
        void refreshPaints();
        loadEra(eraLetter(car().year));
        break;
      }
      case 'GenericCar.Colour':
      case 'OwnedCar.ExtColour':
      case 'OwnedCar.S1Colour':
      case 'OwnedCar.S2Colour':
      case 'OwnedCar.IntColour':
      case 'DealerCar.Colour':
      case 'DealerCar.IntColour': {
        // Кроки ◂▸ (пункт «custom...» вони пропускають); вибір зі списку — pickListColor.
        const f = colorField(acc);
        if (!f) break;
        const p = pickColor(i, f.palette.length, colorSlots);
        if (p.kind === 'palette') f.setIndex(p.index);
        else if (p.kind === 'slot') f.setRgb(p.rgb);
        break;
      }
      case 'Track1.Track':
      case 'LoopedTrack.Track':
        s.track = tracks[i]?.file ?? s.track;
        break;
      case 'Track1.Direction':
        s.reverse = i === 1;
        break;
      case 'Track1.Traffic':
        s.traffic = i;
        break;
      case 'Game.NumOpponents':
        // Останній ненульовий вибір пам'ятаємо й тут: «0 — вільна їзда» зі списку теж не має його затирати.
        pickOpponents(s, i);
        break;
      case 'Game.NumKOOpponents':
        s.koOpponents = i + 1;
        break;
      case 'Factory.Mission':
        if (fs && playable(fs, i)) {
          fs.selected = i;
          saveFactory();
        } else say(OWN.factLocked);
        break;
      case 'OpponentCar.Car':
        s.opponentCar = i;
        break;
      case 'Game.Difficutly':
        s.difficulty = i;
        break;
      case 'Car.Transmission':
        s.transmission = i;
        break;
      case 'Car.ABS':
        s.abs = i;
        break;
      case 'Car.Traction':
        s.traction = i;
        break;
      case 'Car.Roof':
        s.roof = i;
        break;
      case 'Game.Damage':
        s.damage = i;
        break;
      case 'GenericCar2.Car':
        s.compareCar = cars[i]?.id ?? s.compareCar;
        break;
      case 'Tournament.EventType':
        evType = i;
        if (cs) cs.selected = selEventFresh()?.index ?? cs.selected;
        break;
      case 'Tournament.Tournament':
        if (cs) cs.selected = eventList()[i]?.index ?? cs.selected;
        break;
      case 'OwnedCars.Car': {
        const x = garageOrder()[i];
        if (cs && x) cs.current = x.i;
        // Фарбування, деталі… з лобі: інша машина списку — і машина лобі.
        if (x && inLobby()) s.owned = x.i;
        break;
      }
      case 'UsedCar.Car':
        usedIdx = usedOrder()[i]?.i ?? usedIdx;
        break;
      case 'OwnedCar.PackageNum': {
        // Фарбування безкоштовне й пишеться одразу в машину, як в оригіналі.
        const o = ownedCar();
        if (o && cs) {
          o.pkg = i;
          saveCareer(cs);
        }
        break;
      }
      case 'DealerCar.Car':
        dealerIdx = i;
        dealerColor = 0;
        dealerInt = 0;
        void refreshDealerPaints();
        break;
      case 'Tournament.RemainingTracks':
        raceView = i;
        break;
      case 'Opt.Pedals':
        s.pedalsRight = i === 0;
        break;
      case 'Opt.Steer':
        s.steerMode = i === 1 ? 'tilt' : 'buttons';
        break;
      case 'Opt.Sensitivity':
        s.steerSensitivity = SENSITIVITY[i] ?? 1;
        break;
      case 'Opt.ButtonSize':
        s.buttonScale = BUTTON_SCALE[i] ?? 1;
        break;
      case 'Opt.Camera':
        s.camera = i;
        break;
      case 'Opt.Units':
        s.speedUnits = i === 1 ? 'mph' : 'kmh';
        break;
      case 'Opt.Map':
        s.hudMap = i === 1;
        break;
      case 'Opt.HudLayout':
        s.hudLayout = HUD_LAYOUTS[i] ?? 'auto';
        break;
      case 'Opt.HudDamage':
        s.hudDamage = i === 1;
        break;
      case 'Opt.ViewDistance':
        s.viewDistance = Math.min(3, Math.max(0, i));
        break;
      case 'Opt.Music':
        s.musicVolume = VOLUME[i] ?? 0.6;
        setMusicVolume(s.musicVolume);
        break;
      case 'Opt.Sound':
        s.soundVolume = VOLUME[i] ?? 1;
        setSfxVolume(s.soundVolume);
        break;
    }
    save(s);
    if (cs) saveCareer(cs);
  };

  const watch = (acc: string): string => {
    const fd = /^Factory\.Data\((\w+)\)$/.exec(acc);
    if (fd) return factoryWatch(fd[1]);
    if (acc === 'Parts.ShoppingList(TOTAL)') return signed(cartTotal());
    // Опис деталі (partsdesc.lay, carsetupdesc.lay): назва й текст `festrings` (номер назви + 500).
    if (acc === 'Parts.AllParts' || acc === 'Parts.InstallList') {
      const p = acc === 'Parts.AllParts' ? selPart() : setupPart();
      return p ? partTitle(p, sget) : '';
    }
    if (acc === 'Parts.AllParts(DESC)' || acc === 'Parts.InstallList(DESC)') {
      const p = acc === 'Parts.AllParts(DESC)' ? selPart() : setupPart();
      return p ? strings.get(p.nameId + 500) : '';
    }
    if (acc === 'UsedCar.Car(ASKINGPRICE)') return usedCar() ? money(usedCar()!.asking) : '';
    if (acc === 'UsedCar.Car(MILEAGE)') return usedCar() ? `${usedCar()!.mileage.toLocaleString('uk-UA')} · ${OWN.usedWins} ${usedCar()!.wins}` : '';
    if (ACCESSOR_KEY[acc]) return valueText(ownedCar()?.tuning, ACCESSOR_KEY[acc]);
    const sct = /^Showcase\.Text\((\d+)\)$/.exec(acc);
    if (sct) return showcaseLoc?.get(Number(sct[1])) ?? '';
    if (acc === 'Account.Cash') return cs && careerScreen() ? money(cs.cash) : ''; // рік — у вкладці ери (як в оригіналі)
    const tm = /^Tournament\.Tournament(?:\((\w+)\))?$/.exec(acc);
    if (tm && (current === 'career' || current === 'prerace')) return tournamentWatch(tm[1] ?? '');
    if (acc === 'OwnedCars.Car') return (lobbyFactory() ? car() : ownedRec())?.name ?? OWN.careerEmptyGarage;
    // Вікна тест-драйву: назва машини салону / ринку над списком трас.
    if (acc === 'UsedCar.Car' && current === 'tdused') return usedRec()?.name ?? '';
    if (acc === 'DealerCar.Car' && current === 'tdnew') return dealerCar()?.name ?? '';
    if (acc === 'OwnedCars.Car(PURCHASEPRICE)') return ownedCar() ? money(ownedCar()!.paid) : '';
    if (acc === 'OwnedCars.Car(CURRENTVALUE)') return ownedCar() ? money(sellValue(ownedCar()!, ownedRec(), repairYear(), carPartsOf(ownedCar()!))) : '';
    const dw = damageWatch(acc);
    if (dw) return acc.endsWith('COST)') ? money(dw.cost) : String(Math.round(dw.cond));
    if (acc === 'UsedCar.Car(CLASSLISTING)') return usedRec() ? classListing(usedRec()!) : '';
    if (acc === 'DealerCar.Car') return dealerCar()?.name ?? '';
    if (acc === 'DealerCar.Car(CLASSLISTING)') return dealerCar() ? classListing(dealerCar()!) : '';
    if (acc === 'Tournament.Data(DEALERCARPRICE)') return dealerCar() ? money(dealerCar()!.price) : '';
    if (/^(LoopedTrack|Track1)\.Track$/.test(acc)) return trackName(tracks[trackIndex()]);
    if (/\(DIFFICULTY\)$/.test(acc)) return OWN.difficulty[s.difficulty] ?? '';
    if (/\(RECORDTIME\)$/.test(acc)) {
      const best = loadRecords(s.track, s.reverse)[0];
      return best ? formatTime(best.time) : OWN.none;
    }
    if (acc === 'Record.Track') return `${trackName(tracks[trackIndex()])}, ${s.reverse ? OWN.backward : OWN.forward}`;
    const cmp = /^CarCompare\.Data\((.+)\)$/.exec(acc);
    if (cmp) {
      const m = metric(cmp[1]);
      return m ? (m.v >= 100 ? String(Math.round(m.v)) : String(Math.round(m.v * 10) / 10)) : '';
    }
    return '';
  };

  /** Поля `Factory.Data(…)`: брифінг, карта, підвищення, профілі команди. */
  function factoryWatch(field: string): string {
    const m = mission();
    const team = (k: number) => strings.get(3501 + teamIdx * 4 + k);
    switch (field) {
      case 'NARRNAME':
        return current === 'flevel' ? strings.get(2502) : m ? team0(narrator(m)) : '';
      case 'MISSONDESC':
        return m ? format(strings.get(m.briefId)) : '';
      case 'TRACKNAME': {
        const t = m && trackById(m.track);
        return t ? `${trackName(t)}${m!.laps ? `, ${m!.laps} кола` : ''}` : '';
      }
      case 'ENDOFLEVEL': {
        const lv = fs?.event?.kind === 'level' ? fs.event.level : Math.max(1, (fs?.rank ?? 2) - 1);
        const last = [...missions].reverse().find((x) => x.level === lv);
        return last ? format(strings.get(last.levelDoneId)) : '';
      }
      case 'profilename':
        return team(0);
      case 'profiletitle':
        return team(1);
      case 'profileage':
        return team(2);
      case 'profiledesc':
        return team(3);
      default:
        return '';
    }
  }
  const team0 = (k: number) => strings.get(3501 + k * 4);
  const format = (t: string) => t.replace(/%s/g, playerName() || OWN.factApplicant);

  /** Поля події для AccessorWatch `Tournament.Tournament(…)` (tournament.lay, prerace.lay). */
  function tournamentWatch(field: string): string {
    const e = selEvent();
    if (!e || !cs) return '';
    const active = cs.active?.event === e.index ? cs.active : null;
    switch (field) {
      case '':
        return `${strings.get(e.nameId)} — ${strings.get(e.era)}`;
      case 'SHORT':
        return strings.get(e.shortId);
      case 'DESCRIPTION':
        return strings.get(e.descId);
      case 'CARRESTRICTION':
        return strings.get(e.restrictionId);
      case 'ENTRYFEE':
        return money(e.entryFee);
      case 'PRIZEMONEY':
        return isBonus(e) ? carById(e.cars[0])?.name ?? '' : money(e.prizes[0]);
      case 'DIFFICULTY':
        return OWN.careerSkill[skillLevel(eventSkill(e))];
      case 'TIMESCOMPLETED':
        return active
          ? `${OWN.careerInProgress}: ${OWN.careerRaceOf} ${active.race + 1}/${e.races.length}, ${OWN.careerPoints} ${active.points[0]}`
          : cs.completed[e.index] ? `${cs.completed[e.index]} ${OWN.careerTimes}` : OWN.careerNever;
      case 'LOCATION': {
        const k = viewRace(e);
        return e.races[k] ? raceLabel(e, k).replace(/^\d+\. /, '') : '';
      }
      case 'RECORDTIME': {
        const r = e.races[viewRace(e)];
        const t = r && trackById(r.track);
        const best = t ? loadRecords(t.file, r.reverse)[0] : undefined;
        return best ? formatTime(best.time) : OWN.none;
      }
      default:
        return '';
    }
  }

  // Екрани.
  type ScreenName = 'main' | 'single' | 'quick' | 'location' | 'settings' | 'options' | 'compare' | 'records'
    | 'career' | 'garage' | 'dealer' | 'prerace' | 'chronicle' | 'chrphoto' | 'chrpress' | 'chrmovie'
    | 'factory' | 'fbrief' | 'fmap' | 'fteam' | 'fwelcome' | 'ffirst' | 'flicense' | 'flevel' | 'fbadge' | 'fprize' | 'fdone'
    | 'players' | 'newplayer' | 'knockout' | 'qknockout' | 'credits' | 'repair' | 'display' | 'parts' | 'used' | 'setup' | 'paint' | 'replays' | 'showcase'
    | 'tdnew' | 'tdused' | 'tdsetup' | 'endofera' | 'koinfo' | 'pdesc' | 'sdesc'
    // Мережева гра (net/lobby.ts).
    | 'protocol' | 'mplocal' | 'mpcreate' | 'mpjoin' | 'mpsettings' | 'mplocation';
  const CAREER_SCREENS: ScreenName[] = ['career', 'garage', 'dealer', 'prerace', 'repair', 'parts', 'used', 'setup', 'paint'];
  const careerScreen = () => CAREER_SCREENS.includes(current);
  const LAYOUT: Record<ScreenName, string> = {
    main: 'GameSetup', single: 'singleplayer', quick: 'QuickRace', location: 'locationQK', settings: 'settings', options: 'settings', display: 'settings', parts: 'parts', used: 'usedcars', setup: 'carsetup', paint: 'paintshop', replays: 'loadreplay', showcase: 'showcase', tdnew: 'testdriveoval', tdused: 'testdrivesquare', tdsetup: 'testdrivecarsetup', pdesc: 'partsdesc', sdesc: 'carsetupdesc', endofera: 'endofera', koinfo: 'knockoutraceinfo', compare: 'carcompare', records: 'trackrecords',
    career: 'tournament', garage: 'garage', dealer: 'dealership', prerace: 'prerace',
    chronicle: 'chronicle', chrphoto: 'chroniclepicture', chrpress: 'chroniclemedia', chrmovie: 'chroniclemoviemain',
    factory: 'factorydriver', fbrief: 'missionbrief', fmap: 'missionmap', fteam: 'teamprofile', fwelcome: 'factwelcome',
    ffirst: 'factfirst', flicense: 'firstlicense', flevel: 'levelvictory', fbadge: 'levelbadge', fprize: 'FactoryVictory',
    fdone: 'factdone', players: 'selectname', newplayer: 'createplayer', knockout: 'knockout', qknockout: 'quickknockout',
    credits: 'credits', repair: 'repair',
    protocol: 'protocol', mplocal: 'local', mpcreate: 'creategame', mpjoin: 'joingame', mpsettings: 'settingsMP', mplocation: 'locationMP',
  };
  const FACTORY_SCREENS: ScreenName[] = ['factory', 'fbrief', 'fmap', 'fteam', 'fwelcome', 'ffirst', 'flicense', 'flevel', 'fbadge', 'fprize', 'fdone'];
  const KO_SCREENS: ScreenName[] = ['knockout', 'qknockout', 'koinfo'];
  const stack: ScreenName[] = [];
  let current: ScreenName = 'main';
  let toast: { text: string; until: number } | null = null;
  /** Малювання поточного екрана (його шрифти, підкладку й кнопки бере панель з'єднання, net/codes.ts). */
  let painter: ScreenPainter | null = null;
  const say = (text: string, ms = 1800) => (toast = { text, until: performance.now() + ms });
  /**
   * Вікно «так / ні» (fe/confirmBox.ts). Купівлю машини оригінал не перепитує, а продаж оформлює ціною й згодою на
   * пропозицію (рядки 800, 807); порт перепитує обидві дії (відступ, на прохання користувача).
   */
  const confirm = (text: string, yes: () => void): void => {
    view.openModal(new ConfirmBox({
      text, yes: strings.get(700), no: strings.get(701), textFont: dialogFont, buttonFont: dialogButtonFont,
      scale: view.railsWanted() ? 1.6 : 1,
      answer: (ok) => ok && yes(),
      close: () => view.closeModal(),
      sound: (k) => playSfx(k === 'press' ? SFX.press : SFX.hover),
    }));
  };
  /** Імпорт профілю оригіналу: вибір файлу → гравець порту (той самий ім'я — оновлюється). */
  const pickSav = () => {
    const input = document.createElement('input');
    input.type = 'file';
    // Без `accept`: iOS не знає типу `.sav` і робить такі файли в «Файлах» недоступними для вибору. Чи це профіль —
    // перевіряє розбір (`parseSav`), не розширення. Поле — у документі: iOS Safari інакше може не дати `change`.
    input.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
    document.body.append(input);
    // Можна вибрати й `nfs5.trk` (рекорди трас оригіналу, formats/trackRecords.ts) — разом із профілем чи окремо.
    input.multiple = true;
    input.onchange = async () => {
      const files = [...(input.files ?? [])];
      input.remove();
      const trk = files.find((x) => /\.trk$/i.test(x.name));
      if (trk) {
        try {
          const bytes = new Uint8Array(await trk.arrayBuffer());
          if (bytes.length % TRACK_RECORD) throw new Error('nfs5.trk: розмір');
          for (const [track, list] of readTrackRecords(bytes)) replaceRecords(track, false, list);
          say(OWN.trkImported, 2600);
        } catch (e) {
          console.warn('nfs5: рекорди nfs5.trk', e);
          say(OWN.savBad);
        }
      }
      const f = files.find((x) => x !== trk);
      if (!f) return;
      try {
        const prof = importSav(parseSav(new Uint8Array(await f.arrayBuffer())), { cars: assets.cars, parts: assets.parts, events, missions });
        const pl = loadPlayers();
        const same = pl.list.findIndex((x) => x.name.toLowerCase() === prof.name.toLowerCase());
        if (same < 0 && pl.list.length >= MAX_PLAYERS) return void say(OWN.playerFull);
        if (same >= 0) pl.list[same] = prof;
        else pl.list.push(prof);
        pl.current = same >= 0 ? same : pl.list.length - 1;
        savePlayers(pl);
        reloadPlayer();
        say(`${same >= 0 ? OWN.savReplaced : OWN.savImported}: ${prof.name}`, 2600);
      } catch (e) {
        console.warn('nfs5: профіль .sav', e);
        say(OWN.savBad);
      }
    };
    input.click();
  };
  /** Експорт вибраного гравця в `.sav` оригіналу (завантаження файлу). */
  const saveSav = async () => {
    const prof = currentProfile();
    if (!prof) return void say(OWN.playerNeed);
    const [fac, trn, car, prt] = await Promise.all(['nfs5.fac', 'nfs5.trn', 'nfs5.car', 'nfs5.prt'].map((f) => assets.read('Data', f)));
    const bytes = exportSav(prof, { cars: assets.cars, parts: assets.parts, events, missions, fac, trn, car, prt });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/octet-stream' }));
    a.download = savFileName(prof);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    // Рекорди трас — окремим `nfs5.trk` (як SaveData оригіналу): заводський файл + рекорди порту, 8 найкращих на трасу.
    const base = await assets.read('Data', 'nfs5.trk');
    const mine = recordsByTrack();
    const lists = new Map([...readTrackRecords(base)].map(([k, v]) => [k, mergeRecords(mine.get(k) ?? [], v)]));
    const t = document.createElement('a');
    t.href = URL.createObjectURL(new Blob([writeTrackRecords(base, lists).slice().buffer as ArrayBuffer], { type: 'application/octet-stream' }));
    t.download = 'nfs5.trk';
    setTimeout(() => t.click(), 300);
    setTimeout(() => URL.revokeObjectURL(t.href), 10_000);
    say(`${OWN.savExported}: ${a.download}, nfs5.trk`, 2600);
  };
  const soon = () => say(OWN.soon, 1400);

  // Мережева гра — лише з лобі (more.net).
  const SOON_CALLBACKS = new Set([...(more.net ? [] : ['SETTYPEMULTIPLAYER'])]);
  const SOON_DEST = new Set(['advancedrepair', ...(more.net ? [] : ['protocol'])]);
  const isSoon = (it: LayItem) =>
    SOON_CALLBACKS.has(it.props.get('callback') ?? '') || SOON_DEST.has(it.props.get('destination') ?? '');

  // Хроніка (chronicle.lay, 0x507990): сімейство, рік повзунка — перша колонка таблиці; відкриті картинки клітинки
  // (chroniclepicture/chroniclemedia: n = 1…4 файли року й варіанта).
  let chrFam = '356';
  let chrYear = CHRON_FIRST_YEAR;
  const chrFamily = () => CHRON_FAMILIES.find((f) => f.callback === chrFam) ?? CHRON_FAMILIES[2];
  let chrOpenFiles: string[] = [];
  let chrOpenAt = 0;
  /** Зсув картинки в полі перегляду (0x508310: тягнеться «рукою»; при зміні картинки не скидається, лише обмежується). */
  const chrPan = { x: 0, y: 0 };
  let chrPanDrag: { x: number; y: number; px: number; py: number } | null = null;
  /** Перетягування повзунка: x натиску й рік на той момент. */
  let chrDrag: { x: number; year: number } | null = null;
  const chrIcons = () => getShapes(`${chrFamily().icons}.fsh`, 'Chron');
  const chrIndexes = new Map<string, ChronIndex>();
  const chrIdx = (): ChronIndex | null => {
    const f = chrFamily();
    const hit = chrIndexes.get(f.icons);
    if (hit) return hit;
    const sh = chrIcons();
    if (!sh) return null;
    const idx = chronIndex(Array.from({ length: sh.count }, (_, k) => sh.get(k)!.image));
    chrIndexes.set(f.icons, idx);
    return idx;
  };
  /** Клітинки таблиці: 5 колонок × (фото, преса) — синтетичні пункти для підсвітки й натиску. */
  const chrCells = Array.from({ length: 10 }, (_, k): LayItem => ({ index: 950 + k, id: 'NFS5.ChronicleCell', name: `ID_OWN_CHRCELL_${k}`, props: new Map() }));
  const chrPanItem: LayItem = { index: 960, id: 'NFS5.ChroniclePan', name: 'ID_OWN_CHRPAN', props: new Map() };
  const chrComposed = new Map<string, HTMLCanvasElement>();
  /**
   * Пам'ять хроніки (сотні FSH, фото ≈ 2,8 МБ з канвами й складеною картинкою): тримати лише файли клітинки, яку
   * дивляться (`keep`), і значки сімейств; решту забути — і FSH, і складені картинки.
   */
  const chrRelease = (keep: readonly string[]) => {
    const kept = new Set(keep.map((f) => `chron/${f}.fsh`.toLowerCase()));
    const icons = new Set(CHRON_FAMILIES.map((f) => `chron/${f.icons}.fsh`.toLowerCase()));
    for (const key of [...logos.keys()]) {
      if (!key.startsWith('chron/') || kept.has(key) || icons.has(key)) continue;
      logos.delete(key);
      assets.forgetShapes(key.slice('chron/'.length), 'Chron');
    }
    for (const file of [...chrComposed.keys()]) if (!kept.has(`chron/${file}.fsh`.toLowerCase())) chrComposed.delete(file);
  };
  const chrPicture = (file: string) => {
    const hit = chrComposed.get(file);
    if (hit) return hit;
    const sh = getShapes(`${file}.fsh`, 'Chron');
    if (!sh) return null;
    const pic = composeChron(sh);
    chrComposed.set(file, pic);
    return pic;
  };
  /** Клітинка таблиці → перегляд (0x5074a0): лише якщо є хоч одна картинка. */
  const chrOpenCell = (kind: 'p' | 'M', year: number, variant: number) => {
    const files = chronCellFiles(NFS5_CHRON, kind, chrFamily().letter, year, variant);
    if (!files.length) return;
    chrRelease(files);
    chrOpenFiles = files;
    chrOpenAt = 0;
    void show(kind === 'p' ? 'chrphoto' : 'chrpress');
  };

  /** Кар'єра: випадкові машини з дозволених подією (*гіпотеза* — машин суперників з nfs5.trn не розібрано). */
  /** Машини суперників події: свої машини з `nfs5.trn` (k-й суперник — k-й запис), без моделі — випадкова з дозволених. */
  const eventOpponentCars = (e: TrnEvent): number[] => {
    const pool = e.cars.filter((id) => {
      const r = carById(id);
      return r && models.has(r.crp.toLowerCase());
    });
    const loaded = (id: number) => {
      const r = carById(id);
      return !!r && models.has(r.crp.toLowerCase());
    };
    if (!pool.length && !e.rivals.some((r) => loaded(r.car))) return [];
    return Array.from({ length: e.opponents }, (_, k) => {
      const own = e.rivals[k]?.car;
      return own !== undefined && loaded(own) ? own : pool.length ? pool[Math.floor(Math.random() * pool.length)] : e.rivals.find((r) => loaded(r.car))!.car;
    });
  };

  /** Заїзд швидких перегонів з вибору меню (і машина гравця мережевої гри). */
  const quickOpts = (): Omit<DriveOptions, 'onExit'> => {
    const c = car();
    return {
      track: s.track, car: c.crp.toLowerCase(), style: c.style, color: pickedOwned()?.o.color ?? s.color, reverse: s.reverse,
      ...drivePaint(quickPaint()),
      opponents: s.opponents, carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction,
      difficulty: s.difficulty, damage: s.damage, ...oppPick(),
      // Машина з гаража — з її деталями (їзда й вигляд; і в мережевій грі — іншим гравцям).
      ...(pickedOwned() ? partsOption(c, pickedOwned()!.o.parts) : {}),
    };
  };
  const play = () => {
    save(s);
    const opts = quickOpts();
    view.destroy();
    car3d.destroy();
    car3dB.destroy();
    menuRoom.destroy();
    start(opts);
  };

  /** Заїзд кар'єри: внесок (перший заїзд), наступний заїзд активної події, машина з гаража. */
  const playCareer = () => {
    const e = selEvent();
    if (!cs || !e) return;
    const why = cannotEnter(cs, events, e);
    if (why) return void say({ locked: OWN.careerLocked, nocar: OWN.careerNoCar, car: OWN.careerWrongCar, cash: OWN.careerNoCash }[why]);
    if (cs.active && cs.active.event !== e.index) {
      // Інша подія вже триває — спершу її треба завершити чи покинути (екран «заїзди...»).
      return void say(`${OWN.careerInProgress}: ${strings.get(events[cs.active.event].nameId)}`);
    }
    const race = enter(cs, e);
    const o = cs.garage[cs.active!.car];
    const c = carById(o.carId)!;
    const t = trackById(race.track);
    if (!t) return;
    cs.pending = { event: e.index, race: cs.active!.race, ts: Date.now() };
    saveCareer(cs);
    save(s);
    view.destroy();
    car3d.destroy();
    car3dB.destroy();
    menuRoom.destroy();
    const oppCars = eventOpponentCars(e);
    start({
      // Тло екрана завантаження — ера кар'єри `0x691e50` (0x4a4bc3: класична → era1, золота → era2, сучасна → era3),
      // не ера події: подія минулої ери, переграна пізніше, вантажиться з картинкою поточної.
      era: 1 + cs.era,
      track: t.file, car: c.crp.toLowerCase(), style: c.style, color: o.color, reverse: race.reverse, ...drivePaint(carPaint(c, o.color, o)),
      opponents: e.opponents, carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction,
      // Складність — події, не гравця: в оригіналі кар'єра не має вибору складності (лише Tournament(DIFFICULTY) події).
      difficulty: Math.min(2, skillLevel(race.skill)), opponentSkill: Math.round(race.skill * 1000) / 1000,
      damage: s.damage, ...(race.laps ? { laps: race.laps } : {}),
      ...(oppCars.length ? { opponentCars: oppCars } : {}),
      // Фарба суперників — з події (0x4ebda0: кузов, салон, номер). Смуги S1/S2 і пакет оригінал з події не бере
      // (передає пакет як колір смуг, пакет 0 — схоже на помилку); порт бере їх, щоб машини різнилися.
      ...(oppCars.length ? { opponentPaints: e.rivals.slice(0, oppCars.length).map((r) => ({
        colors: [r.body, r.s1, r.s2, r.interior], package: Math.max(0, Math.min(7, r.stripes)), raceNumber: r.number >= 0 ? r.number : null,
      })) } : {}),
      ...(oppCars.length ? { opponentDrivers: e.rivals.slice(0, e.opponents).map((r) => r.driver) } : {}),
      ...(o.wear && overallDamage(o.wear) > 0 ? { wear: driveWear(o.wear) } : {}),
      ...partsOption(c, o.parts),
      ...(driveTuning(o.tuning) ? { tuning: driveTuning(o.tuning) } : {}),
      ...(oppCars.length ? opponentPartsOption(e, oppCars) : {}),
    });
  };

  /**
   * Тест-драйв (вікна testdriveoval/testdrivesquare/testdrivecarsetup): траси nfs5.trk без Skidpad; траси з
   * `access` = 3 — лише ті, що вже є у відкритих подіях кар'єри (0x502990). Напрямок лише прямий; суперників, кіл,
   * трафіку їзда ставить сама (`testDrive`). Результату для кар'єри немає; повернення — на екран старту.
   */
  const tdTracks = () => {
    const open = new Set<number>();
    if (cs) for (const e of events) if (isOpen(cs, events, e)) for (const r of e.races) open.add(r.track);
    return tracks.filter((t) => t.access !== 3 || open.has(t.id));
  };
  const tdTrack = () => {
    const l = tdTracks();
    return l.find((t) => t.file === s.testDriveTrack) ?? l[0];
  };
  const testDrive = (kind: TestDriveKind) => {
    const t = tdTrack();
    if (!t || !cs) return;
    let opts: Omit<DriveOptions, 'onExit'>;
    const common = { track: t.file, reverse: false, opponents: 0, transmission: s.transmission, abs: s.abs, traction: s.traction, difficulty: s.difficulty, damage: s.damage };
    if (kind === 'new') {
      const c = dealerCar();
      if (!c) return;
      opts = { ...common, car: c.crp.toLowerCase(), style: c.style, color: dealerColor, carId: c.id, ...drivePaint(carPaint(c, dealerColor, null, null, dealerInt)) };
    } else if (kind === 'used') {
      const u = usedCar();
      const c = usedRec();
      if (!u || !c) return;
      opts = {
        ...common, car: c.crp.toLowerCase(), style: c.style, color: u.color, carId: c.id,
        ...(u.wear && overallDamage(u.wear) > 0 ? { wear: driveWear(u.wear) } : {}),
      };
    } else {
      const o = ownedCar();
      const c = ownedRec();
      if (!o || !c) return;
      opts = {
        ...common, car: c.crp.toLowerCase(), style: c.style, color: o.color, carId: c.id, ...drivePaint(carPaint(c, o.color, o)),
        ...(o.wear && overallDamage(o.wear) > 0 ? { wear: driveWear(o.wear) } : {}),
        ...partsOption(c, o.parts),
        ...(driveTuning(o.tuning) ? { tuning: driveTuning(o.tuning) } : {}),
      };
    }
    s.testDriveBack = { kind, dealer: dealerIdx, color: dealerColor, used: usedIdx, ts: Date.now() };
    save(s);
    view.destroy();
    car3d.destroy();
    car3dB.destroy();
    menuRoom.destroy();
    start({ ...opts, testDrive: kind });
  };

  /** «Тренування» на екрані заїздів: показаний заїзд без суперників і без зарахування (машина з гаража). */
  const practice = () => {
    const e = selEvent();
    const o = ownedCar();
    const c = ownedRec();
    const r = e?.races[viewRace(e)];
    const t = r && trackById(r.track);
    if (!o || !c) return void say(OWN.careerNoCar);
    if (!t) return;
    save(s);
    view.destroy();
    car3d.destroy();
    car3dB.destroy();
    menuRoom.destroy();
    start({
      track: t.file, car: c.crp.toLowerCase(), style: c.style, color: o.color, reverse: r.reverse, opponents: 0, ...drivePaint(carPaint(c, o.color, o)),
      carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction, difficulty: s.difficulty, damage: s.damage,
    });
  };

  /** Машини суперників, для яких є модель. */
  const withModels = (ids: number[]) => ids.filter((id) => {
    const r = carById(id);
    return r && models.has(r.crp.toLowerCase());
  });

  /** Завдання Factory Driver: машина й траса з nfs5.fac, суперники — з запису; результат — `nfs5.result.v1`. */
  const playMission = () => {
    const m = mission();
    if (!fs || !m) return;
    if (!playable(fs, fs.selected)) return void say(OWN.factLocked);
    const c = carById(m.car);
    const t = trackById(m.track);
    if (!c || !t) return;
    const rivals = withModels(m.rivals.map((r) => r.car));
    fs.pending = { mission: fs.selected, ts: Date.now() };
    saveFactory();
    save(s);
    view.destroy();
    car3d.destroy();
    car3dB.destroy();
    menuRoom.destroy();
    start({
      track: t.file, car: c.crp.toLowerCase(), style: c.style, color: 0, reverse: false, opponents: rivals.length,
      carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction, difficulty: 1, damage: s.damage,
      ...(m.laps ? { laps: m.laps } : {}), ...(rivals.length ? { opponentCars: rivals } : {}),
      mission: { index: fs.selected },
    });
  };

  /** Заїзд нокауту: нова серія або наступний заїзд поточної. */
  /**
   * Суперники нової серії нокауту (оригінал 0x4ddf30): N особистостей групи складності (`pickPersonalities`, як
   * 0x4e3160), машина — вибрана в меню чи як у гравця, кольори — різні секції `.clr` машини, без кольору гравця.
   */
  const knockoutField = async (n: number): Promise<KnockoutField> => {
    const per = await source.read('FEData/Data/nfs5.per').then(parsePer).catch(() => []);
    const drivers = pickPersonalities(per, Math.max(0, Math.min(2, s.difficulty)), n).map((p) => p.id);
    const pick = oppPick(n);
    const c = assets.cars.find((r) => r.id === (pick.opponentCarId ?? pick.opponentCars?.[0])) ?? car();
    const sections = (await carPaints(c.crp)).length;
    const free = Array.from({ length: sections }, (_, i) => i).filter((i) => c.id !== car().id || i !== s.color);
    for (let i = free.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [free[i], free[j]] = [free[j], free[i]];
    }
    const colors = Array.from({ length: n }, (_, i) => free[i % Math.max(1, free.length)] ?? 0);
    return { drivers: drivers.length === n ? drivers : [], cars: pick.opponentCars ?? Array(n).fill(c.id), colors };
  };
  const playKnockout = async () => {
    const quick = current === 'koinfo' ? !!ko?.quick : current === 'qknockout';
    if (!ko || ko.outcome || ko.quick !== quick)
      ko = newKnockout(quick, s.koOpponents, s.track, tracks.map((t) => t.file), s.reverse, await knockoutField(Math.max(1, Math.min(7, s.koOpponents))));
    ko.pending = { ts: Date.now() };
    saveKnockout(ko);
    const c = car();
    const opp = s.opponentCar >= OPPONENT_RULES.length ? quickCars[s.opponentCar - OPPONENT_RULES.length] : undefined;
    const n = ko.remaining;
    const fieldOk = (l?: number[]) => !!l && l.length === n;
    save(s);
    view.destroy();
    car3d.destroy();
    car3dB.destroy();
    menuRoom.destroy();
    start({
      track: ko.tracks[ko.round], car: c.crp.toLowerCase(), style: c.style, color: s.color, reverse: ko.reverse,
      ...drivePaint(quickPaint()),
      opponents: ko.remaining, carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction,
      difficulty: s.difficulty, damage: s.damage, ...(opp ? { opponentCarId: opp.id } : {}),
      // Ті самі суперники від заїзду до заїзду (поля «Їзди»: opponentDrivers/opponentCars/opponentColors, grid).
      ...(fieldOk(ko.cars) ? { opponentCars: ko.cars } : {}),
      ...(fieldOk(ko.drivers) && ko.drivers!.length ? { opponentDrivers: ko.drivers } : {}),
      ...(fieldOk(ko.colors) ? { opponentColors: ko.colors } : {}),
      ...(ko.grid ? { grid: ko.grid } : {}),
    } as Omit<DriveOptions, 'onExit'>);
  };

  /** Режим, що потребує гравця: без вибраного — спершу екран гравців, після «далі» — сюди. */
  let afterPlayer: (() => void) | null = null;
  const needPlayer = (then: () => void) => {
    if (profile()) return then();
    afterPlayer = then;
    void show('players');
    say(OWN.playerNeed);
  };
  const openCareer = () => {
    // Повторний вхід у «Еволюцію» оновлює ринок вживаних (відступ на прохання користувача; career.ts `renewMarket`);
    // нова кар'єра, як в оригіналі, починає з порожнім ринком.
    if (!cs) cs = newCareer(playerName());
    else renewMarket(cs, events, assets.cars, assets.parts);
    saveCareer(cs);
    if (cs.garage.length) return void show('career');
    // Без машини — спершу салон, але «назад» з нього веде на екран кар'єри (не в головне меню).
    stack.push(current, 'career');
    void show('dealer', false);
  };
  const openFactory = () => {
    if (!fs) {
      fs = newFactory();
      saveFactory();
      return void show('fwelcome');
    }
    void show(factoryFinished(fs, missions) ? 'fdone' : 'factory');
  };
  /** Повернутися в «Заводського пілота» з довгого ланцюжка екранів: стек — головне меню → тут. */
  const factoryHub = () => {
    stack.length = 0;
    current = 'main';
    void show(fs && factoryFinished(fs, missions) ? 'fdone' : 'factory');
  };
  /** Ім'я й портрет нового гравця (createplayer.lay). */
  let newName = '';
  let newPicture = 0;
  // Титри: зсув прокрутки (пікселі 640×480) і швидкість.
  let credY = 0;
  let credSpeed = 30;
  let credT = 0;

  const back = () => {
    const prev = stack.pop();
    playSfx(prev ? SFX.back : SFX.backRoot);
    if (prev) void show(prev, false);
  };
  view.onBack = back;

  /** Випадний список ComboBox/ColorBox під кнопкою (0x4c5460): ширина `selectionboxwidth`, напрям, висота до `selectionboxmaxheight`. */
  const openCombo = (it: LayItem, ch: Choice, pick: (i: number) => void) => {
    const [x, y] = layPair(it, 'pos') ?? [0, 0];
    const w = layNum(it, 'width', 152);
    view.openDrop({
      item: it, x, y, w, h: layNum(it, 'height', 18),
      width: layNum(it, 'selectionboxwidth', 0) || w, dir: layNum(it, 'selectionboxslidedirection', 1),
      maxh: layNum(it, 'selectionboxmaxheight', 160), labels: ch.labels, index: ch.index, swatches: ch.swatches,
      years: ch.years, marks: ch.marks, headers: ch.headers, row: smallFont, head: tinyFont, icon: weeIcon,
      touch: matchMedia('(pointer: coarse)').matches || innerHeight < 500, big: view.plates, pick,
    });
  };
  /**
   * «музика» / «звуки» налаштувань (audio/mixer.ts): список каналів («у меню», «у гонці»; «кнопки меню», «мотор»,
   * «удари й сирена», «коментатор»), вибір каналу — список гучностей; після вибору список каналів відкривається знову.
   */
  const openMixer = (it: LayItem, group: 'music' | 'sound') => {
    const rows = mixRows(group, { ...mixLevels(), menuMusic: s.musicVolume, menuSfx: s.soundVolume });
    openCombo(it, { labels: rows.map((r) => r.text), index: -1 }, (k) => {
      const row = rows[k];
      if (!row) return;
      openCombo(it, { labels: VOLUME.map((v) => `${MIX_LABELS[row.channel]}: ${Math.round(v * 100)}%`), index: nearest(VOLUME, row.value) }, (i) => {
        if (row.channel === 'menuMusic') select('Opt.Music', i);
        else if (row.channel === 'menuSfx') select('Opt.Sound', i);
        else if (isRaceChannel(row.channel)) setRaceLevel(row.channel, VOLUME[i] ?? 1);
        openMixer(it, group);
      });
    });
  };
  // Мережеве лобі (net/lobby.ts): екрани protocol, local, creategame, joingame, settingsMP, locationMP.
  const net: FeNet | null = more.net
    ? more.net({
      show: (sc, push = true) => void show(sc as ScreenName, push),
      back,
      current: () => current,
      inLobby,
      say: (text, ms) => say(text, ms),
      quickOpts: () => quickOpts(),
      carLabel: (id) => {
        const c = carById(id);
        return c ? c.model || c.name.replace(/^'/, '') : '?';
      },
      trackLabel: (file) => {
        const t = tracks.find((x) => x.file === file);
        return t ? trackName(t) : file;
      },
      tracks: () => tracks.map((t) => t.file),
      leave: () => {
        save(s);
        stopMusic();
        stopOvalMovie();
        stopBoxMovie();
        stopStripMovie();
        view.destroy();
        car3d.destroy();
        car3dB.destroy();
        menuRoom.destroy();
      },
      view,
      painter: () => painter,
      text: (id) => strings.get(id),
      fonts: { small: smallFont, tiny: tinyFont, button: listFont },
      openCombo,
    })
    : null;

  const press = (it: LayItem): void => {
    navOffset = layNum(it, 'offset', 0);
    queueMicrotask(() => (navOffset = 0));
    // Сімейство хроніки: кнопка стає «вибраною», повзунок — на перший рік сімейства (0x507690).
    const family = current === 'chronicle' ? CHRON_FAMILIES.find((f) => f.callback === it.props.get('callback')) : undefined;
    if (family) {
      chrFam = family.callback;
      chrYear = family.first;
      return;
    }
    if (it === SAV_IMPORT) return void pickSav();
    if (it.name === 'ID_OWN_GAMEFILES') return void reimportGameFiles(ctx);
    if (it === SAV_EXPORT) return void saveSav();
    if (it === FREE) {
      enterFree(s); // свій вибір суперників у вільній їзді (fe/opponents.ts)
      save(s);
      void show('quick');
      return;
    }
    if (net?.press(current, it)) return;
    const cb = it.props.get('callback') ?? '';
    const dest = it.props.get('destination') ?? '';
    if (it.id === 'NFS5.ComboBoxSlider' || it.id === 'NFS5.ColorBox') {
      const acc = it.props.get('accessor') ?? '';
      if (acc === 'Opt.Music' || acc === 'Opt.Sound') return void openMixer(it, acc === 'Opt.Music' ? 'music' : 'sound');
      const ch = choice(acc);
      const pick = it.id === 'NFS5.ColorBox' && colorField(acc) ? (i: number) => pickListColor(it, acc, i) : (i: number) => select(acc, i);
      if (!ch) return;
      openCombo(it, ch, pick);
      return;
    }
    if (isSoon(it)) return void soon();
    // Гоночний номер машини (CHANGEDECAL 0x5111b0): діалог «Please enter decal number» (рядок 251), 0…99, порожньо —
    // без номера. У порту — поле вводу на місці кнопки; Enter — записати.
    if (cb === 'CHANGEDECAL') {
      const o = ownedCar();
      if (!o || !cs) return void say(OWN.careerEmptyGarage);
      const [x, y] = layPair(it, 'pos') ?? [9, 119];
      let typed = o.decal !== undefined ? String(o.decal) : '';
      view.openInput(x, y, layNum(it, 'width', 152), layNum(it, 'height', 18), typed, 2, (v) => (typed = v), () => {
        const t = typed.trim();
        const n = Number(t);
        if (t === '') delete o.decal;
        else if (/^\d{1,2}$/.test(t) && n >= 0 && n <= 99) o.decal = n;
        else return void say(strings.get(251), 2500);
        saveCareer(cs!);
        view.closeInput();
      });
      return void say(strings.get(251), 4000);
    }
    // Вітрина: машина з екрана, звідки прийшли (гараж, салон, вживані); вкладки — панелі general/performance/….
    if (cb === 'SHOWCASE.OWNEDCAR' || cb === 'SHOWCASE.DEALERCAR' || cb === 'SHOWCASE.USEDCAR') {
      const c = cb === 'SHOWCASE.OWNEDCAR' ? (lobbyFactory() ? car() : ownedRec()) : cb === 'SHOWCASE.DEALERCAR' ? dealerCar() : usedRec();
      if (!c) return;
      showcaseCar = c;
      showcaseLoc = null;
      showcaseTab = 'general';
      void assets
        .read('Locale', `${c.locFile}.loc`)
        .then((d) => showcaseCar === c && (showcaseLoc = parseLoc(d)))
        .catch(() => {});
      return void show('showcase');
    }
    if (cb.startsWith('SHOWCASETAB:')) {
      showcaseTab = cb.slice('SHOWCASETAB:'.length);
      return void show('showcase', false);
    }
    if ((cb === 'GOBACK' || cb === 'GOBACKMINUSONE') && !dest) return back();
    if (cb === 'QUIT') {
      if (ctx.exit) {
        view.destroy();
        car3d.destroy();
        car3dB.destroy();
        menuRoom.destroy();
        ctx.exit();
      }
      return;
    }
    if (cb === 'OPTIONS') return void (current !== 'options' && current !== 'display' && show('options'));
    if (cb === 'PLAYGAME')
      return careerScreen() ? playCareer() : FACTORY_SCREENS.includes(current) ? playMission() : KO_SCREENS.includes(current) ? void playKnockout() : play();
    if (cb === 'SETTYPECAREERMODE') return needPlayer(openCareer);
    if (cb === 'SETTYPEFACTORYDRIVER') return needPlayer(openFactory);
    if (cb === 'SETTYPEKNOCKOUT') return void show('knockout');
    if (cb === 'SETTYPEQUICKKNOCKOUT') return void show('qknockout');
    if (it.name === 'ID_OWN_KONEW') {
      ko = null;
      saveKnockout(null);
      return void say(OWN.koNew);
    }
    // Гравці (selectname / createplayer).
    if (cb === 'LOADGAMEBUTTON' || dest === 'selectname') return void show('players');
    if (cb === 'CREATEPLAYERENTER' || dest === 'createplayer') {
      newName = '';
      newPicture = 0;
      return void show('newplayer');
    }
    if (cb === 'CANCELCREATEPLAYER') return back();
    if (cb === 'CREATEPLAYERDONE') {
      const pl = loadPlayers();
      const why = nameProblem(pl, newName);
      if (why) return void say({ empty: OWN.playerEmpty, taken: OWN.playerTaken, full: OWN.playerFull }[why]);
      createPlayer(pl, newName, newPicture);
      savePlayers(pl);
      reloadPlayer();
      return back();
    }
    if (cb === 'REMOVEPLAYER') {
      const pl = loadPlayers();
      if (pl.current < 0) return;
      removePlayer(pl, pl.current);
      savePlayers(pl);
      reloadPlayer();
      return void say(OWN.playerRemoved);
    }
    if (cb === 'SETNAMETHENBACK') {
      if (!profile()) return void say(OWN.playerNone);
      const then = afterPlayer;
      afterPlayer = null;
      if (!then) return back();
      current = stack.pop() ?? 'main';
      return then();
    }
    // Factory Driver.
    if (FACTORY_SCREENS.includes(current)) {
      if (dest === 'missionbrief') {
        if (current === 'fwelcome' || current === 'flicense') {
          factoryHub();
          return void show('fbrief');
        }
        return void show('fbrief');
      }
      if (dest === 'missionmap') return void show('fmap');
      if (dest === 'teamprofile') return void show('fteam');
      if (dest === 'firstlicense') return void show('flicense', false);
      if (dest === 'levelbadge') return void show('fbadge', false);
      if (dest === 'levelvictory') return void show('flevel', false);
      if (cb === 'PROFILEINC' || cb === 'PROFILEDEC') {
        teamIdx = (teamIdx + (cb === 'PROFILEINC' ? 1 : TEAM.length - 1)) % TEAM.length;
        return;
      }
      if (cb === 'FDMSGGOBACK') return void (fs?.prizes.length ? show('fprize', false) : factoryHub());
      if (cb === 'ACCEPTPRIZECAR') {
        const c = prizeCar();
        if (fs && c) {
          fs.prizes.shift();
          saveFactory();
          if (!cs) cs = newCareer(playerName());
          if (!cs.garage.some((o) => o.carId === c.id)) cs.garage.push({ carId: c.id, color: 0, paid: 0 });
          if (cs.current < 0) cs.current = 0;
          saveCareer(cs);
        }
        // Повідомлення — після переходу (show прибирає повідомлення попереднього екрана).
        if (fs?.prizes.length) void show('fprize', false);
        else factoryHub();
        if (fs && c) say(`${c.name}: ${OWN.factPrizeTaken}`);
        return;
      }
      if (cb === 'FACTORYDRIVERDONECONFIRM') {
        stack.length = 0;
        current = 'main';
        return void show('main', false);
      }
      if (cb === 'GOBACKMINUSONE' && current === 'fbrief') return back();
    }
    // Титри: гортання.
    if (it.name === 'ID_CREDSFWD') return void (credSpeed = credSpeed > 0 ? Math.min(144, credSpeed * 2) : 30);
    if (it.name === 'ID_CREDSBACK') return void (credSpeed = credSpeed < 0 ? Math.max(-144, credSpeed * 2) : -36);
    if (dest === 'credits') {
      credY = 0;
      credSpeed = 30;
      credT = performance.now();
      return void show('credits');
    }
    if (dest === 'chronicle') return void show('chronicle');
    if (dest === 'garage') {
      // «гараж...» швидких перегонів і нокаутів (ID_MERGEDLISTCARSETUP, destination=garage): гараж кар'єри з вибраною
      // власною машиною; «назад» повертає на той самий екран з нею ж.
      const po = pickedOwned();
      if (po && cs) cs.current = po.i;
      return void show('garage');
    }
    if (dest === 'repair') {
      if (!ownedCar()) return void say(OWN.careerEmptyGarage);
      quickfix.clear();
      return void show('repair');
    }
    if (dest === 'paintshop') {
      if (!ownedCar()) return void say(OWN.careerEmptyGarage);
      return void show('paint');
    }
    if (dest === 'carsetup') {
      if (!ownedCar()) return void say(OWN.careerEmptyGarage);
      setupSel = null;
      return void show('setup');
    }
    if (cb === 'DEFAULTSETTINGS' && cs) {
      const o = ownedCar();
      if (!o) return;
      delete o.tuning;
      saveCareer(cs);
      return void say(OWN.setupDefault);
    }
    if (dest === 'parts') {
      if (!ownedCar()) return void say(OWN.careerEmptyGarage);
      partSel = null;
      cart = [];
      cartSel = -1;
      // Обидві гілки дерева спершу згорнуті, як в оригіналі (`0x515ca0`).
      shopOpen = false;
      invOpen = false;
      return void show('parts');
    }
    if (dest === 'partsdesc.lay') return void (selPart() ? show('pdesc') : say(OWN.partsPick));
    if (dest === 'carsetupdesc') return void (setupPart() ? show('sdesc') : say(OWN.partsPick));
    if (cb === 'BUYPARTCALLBACK') {
      const p = partSel?.src === 'shop' ? selPart() : null;
      if (!p) return void say(OWN.partsPick);
      if (ownsPart(p.id)) return void say(OWN.partsOwned);
      // У списку одна покупка на слот: нова заміняє попередню того ж слоту.
      cart = [...cart.filter((d) => d.sell || slotOf(d.p) !== slotOf(p)), { p, sell: false }];
      cartSel = cart.length - 1;
      return;
    }
    if (cb === 'SELLPARTCALLBACK') {
      const p = partSel?.src === 'inv' ? selPart() : null;
      if (!p) return void say(OWN.partsPick);
      if (!isSpare(p.id)) return void say(OWN.partsSellInstalled, 2400);
      if (!cart.some((d) => d.p.id === p.id)) cart.push({ p, sell: true });
      cartSel = cart.findIndex((d) => d.p.id === p.id);
      return;
    }
    if (cb === 'REMOVEITEMCALLBACK') {
      if (cartSel >= 0) cart.splice(cartSel, 1);
      cartSel = Math.min(cartSel, cart.length - 1);
      return;
    }
    if (cb === 'CLEARLISTCALLBACK') {
      cart = [];
      cartSel = -1;
      return;
    }
    if (cb === 'PURCHASECALLBACK' && cs) {
      if (!ownedCar() || !cart.length) return;
      const total = cartTotal();
      if (cs.cash + total < 0) return void say(OWN.careerNoCash, 2400);
      cs.cash += total;
      const bought = cart.some((d) => !d.sell);
      setStock(applyDeal(pstock(), cart.filter((d) => !d.sell).map((d) => d.p), cart.filter((d) => d.sell).map((d) => d.p.id)));
      cart = [];
      cartSel = -1;
      partSel = null;
      saveCareer(cs);
      return void say(`${OWN.partsDeal}: ${signed(total)}${bought ? ` — ${OWN.partsToStock}` : ''}`, bought ? 3200 : 1800);
    }
    if (cb === 'SHOWPARTS' || cb === 'SHOWDAMAGE') return void (usedView = cb === 'SHOWPARTS' ? 'parts' : 'damage');
    if ((cb === 'INSTALLPART' || cb === 'UNINSTALLPART') && cs) {
      const p = setupPart();
      if (!p) return void say(OWN.partsPick);
      if (cb === 'UNINSTALLPART' && isRequired(p)) return void say(OWN.partsRequired, 2400);
      setStock(cb === 'INSTALLPART' ? installSpare(pstock(), partMap(), p) : uninstallPart(pstock(), p));
      saveCareer(cs);
      return void say(cb === 'INSTALLPART' ? OWN.partsBought : OWN.partsRemoved);
    }
    if ((cb === 'SAVESETTINGS' || cb === 'LOADSETTINGS') && cs) {
      // Збережений набір — один на машину (*відступ*: в оригіналі — файли наборів з іменем).
      const o = ownedCar();
      if (!o) return;
      if (cb === 'SAVESETTINGS') {
        o.savedTuning = structuredClone(o.tuning ?? {});
        saveCareer(cs);
        return void say(OWN.setupSaved);
      }
      if (!o.savedTuning) return void say(OWN.setupNoSaved);
      const t = structuredClone(o.savedTuning);
      if (Object.keys(t).length) o.tuning = t;
      else delete o.tuning;
      saveCareer(cs);
      return void say(OWN.setupLoaded);
    }
    if (cb === 'QUICKFIX' && cs) {
      const o = ownedCar();
      if (!o || !quickfix.size) return;
      const cost = totalCost(o.wear, quickfix, ownedParts(), repairYear());
      // Як в оригіналі: грошей замало — нічого не ремонтується (часткового ремонту немає).
      if (cs.cash < cost) return void say(OWN.repairNoCash, 2400);
      cs.cash -= cost;
      o.wear = repaired(o.wear, quickfix);
      // Ремонт кузова чи всього обнуляє й зони вигляду (0x50f110).
      if (quickfix.has('COSMETIC') || quickfix.has('OVERALL')) delete o.zones;
      quickfix.clear();
      saveCareer(cs);
      return void say(cost ? `${OWN.repairDone}: ${money(cost)}` : OWN.repairDone);
    }
    if (dest === 'dealership') return void show('dealer');
    if (dest === 'prerace') return void show('prerace');
    if (cb === 'DEALERCARINC' || cb === 'DEALERCARDEC') return void stepDealer(cb === 'DEALERCARINC' ? 1 : -1);
    if (dest === 'usedcars') {
      if (!cs) return;
      usedIdx = usedOrder()[0]?.i ?? 0;
      return void show('used');
    }
    if (cb === 'BUYCAR' && cs && current === 'used') {
      const rec = usedRec();
      if (!rec) return void say(OWN.usedEmpty);
      // Ціна — поточна вартість (як показано), куплена машина в гаражі коштує стільки ж.
      refreshMarket();
      const s = cs, u = usedCar();
      if (s.cash < u.asking) return void say(OWN.careerNoCash);
      return confirm(OWN.confirmBuy(rec.name, money(u.asking)), () => {
        if (!buyUsed(s, usedList().indexOf(u))) return void say(OWN.careerNoCash);
        playSfx(SFX.buy);
        usedIdx = Math.max(0, Math.min(usedIdx, usedList().length - 1));
        saveCareer(s);
        say(`${OWN.careerBought}: ${rec.name}`);
      });
    }
    if (cb === 'BUYCAR' && cs) {
      const c = dealerCar();
      if (!c) return;
      if (cs.cash < c.price) return void say(OWN.careerNoCash);
      const s = cs, color = dealerColor, interior = dealerInt;
      return confirm(OWN.confirmBuy(c.name, money(c.price)), () => {
        if (!buyCar(s, c, color, interior)) return void say(OWN.careerNoCash);
        playSfx(SFX.buy);
        saveCareer(s);
        say(`${OWN.careerBought}: ${c.name}`);
      });
    }
    if (cb === 'SELLCAR' && cs) {
      const s = cs, so = s.garage[s.current];
      if (!so) return void say(OWN.careerEmptyGarage);
      if (s.active?.car === s.current) return void say(OWN.careerInProgress);
      const rec = carById(so.carId);
      const value = sellValue(so, rec, repairYear(), carPartsOf(so));
      return confirm(OWN.confirmSell(rec?.name ?? '', money(value)), () => {
        if (!sellCar(s, s.garage.indexOf(so), value)) return void say(OWN.careerInProgress);
        playSfx(SFX.sell);
        saveCareer(s);
        say(OWN.careerSold);
      });
    }
    if (cb === 'TOURNREMAININC' || cb === 'TOURNREMAINDEC') {
      const e = selEvent();
      if (e) raceView = (viewRace(e) + (cb === 'TOURNREMAININC' ? 1 : e.races.length - 1)) % e.races.length;
      return;
    }
    // Тест-драйв: кнопки салону (destination=testdriveoval), вживаних (testdrivesquare, колбек TESTDRIVE) і
    // налаштувань (TESTDRIVECHECK — в оригіналі ще перевірка обов'язкових деталей 0x4f1a90; у порту деталей не бракує).
    if (dest === 'testdriveoval') return void (dealerCar() && show('tdnew'));
    if (dest === 'testdrivesquare') return void (usedCar() ? show('tdused') : say(OWN.careerNoCar));
    if (cb === 'TESTDRIVECHECK') return void (ownedCar() ? show('tdsetup') : say(OWN.careerEmptyGarage));
    if (cb === 'TESTDRIVENEW') return testDrive('new');
    if (cb === 'TESTDRIVEUSED') return testDrive('used');
    if (cb === 'TESTDRIVECARSETUP') return testDrive('setup');
    if (cb === 'TESTDRIVE') return practice();
    if (cb === 'FORFEITTOURNY' && cs) {
      forfeit(cs);
      saveCareer(cs);
      return back();
    }
    if (cb === 'CARCOMPARE.MERGEDCAR' || dest === 'carcompare') return void show('compare');
    if (dest === 'trackrecords') return void show('records');
    if (dest === 'loadreplay') {
      // Список одразу з localStorage, потім — без записів, чиїх байтів уже немає в IndexedDB.
      replays = listReplays();
      replayIdx = 0;
      void refreshReplays().then((l) => {
        replays = l;
        replayIdx = Math.min(replayIdx, Math.max(0, l.length - 1));
      });
      return void show('replays');
    }
    if (cb === 'STARTREPLAY') {
      const m = replays[replayIdx];
      if (!m) return void say(OWN.replayNone);
      const url = new URL(replayUrl(m), location.href);
      if (new URLSearchParams(location.search).has('mute')) url.searchParams.set('mute', '');
      view.destroy();
      car3d.destroy();
      car3dB.destroy();
      menuRoom.destroy();
      stopMusic();
      stopOvalMovie();
      leavePage(url.toString());
      return;
    }
    if (cb === 'KILLREPLAY') {
      const m = replays[replayIdx];
      if (!m) return void say(OWN.replayNone);
      view.openList(OWN.replayKillAsk, [OWN.replayKillYes, OWN.replayKillNo], 1, (i) => {
        if (i !== 0) return;
        void deleteReplay(m.id).then(() => {
          replays = listReplays();
          replayIdx = Math.min(replayIdx, Math.max(0, replays.length - 1));
          say(OWN.replayKilled);
        });
      });
      return;
    }
    if (cb === 'RESETRECORDS') return clearRecords(s.track, s.reverse);
    if (cb === 'LOOPEDINC' || cb === 'LOOPEDDEC') {
      // Стрілки обабіч карти на екрані траси — гортання трас по колу.
      const n = tracks.length;
      select('LoopedTrack.Track', (trackIndex() + (cb === 'LOOPEDINC' ? 1 : n - 1)) % n);
      return;
    }
    // Після «вільної їзди» — останній вибір гравця для перегонів (fe/opponents.ts); вибір вільної їзди — у `freeOpponents`.
    if (cb === 'SETTYPEQUICKRACE' && enterQuick(s)) save(s);
    const target: Record<string, ScreenName> = {
      singleplayer: 'single', quickrace: 'quick', location: 'location', locationQK: 'location', settings: 'settings',
      locationsetup: 'location', display: 'display', options: 'options',
      ...(net ? { protocol: 'protocol', local: 'mplocal', creategame: 'mpcreate', joingame: 'mpjoin', settingsMP: 'mpsettings', locationMP: 'mplocation' } as const : {}),
    };
    // Сторінки опцій — одна одну заміняють (без кроку в історії: «назад» веде туди, звідки відкрили опції).
    if ((dest === 'display' && current === 'options') || (dest === 'options' && current === 'display')) return void show(target[dest], false);
    const next = target[dest];
    if (next) void show(next);
  };

  /** Що з нижньої панелі показувати: «назад» — не в головному меню, «старт» — де `canplaygame=1`. */
  const bottomVisible = (layout: Layout, it: LayItem): boolean => {
    switch (it.name) {
      case 'ID_BACKBUTTON':
        return current !== 'main';
      case 'ID_PLAYGAMEBUTTON': {
        const nv = net?.playVisible(current);
        if (nv !== undefined) return nv;
      }
        // Factory Driver — старт лише з головного екрана режиму (factdone теж має canplaygame=1).
        if (FACTORY_SCREENS.includes(current)) return current === 'factory';
        // canplaygame=2 — екрани кар'єри (старт наступного заїзду події).
        return layout.screen.props.get('canplaygame') === '1' || (layout.screen.props.get('canplaygame') === '2' && careerScreen());
      case 'ID_OPTIONSBUTTON':
        return current !== 'options' && current !== 'display';
      case 'ID_EXITBUTTON':
        // «exit» — на всіх екранах, як в оригіналі (bottombar.lay); у порту — вихід до вибору гри.
        return !!ctx.exit;
      case 'ID_CASHBKGD':
      case 'ID_ACCOUNTTHINGY':
        return careerScreen() && !!cs;
      default:
        return true;
    }
  };

  const liftedPanels = new WeakSet<Layout>();
  const LOBBY_COLOR = 'ID_OWN_LOBBYCOLOR';
  /** Гараж із мережевого лобі: без торгівлі й тест-драйву (він залишає сторінку — з'єднання пропало б); «налаштування» — у лобі. */
  const LOBBY_GARAGE_HIDDEN = ['ID_SELLCARBUTTON', 'ID_NEWCARSBUTTON', 'ID_USEDCARSBUTTON', 'ID_SETTINGSBUTTON'];
  const LOBBY_OWNED_ONLY = ['repair', 'carsetup', 'parts', 'paintshop'];
  /**
   * Кімната за оригіналом (0x4d1bd0, 0x4d2100): її дає НИЖНІЙ екран стеку. Кнопка з `offset` > 0 кладе екран на
   * стек — його `room=` не діє (одиночна гра `room=ID_NONE`, відкрита з GameSetup з `offset=1`, лишає гараж).
   * У порту стек — історія «назад», тож нижній екран — найближчий зверху екран, відкритий не з `offset` > 0;
   * порожній `room=` кімнати не змінює — шукаємо нижче.
   */
  const screenRoom = new Map<ScreenName, ReturnType<typeof roomOf>>();
  const stackedScreen = new Map<ScreenName, boolean>();
  /** `offset` кнопки, що зараз переходить (press → show у тому самому кроці). */
  let navOffset = 0;
  const baseRoom = () => {
    for (const n of [current, ...stack.slice().reverse()]) {
      const r = screenRoom.get(n);
      if (!stackedScreen.get(n) && r) return r;
    }
    return null;
  };
  async function show(name: ScreenName, push = true): Promise<void> {
    // Повідомлення належить екрану, де з'явилось (результат завдання — екрану Factory Driver): з переходом зникає.
    if (name !== current) toast = null;
    // Власні кольори — з профілю вибраного гравця (міг змінитися).
    reloadSlots();
    if (name === 'used') refreshMarket();
    if (push) stackedScreen.set(name, navOffset > 0);
    navOffset = 0;
    if (push) playSfx(SFX.screen);
    if (push && name !== current) stack.push(current);
    if (name !== 'chrmovie' && name !== 'endofera') stopBoxMovie();
    if (name !== 'chronicle') stopStripMovie();
    // Пішли з хроніки — її картинки більше не потрібні.
    if (!['chronicle', 'chrphoto', 'chrpress', 'chrmovie'].includes(name)) chrRelease([]);
    if (name !== 'endofera') eraT0 = 0;
    current = name;
    const base = await assets.layout(LAYOUT[name]);
    const layout = name === 'options' ? optionsLayout(base) : name === 'display' ? displayLayout(base) : name === 'showcase' ? await showcaseLayout(base) : base;
    if (current !== name) return;
    screenRoom.set(name, roomOf(base.screen.props.get('room')));
    if (name === 'mpcreate' || name === 'mpjoin') car3d.release(); // машини на екранах лобі немає — модель гаража звільнити
    if (name === 'garage' && inLobby() && !layout.items.some((i) => i.name === LOBBY_COLOR)) {
      // Колір заводської машини в гаражі з лобі — поле «колір» самого лобі на місці «нові машини».
      const src = (await assets.layout(LAYOUT.mpcreate)).items.find((i) => i.name === 'ID_MERGEDLISTCOLOR');
      if (current !== name) return;
      if (src) layout.items.unshift({ ...src, name: LOBBY_COLOR, props: new Map(src.props).set('pos', '109,69').set('stringID', '15008') });
    }
    menuRoom.setScreen(baseRoom());
    const optFields = name === 'options' ? OPTION_FIELDS : name === 'display' ? DISPLAY_FIELDS : null;
    const optField = (it: LayItem) => (optFields ? Object.values(optFields).find((o) => `ID_OWN_${o.label}` === it.name) : undefined);
    if (name === 'used' && !usedPanelsAdded.has(layout)) {
      usedPanelsAdded.add(layout);
      const panels: [string, 'damage' | 'parts'][] = [['usedcardamage', 'damage'], ['usedcarparts', 'parts']];
      for (const [file, view] of panels) {
        const host = layout.items.find((i) => i.name === (view === 'damage' ? 'ID_USEDCARDAMAGEPANEL' : 'ID_PARTSPANEL'));
        const [px, py] = (host && layPair(host, 'pos')) ?? [0, 0];
        const sub = await assets.layout(file);
        const at = host ? layout.items.indexOf(host) + 1 : layout.items.length;
        const add: LayItem[] = [];
        for (const it of sub.items) {
          const pos = layPair(it, 'pos');
          if (it.id === 'REAL.BLACK_640x480' || !pos) continue;
          const c: LayItem = { ...it, props: new Map(it.props) };
          c.props.set('pos', `${pos[0] + px},${pos[1] + py}`);
          usedPanelOf.set(c, view);
          add.push(c);
        }
        layout.items.splice(at, 0, ...add);
      }
      // Список деталей вживаної — над панеллю деталей (елементи малюються з кінця, перший — найвище).
      const box = layout.items.find((i) => i.name === 'ID_PARTSBOX');
      if (box) layout.items.unshift(...layout.items.splice(layout.items.indexOf(box), 1));
    }
    const prep = await prepare(assets, layout, ['bottombar']);
    if (current !== name) return;
    const bottom = prep.layouts[prep.layouts.length - 1];
    layoutCache.set(name, new Set(layout.items.map((i) => i.id)));
    if (name === 'single' && !layout.items.includes(FREE)) layout.items.push(FREE);
    if (name === 'factory' && !layout.items.includes(MISSION_PICK)) layout.items.unshift(MISSION_PICK);
    if (KO_SCREENS.includes(name) && name !== 'koinfo' && !layout.items.includes(KO_NEW)) layout.items.unshift(KO_NEW);
    if (name === 'players' && !layout.items.includes(SAV_IMPORT)) layout.items.push(SAV_IMPORT, SAV_EXPORT);
    net?.layout(name, layout);
    if (name === 'compare') void loadSpecs();
    if (name === 'dealer' || name === 'garage' || name === 'location') {
      // Панель машини/траси (x ≥ 320, y 413…456) стоїть упритул до «опції...» нижньої смуги (y 452): на телефоні
      // нижній рядок зливався з кнопкою — піднімаємо панель на 8 пікселів (один раз: макет кешується).
      if (!liftedPanels.has(layout)) {
        liftedPanels.add(layout);
        for (const it of layout.items) {
          const pos = layPair(it, 'pos');
          if (pos && pos[0] >= 320 && pos[1] >= 413 && pos[1] <= 456) it.props.set('pos', `${pos[0]},${pos[1] - 8}`);
        }
      }
      if (name === 'dealer') await refreshDealerPaints();
    }
    if (name === 'location') getShapes(`${tracks[trackIndex()].art}.fsh`, 'TrackArt');
    if (name === 'prerace') raceView = -1;
    const bind: Bindings = {
      choice,
      select,
      watch,
      format,
      custom: (g, it, x, y, hits, st) => drawCustom(g, name, it, x, y, hits, st),
      selected: (it) => name === 'chronicle' && !!it.props.get('callback') && it.props.get('callback') === chrFam,
      level: (src) => {
        if (name === 'garage' && lobbyFactory() && src === 'OwnedCars.Car(OVERALLDAMAGE)') return 1; // заводська — ціла
        const dw = damageWatch(src);
        return dw ? dw.cond / 100 : (metric(src)?.level ?? null);
      },
      flag: (acc) => quickfix.has(acc.replace('QUICKFIX.', '') as Group | 'OVERALL'),
      toggle: (acc) => {
        const g = acc.replace('QUICKFIX.', '') as Group | 'OVERALL';
        if (quickfix.has(g)) quickfix.delete(g);
        // Як 0x50f3f0: поки стоїть «ЗАГАЛОМ», прапорці груп зняті (ремонт усього й так їх охоплює).
        else if (g === 'OVERALL') {
          quickfix.clear();
          quickfix.add(g);
        } else if (!quickfix.has('OVERALL')) quickfix.add(g);
      },
      press,
      text: (it) => {
        if (it === FREE) return OWN.freeRide;
        if (it === MISSION_PICK) return OWN.factMission;
        if (it === KO_NEW) return OWN.koNew;
        if (it === SAV_IMPORT) return OWN.savImport;
        if (it === SAV_EXPORT) return OWN.savExport;
        if (it.name === 'ID_OWN_OPTIONSHEADER') return OWN.options;
        if (name === 'compare' && it.id === 'REAL.LABEL') {
          const row = [10702, 10701, 10700, 10706, 10705].indexOf(layNum(it, 'stringID', 0));
          if (row >= 0) return OWN.compareRows[row];
        }
        if (it.name === 'ID_OWN_GAMEFILES') return OWN.gameFiles;
        if (it.name === 'ID_OWN_OPTPAGE') return name === 'display' ? OWN.optPageControls : OWN.optPageDisplay;
        const f = optField(it);
        return f ? (OWN[f.label] as string) : null;
      },
      helpText: (it) => {
        if (it === FREE) return OWN.freeRideHelp;
        if (it === SAV_IMPORT) return OWN.savImportHelp;
        if (it === SAV_EXPORT) return OWN.savExportHelp;
        if (it === MISSION_PICK) return OWN.factNoDrive;
        const f = optField(it);
        return f ? (OWN[f.help] as string) : null;
      },
      // «гараж...» (ID_MERGEDLISTCARSETUP) — у кар'єрі на місці кольору; у швидких перегонах — колір.
      visible: (it) =>
        bottom.items.includes(it)
          ? bottomVisible(layout, it)
          : // «гараж...» — для машини з гаража, колір — для заводської (одне місце 101,71).
            (it.name !== 'ID_MERGEDLISTCARSETUP' || (it.id === 'NFS5.GOTOBUTTON' && !!pickedOwned())) &&
            (it.name !== 'ID_MERGEDLISTCOLOR' || !pickedOwned()) &&
            (it.name !== LOBBY_COLOR || lobbyFactory()) &&
            // Заводська машина в гаражі з лобі: «куплено за», «вартість» — лише для своїх.
            !(name === 'garage' && lobbyFactory() && ['12503', '12504'].includes(it.props.get('stringID') ?? '')) &&
            (!inLobby() || ((name !== 'garage' || !LOBBY_GARAGE_HIDDEN.includes(it.name ?? '')) && it.props.get('callback') !== 'TESTDRIVECHECK')) &&
            // Гараж: «зняти з продажу» на місці «продати» (продаж у порту миттєвий); салон: колір салону — немає даних.
            it.name !== 'ID_REMOVEFMBUTTON' &&
            // Вживані: панелі «деталі»/«пошкодження» (вставлені з usedcardamage/usedcarparts) перемикають ці кнопки.
            (it.name !== 'ID_SHOWPARTSBUTTON' || usedView === 'damage') && (it.name !== 'ID_SHOWDAMAGEBUTTON' || usedView === 'parts') &&
            (!usedPanelOf.has(it) || usedPanelOf.get(it) === usedView) && (it.name !== 'ID_PARTSBOX' || usedView === 'parts') &&
            // Налаштування: «встановити» й «зняти» — на одному місці: для деталі зі складу — перша.
            (it.name !== 'ID_INSTALLBUTTON' || (!!setupPart() && isSpare(setupSel!))) &&
            (it.name !== 'ID_UNINSTALLBUTTON' || !setupPart() || !isSpare(setupSel!)) &&
            !PAINT_HIDDEN.has(it.props.get('accessor') ?? '') &&
            // Налаштування: друга панель передач (346,161) — дубль (рамки значень макета — під 379,160).
            !(it.name === 'ID_GEARRATIOPANEL' && it.props.get('pos') === '346,161') &&
            it.props.get('stringID') !== '11012' &&
            // Заїзди події: «вийти з події» — лише коли подія триває.
            (it.name !== 'ID_FORFEITBUTTON' || cs?.active?.event === selEvent()?.index) &&
            // Нокаут: «нова серія» — лише коли серія триває.
            (it !== KO_NEW || (!!ko && !ko.outcome && ko.quick === (name === 'qknockout'))) &&
            // Гравці: «видалити» — коли є кого.
            (it.name !== 'ID_REMOVEBUTTON' || !!profile()) &&
            // Ремонт: червона смуга рядка `ID_BAR<ГРУПА>` — лише з прапорцем «ремонт» цього рядка (0x50f3f0 → 0x50d910).
            (name !== 'repair' || !it.name?.startsWith('ID_BAR') || quickfix.has(it.name.slice(6) as Group | 'OVERALL')),
      enabled: (it) =>
        !isSoon(it) && !(it.name === 'ID_QUICKFIXBUTTON' && !quickfix.size) &&
        !(name === 'garage' && lobbyFactory() && LOBBY_OWNED_ONLY.includes(it.props.get('destination') ?? '')) &&
        // Повтори: «дивитися» й «вилучити» — коли є що.
        !((it.name === 'ID_LOADREPLAYBUTTON' || it.name === 'ID_REMOVEREPLAYBUTTON') && !replays.length) &&
        // Деталі: як в оригіналі, кнопки бляклі, доки дія неможлива (знімки 2026-12-13): «купити» — вибрано деталь
        // крамниці, якої ще немає; «продати» — зняту деталь складу; «прибрати» — рядок списку; «очистити» й
        // «прийняти» — список не порожній.
        (name !== 'parts' || partsButtonOn(it.props.get('callback') ?? '', it.props.get('destination') ?? '')) &&
        (name !== 'setup' || setupButtonOn(it)),
      transparent: () => menuRoom.active,
      underlay: (g, it, x, y, w, h) => {
        if (it.id === 'NFS5.3DCAR') {
          // Вживані: поле машини в панелі стану — вікно в рендер під меню (тло екрана під панеллю непрозоре).
          if (name === 'used') return void g.clearRect(x, y, w, h);
          // Машину малює рендерер під прозорим меню. У порівнянні внутрішній овал FullOval непрозорий (в оригіналі
          // там 3D-кімната) — вирізаємо його верхню половину під дві машини.
          if (name === 'compare') {
            g.save();
            g.beginPath();
            g.ellipse(COMPARE_OVAL.cx, COMPARE_OVAL.cy, COMPARE_OVAL.rx, COMPARE_OVAL.ry, 0, Math.PI, Math.PI * 2);
            g.clip();
            g.clearRect(0, 0, 640, COMPARE_OVAL.cy);
            g.restore();
          }
          return;
        }
        // Відео в овалі → картинка ери (у титрах — темне тло під текст).
        if (name === 'credits') {
          g.fillStyle = 'rgba(0,0,0,0.85)';
          g.beginPath();
          g.ellipse(x + w / 2, y + h / 2, w / 2 + 4, h / 2 + 4, 0, 0, Math.PI * 2);
          g.fill();
          return;
        }
        // Відео (коли «Вигляд» під'єднає програвач — fe/movies.ts): ролик ери замість картинки.
        const mv = ovalMovieCycle(eraMovie(car().year))?.frame();
        if (mv) {
          g.save();
          g.beginPath();
          g.ellipse(x + w / 2, y + h / 2, w / 2 + 4, h / 2 + 4, 0, 0, Math.PI * 2);
          g.clip();
          g.drawImage(mv, x - 4, y - 4, w + 8, h + 8);
          g.restore();
          return;
        }
        const era = eraReady?.shapes;
        if (!era) return;
        g.save();
        g.beginPath();
        g.ellipse(x + w / 2, y + h / 2, w / 2 + 4, h / 2 + 4, 0, 0, Math.PI * 2);
        g.clip();
        for (let k = 0; k < era.count; k++) {
          const sh = era.get(k)!;
          g.drawImage(sh.canvas, sh.image.x, sh.image.y);
        }
        g.restore();
      },
      overlay: (g) => {
        // Вступні ролики поверх усього меню (дотик — пропустити); музика меню — лише після вступу.
        if (intro?.done) {
          intro = null;
          early.clear(); // вступ пропущено до inPC — заздалегідь прочитаний файл більше не потрібен
          void playMusic('menu');
        }
        introFrame = intro?.current()?.frame() ?? null;
        if (intro) {
          g.fillStyle = '#000';
          g.fillRect(0, 0, 640, 480);
          return;
        }
        // Логотип машини — віджет CarLogo макета: у швидких перегонах pos — лівий край у смузі праворуч,
        // у налаштуваннях смуга симетрична відносно x 320, тож там логотип по центру (гіпотеза).
        // У порівнянні два логотипи: accessor=GenericCar2.Car — друга машина від x, othersource=CarCompare1 —
        // перша, align=2 — правим краєм до x.
        if (careerScreen()) drawEraTabs(g);
        for (const it of layout.items) {
          if (it.id !== 'NFS5.CarLogo') continue;
          if (name === 'chrphoto' || name === 'chrpress') {
            drawChronLogo(g, layPair(it, 'pos')?.[0] ?? 320, layPair(it, 'pos')?.[1] ?? 86);
            continue;
          }
          if (name.startsWith('chr')) continue;
          const [lx, ly] = layPair(it, 'pos') ?? [0, 0];
          const [lw, lh] = layPair(it, 'size') ?? [100, 30];
          const fc = name === 'fprize' ? prizeCar() : name === 'factory' ? carById(mission()?.car ?? -1) : undefined;
          if (FACTORY_SCREENS.includes(name) && !fc) continue;
          const la = it.props.get('accessor');
          const which = fc ?? (la === 'GenericCar2.Car' ? car2() : la === 'UsedCar.Car' ? usedRec() : la === 'OwnedCars.Car' ? ownedRec() : la === 'DealerCar.Car' ? dealerCar() : car());
          if (!which) continue;
          const align = name === 'settings' ? 'center' : layNum(it, 'align', 0) === 2 ? 'right' : 'left';
          drawLogo(g, which, lx, ly, lw, Math.min(lh, 30), align);
        }
        if (name === 'location' && menuRoom.id !== 'ID_TRACK') drawTrackArt(g);
        if (name === 'records') drawRecords(g, layout);
        if (name === 'chrmovie') drawChronMovie(g);
        if (name === 'chronicle') drawChronStrip(g);
        if (name === 'career') drawRaces(g);
        if (name === 'factory') drawMissionInfo(g);
        if (name === 'flicense' || name === 'fbadge') drawRank(g);
        if (KO_SCREENS.includes(name)) drawKnockout(g, name === 'koinfo' ? !!ko?.quick : name === 'qknockout');
        if (name === 'endofera') drawEndOfEra(g);
        if (name === 'credits') drawCredits(g);
        if (name === 'used') drawUsed(g);
        if (name === 'showcase') {
          // Відкрита вкладка — бурштинова рамка навколо кнопки.
          const tab = layout.items.find((i) => i.props.get('callback') === `SHOWCASETAB:${showcaseTab}`);
          const p = tab && layPair(tab, 'pos');
          if (p) {
            g.strokeStyle = '#ffbb00';
            g.lineWidth = 2;
            g.strokeRect(p[0] - 1, p[1] - 2, layNum(tab, 'width', 160) - 6, 20);
            g.lineWidth = 1;
          }
        }
        if (name === 'players' && !loadPlayers().list.length) {
          const t = OWN.playerNone;
          smallFont.draw(g, t, Math.round(359 - smallFont.measure(t) / 2), 226, '#202020');
        }
        if (name === 'prerace') {
          const e = selEvent();
          const t = e && trackById(e.races[viewRace(e)].track);
          if (t && menuRoom.id !== 'ID_TRACK') drawTrackArt(g, t);
        }
        if (name === 'options' || name === 'display') {
          // Смуга над полями (у налаштуваннях там логотип машини).
          const f = listFont;
          const t = name === 'display' ? OWN.optDisplayTitle : OWN.optTitle;
          f.draw(g, t, Math.round(320 - f.measure(t) / 2), 168, '#d8d8d8');
        }
        if (toast && performance.now() < toast.until) {
          view.animate();
          // Повідомлення; « · » — новий рядок (підсумки заїздів кар'єри).
          const f = listFont;
          const lines = toast.text.split(' · ');
          const tw = Math.max(...lines.map((l) => f.measure(l)));
          const lh = f.height + 3;
          const th = lines.length * lh + 5;
          const ty = Math.round(240 - th / 2);
          g.fillStyle = 'rgba(0,0,0,0.8)';
          g.fillRect(320 - tw / 2 - 10, ty, tw + 20, th);
          g.strokeStyle = '#ffbb00';
          g.strokeRect(320 - tw / 2 - 9.5, ty + 0.5, tw + 19, th - 1);
          lines.forEach((l, k) => f.draw(g, l, Math.round(320 - f.measure(l) / 2), ty + 4 + k * lh, '#ffbb00'));
        }
      },
    };
    painter = new ScreenPainter(prep, strings, net ? net.wrap(name, bind) : bind);
    view.setPainter(painter);
    if (name === 'newplayer') {
      const box = layout.items.find((i) => i.id === 'NFS5.INPUTBOX');
      const [ix, iy] = (box && layPair(box, 'pos')) ?? [277, 162];
      view.openInput(ix, iy - 3, box ? layNum(box, 'width', 157) : 157, 18, newName, NAME_MAX, (v) => (newName = v), () =>
        press({ index: 0, id: 'NFS5.GOTOBUTTON', name: 'ID_OWN_ENTER', props: new Map([['callback', 'CREATEPLAYERDONE']]) }));
    }
    // 3D-машини макета: у швидких перегонах — одна (вибрана), у порівнянні — дві (accessor=GenericCar2.Car — друга,
    // у фарбі 1 її .clr).
    const slots = layout.items
      .filter((i) => i.id === 'NFS5.3DCAR')
      .slice(0, 2)
      .map((item, k) => ({ item, view3d: k === 0 ? car3d : car3dB, second: item.props.get('accessor') === 'GenericCar2.Car' }));
    const second2Paint = { crp: '', paint: null as Paint | null };
    const showSlot = (sl: (typeof slots)[number]) => {
      const acc = sl.item.props.get('accessor');
      if (acc === 'OwnedCars.Car' && !lobbyFactory()) {
        const o = ownedCar();
        const c = ownedRec();
        if (!o || !c) return sl.view3d.hide();
        // Деталі тюнінгу на машині (render/carParts.ts): бампери, спойлери, диски — одразу після встановлення.
        return void sl.view3d.show(c.crp, c.style, carPaint(c, o.color, o), shownParts(), o.zones ?? null);
      }
      if (acc === 'UsedCar.Car') {
        const u = usedCar();
        const c = usedRec();
        if (!u || !c || usedView !== 'damage') return sl.view3d.hide();
        return void sl.view3d.show(c.crp, c.style, carPaint(c, u.color), [], usedZones(u));
      }
      if (acc === 'DealerCar.Car') {
        const c = dealerCar();
        if (!c) return sl.view3d.hide();
        return void sl.view3d.show(c.crp, c.style, carPaint(c, dealerColor, null, null, dealerInt));
      }
      if (acc === 'FactoryDriver.Car' || acc === 'FDPrizeCars.Car') {
        const m = mission();
        const c = acc === 'FDPrizeCars.Car' ? prizeCar() : m ? carById(m.car) : undefined;
        if (!c) return sl.view3d.hide();
        return void sl.view3d.show(c.crp, c.style, carPaint(c, 0));
      }
      if (!sl.second) {
        const po = pickedOwned();
        return void sl.view3d.show(car().crp, car().style, quickPaint(), po ? valueParts(po.c, po.o.parts, assets.parts, stock) : []);
      }
      const c = car2();
      if (second2Paint.crp !== c.crp) {
        second2Paint.crp = c.crp;
        second2Paint.paint = null;
        void carPaints(c.crp).then((p) => second2Paint.crp === c.crp && (second2Paint.paint = p[0] ?? null));
      }
      void sl.view3d.show(c.crp, c.style, carPaint(c, 0));
    };
    for (const sl of slots) showSlot(sl);
    view.onFrame = (t) => {
      const r = view.rect;
      for (const v of [car3d, car3dB]) if (!slots.some((sl) => sl.view3d === v) || current !== name) v.hide();
      for (const sl of slots) {
        if (current !== name) break;
        // У порівнянні поля 3DCAR (100×100) замалі — кожна машина займає свою половину вирізаного овалу.
        const left = layNum(sl.item, 'positiontype', 0) === 1;
        const o = COMPARE_OVAL;
        const [x, y] = name === 'compare' ? [left ? o.cx - o.rx : o.cx, o.cy - o.ry] : layPair(sl.item, 'pos') ?? [0, 0];
        const [w, h] = name === 'compare' ? [o.rx, o.ry] : layPair(sl.item, 'size') ?? [0, 0];
        sl.view3d.background = name === 'compare' ? COMPARE_BG : 0x000000;
        sl.view3d.fill = 1;
        sl.view3d.backdrop = fieldBackdrop(layout.items, sl.item);
        sl.view3d.rect = { x: r.x + x * r.s, y: r.y + y * r.s, w: w * r.s, h: h * r.s };
        showSlot(sl);
      }
      if (current !== name) return;
      // 3D-кімната: машина поля NFS5.3DCAR — у кімнату; зала трас — картинки й поворот на вибрану трасу.
      if (menuRoom.id) {
        const cs3 = car3d.carScene;
        // Поле 3D-машини в макеті — межі зон гаража (дах — верхні 5/16, капот і багажник — крайні шості частини).
        const it3 = slots[0]?.item;
        const p3 = it3 && layPair(it3, 'pos');
        const s3 = it3 && layPair(it3, 'size');
        menuRoom.widget = p3 && s3 ? { x: p3[0], y: p3[1], w: s3[0], h: s3[1] } : null;
        const di = name === 'dealer' ? dealerIdx : 0;
        // Переїзд між боксами — коли нова машина вже завантажена (як 0x4e93b0: спершу машина, потім переліт); номер
        // запам'ятовується разом із машиною, інакше під час завантаження він уже новий і напрям виходив 0.
        const fresh = !!cs3 && cs3 !== roomDealerCar;
        // Анімується лише крок ±1 (0x4e8c70): стрибок у списку на кілька машин — миттєво, як в оригіналі.
        const dir = fresh && name === 'dealer' && roomDealerIdx >= 0 && Math.abs(di - roomDealerIdx) === 1 ? ((di - roomDealerIdx) as -1 | 1) : 0;
        // Вживані: машина — у полі панелі стану (usedcardamage, 288,6 268×169), як в оригіналі, не в кімнаті.
        const roomCar = name === 'used' ? null : cs3;
        menuRoom.setCar(roomCar, roomCar, { index: di, dir });
        if (fresh) {
          roomDealerIdx = name === 'dealer' ? di : -1;
          roomDealerCar = cs3;
        }
        if (menuRoom.id === 'ID_TRACK') {
          const e = name === 'prerace' ? selEvent() : undefined;
          const kt = name === 'koinfo' && ko ? tracks.find((x) => x.file === ko!.tracks[ko!.round]) : undefined;
          const tr = kt ?? (e ? trackById(e.races[viewRace(e)].track) : tracks[trackIndex()]);
          if (tr) menuRoom.setTrack(tr.art, tracks.indexOf(tr));
        }
      }
      if (menuRoom.render(t, r)) {
        if (name === 'used') car3d.render(t, false);
        if (menuRoom.moving || (name === 'used' && car3d.spinning)) view.animate();
        return;
      }
      car3d.render(t);
      car3dB.render(t, false);
      if (car3d.spinning || car3dB.spinning) view.animate();
    };
  }

  /** Портрет гравця `ALLdrivr.fsh` (0…7; 8 — без портрета). */
  const portrait = (k: number) => getShapes('ALLdrivr.fsh')?.get(k)?.canvas ?? null;
  const LICENSE = ['License.fsh', 'License.fsh', 'License2.fsh', 'License3.fsh', 'License4.fsh'];
  /**
   * Ліцензія тест-пілота (`License*.fsh` за званням) з портретом гравця у віконці (19,47 від кута картки — збігається з
   * PLAYERPICTURE 215,257 при BADGE 197,210 у levelbadge.lay); `k` — масштаб.
   */
  const drawLicense = (g: CanvasRenderingContext2D, x: number, y: number, k: number, rank: number, pic: number) => {
    const card = getShapes(LICENSE[Math.max(0, Math.min(4, rank))])?.get(0)?.canvas;
    if (!card) return;
    if (k === 1) {
      const sh = getShapes('LicenseShadow.fsh');
      const r = sh?.get(0)?.canvas;
      const b = sh?.get(1)?.canvas;
      if (r) g.drawImage(r, x + card.width, y + 6);
      if (b) g.drawImage(b, x + 6, y + card.height);
    }
    g.drawImage(card, x, y, card.width * k, card.height * k);
    const face = portrait(pic);
    if (face) g.drawImage(face, x + 19 * k, y + 47 * k, face.width * k, face.height * k);
  };

  /** Віджети, яких ScreenPainter не знає: портрети, ліцензія, карта завдання, список гравців, поле імені. */
  /**
   * Списки деталей як дерево оригіналу (знімки 2026-12-13): червоні гілки, що згортаються («деталі для машини»,
   * «склад деталей»), сірі заголовки груп (двигун … кузов), рядки — назва `festrings` і ціна праворуч. Темним по
   * світлій панелі; встановлене й куплене — сірим. Вікно рядків іде за вибраним (дотик до крайнього — прокрутка),
   * ▲/▼ праворуч гортають.
   */
  type TreeRow =
    | { kind: 'head'; text: string; open: boolean; toggle: () => void }
    | { kind: 'group'; text: string }
    | { kind: 'item'; text: string; value: string; dim?: boolean; on?: boolean; pick?: () => void };
  const listTop = new Map<string, number>();
  const listFocus = new Map<string, number>();
  const drawTree = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[], key: string, rows: TreeRow[], focus: number) => {
    const bw = layNum(it, 'width', 438);
    const row = 13;
    const vis = Math.max(1, Math.floor(layNum(it, 'selectionboxmaxheight', 100) / row));
    // Тягнення пальцем (fe/dragScroll.ts): інерція — до розрахунку вершини.
    const pan: PanTarget = { key, rowH: row, get: () => listTop.get(key) ?? 0, set: (v) => listTop.set(key, v), max: () => rows.length - vis };
    listPan.step(key, performance.now() / 1000);
    let top = listTop.get(key) ?? 0;
    if (focus !== (listFocus.get(key) ?? -1)) {
      listFocus.set(key, focus);
      if (focus >= 0 && (focus < top + 1 || focus > top + vis - 2)) top = focus - Math.floor(vis / 2);
    }
    top = Math.max(0, Math.min(top, rows.length - vis));
    listTop.set(key, top);
    const scroll = rows.length > vis;
    const iw = scroll ? bw - 14 : bw;
    rows.slice(top, top + vis).forEach((r, k) => {
      const ry = y + 1 + k * row;
      if (r.kind === 'head') {
        g.fillStyle = '#b00000';
        g.fillRect(x, ry - 1, iw, row - 1);
        // Розгорнути/згорнути — `min4`/`pls4` (15×13, weeicons #11/#12; *гіпотеза*: їхнє місце в коді не знайдено).
        const tog = wee(r.open ? WEE.treeOpen : WEE.treeClosed);
        if (tog) g.drawImage(tog, x, ry - 1, 13, 12);
        smallFont.draw(g, r.text, x + 17, ry + 1, '#ffffff');
        hits.push(withPan({ x, y: ry - 1, w: iw, h: row, item: it, help: '', run: r.toggle }, pan));
        return;
      }
      if (r.kind === 'group') {
        g.fillStyle = 'rgba(255,255,255,0.45)';
        g.fillRect(x + 8, ry - 1, iw - 8, row - 1);
        g.strokeStyle = 'rgba(0,0,0,0.45)';
        g.strokeRect(x + 8.5, ry - 0.5, iw - 9, row - 2);
        smallFont.draw(g, r.text, Math.round(x + 8 + (iw - 8 - smallFont.measure(r.text)) / 2), ry + 1, '#202020');
        return;
      }
      if (r.on) {
        g.fillStyle = 'rgba(176,0,0,0.9)';
        g.fillRect(x, ry - 1, iw, row);
      }
      const color = r.on ? '#ffffff' : r.dim ? '#7a7a7a' : '#101010';
      g.fillStyle = color;
      g.fillRect(x + 10, ry + 8, 4, 1);
      smallFont.draw(g, r.text, x + 18, ry + 1, color);
      smallFont.draw(g, r.value, Math.round(x + iw - 6 - smallFont.measure(r.value)), ry + 1, color);
      if (r.pick) hits.push(withPan({ x, y: ry - 1, w: iw, h: row, item: it, help: '', run: r.pick }, pan));
    });
    if (scroll) {
      const h = vis * row;
      const ax = x + bw - 14;
      // Смуга прокрутки списків (0x4db530): жолоб 0x80FEDD81, стрілки `ARup`/`A2up` (16×13) з weeicons.
      g.fillStyle = 'rgba(254,221,129,0.5)';
      g.fillRect(ax, y, 14, h);
      const arrowImg = (i: number, ay: number, on: boolean) => {
        const img = wee(i);
        if (!img) return;
        g.globalAlpha = on ? 1 : 0.35;
        g.drawImage(img, ax, ay, 14, 13);
        g.globalAlpha = 1;
      };
      arrowImg(WEE.up, y, top > 0);
      arrowImg(WEE.down, y + h - 13, top + vis < rows.length);
      const page = Math.max(1, vis - 2);
      hits.push({ x: ax - 2, y, w: 14, h: h / 2, item: it, help: '', run: () => listTop.set(key, Math.max(0, top - page)) });
      hits.push({ x: ax - 2, y: y + h / 2, w: 14, h: h / 2, item: it, help: '', run: () => listTop.set(key, top + page) });
      // Порожнє місце списку (заголовки груп) — теж тягнеться; рядки, додані раніше, виграють дотик.
      hits.push(withPan({ x, y, w: iw, h, item: it, help: '', run: () => {} }, pan, true));
    }
  };
  /** Рядки груп і деталей (`groupRows`); `on` — вибрана, її індекс стає фокусом вікна. */
  const treeItems = <T,>(rows: TreeRow[], items: T[], part: (x: T) => PartRecord, row: (x: T) => Omit<TreeRow & { kind: 'item' }, 'kind'>) => {
    let focus = -1;
    for (const r of groupRows(items, part)) {
      if ('group' in r) {
        rows.push({ kind: 'group', text: strings.get(GROUP_TITLE[r.group]) });
        continue;
      }
      const v = row(r.item);
      if (v.on) focus = rows.length;
      rows.push({ kind: 'item', ...v });
    }
    return focus;
  };
  /** «деталі»: крамниця й склад (`Parts.AllParts`). */
  const drawShopTree = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[]) => {
    const rows: TreeRow[] = [];
    let focus = -1;
    const item = (src: 'shop' | 'inv', price: (p: PartRecord) => number) => (p: PartRecord) => {
      const installed = src === 'inv' && !isSpare(p.id);
      const owned = src === 'shop' && ownsPart(p.id);
      const inCart = cart.some((d) => d.p.id === p.id);
      const tag = installed ? OWN.partsInstalled : owned ? OWN.partsOwnedTag : inCart ? OWN.partsInCart : '';
      return {
        text: tag ? `${partTitle(p, sget)}  (${tag})` : partTitle(p, sget),
        value: money(price(p)),
        dim: installed || owned,
        on: partSel?.src === src && partSel.id === p.id,
        pick: () => (partSel = { src, id: p.id }),
      };
    };
    rows.push({ kind: 'head', text: strings.get(2550).replace('%s', ownedRec()?.name ?? ''), open: shopOpen, toggle: () => (shopOpen = !shopOpen) });
    if (shopOpen) focus = Math.max(focus, treeItems(rows, partShop(), (p) => p, item('shop', partPrice)));
    rows.push({ kind: 'head', text: strings.get(2551), open: invOpen, toggle: () => (invOpen = !invOpen) });
    if (invOpen) focus = Math.max(focus, treeItems(rows, storeParts(), (p) => p, item('inv', partSell)));
    drawTree(g, it, x, y, hits, 'shop', rows, focus);
  };
  /** Список угод (`Parts.ShoppingList`): купівля — мінус, продаж — плюс, за групами. */
  const drawDeals = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[]) => {
    const rows: TreeRow[] = [];
    const focus = treeItems(rows, cart, (d) => d.p, (d) => {
      const i = cart.indexOf(d);
      return { text: partTitle(d.p, sget), value: signed(dealPrice(d)), on: i === cartSel, pick: () => (cartSel = i) };
    });
    drawTree(g, it, x, y, hits, 'cart', rows, focus);
  };
  /**
   * Налаштування (`Parts.InstallList`, `0x5166e0`): один список — встановлені деталі й сумісні зі складу разом, без
   * «Body», за групами, у групі — за типом, ціною й номером; праворуч «ВСТАНОВЛЕНО» чи притушене «ЗНЯТО» (`0x516960`).
   */
  const drawInstallTree = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[]) => {
    const rows: TreeRow[] = [];
    const list = [
      ...shownParts().filter((p) => !isBodyStub(p)).map((p) => ({ p, on: true })),
      ...spareParts().map((p) => ({ p, on: false })),
    ].sort((a, b) => partOrder(a.p, b.p));
    const focus = treeItems(rows, list, (x) => x.p, ({ p, on }) => ({
      text: partTitle(p, sget), value: strings.get(on ? 2552 : 2565), dim: !on, on: setupSel === p.id, pick: () => (setupSel = p.id),
    }));
    drawTree(g, it, x, y, hits, 'setup', rows, focus);
  };
  /** Вживані, панель «деталі» (`Parts.UsedDamageList`): деталі машини ринку й пошкодження їхньої групи. */
  const drawUsedParts = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[]) => {
    const u = usedCar();
    const c = usedRec();
    if (!u || !c) return;
    const rows: TreeRow[] = [];
    treeItems(rows, valueParts(c, undefined, assets.parts, stock), (p) => p, (p) => ({
      text: partTitle(p, sget),
      value: `${Math.round(groupDamage(u.wear, partGroup(p)))}%`,
    }));
    drawTree(g, it, x, y, hits, 'used', rows, -1);
  };
  /** Вживані: ринок порожній — підказка замість панелей. */
  const drawUsed = (g: CanvasRenderingContext2D) => {
    if (usedCar() && usedRec()) return;
    const t = OWN.usedEmpty;
    listFont.draw(g, t, Math.round(320 - listFont.measure(t) / 2), 250, '#e8e8e8');
  };

  /**
   * Налаштування машини (`carsetup.lay`): повзунок `CarSettingSlider` (90×13) — межі оригіналу (`RANGE`), дотик ставить
   * значення за місцем; `CARSETTINGBUTTON` — ± (`helptext` 1032 — більше, 1033 — менше); панель передач
   * `gearratio.lay` (рядки по 14 пікселів: ◂ значення ▸) — малюється тут же.
   */
  const setTuning = (f: (t: Tuning) => Tuning) => {
    const o = ownedCar();
    if (!o || !cs) return;
    const t = f(o.tuning ?? {});
    if (Object.keys(t).length) o.tuning = t;
    else delete o.tuning;
    saveCareer(cs);
  };
  /** Картинка `weeicons.fsh` за номером (кнопки ± `min1…3`/`pls1…3`, бігунок `SLnr/SLhi/SLin`, `min4/pls4`, прокрутка). */
  const wee = (i: number) => getShapes('weeicons.fsh')?.get(i)?.canvas ?? null;
  const WEE = { minus: 0, plus: 3, knob: 8, knobHover: 34, treeOpen: 11, treeClosed: 12, up: 19, down: 22 };
  /** Кнопка ± (`CarSettingButton.ctr`): `min1/pls1` звичайна, `min2/pls2` під курсором (номери — з макета). */
  const plusMinus = (g: CanvasRenderingContext2D, x: number, y: number, plus: boolean, hot: boolean) => {
    const img = wee((plus ? WEE.plus : WEE.minus) + (hot ? 1 : 0));
    if (img) g.drawImage(img, x, y);
  };
  const drawSetup = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[], st: DrawState) => {
    const o = ownedCar();
    if (!o) return;
    const acc = it.props.get('accessor') ?? '';
    const help = (id: number) => strings.get(id);
    if (it.id === 'NFS5.CarSettingSlider') {
      const key = ACCESSOR_KEY[acc];
      if (!key) return;
      const w = Number(it.props.get('width') ?? 90);
      // Шкала — картинка макета (`bar`, weeicons #6, під повзунком); доріжка прозора; бігунок `SLnr`/`SLhi` 6×11.
      const kx = x + fraction(o.tuning, key) * (w - 6);
      const knob = wee(st.hover === it ? WEE.knobHover : WEE.knob);
      if (knob) g.drawImage(knob, Math.round(kx), y + 1);
      hits.push({
        x, y: y - 3, w, h: 19, item: it, help: '',
        run: (fx) => setTuning((tt) => setFraction(tt, key, fx)),
      });
      return;
    }
    if (it.id === 'NFS5.CARSETTINGBUTTON') {
      const key = ACCESSOR_KEY[acc];
      if (!key) return;
      const up = it.props.get('helptext') === '1032';
      const img = wee(Number(it.props.get(st.hover === it ? 'selindex' : 'nonselindex') ?? (up ? WEE.plus : WEE.minus)));
      if (img) g.drawImage(img, x, y);
      hits.push({ x: x - 3, y: y - 3, w: 18, h: 19, item: it, help: help(up ? 1032 : 1033), run: () => setTuning((t) => step(t, key, up ? 1 : -1)) });
      return;
    }
    if (it.id === 'NFS5.PANEL' && it.name === 'ID_GEARRATIOPANEL') {
      for (let n = 0; n < GEAR_ROWS; n++) {
        // Рядки панелі за `GearN`: Gear1…6 — 1-ша…6-та, Gear0 — підпис «ЗАДНЯ», Gear7 — «ГОЛОВНА» (за підписами макета).
        const row = n;
        const ry = y + [84, 0, 14, 28, 42, 56, 70, 97][n];
        const v = gearValue(o.tuning, n);
        // Кнопки gearratio.lay: «−» у (0, рядок), «+» у (55, рядок; для Gear0/Gear7 — на 1 вище).
        plusMinus(g, x, ry, false, false);
        plusMinus(g, x + 55, n === 0 || n === 7 ? ry - 1 : ry, true, false);
        const t = gearText(v);
        smallFont.draw(g, t, Math.round(x + 35 - smallFont.measure(t) / 2), ry + 2, v ? '#c00000' : '#101010');
        for (const d of [-1, 1]) {
          hits.push({
            x: x + (d < 0 ? -3 : 52), y: ry - 2, w: 18, h: 15, item: it, help: help(d > 0 ? 1032 : 1033),
            run: () => setTuning((tt) => stepGear(tt, row, d)),
          });
        }
      }
    }
  };
  const PAINT_HIDDEN = new Set<string>([]);

  const drawCustom = (g: CanvasRenderingContext2D, name: ScreenName, it: LayItem, x: number, y: number, hits: Hit[], st: DrawState) => {
    const [w, h] = layPair(it, 'size') ?? [0, 0];
    const prof = profile();
    const pic = prof?.picture ?? 8;
    switch (it.id) {
      case 'NFS5.ChronicleMainBoxControl':
        drawChronTable(g, x, y, hits, st);
        break;
      case 'NFS5.CHRONICLESLIDER':
        drawChronSlider(g, it, x, y, w, h, hits);
        break;
      case 'NFS5.ChroniclePicture':
        drawChronPicture(g, it, x, y, w, h, hits);
        break;
      case 'NFS5.ChroniclePictureIcon':
        drawChronIcon(g, it, x, y, hits, st);
        break;
      case 'NFS5.FACTORYPIC': {
        const m = mission();
        const k = name === 'fteam' ? TEAM_FACE[teamIdx] : m ? TEAM_FACE[narrator(m)] : 2;
        const face = getShapes('FactoryPeople.fsh')?.get(k)?.canvas;
        if (face) g.drawImage(face, x + 1, y);
        break;
      }
      case 'NFS5.FACTORYMAP': {
        const m = mission();
        const map = m && getShapes(`${m.name.toUpperCase()}.fsh`, 'Factory')?.get(0)?.canvas;
        if (map) g.drawImage(map, x, y, w, h);
        break;
      }
      case 'NFS5.PLAYERPICTURE': {
        if (name === 'players') {
          const face = prof && portrait(pic);
          if (face) g.drawImage(face, x, y);
          break;
        }
        // У ліцензії портрет малює drawLicense (BADGE); окремо — лише без картки.
        if (!layoutHas(name, 'NFS5.BADGE')) {
          const face = portrait(pic);
          if (face) g.drawImage(face, x + 1, y + 1);
        }
        break;
      }
      case 'NFS5.BADGE':
        drawLicense(g, x, y, 1, fs?.rank || 1, pic);
        break;
      case 'NFS5.MINIBADGE':
        if (fs && fs.rank > 0) drawLicense(g, x, y, w / 245, fs.rank, pic);
        break;
      case 'NFS5.MINIPLAYERPICTURE':
        break; // портрет уже у міні-ліцензії
      case 'NFS5.CarSettingSlider':
      case 'NFS5.CARSETTINGBUTTON':
      case 'NFS5.PANEL':
        drawSetup(g, it, x, y, hits, st);
        break;
      case 'NFS5.ShowcasePicture': {
        // Чверті світлини: 128×90 ліва верхня, 127×90 права, 128×91 ліва нижня, 127×91 права; дві світлини — по черзі.
        const sh = showcaseCar ? getShapes(`${showcaseCar.showcase}.fsh`, 'Showcase') : null;
        if (!sh) break;
        const photos = Math.max(1, Math.floor(sh.count / 4));
        const photo = Math.floor(performance.now() / 1000 / SHOWCASE_PHOTO_S) % photos;
        const q = (x >= 400 ? 1 : 0) + (y >= 300 ? 2 : 0);
        const im = sh.get(photo * 4 + q);
        if (im) g.drawImage(im.canvas, x, y);
        break;
      }
      case 'NFS5.ANIMSHOWCASEPICTURE': {
        // В оригіналі — анімована назва вкладки; тут назва й машина.
        listFont.draw(g, strings.get(layNum(it, 'stringID', 0)), x, y, '#ffffff');
        if (showcaseCar) smallFont.draw(g, showcaseCar.name, x, y + 16, '#d8d8d8');
        break;
      }
      case 'NFS5.ListBox': {
        const acc = it.props.get('accessor') ?? '';
        if (acc === 'Parts.InstallList') {
          drawInstallTree(g, it, x, y, hits);
          break;
        }
        if (acc === 'Parts.AllParts') {
          drawShopTree(g, it, x, y, hits);
          break;
        }
        if (acc === 'Parts.ShoppingList') {
          drawDeals(g, it, x, y, hits);
          break;
        }
        if (acc === 'Parts.UsedDamageList') {
          drawUsedParts(g, it, x, y, hits);
          break;
        }
        if (acc === 'Replay.List') {
          drawReplays(g, it, x, y, hits);
          break;
        }
        if (acc === 'Track1.Track' && (name === 'tdnew' || name === 'tdused' || name === 'tdsetup')) {
          // Поле — `width` × `selectionboxmaxheight` макета (190×124 в овалі, 162×94 у квадраті). Рядок 12 пікселів;
          // не вміщаються — видно вікно рядків навколо вибраної (дотик до крайнього прокручує), ▲/▼ — є ще.
          const l = tdTracks();
          const sel = tdTrack();
          const bw = layNum(it, 'width', 190) - 1;
          const row = 12;
          const fit = Math.max(1, Math.floor(layNum(it, 'selectionboxmaxheight', 124) / row));
          const si = Math.max(0, l.indexOf(sel!));
          const top = Math.max(0, Math.min(si - Math.floor(fit / 2), l.length - fit));
          l.slice(top, top + fit).forEach((t, k) => {
            const ry = y + 1 + k * row;
            const on = t === sel;
            if (on) {
              g.fillStyle = 'rgba(255,187,0,0.45)';
              g.fillRect(x, ry, bw, row);
            }
            smallFont.draw(g, trackName(t), x + 6, ry + 2, on ? '#a00000' : '#101010');
            hits.push({ x, y: ry, w: bw, h: row, item: it, help: '', run: () => ((s.testDriveTrack = t.file), save(s)) });
          });
          // Шрифт гри без ▲/▼ — трикутники.
          const tri = (ty: number, up: boolean) => {
            const cx = x + bw - 8;
            g.beginPath();
            g.moveTo(cx - 4, up ? ty + 7 : ty + 3);
            g.lineTo(cx + 4, up ? ty + 7 : ty + 3);
            g.lineTo(cx, up ? ty + 3 : ty + 7);
            g.fill();
          };
          g.fillStyle = '#a00000';
          if (top > 0) tri(y + 1, true);
          if (top + fit < l.length) tri(y + 1 + (fit - 1) * row, false);
          break;
        }
        if (acc !== 'UserList.UserList') break;
        const pl = loadPlayers();
        const bw = layNum(it, 'width', 152);
        const row = 14;
        pl.list.slice(0, Math.floor(layNum(it, 'selectionboxmaxheight', 100) / row)).forEach((p, k) => {
          const ry = y + 2 + k * row;
          const on = k === pl.current;
          if (on) {
            g.fillStyle = 'rgba(255,187,0,0.45)';
            g.fillRect(x, ry - 1, bw, row);
          }
          smallFont.draw(g, p.name, x + 6, ry + 1, on ? '#a00000' : '#101010');
          hits.push({
            x, y: ry - 1, w: bw, h: row, item: it, help: '',
            run: () => {
              const q = loadPlayers();
              q.current = k;
              savePlayers(q);
              reloadPlayer();
            },
          });
        });
        break;
      }
      case 'NFS5.INPUTBOX':
        break; // справжнє поле — view.openInput
      case 'NFS5.PLAYERDRIVERPICTURE': {
        const k = layNum(it, 'ournumber', 0);
        const face = portrait(k);
        if (face) g.drawImage(face, x, y);
        g.strokeStyle = k === newPicture ? '#ffbb00' : 'rgba(255,255,255,0.3)';
        g.lineWidth = k === newPicture ? 2 : 1;
        g.strokeRect(x - 1, y - 1, 56, 66);
        g.lineWidth = 1;
        hits.push({ x, y, w: 54, h: 64, item: it, help: '', run: () => (newPicture = k) });
        break;
      }
    }
  };
  /**
   * Повтори (ListBox `Replay.List`, 150×100 у loadreplay.lay): у полі — траса й дата, вибраний рядок — бурштином. Про
   * вибраний — у бічних полях рамки (між роздільниками 239 і 395, рамка 212…326): ліворуч траса й дата, праворуч машина,
   * гравець, місце, час фінішу й тривалість запису (кнопки стоять одразу під рамкою, з 344).
   */
  const drawReplays = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[]) => {
    const bw = layNum(it, 'width', 150);
    const row = 12;
    const rows = Math.floor(layNum(it, 'selectionboxmaxheight', 100) / row);
    if (!replays.length) {
      const t = OWN.replayNone;
      const words = t.split(': ');
      words.forEach((w, k) => smallFont.draw(g, w, Math.round(320 - smallFont.measure(w) / 2), y + 30 + k * 13, '#101010'));
      return;
    }
    const first = Math.max(0, Math.min(replayIdx - rows + 1, replays.length - rows));
    const date = (ms: number) => {
      const d = new Date(ms);
      const p = (n: number) => String(n).padStart(2, '0');
      return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
    };
    const trackLabel = (m: ReplayMeta) => {
      const t = trackByFile(m.track);
      return `${t ? trackName(t) : m.track}${m.reverse ? ` (${OWN.backward})` : ''}`;
    };
    const fit = (s: string, w: number) => {
      let t = s;
      while (t.length > 1 && smallFont.measure(t) > w) t = t.slice(0, -1);
      return t === s ? s : `${t.slice(0, -1)}…`;
    };
    replays.slice(first, first + rows).forEach((m, k) => {
      const i = first + k;
      const ry = y + 2 + k * row;
      const on = i === replayIdx;
      if (on) {
        g.fillStyle = 'rgba(255,187,0,0.45)';
        g.fillRect(x, ry - 1, bw, row);
      }
      const d = date(m.date);
      const dw = smallFont.measure(d);
      smallFont.draw(g, fit(trackLabel(m), bw - dw - 12), x + 4, ry + 1, on ? '#a00000' : '#101010');
      smallFont.draw(g, d, Math.round(x + bw - 3 - dw), ry + 1, on ? '#a00000' : '#404040');
      hits.push({ x, y: ry - 1, w: bw, h: row, item: it, help: '', run: () => (replayIdx = i) });
    });
    const m = replays[replayIdx];
    if (!m) return;
    const column = (lines: string[], cx: number) =>
      lines.filter(Boolean).forEach((t, k) => {
        const s = fit(t, 98);
        smallFont.draw(g, s, Math.round(cx - smallFont.measure(s) / 2), 222 + k * 14, '#101010');
      });
    const t = trackByFile(m.track);
    const d = new Date(m.date);
    column([t ? trackName(t) : m.track, m.reverse ? OWN.backward : '', d.toLocaleDateString('uk-UA'), date(m.date).slice(6)], 187);
    // Назва машини — на два рядки (рік і модель / кузов), якщо не влазить.
    const cw = m.car.split(' ');
    const half = Math.ceil(cw.length / 2);
    const carLines = smallFont.measure(m.car) <= 98 ? [m.car] : [cw.slice(0, half).join(' '), cw.slice(half).join(' ')];
    column([...carLines, m.player ?? '', m.place ? `${OWN.replayPlace} ${m.place}` : '',
      `${OWN.replayFinish} ${m.finish !== null ? formatTime(m.finish) : OWN.replayNoFinish}`,
      `${OWN.replayLength} ${formatTime(m.duration)}`], 453);
  };
  const layoutCache = new Map<ScreenName, Set<string>>();
  const layoutHas = (name: ScreenName, id: string) => layoutCache.get(name)?.has(id) ?? false;

  /** Головний екран Factory Driver: завдання, траса, ліміт, найкращий час, звання. */
  const drawMissionInfo = (g: CanvasRenderingContext2D) => {
    const m = mission();
    if (!m || !fs) return;
    const f = smallFont;
    const t = trackById(m.track);
    const lines = [
      `${OWN.factLevel} ${m.level} · ${OWN.factMission} ${m.number}: ${missionTitle(m)}`,
      [
        t ? `${trackName(t)}${m.laps ? `, ${m.laps} кола` : ''}` : '',
        m.rivals.length ? `${OWN.factRivals}: ${m.rivals.length}` : m.timeLimit ? `${OWN.factLimit} ${formatTime(m.timeLimit)}` : '',
        fs.best[fs.selected] !== undefined ? `${OWN.factBest} ${formatTime(fs.best[fs.selected])}` : '',
      ].filter(Boolean).join(' · '),
      `${playerName()}: ${fs.rank ? strings.get(RANK_TITLE[fs.rank]) : OWN.factApplicant}`,
    ];
    lines.forEach((l, k) => f.draw(g, l, Math.round(320 - f.measure(l) / 2), 140 + k * 13, k ? '#d8d8d8' : '#ffbb00'));
  };

  /** Звання біля підпису «ЗВАННЯ:» (firstlicense / levelbadge, 298,249). */
  const drawRank = (g: CanvasRenderingContext2D) => {
    const t = fs?.rank ? strings.get(RANK_TITLE[fs.rank]) : OWN.factApplicant;
    smallFont.draw(g, t, 298, 263, '#ffbb00');
    smallFont.draw(g, playerName(), 298, 277, '#e8e8e8');
  };

  /** Стан серії нокауту. */
  /**
   * Кінець ери (`endofera.lay`, кімната ID_VICTORY; реверс 0x4fd4f0/0x4ff1f0 — re/notes/nfs5/fe.md): «флікбук» років
   * від початку закритої ери до кінця наступної (кадр 0,1 с, рік і машини цього року — у випадковому місці, назва ери
   * — по центру), далі «Вітаємо!» з пульсацією й згасанням, далі ролик `er<N+2>pc-av.mad` у віконці 416×348 з (112, 78):
   * поява й згасання по 5 с, 20 с (після сучасної ери — фінал — 30 с), потім сам повертається до кар'єри.
   * Відступи: шрифт Univers20b для всього; фони ер і блимання ліній не відтворено; призової машини (VictoryRoom) немає.
   */
  let eraShown = 0;
  let eraT0 = 0;
  const ERA_SPAN: [number, number][] = [[1950, 1989], [1970, 2000], [1950, 2000]];
  /** Перші роки ер (`0x5049e0`): класична, золота, сучасна. */
  const ERA_START = [1950, 1970, 1989];
  const eraFont = await assets.font('Univers20b.ffn').catch(() => listFont);
  const drawEndOfEra = (g: CanvasRenderingContext2D) => {
    view.animate();
    const now = performance.now();
    if (!eraT0) eraT0 = now;
    const t = (now - eraT0) / 1000;
    const final = eraShown >= ERAS.length - 1;
    const [y0, y1] = ERA_SPAN[Math.min(eraShown, 2)];
    const flipEnd = (y1 - y0 + 1) * 0.1;
    const congratsEnd = flipEnd + 2.5;
    const movieLen = final ? 30 : 20;
    const movieStart = flipEnd - 1;
    const end = movieStart + movieLen;
    const center = (f: typeof listFont, text: string, y: number, color: string) =>
      f.draw(g, text, Math.round(320 - f.measure(text) / 2), y, color);
    if (t < flipEnd) {
      const k = Math.floor(t / 0.1);
      const year = y0 + k;
      // Псевдовипадкове місце для кадру (як rand() оригіналу: x 178…461, y 128…351).
      const h = (k * 2654435761) >>> 0;
      const x = 178 + (h % 284);
      const y = 128 + ((h >>> 9) % 224);
      eraFont.draw(g, String(year), x, y, '#ffb400');
      cars.filter((c) => c.year === year).slice(0, 3).forEach((c, i) => smallFont.draw(g, c.name.replace(/^'/, ''), x, y + 22 + i * 11, '#ffffff'));
      // Назва ери — на кадрі першого року кожної ери (0x4ffdb0; роки ер 0x5049e0: 1950, 1970, 1989).
      const startOf = ERA_START.indexOf(year);
      if (startOf >= 0) center(eraFont, strings.get(ERAS[startOf]), 240, '#ffffff');
    } else if (t < congratsEnd) {
      const u = (t - flipEnd) / (congratsEnd - flipEnd);
      const scale = u < 0.5 ? 1.8 - 0.8 * (u / 0.5) : 1 + (u - 0.5) * 2;
      g.save();
      g.globalAlpha = Math.max(0.05, 1 - u * 0.95);
      g.translate(320, 240);
      g.scale(scale, scale);
      g.translate(-320, -240);
      center(eraFont, OWN.eraCongrats, 232, '#ffb400');
      g.restore();
    }
    if (t >= movieStart) {
      const movie = boxMovie(MOVIES.era(Math.min(4, eraShown + 2)));
      const frame = movie?.frame();
      if (frame) {
        const mt = t - movieStart;
        g.save();
        g.globalAlpha = Math.max(0, Math.min(1, mt / 5, (movieLen - mt) / 5));
        g.drawImage(frame, 112, 78, 416, 348);
        g.restore();
      }
    }
    if (t >= end && current === 'endofera') {
      eraT0 = 0;
      stopBoxMovie();
      back();
    }
  };

  const drawKnockout = (g: CanvasRenderingContext2D, quick: boolean) => {
    const f = smallFont;
    const run = ko && ko.quick === quick ? ko : null;
    const t = !run
      ? `${OWN.koLeft}: ${s.koOpponents} · ${quick ? trackName(tracks[trackIndex()]) : `${s.koOpponents} трас по черзі`}`
      : run.outcome === 'won'
        ? OWN.koWon
        : run.outcome === 'out'
          ? OWN.koOut
          : `${OWN.koRound} ${run.round + 1}/${run.tracks.length} · ${trackLabel(run.tracks[run.round])} · ${OWN.koLeft}: ${run.remaining}`;
    f.draw(g, t, Math.round(320 - f.measure(t) / 2), 150, '#ffbb00');
  };

  /** Титри (`festrings` 6000…6467) у овалі: `!` — роль, `#` — розділ, `*` — примітка; прокрутка за часом. */
  const drawCredits = (g: CanvasRenderingContext2D) => {
    view.animate();
    const now = performance.now();
    if (!credT) credT = now;
    credY += (Math.min(1000, now - credT) / 1000) * credSpeed; // після паузи вкладки — не більше секунди за кадр
    credT = now;
    const f = smallFont;
    const big = listFont;
    const lines: { t: string; c: string; font: typeof f; gap: number }[] = [];
    for (let id = 6000; id <= 6467; id++) {
      const raw = strings.get(id);
      if (!raw.trim()) lines.push({ t: '', c: '', font: f, gap: 8 });
      else if (raw[0] === '#') lines.push({ t: raw.slice(1).trim(), c: '#ffbb00', font: big, gap: big.height + 6 });
      else if (raw[0] === '!') lines.push({ t: raw.slice(1).trim(), c: '#d01010', font: f, gap: f.height + 3 });
      else if (raw[0] === '*') lines.push({ t: raw.slice(1).trim(), c: '#a0a0a0', font: f, gap: f.height + 3 });
      else lines.push({ t: raw.trim(), c: '#ffffff', font: f, gap: f.height + 3 });
    }
    const total = lines.reduce((a, l) => a + l.gap, 0);
    if (credY > total + 360) credY = 0;
    if (credY < 0) credY = credSpeed < 0 ? total + 360 : 0;
    g.save();
    g.beginPath();
    g.ellipse(320, 274, 206, 172, 0, 0, Math.PI * 2);
    g.clip();
    let y = 440 - credY;
    for (const l of lines) {
      if (l.t && y > 90 && y < 460) l.font.draw(g, l.t, Math.round(320 - l.font.measure(l.t) / 2), Math.round(y), l.c);
      y += l.gap;
    }
    g.restore();
  };

  /**
   * Таблиця рекордів у полі ListBox `trackrecords.lay`: стовпці між роздільниками ID_RECORDPLAYERPOS / CARPOS /
   * TIMEPOS — місце, гравець, машина, час (fe/records.ts).
   */
  const drawRecords = (g: CanvasRenderingContext2D, layout: Layout) => {
    const at = (n: string) => layPair(layout.items.find((i) => i.name === n) ?? { index: 0, id: '', name: '', props: new Map() }, 'pos');
    const box = layout.items.find((i) => i.id === 'NFS5.ListBox');
    const [bx, by] = (box && layPair(box, 'pos')) ?? [177, 223];
    const bw = box ? layNum(box, 'width', 288) : 288;
    const bh = box ? layNum(box, 'selectionboxmaxheight', 118) : 118;
    const xPlayer = at('ID_RECORDPLAYERPOS')?.[0] ?? 193;
    const xCar = at('ID_RECORDCARPOS')?.[0] ?? 281;
    const xTime = at('ID_RECORDTIMEPOS')?.[0] ?? 402;
    const f = smallFont;
    const list = loadRecords(s.track, s.reverse);
    if (!list.length) {
      const t = OWN.noRecords;
      f.draw(g, t, Math.round(bx + bw / 2 - f.measure(t) / 2), Math.round(by + bh / 2 - f.height / 2), '#101010');
      return;
    }
    const row = Math.floor(bh / Math.max(list.length, 9));
    const fit = (t: string, w: number) => {
      let u = t;
      while (u.length > 1 && f.measure(u) > w) u = u.slice(0, -1);
      return u === t ? t : `${u.slice(0, -1)}…`;
    };
    list.slice(0, Math.floor(bh / row)).forEach((e, k) => {
      const y = by + 1 + k * row;
      const cells: [string, number, number][] = [
        [String(k + 1), bx, xPlayer],
        [fit(e.player, xCar - xPlayer - 6), xPlayer, xCar],
        [fit(e.car, xTime - xCar - 6), xCar, xTime],
        [formatTime(e.time), xTime, bx + bw],
      ];
      for (const [t, a, b] of cells) f.draw(g, t, Math.round((a + b) / 2 - f.measure(t) / 2), y, '#101010');
    });
  };

  /**
   * Таблиця хроніки (ChronicleMainBoxControl 92,175; 0x507990): рядок років (білий α 0x80, рамка), назв моделей і
   * мініатюр фото й преси (червоний 0xBC0000 α 0x80); 5 колонок по 91 від року повзунка; рік — стільки колонок,
   * скільки варіантів. Порожні клітинки — логотипи макета (timeline.fsh #8) під червоним. Під мишею — кольорова мініатюра.
   */
  const drawChronTable = (g: CanvasRenderingContext2D, x0: number, y0: number, hits: Hit[], st: DrawState) => {
    // Шкала часу тягнеться пальцем уліво-вправо (fe/dragScroll.ts; своє, лише дотик): колонка — рік, повзунок — синхронно.
    const pan: PanTarget = { key: 'chronicle', axis: 'x', touchOnly: true, rowH: 91, get: () => chrYear - CHRON_FIRST_YEAR,
      set: (v) => {
        if (v + CHRON_FIRST_YEAR !== chrYear) playSfx(SFX.slider);
        chrYear = v + CHRON_FIRST_YEAR;
      },
      max: () => chrFamily().last - CHRON_FIRST_YEAR };
    listPan.step(pan.key, performance.now() / 1000);
    const idx = chrIdx();
    const sh = chrIcons();
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.fillRect(x0, y0, 454, 16);
    g.strokeStyle = '#000';
    g.lineWidth = 1;
    g.strokeRect(x0 + 0.5, y0 + 0.5, 454, 15);
    g.fillStyle = 'rgba(188,0,0,0.5)';
    g.fillRect(x0, y0 + 16, 454, 20);
    g.fillRect(x0, y0 + 38, 454, 60);
    g.fillRect(x0, y0 + 100, 454, 60);
    const cols = idx ? chronTableColumns(idx, chrYear) : Array.from({ length: 5 }, (_, i) => ({ year: chrYear + i, variant: 0 }));
    cols.forEach((c, i) => {
      const x = x0 + 91 * i;
      const yr = String(c.year);
      smallFont.draw(g, yr, Math.round(x + 45 - smallFont.measure(yr) / 2), y0 + 2, '#000');
      g.strokeRect(x + 0.5, y0 + 16.5, 89, 19);
      const e = idx?.get(c.year);
      const photo = e?.p[c.variant];
      const press = e?.m[c.variant];
      const label = photo?.text?.toUpperCase();
      if (label === '356 ROADSTER NO1') {
        // Перша машина — картинка «356R» замість тексту.
        const r = getShapes('weeicons.fsh')?.get(39)?.canvas;
        if (r) g.drawImage(r, x + 3, y0 + 22);
      } else if (label) {
        tinyFont.draw(g, label, Math.round(x + 46 - tinyFont.measure(label) / 2), y0 + 21, '#fff');
      }
      ([[photo, 'p', y0 + 39, 0], [press, 'M', y0 + 101, 1]] as const).forEach(([th, kind, ty, row]) => {
        if (!th || !sh) return;
        const cell = chrCells[i * 2 + row];
        const img = sh.get(st.hover === cell ? th.colour : th.gray)?.canvas;
        if (img) g.drawImage(img, x + 1, ty);
        g.strokeRect(x + 0.5, ty - 0.5, 89, 59);
        if (chronCellFiles(NFS5_CHRON, kind, chrFamily().letter, c.year, c.variant).length)
          hits.push(withPan({ x: x + 1, y: ty, w: 88, h: 58, item: cell, run: () => chrOpenCell(kind, c.year, c.variant), help: '' }, pan));
      });
    });
    hits.push(withPan({ x: x0, y: y0, w: 455, h: 160, item: chrPanItem, help: '', run: () => {} }, pan, true));
  };

  /**
   * Повзунок років (CHRONICLESLIDER 150,350 342×21; ChronicleSlider.ctr): `weeicons.fsh` #38 у x = 150 + idx·289/(N−1),
   * N — років від 1948 до останнього року сімейства. Тягнеться за повзунок; натиск на шкалі ставить повзунок лівим краєм
   * під палець (0x4d0f20). Шкала з підписами — картинки макета weeicons #36/#37.
   */
  const drawChronSlider = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, w: number, h: number, hits: Hit[]) => {
    const last = chrFamily().last;
    const n = last - CHRON_FIRST_YEAR + 1;
    const knobX = (yr: number) => x + ((yr - CHRON_FIRST_YEAR) * 289) / (n - 1);
    const yearAt = (px: number) => CHRON_FIRST_YEAR + Math.round(((px - x) * (n - 1)) / 289);
    const clampYear = (yr: number) => Math.max(CHRON_FIRST_YEAR, Math.min(last, yr));
    chrYear = clampYear(chrYear);
    const knob = getShapes('weeicons.fsh')?.get(38)?.canvas;
    if (knob) g.drawImage(knob, Math.round(knobX(chrYear)), y);
    hits.push({
      x, y, w, h, item: it, run: () => {}, help: '',
      drag: (mx, _my, phase) => {
        if (phase === 0) {
          const k = knobX(chrYear);
          chrDrag = { x: mx, year: mx >= k && mx <= k + 53 ? chrYear : clampYear(yearAt(mx)) };
        }
        const d = chrDrag;
        if (!d) return;
        const yr = clampYear(d.year + Math.round(((mx - d.x) * (n - 1)) / 289));
        if (yr !== chrYear) {
          chrYear = yr;
          if (phase === 1) playSfx(SFX.slider);
        }
        if (phase === 2) chrDrag = null;
      },
    });
  };

  /** Відкрита картинка хроніки в полі ChroniclePicture 91,121 458×286; сторінки преси — з прокруткою. */
  /** Поле відео хроніки (MOVIEBOX 93,123 454×280): кадр ролика з полями чи заглушка без програвача. */
  const drawChronMovie = (g: CanvasRenderingContext2D) => {
    const [bx, by, bw, bh] = [96, 126, 448, 274];
    // Ролик вибраного сімейства зі звуком (0x4cd190, audio=1); перемикання роликів в оригіналі немає.
    const movie = boxMovie(MOVIES.chronicle(chrFamily().movie));
    const frame = movie?.frame();
    g.fillStyle = '#000';
    g.fillRect(bx, by, bw, bh);
    if (frame) {
      const fw = (frame as { width: number }).width || bw;
      const fh = (frame as { height: number }).height || bh;
      const k = Math.min(bw / fw, bh / fh);
      g.drawImage(frame, bx + (bw - fw * k) / 2, by + (bh - fh * k) / 2, fw * k, fh * k);
    } else {
      // Ролик є, але ще читається (9–20 МБ) — «завантаження», програвача немає — заглушка.
      const t = movie ? (movie.ended ? OWN.chronVideoFailed : OWN.chronVideoLoading) : OWN.chronNoVideo;
      smallFont.draw(g, t, Math.round(bx + (bw - smallFont.measure(t)) / 2), by + bh / 2 - 4, '#808080');
    }
  };

  /**
   * Смужка відео під таблицею (MOVIEBOX 93,379 454×46, color 0x80000000): ролик сімейства по колу без звуку,
   * на ширину смужки, середня смуга кадру, притемнений. Натиск на смужку — екран відео (невидима GOTOBUTTON макета).
   */
  const drawChronStrip = (g: CanvasRenderingContext2D) => {
    const frame = stripMovie(MOVIES.chronicle(chrFamily().movie))?.frame();
    if (!frame) return;
    const [bx, by, bw, bh] = [93, 379, 454, 46];
    const fw = (frame as { width: number }).width || bw;
    const fh = (frame as { height: number }).height || bh;
    const k = bw / fw;
    const sh = Math.min(fh, bh / k);
    g.save();
    g.globalAlpha = 0.5;
    g.drawImage(frame, 0, (fh - sh) / 2, fw, sh, bx, by, bw, sh * k);
    g.restore();
  };

  /**
   * Картинка хроніки в полі ChroniclePicture (91,121 458×286; 0x508310): у власному розмірі, тягнеться «рукою» в межах
   * [0, W−458] × [0, H−286] (фото 458 завширшки — лише вертикально, якщо вищі; сторінки преси — в обидва боки).
   * Вужчі й нижчі за поле — по центру.
   */
  const drawChronPicture = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, w: number, h: number, hits: Hit[]) => {
    const file = chrOpenFiles[chrOpenAt];
    const pic = file ? chrPicture(file) : null;
    if (!pic) return;
    const mx = Math.max(0, pic.width - w);
    const my = Math.max(0, pic.height - h);
    chrPan.x = Math.max(0, Math.min(mx, chrPan.x));
    chrPan.y = Math.max(0, Math.min(my, chrPan.y));
    const sw = Math.min(w, pic.width);
    const sh = Math.min(h, pic.height);
    g.drawImage(pic, chrPan.x, chrPan.y, sw, sh, x + Math.round((w - sw) / 2), y + Math.round((h - sh) / 2), sw, sh);
    if (!mx && !my) return;
    hits.push({
      x, y, w, h, item: it, run: () => {}, help: '',
      drag: (px, py, phase) => {
        if (phase === 0) chrPanDrag = { x: px, y: py, px: chrPan.x, py: chrPan.y };
        const d = chrPanDrag;
        if (!d) return;
        chrPan.x = Math.max(0, Math.min(mx, d.px - (px - d.x)));
        chrPan.y = Math.max(0, Math.min(my, d.py - (py - d.y)));
        if (phase === 2) chrPanDrag = null;
      },
    });
  };

  /**
   * Значок картинки клітинки (ChroniclePictureIcon 41×25, `number` 0…3 знизу вгору; 0x508a…): зображення 0 файлу
   * (сіре), під мишею — 1; під мишею рамка втиснута (фаска 3 пікс), інакше тінь 4 пікс; підпис — вкладення 0x6F
   * зображення 0 («COUPE»), Univers7b, чорний, на y+27. Натиск — ця картинка стає поточною.
   */
  const drawChronIcon = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[], st: DrawState) => {
    const n = layNum(it, 'number', 0);
    const file = chrOpenFiles[n];
    if (!file) return;
    const sh = getShapes(`${file}.fsh`, 'Chron');
    const hot = st.hover === it;
    const img = sh?.get(hot ? 1 : 0)?.canvas ?? sh?.get(0)?.canvas;
    if (!hot) {
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(x + 4, y + 4, 41, 25);
    }
    if (img) g.drawImage(img, x, y, 41, 25);
    if (hot) {
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(x - 3, y - 3, 47, 3);
      g.fillRect(x - 3, y, 3, 28);
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.fillRect(x - 3, y + 25, 47, 3);
      g.fillRect(x + 41, y - 3, 3, 28);
    }
    const label = sh?.get(0)?.image.text?.toUpperCase();
    if (label) tinyFont.draw(g, label, Math.round(x + 20 - tinyFont.measure(label) / 2), y + 27, '#000');
    hits.push({ x, y, w: 41, h: 25, item: it, run: () => (chrOpenAt = n), help: '' });
  };

  /** Логотип моделі над картинкою (CarLogo othersource=Chron): вкладення 0x6F зображення 1 — «NNfinallogosK» (0x4c1660). */
  const drawChronLogo = (g: CanvasRenderingContext2D, cx: number, y: number) => {
    const file = chrOpenFiles[chrOpenAt];
    const tag = file ? getShapes(`${file}.fsh`, 'Chron')?.get(1)?.image.text : undefined;
    const m = tag && /^(\d+)(finallogos\d)$/i.exec(tag);
    if (!m) return;
    drawLogo(g, { logo: m[2], logoIndex: Number(m[1]) }, cx, y, 640, 30, 'center');
  };

  /**
   * Заїзди вибраної події на місці 2D-карти траси (`TrackSmall2dSpline` 140,280 342×152 у tournament.lay; карту
   * не малюємо — відступ): номер, траса, напрямок, кола; зіграні — з місцем гравця.
   */
  const drawRaces = (g: CanvasRenderingContext2D) => {
    const e = selEvent();
    if (!e || !cs) return;
    const f = smallFont;
    const active = cs.active?.event === e.index ? cs.active : null;
    const step = Math.min(14, Math.floor(150 / e.races.length));
    e.races.forEach((_, k) => {
      const played = active && k < active.race ? `  — ${active.places[k]}-е місце` : '';
      const t = raceLabel(e, k) + played;
      const color = active && k === active.race ? '#ffbb00' : played ? '#909090' : '#d8d8d8';
      f.draw(g, t, Math.round(320 - f.measure(t) / 2), 284 + k * step, color);
    });
  };

  /** Логотип машини (`finallogos*.fsh`, два шматки поруч — 2k і 2k+1; k — u16 0x1F6 `nfs5.car`). */
  const drawLogo = (
    g: CanvasRenderingContext2D, c: Pick<CarRecord, 'logo' | 'logoIndex'>, x: number, y: number, w: number, h: number,
    align: 'left' | 'center' | 'right' = 'left',
  ) => {
    const sh = getShapes(`${c.logo}.fsh`);
    const k = c.logoIndex;
    const a = sh?.get(k * 2);
    const b = sh?.get(k * 2 + 1);
    if (!a) return;
    const tw = a.image.width + (b?.image.width ?? 0);
    const th = Math.max(a.image.height, b?.image.height ?? 0);
    const sc = Math.min(1, w / tw, h / th);
    const ox = align === 'center' ? x - (tw * sc) / 2 : align === 'right' ? x - tw * sc - 4 : x + 4;
    const oy = y + (h - th * sc) / 2;
    g.drawImage(a.canvas, ox, oy, a.image.width * sc, a.image.height * sc);
    if (b) g.drawImage(b.canvas, ox + a.image.width * sc, oy, b.image.width * sc, b.image.height * sc);
  };

  /** Карта траси (`TrackArt/<…>Sp.fsh`, шматок 0) у центрі екрана вибору траси (у оригіналі — 3D-кімната `ID_TRACK`). */
  const drawTrackArt = (g: CanvasRenderingContext2D, t: TrackRecord = tracks[trackIndex()]) => {
    const sh = getShapes(`${t.art}.fsh`, 'TrackArt');
    const map = sh?.get(0);
    if (!map) return;
    const mw = 300;
    const mh = (map.image.height * mw) / map.image.width;
    const x = 320 - mw / 2;
    const y = 160;
    g.drawImage(map.canvas, x, y, mw, mh);
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.strokeRect(x + 0.5, y + 0.5, mw - 1, mh - 1);
  };

  // Вступ (EA, потім inPC) — лише при відкритті меню, не після заїзду; без програвача відео — одразу меню.
  // Ролики починаються, коли меню вже зібране (overlay малюється лише тоді, а годинник ролика йде від
  // завантаження файлу: раніше логотип «програвався» за екраном завантаження). Файли читаються заздалегідь,
  // поки збирається меню.
  // Без вступу: повернення після заїзду, налагоджувальні `?screen=<екран>` і `?nointro`.
  const q = new URLSearchParams(location.search);
  const withIntro = !backTo && hasMovies() && !q.has('screen') && !q.has('nointro') && !more.screens?.length;
  if (withIntro) {
    preload(MOVIES.logo);
    preload(MOVIES.intro);
  }
  await show('main', false);
  if (withIntro) {
    // Телефон: спершу дотик — інакше iOS не пустить звук вступу (ui/tapToStart.ts, audio/unlock.ts).
    if (needsTapToStart()) await tapToStart();
    intro = fullscreenMovies([MOVIES.logo, MOVIES.intro]);
    if (intro) {
      // Дотик під час ролика лише пропускає його — до кнопок меню під ним не доходить.
      const swallow = (e: Event) => {
        if (!intro || intro.done) {
          for (const t of ['pointerdown', 'pointerup', 'click']) window.removeEventListener(t, swallow, true);
          return;
        }
        e.stopPropagation();
        e.preventDefault();
        if (e.type === 'pointerdown') intro.skip();
      };
      for (const t of ['pointerdown', 'pointerup', 'click']) window.addEventListener(t, swallow, true);
    }
  }
  if (!intro) void playMusic('menu');
  if (backTo === 'career' && cs) {
    // Подію закінчено — вибрати наступну відкриту непройдену (раніше лишалась вибраною щойно пройдена).
    const sel = events[cs.selected];
    if (!cs.active && sel && (cs.completed[sel.index] ?? 0) > 0) cs.selected = selEventFresh()?.index ?? cs.selected;
    await show('career');
    if (cs.eraEnd !== undefined && cs.eraEnd !== null) {
      // Ера щойно закрилась — заставка й ролик наступної ери (0x4fd4f0), далі — назад до кар'єри.
      eraShown = cs.eraEnd;
      cs.eraEnd = null;
      await show('endofera');
    }
    if (cs.news.length) say(cs.news.join(' · '), 6000);
    cs.news = [];
    saveCareer(cs);
  }
  if (backTo === 'factory' && fs) {
    const ev = fs.event;
    const news = fs.news.join(' · ');
    fs.event = null;
    fs.news = [];
    saveFactory();
    await show(factoryFinished(fs, missions) && !ev ? 'fdone' : 'factory');
    if (ev?.kind === 'first') await show('ffirst');
    else if (ev?.kind === 'level') await show('flevel');
    if (news) say(news, 6000);
  }
  if (backTo === 'knockout' && ko) {
    await show('single');
    await show(ko.quick ? 'qknockout' : 'knockout');
    // Серія триває — проміжний екран над кімнатою траси наступного заїзду (оригінал: стек [корінь, knockoutraceinfo]).
    if (!ko.outcome) await show('koinfo');
    if (ko.news.length) say(ko.news.join(' · '), 6000);
    ko.news = [];
    saveKnockout(ko);
  }
  // Повернення з тест-драйву — на екран, з якого його запустили (кар'єра → салон / гараж → вживані, налаштування).
  const td = s.testDriveBack;
  if (td) {
    s.testDriveBack = null;
    save(s);
    if (!backTo && cs && Date.now() - td.ts < 6 * 3600e3) {
      dealerIdx = td.dealer;
      dealerColor = td.color;
      usedIdx = td.used;
      await show('career');
      if (td.kind === 'new') {
        void refreshDealerPaints();
        await show('dealer');
      } else {
        await show('garage');
        await show(td.kind === 'used' ? 'used' : 'setup');
      }
    }
  }
  // Налагодження: `?mode=fe&screen=quick` — одразу на екран (назад веде в головне меню).
  const first = new URLSearchParams(location.search).get('screen') as ScreenName | null;
  if (first && first in LAYOUT && first !== 'main') await show(first);
  // Повернення із заїзду мережевої гри — назад у лобі (стек «назад» — як дорогою туди).
  for (const sc of more.screens ?? []) if (sc in LAYOUT) await show(sc as ScreenName);
}
