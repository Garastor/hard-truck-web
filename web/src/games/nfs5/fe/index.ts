/**
 * Оригінальні меню NFS5 з FEData (Docs/nfs5/plan.md, етап 4; власник — сесія «Меню оригіналу», гілка nfs5-fe).
 * Екрани — макети `FEData/Layouts/*.lay` (fe/screen.ts малює їх у 640×480), тексти — українською (fe/strings.ts),
 * машини й траси — `nfs5.car`/`nfs5.trk`. Коли гравець обрав заїзд — `start(opts)` (app.ts переходить у їзду).
 *
 * Перехід екранів: головне меню (`GameSetup`) → одиночна гра (`singleplayer`) → швидкі перегони (`QuickRace`) →
 * траса (`locationQK`), налаштування машини (`settings`). «Вільна їзда» — власна кнопка на екрані одиночної гри
 * (швидкі перегони без суперників). Кар'єра, Factory Driver, мережа, хроніка — «скоро».
 * Останній вибір — localStorage `nfs5.fe.v1`. Налагодження: `&screen=quick|single|location|settings`.
 */
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import type { DriveOptions } from '../drive';
import { NFS5_CARS } from '../files';
import { parseClr, type ClrColor, type ClrSection } from '../formats/clr';
import { playerCars, type CarRecord } from '../formats/carDb';
import { carSpecs, type CarSpecs } from '../formats/carSpecs';
import { parseLoc } from '../formats/loc';
import { layNum, layPair, type LayItem, type Layout } from '../formats/lay';
import type { TrackRecord } from '../formats/trackDb';
import { FeAssets, type FeShapes } from './assets';
import { Car3d } from './car3d';
import { FONT_BUTTON, FONT_SMALL, ScreenPainter, prepare, type Bindings, type Choice } from './screen';
import { FeStrings, OWN } from './strings';
import { FeView } from './view';
import { clearRecords, formatTime, loadRecords } from './records';

const KEY = 'nfs5.fe.v1';

interface Saved {
  car: number;
  color: number;
  track: string;
  reverse: boolean;
  traffic: number;
  opponents: number;
  opponentCar: number;
  difficulty: number;
  transmission: number;
  abs: number;
  traction: number;
  roof: number;
  damage: number;
  // Керування на телефоні (екран «опції»; читає їзда).
  /** Газ і гальмо ліворуч, кермо праворуч. */
  pedalsLeft: boolean;
  /** Кермо: кнопки чи нахил телефона. */
  steerMode: 'buttons' | 'tilt';
  /** Множник швидкості керма з кнопок / кута нахилу, 0.5…1.5. */
  steerSensitivity: number;
  /** Множник розміру сенсорних кнопок: 0.8, 1, 1.25. */
  buttonScale: number;
  /** Камера на старті: 0 ззаду, 1 ззаду далеко, 2 з капота, 3 з кабіни (порядок CAMERAS у drive.ts). */
  camera: number;
  /** Друга машина на екрані порівняння (id з nfs5.car; 0 — наступна після вибраної). */
  compareCar: number;
}

const DEFAULT: Saved = {
  car: 76, color: 0, track: 'alps', reverse: false, traffic: 1, opponents: 3, opponentCar: 0, difficulty: 1,
  transmission: 0, abs: 1, traction: 1, roof: 0, damage: 1,
  pedalsLeft: false, steerMode: 'buttons', steerSensitivity: 1, buttonScale: 1, camera: 0, compareCar: 0,
};

/** Варіанти чутливості керма й розміру кнопок (опції). */
/** Внутрішній овал `ScreenFullOval` (за картинкою; *заміряно* на знімку) і його колір. */
const COMPARE_OVAL = { cx: 320, cy: 273, rx: 206, ry: 173 };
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
};

function optionsLayout(settings: Layout): Layout {
  const items: LayItem[] = [];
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

export async function runFrontEnd(
  ctx: GameContext,
  source: FileSource,
  start: (opts: Omit<DriveOptions, 'onExit'>) => void,
): Promise<void> {
  ctx.setStatus('Завантаження меню…');
  const assets = new FeAssets(source);
  await assets.init();
  const strings = new FeStrings(assets.loc);
  const listFont = await assets.font(FONT_BUTTON);
  const smallFont = await assets.font(FONT_SMALL);
  const view = new FeView(ctx.overlay, () => listFont);
  const car3d = new Car3d(ctx.renderer, source);
  const car3dB = new Car3d(ctx.renderer, source);
  ctx.setStatus(null);

  const s = load();
  const models = new Set<string>(NFS5_CARS.map((c) => c.toLowerCase()));
  const cars: CarRecord[] = playerCars(assets.cars).filter((c) => models.has(c.crp.toLowerCase()));
  const tracks: TrackRecord[] = assets.tracks.filter((t) => t.file !== 'skidpad');
  const carIndex = () => Math.max(0, cars.findIndex((c) => c.id === s.car));
  const car = () => cars[carIndex()];
  const trackIndex = () => Math.max(0, tracks.findIndex((t) => t.file === s.track));
  const trackName = (t: TrackRecord) => strings.get(t.nameId);
  const carLabel = (c: CarRecord) => c.name;
  /** Друга машина порівняння. */
  const car2 = () => cars.find((c) => c.id === s.compareCar) ?? cars[(carIndex() + 1) % cars.length];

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
  let currentPaints: Paint[] = [];
  const refreshPaints = async () => {
    currentPaints = await carPaints(car().crp);
    if (s.color >= currentPaints.length) s.color = 0;
  };
  await refreshPaints();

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

  const choice = (acc: string): Choice | null => {
    const base = acc.replace(/\(.*\)$/, '');
    switch (base) {
      case 'zMergedList.Car':
      case 'GenericCar.Car':
        return { labels: cars.map(carLabel), index: carIndex() };
      case 'GenericCar2.Car':
        return { labels: cars.map(carLabel), index: Math.max(0, cars.indexOf(car2())) };
      case 'Opt.Pedals':
        return { labels: OWN.optPedalsValues, index: s.pedalsLeft ? 1 : 0 };
      case 'Opt.Steer':
        return { labels: OWN.optSteerValues, index: s.steerMode === 'tilt' ? 1 : 0 };
      case 'Opt.Sensitivity':
        return { labels: SENSITIVITY.map((v) => `${Math.round(v * 100)}%`), index: nearest(SENSITIVITY, s.steerSensitivity) };
      case 'Opt.ButtonSize':
        return { labels: OWN.optSizeValues, index: nearest(BUTTON_SCALE, s.buttonScale) };
      case 'Opt.Camera':
        return { labels: OWN.optCameraValues, index: s.camera };
      case 'GenericCar.Colour':
        return {
          labels: currentPaints.map((_, i) => `${strings.get(15008)} ${i + 1}`),
          index: s.color,
          swatches: currentPaints.map((p) => p.main),
        };
      case 'Track1.Track':
      case 'LoopedTrack.Track':
        return { labels: tracks.map(trackName), index: trackIndex() };
      case 'Track1.Direction':
        return { labels: [OWN.forward, OWN.backward], index: s.reverse ? 1 : 0 };
      case 'Track1.Traffic':
        return { labels: [OWN.trafficOff, OWN.trafficOn], index: s.traffic };
      case 'Game.NumOpponents':
        return { labels: Array.from({ length: 8 }, (_, i) => (i ? String(i) : `0 — ${OWN.freeRide.replace('...', '')}`)), index: s.opponents };
      case 'OpponentCar.Car':
        return { labels: ['як у гравця', ...cars.map(carLabel)], index: s.opponentCar };
      case 'Game.Difficutly':
        return { labels: OWN.difficulty, index: s.difficulty };
      case 'Car.Transmission':
        return { labels: ['автомат', 'ручна'], index: s.transmission };
      case 'Car.ABS':
        return { labels: ['вимк.', 'увімк.'], index: s.abs };
      case 'Car.Traction':
        return { labels: ['вимк.', 'увімк.'], index: s.traction };
      case 'Car.Roof':
        return car().open ? { labels: ['опущений', 'піднятий'], index: s.roof } : { labels: ['—'], index: 0 };
      case 'Game.Damage':
        return { labels: ['вимк.', 'вигляд', 'повні'], index: s.damage };
      default:
        return null;
    }
  };

  const select = (acc: string, i: number): void => {
    const base = acc.replace(/\(.*\)$/, '');
    switch (base) {
      case 'zMergedList.Car':
      case 'GenericCar.Car':
        s.car = cars[i]?.id ?? s.car;
        s.color = 0;
        void refreshPaints();
        loadEra(eraLetter(car().year));
        break;
      case 'GenericCar.Colour':
        s.color = i;
        break;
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
        s.opponents = i;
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
      case 'Opt.Pedals':
        s.pedalsLeft = i === 1;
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
    }
    save(s);
  };

  const watch = (acc: string): string => {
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

  // Екрани.
  type ScreenName = 'main' | 'single' | 'quick' | 'location' | 'settings' | 'options' | 'compare' | 'records';
  const LAYOUT: Record<ScreenName, string> = {
    main: 'GameSetup', single: 'singleplayer', quick: 'QuickRace', location: 'locationQK', settings: 'settings', options: 'settings', compare: 'carcompare', records: 'trackrecords',
  };
  const stack: ScreenName[] = [];
  let current: ScreenName = 'main';
  let toast: { text: string; until: number } | null = null;
  const soon = () => (toast = { text: OWN.soon, until: performance.now() + 1400 });

  const SOON_CALLBACKS = new Set(['SETTYPECAREERMODE', 'SETTYPEFACTORYDRIVER', 'SETTYPEMULTIPLAYER', 'LOADGAMEBUTTON',
    'SETTYPEKNOCKOUT', 'SETTYPEQUICKKNOCKOUT']);
  const SOON_DEST = new Set(['chronicle', 'credits', 'loadreplay', 'garage', 'protocol',
    'selectname', 'knockout', 'quickknockout']);
  const isSoon = (it: LayItem) =>
    SOON_CALLBACKS.has(it.props.get('callback') ?? '') || SOON_DEST.has(it.props.get('destination') ?? '');

  const play = () => {
    const c = car();
    save(s);
    const opts: Omit<DriveOptions, 'onExit'> = {
      track: s.track, car: c.crp.toLowerCase(), style: c.style, color: s.color, reverse: s.reverse,
      opponents: s.opponents, carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction,
      difficulty: s.difficulty, damage: s.damage,
    };
    view.destroy();
    car3d.destroy();
    car3dB.destroy();
    start(opts);
  };

  const back = () => {
    const prev = stack.pop();
    if (prev) void show(prev, false);
  };
  view.onBack = back;

  const press = (it: LayItem): void => {
    if (it === FREE) {
      s.opponents = 0;
      save(s);
      void show('quick');
      return;
    }
    const cb = it.props.get('callback') ?? '';
    const dest = it.props.get('destination') ?? '';
    if (it.id === 'NFS5.ComboBoxSlider' || it.id === 'NFS5.ColorBox') {
      const acc = it.props.get('accessor') ?? '';
      const ch = choice(acc);
      if (ch) view.openList(strings.get(layNum(it, 'stringID', 0)), ch.labels, ch.index, (i) => select(acc, i), ch.swatches);
      return;
    }
    if (isSoon(it)) return void soon();
    if (cb === 'GOBACK' || cb === 'GOBACKMINUSONE') return back();
    if (cb === 'QUIT') {
      if (ctx.exit) {
        view.destroy();
        car3d.destroy();
        car3dB.destroy();
        ctx.exit();
      }
      return;
    }
    if (cb === 'OPTIONS') return void (current !== 'options' && show('options'));
    if (cb === 'PLAYGAME') return play();
    if (cb === 'CARCOMPARE.MERGEDCAR' || dest === 'carcompare') return void show('compare');
    if (dest === 'trackrecords') return void show('records');
    if (cb === 'RESETRECORDS') return clearRecords(s.track, s.reverse);
    if (cb === 'LOOPEDINC' || cb === 'LOOPEDDEC') {
      // Стрілки обабіч карти на екрані траси — гортання трас по колу.
      const n = tracks.length;
      select('LoopedTrack.Track', (trackIndex() + (cb === 'LOOPEDINC' ? 1 : n - 1)) % n);
      return;
    }
    if (cb === 'SETTYPEQUICKRACE' && s.opponents === 0) {
      s.opponents = 3;
      save(s);
    }
    const target: Record<string, ScreenName> = {
      singleplayer: 'single', quickrace: 'quick', location: 'location', locationQK: 'location', settings: 'settings',
    };
    const next = target[dest];
    if (next) void show(next);
  };

  /** Що з нижньої панелі показувати: «назад» — не в головному меню, «старт» — де `canplaygame=1`. */
  const bottomVisible = (layout: Layout, it: LayItem): boolean => {
    switch (it.name) {
      case 'ID_BACKBUTTON':
        return current !== 'main';
      case 'ID_PLAYGAMEBUTTON':
        return layout.screen.props.get('canplaygame') === '1';
      case 'ID_OPTIONSBUTTON':
        return current !== 'options';
      case 'ID_EXITBUTTON':
        return current === 'main' && !!ctx.exit;
      case 'ID_CASHBKGD':
      case 'ID_ACCOUNTTHINGY':
        return false;
      default:
        return true;
    }
  };

  async function show(name: ScreenName, push = true): Promise<void> {
    if (push && name !== current) stack.push(current);
    current = name;
    const base = await assets.layout(LAYOUT[name]);
    const layout = name === 'options' ? optionsLayout(base) : base;
    const prep = await prepare(assets, layout, ['bottombar']);
    if (current !== name) return;
    const bottom = prep.layouts[prep.layouts.length - 1];
    if (name === 'single') layout.items.push(FREE);
    if (name === 'compare') void loadSpecs();
    if (name === 'location') getShapes(`${tracks[trackIndex()].art}.fsh`, 'TrackArt');
    const bind: Bindings = {
      choice,
      select,
      watch,
      level: (src) => metric(src)?.level ?? null,
      press,
      enabled: (it) => !isSoon(it),
      text: (it) => {
        if (it === FREE) return OWN.freeRide;
        if (it.name === 'ID_OWN_OPTIONSHEADER') return OWN.options;
        if (name === 'compare' && it.id === 'REAL.LABEL') {
          const row = [10702, 10701, 10700, 10706, 10705].indexOf(layNum(it, 'stringID', 0));
          if (row >= 0) return OWN.compareRows[row];
        }
        const f = name === 'options' ? Object.values(OPTION_FIELDS).find((o) => `ID_OWN_${o.label}` === it.name) : null;
        return f ? (OWN[f.label] as string) : null;
      },
      helpText: (it) => {
        if (it === FREE) return OWN.freeRideHelp;
        const f = name === 'options' ? Object.values(OPTION_FIELDS).find((o) => `ID_OWN_${o.label}` === it.name) : null;
        return f ? (OWN[f.help] as string) : null;
      },
      // «гараж...» (ID_MERGEDLISTCARSETUP) — у кар'єрі на місці кольору; у швидких перегонах — колір.
      visible: (it) => (bottom.items.includes(it) ? bottomVisible(layout, it) : it.name !== 'ID_MERGEDLISTCARSETUP' || it.id !== 'NFS5.GOTOBUTTON'),
      underlay: (g, it, x, y, w, h) => {
        if (it.id === 'NFS5.3DCAR') {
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
        // Відео в овалі → картинка ери.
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
        // Логотип машини — віджет CarLogo макета: у швидких перегонах pos — лівий край у смузі праворуч,
        // у налаштуваннях смуга симетрична відносно x 320, тож там логотип по центру (гіпотеза).
        // У порівнянні два логотипи: accessor=GenericCar2.Car — друга машина від x, othersource=CarCompare1 —
        // перша, align=2 — правим краєм до x.
        for (const it of layout.items) {
          if (it.id !== 'NFS5.CarLogo') continue;
          const [lx, ly] = layPair(it, 'pos') ?? [0, 0];
          const [lw, lh] = layPair(it, 'size') ?? [100, 30];
          const which = it.props.get('accessor') === 'GenericCar2.Car' ? car2() : car();
          const align = name === 'settings' ? 'center' : layNum(it, 'align', 0) === 2 ? 'right' : 'left';
          drawLogo(g, which, lx, ly, lw, Math.min(lh, 30), align);
        }
        if (name === 'location') drawTrackArt(g);
        if (name === 'records') drawRecords(g, layout);
        if (name === 'options') {
          // Смуга над полями (у налаштуваннях там логотип машини).
          const f = listFont;
          const t = OWN.optTitle;
          f.draw(g, t, Math.round(320 - f.measure(t) / 2), 168, '#d8d8d8');
        }
        if (toast && performance.now() < toast.until) {
          const f = listFont;
          const tw = f.measure(toast.text);
          g.fillStyle = 'rgba(0,0,0,0.75)';
          g.fillRect(320 - tw / 2 - 10, 224, tw + 20, f.height + 8);
          g.strokeStyle = '#ffbb00';
          g.strokeRect(320 - tw / 2 - 9.5, 224.5, tw + 19, f.height + 7);
          f.draw(g, toast.text, Math.round(320 - tw / 2), 228, '#ffbb00');
        }
      },
    };
    view.setPainter(new ScreenPainter(prep, strings, bind));
    // 3D-машини макета: у швидких перегонах — одна (вибрана), у порівнянні — дві (accessor=GenericCar2.Car — друга,
    // у фарбі 1 її .clr).
    const slots = layout.items
      .filter((i) => i.id === 'NFS5.3DCAR')
      .slice(0, 2)
      .map((item, k) => ({ item, view3d: k === 0 ? car3d : car3dB, second: item.props.get('accessor') === 'GenericCar2.Car' }));
    const second2Paint = { crp: '', paint: null as Paint | null };
    const showSlot = (sl: (typeof slots)[number]) => {
      if (!sl.second) return void sl.view3d.show(car().crp, car().style, currentPaints[s.color]?.section ?? null);
      const c = car2();
      if (second2Paint.crp !== c.crp) {
        second2Paint.crp = c.crp;
        second2Paint.paint = null;
        void carPaints(c.crp).then((p) => second2Paint.crp === c.crp && (second2Paint.paint = p[0] ?? null));
      }
      void sl.view3d.show(c.crp, c.style, second2Paint.paint?.section ?? null);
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
        sl.view3d.rect = { x: r.x + x * r.s, y: r.y + y * r.s, w: w * r.s, h: h * r.s };
        showSlot(sl);
      }
      car3d.render(t);
      car3dB.render(t, false);
    };
  }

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

  /** Логотип машини (`finallogos*.fsh`, два шматки поруч — 2k і 2k+1; k — u16 0x1F6 `nfs5.car`). */
  const drawLogo = (
    g: CanvasRenderingContext2D, c: CarRecord, x: number, y: number, w: number, h: number,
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
  const drawTrackArt = (g: CanvasRenderingContext2D) => {
    const t = tracks[trackIndex()];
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

  await show('main', false);
  // Налагодження: `?mode=fe&screen=quick` — одразу на екран (назад веде в головне меню).
  const first = new URLSearchParams(location.search).get('screen') as ScreenName | null;
  if (first && first in LAYOUT && first !== 'main') await show(first);
}
