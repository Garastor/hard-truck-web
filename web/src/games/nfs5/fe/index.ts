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
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import type { DriveOptions } from '../drive';
import { NFS5_CARS, NFS5_CHRON } from '../files';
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
import { parseTrn, type TrnEvent } from '../formats/trn';
import { CHRON_FAMILY, CHRON_WIDTH, chronIcon, chronItems, composeChron, type ChronItem } from './chronicle';
import {
  buyCar, cannotEnter, careerYear, dealerCars, enter, forfeit, isBonus, isOpen, loadCareer, money, newCareer,
  saveCareer, sellCar, sellValue, settlePending, visibleEvents, CLUBS, type CareerState,
} from './career';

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
  const trackByFile = (f: string) => assets.tracks.find((t) => t.file === f.toLowerCase());
  const trackById = (id: number) => assets.tracks.find((t) => t.id === id);
  const trackLabel = (f: string) => {
    const t = trackByFile(f);
    return t ? trackName(t) : f;
  };

  // Кар'єра «Еволюція»: події nfs5.trn і стан nfs5.career.v1 (fe/career.ts).
  const events: TrnEvent[] = parseTrn(await assets.read('Data', 'nfs5.trn'));
  let cs: CareerState | null = loadCareer();
  // Повернення з заїзду кар'єри — зарахувати результат і одразу відкрити «Еволюцію».
  const backFromRace = !!cs && settlePending(cs, events, assets.cars, trackLabel);
  if (cs) saveCareer(cs);
  /** Тип списку подій: 0 — турніри ер, 1 — клубні події. */
  let evType = cs && CLUBS.includes(events[cs.selected]?.era as 524) ? 1 : 0;
  const eventList = () => (cs ? visibleEvents(cs, events).filter((e) => (CLUBS.includes(e.era as 524) ? 1 : 0) === evType) : []);
  const selEvent = (): TrnEvent | null => {
    const list = eventList();
    return list.find((e) => e.index === cs?.selected) ?? list.find((e) => cs && isOpen(cs, events, e) && !(cs.completed[e.index] > 0)) ?? list[0] ?? null;
  };
  const carById = (id: number) => assets.cars.find((c) => c.id === id);
  const ownedCar = () => (cs && cs.current >= 0 ? cs.garage[cs.current] : undefined);
  const ownedRec = () => {
    const o = ownedCar();
    return o ? carById(o.carId) : undefined;
  };
  /** Заїзд, який показує екран «заїзди події» (-1 — поточний заїзд активної події чи перший). */
  let raceView = -1;
  const viewRace = (e: TrnEvent) =>
    raceView >= 0 && raceView < e.races.length ? raceView : cs?.active?.event === e.index ? cs.active.race : 0;
  let dealerIdx = 0;
  let dealerColor = 0;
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
  let dealerPaints: Paint[] = [];
  const refreshDealerPaints = async () => {
    const c = dealerCar();
    dealerPaints = c ? await carPaints(c.crp) : [];
    if (dealerColor >= dealerPaints.length) dealerColor = 0;
  };
  const ownedPaints = new Map<string, Paint[]>();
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

  const choice = (acc: string): Choice | null => {
    const base = acc.replace(/\(.*\)$/, '');
    switch (base) {
      case 'zMergedList.Car':
      case 'GenericCar.Car':
        return { labels: cars.map(carLabel), index: carIndex() };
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
      case 'OwnedCars.Car':
        return cs?.garage.length
          ? { labels: cs.garage.map((o) => carById(o.carId)?.name ?? '?'), index: Math.max(0, cs.current) }
          : { labels: [OWN.careerEmptyGarage], index: 0 };
      case 'DealerCar.Car': {
        const l = dealerList();
        return { labels: l.map((c) => `${c.name} — ${money(c.price)}`), index: Math.min(dealerIdx, l.length - 1) };
      }
      case 'DealerCar.Colour':
        return { labels: dealerPaints.map((_, i) => `${strings.get(15008)} ${i + 1}`), index: dealerColor, swatches: dealerPaints.map((p) => p.main) };
      case 'Tournament.RemainingTracks': {
        const e = selEvent();
        return e ? { labels: e.races.map((_, k) => raceLabel(e, k)), index: viewRace(e) } : null;
      }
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
      case 'Tournament.EventType':
        evType = i;
        if (cs) cs.selected = selEventFresh()?.index ?? cs.selected;
        break;
      case 'Tournament.Tournament':
        if (cs) cs.selected = eventList()[i]?.index ?? cs.selected;
        break;
      case 'OwnedCars.Car':
        if (cs?.garage[i]) cs.current = i;
        break;
      case 'DealerCar.Car':
        dealerIdx = i;
        dealerColor = 0;
        void refreshDealerPaints();
        break;
      case 'DealerCar.Colour':
        dealerColor = i;
        break;
      case 'Tournament.RemainingTracks':
        raceView = i;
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
    if (cs) saveCareer(cs);
  };

  const watch = (acc: string): string => {
    if (acc === 'Account.Cash') return cs && careerScreen() ? `${money(cs.cash)}    ${careerYear(cs, events, cars)} р.` : '';
    const tm = /^Tournament\.Tournament(?:\((\w+)\))?$/.exec(acc);
    if (tm && (current === 'career' || current === 'prerace')) return tournamentWatch(tm[1] ?? '');
    if (acc === 'OwnedCars.Car') return ownedRec()?.name ?? OWN.careerEmptyGarage;
    if (acc === 'OwnedCars.Car(PURCHASEPRICE)') return ownedCar() ? money(ownedCar()!.paid) : '';
    if (acc === 'OwnedCars.Car(CURRENTVALUE)') return ownedCar() ? money(sellValue(ownedCar()!)) : '';
    if (acc === 'DealerCar.Car') return dealerCar()?.name ?? '';
    if (acc === 'DealerCar.Car(CLASSLISTING)') return dealerCar() ? String(dealerCar()!.year) : '';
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
    | 'career' | 'garage' | 'dealer' | 'prerace' | 'chronicle' | 'chrphoto' | 'chrpress';
  const CAREER_SCREENS: ScreenName[] = ['career', 'garage', 'dealer', 'prerace'];
  const careerScreen = () => CAREER_SCREENS.includes(current);
  const LAYOUT: Record<ScreenName, string> = {
    main: 'GameSetup', single: 'singleplayer', quick: 'QuickRace', location: 'locationQK', settings: 'settings', options: 'settings', compare: 'carcompare', records: 'trackrecords',
    career: 'tournament', garage: 'garage', dealer: 'dealership', prerace: 'prerace',
    chronicle: 'chronicle', chrphoto: 'chroniclepicture', chrpress: 'chroniclemedia',
  };
  const stack: ScreenName[] = [];
  let current: ScreenName = 'main';
  let toast: { text: string; until: number } | null = null;
  const say = (text: string, ms = 1800) => (toast = { text, until: performance.now() + ms });
  const soon = () => say(OWN.soon, 1400);

  const SOON_CALLBACKS = new Set(['SETTYPEFACTORYDRIVER', 'GOTOQUICKFIX', 'SHOWCASE.OWNEDCAR', 'SHOWCASE.DEALERCAR', 'SETTYPEMULTIPLAYER', 'LOADGAMEBUTTON',
    'SETTYPEKNOCKOUT', 'SETTYPEQUICKKNOCKOUT']);
  const SOON_DEST = new Set(['chroniclemoviemain', 'credits', 'loadreplay', 'protocol', 'usedcars', 'repair', 'carsetup', 'parts',
    'paintshop', 'showcase', 'testdriveoval',
    'selectname', 'knockout', 'quickknockout']);
  const isSoon = (it: LayItem) =>
    SOON_CALLBACKS.has(it.props.get('callback') ?? '') || SOON_DEST.has(it.props.get('destination') ?? '');

  // Хроніка: сімейство, сторінка мініатюр (по CHRON_PAGE у рядку), відкрита картинка й прокрутка сторінки преси.
  const chron = chronItems(NFS5_CHRON);
  const CHRON_PAGE = 10;
  let chrFamily = 'A';
  let chrPage = 0;
  let chrOpen: ChronItem | null = null;
  let chrScroll = 0;
  const chrRow = (kind: 'p' | 'M') => chron.filter((c) => c.family === chrFamily && c.kind === kind);
  const chrPages = () => Math.max(1, Math.ceil(Math.max(chrRow('p').length, chrRow('M').length) / CHRON_PAGE));
  const chrComposed = new Map<string, HTMLCanvasElement>();
  const chrPicture = (c: ChronItem) => {
    const hit = chrComposed.get(c.file);
    if (hit) return hit;
    const sh = getShapes(`${c.file}.fsh`, 'Chron');
    if (!sh) return null;
    const pic = composeChron(sh);
    chrComposed.set(c.file, pic);
    return pic;
  };
  /** Синтетичні кнопки хроніки: мініатюри (порожній текст), гортання. */
  const chrButtons = new Map<LayItem, () => void>();
  const chrLabels = new Map<LayItem, string>();
  const chrButton = (x: number, y: number, w: number, h: number, label: string, run: () => void): LayItem => {
    const it = ownButton(`ID_OWN_CHR_${chrButtons.size}`, x, y, w);
    it.props.set('height', String(h));
    chrButtons.set(it, run);
    chrLabels.set(it, label);
    return it;
  };
  const chrOpenItem = (c: ChronItem) => {
    chrOpen = c;
    chrScroll = 0;
    void show(c.kind === 'p' ? 'chrphoto' : 'chrpress', current === 'chronicle');
  };
  /** Кнопки екрана хроніки (будуються заново при кожному показі). */
  const chronicleItems = (name: ScreenName): LayItem[] => {
    chrButtons.clear();
    chrLabels.clear();
    if (name === 'chronicle') {
      const items: LayItem[] = [];
      (['p', 'M'] as const).forEach((kind, r) => {
        chrRow(kind).slice(chrPage * CHRON_PAGE, (chrPage + 1) * CHRON_PAGE).forEach((c, k) => {
          items.push(chrButton(98 + k * 45, 226 + r * 64, 41, 25, '', () => chrOpenItem(c)));
        });
      });
      // Гортання — у полі відео (MOVIEBOX 93,379 454×46; відео поки немає).
      if (chrPage > 0) items.push(chrButton(100, 392, 120, 21, OWN.chronEarlier, () => ((chrPage--), void show('chronicle', false))));
      if (chrPage < chrPages() - 1) items.push(chrButton(420, 392, 120, 21, OWN.chronLater, () => ((chrPage++), void show('chronicle', false))));
      return items;
    }
    if (!chrOpen) return [];
    const list = chrRow(chrOpen.kind);
    const k = list.indexOf(chrOpen);
    const step = (d: number) => () => chrOpenItem(list[(k + d + list.length) % list.length]);
    const items = [chrButton(91, 408, 130, 18, OWN.chronPrev, step(-1)), chrButton(419, 408, 130, 18, OWN.chronNext, step(1))];
    // Гортання — для сторінок, вищих за поле (преса, деякі фото з трьох рядків).
    const pic = chrPicture(chrOpen);
    if (!pic || pic.height * (CHRON_WIDTH / pic.width) > 290) items.push(chrButton(245, 408, 150, 18, OWN.chronScroll, () => (chrScroll += 200)));
    return items;
  };

  /**
   * Машини суперників для їзди (поля сесії «Їзда»: `opponentCarId` — одна для всіх, `opponentCars` — по черзі; номери
   * `nfs5.car`). Тип — окремо, доки `DriveOptions` у цій гілці їх не має; через адресу їх передає `app.ts`.
   */
  type OpponentCars = { opponentCarId?: number; opponentCars?: number[] };
  const withOpponents = (o: Omit<DriveOptions, 'onExit'>, extra: OpponentCars): Omit<DriveOptions, 'onExit'> => ({ ...o, ...extra });

  /** Кар'єра: випадкові машини з дозволених подією (*гіпотеза* — машин суперників з nfs5.trn не розібрано). */
  const eventOpponentCars = (e: TrnEvent): number[] => {
    const pool = e.cars.filter((id) => {
      const r = carById(id);
      return r && models.has(r.crp.toLowerCase());
    });
    return pool.length ? Array.from({ length: e.opponents }, () => pool[Math.floor(Math.random() * pool.length)]) : [];
  };

  const play = () => {
    const c = car();
    save(s);
    const opp = s.opponentCar > 0 ? cars[s.opponentCar - 1] : undefined;
    const opts = withOpponents({
      track: s.track, car: c.crp.toLowerCase(), style: c.style, color: s.color, reverse: s.reverse,
      opponents: s.opponents, carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction,
      difficulty: s.difficulty, damage: s.damage,
    }, opp ? { opponentCarId: opp.id } : {});
    view.destroy();
    car3d.destroy();
    car3dB.destroy();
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
    const oppCars = eventOpponentCars(e);
    start(withOpponents({
      track: t.file, car: c.crp.toLowerCase(), style: c.style, color: o.color, reverse: race.reverse,
      opponents: e.opponents, carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction,
      difficulty: Math.min(2, skillLevel(race.skill)), damage: s.damage, ...(race.laps ? { laps: race.laps } : {}),
    }, oppCars.length ? { opponentCars: oppCars } : {}));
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
    start({
      track: t.file, car: c.crp.toLowerCase(), style: c.style, color: o.color, reverse: r.reverse, opponents: 0,
      carId: c.id, transmission: s.transmission, abs: s.abs, traction: s.traction, difficulty: s.difficulty, damage: s.damage,
    });
  };

  const back = () => {
    const prev = stack.pop();
    if (prev) void show(prev, false);
  };
  view.onBack = back;

  const press = (it: LayItem): void => {
    const chrRun = chrButtons.get(it);
    if (chrRun) return chrRun();
    const family = current === 'chronicle' ? CHRON_FAMILY[it.props.get('callback') ?? ''] : undefined;
    if (family) {
      chrFamily = family;
      chrPage = 0;
      return void show('chronicle', false);
    }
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
    if (cb === 'PLAYGAME') return careerScreen() ? playCareer() : play();
    if (cb === 'SETTYPECAREERMODE') {
      if (!cs) {
        cs = newCareer();
        saveCareer(cs);
      }
      return void show(cs.garage.length ? 'career' : 'dealer');
    }
    if (dest === 'chronicle') return void show('chronicle');
    if (dest === 'garage') return void show('garage');
    if (dest === 'dealership') return void show('dealer');
    if (dest === 'prerace') return void show('prerace');
    if (cb === 'DEALERCARINC' || cb === 'DEALERCARDEC') {
      const n = dealerList().length;
      if (n) select('DealerCar.Car', (dealerIdx + (cb === 'DEALERCARINC' ? 1 : n - 1)) % n);
      return;
    }
    if (cb === 'BUYCAR' && cs) {
      const c = dealerCar();
      if (!c) return;
      if (!buyCar(cs, c, dealerColor)) return void say(OWN.careerNoCash);
      saveCareer(cs);
      say(`${OWN.careerBought}: ${c.name}`);
      return;
    }
    if (cb === 'SELLCAR' && cs) {
      if (!sellCar(cs, cs.current)) return void say(cs.garage.length ? OWN.careerInProgress : OWN.careerEmptyGarage);
      saveCareer(cs);
      return void say(OWN.careerSold);
    }
    if (cb === 'TOURNREMAININC' || cb === 'TOURNREMAINDEC') {
      const e = selEvent();
      if (e) raceView = (viewRace(e) + (cb === 'TOURNREMAININC' ? 1 : e.races.length - 1)) % e.races.length;
      return;
    }
    if (cb === 'TESTDRIVE') return practice();
    if (cb === 'FORFEITTOURNY' && cs) {
      forfeit(cs);
      saveCareer(cs);
      return back();
    }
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
        // canplaygame=2 — екрани кар'єри (старт наступного заїзду події).
        return layout.screen.props.get('canplaygame') === '1' || (layout.screen.props.get('canplaygame') === '2' && careerScreen());
      case 'ID_OPTIONSBUTTON':
        return current !== 'options';
      case 'ID_EXITBUTTON':
        return current === 'main' && !!ctx.exit;
      case 'ID_CASHBKGD':
      case 'ID_ACCOUNTTHINGY':
        return careerScreen() && !!cs;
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
    if (name === 'chronicle' || name === 'chrphoto' || name === 'chrpress') {
      // Макет кешується (той самий об'єкт малює ScreenPainter) — замінюємо свої кнопки на місці.
      for (let i = layout.items.length - 1; i >= 0; i--) if (layout.items[i].name.startsWith('ID_OWN_CHR_')) layout.items.splice(i, 1);
      // Першими: painter малює секції від останньої до першої, тож перші — зверху (над чорною смугою під картинкою).
      layout.items.unshift(...chronicleItems(name));
    }
    if (name === 'compare') void loadSpecs();
    if (name === 'dealer') await refreshDealerPaints();
    if (name === 'location') getShapes(`${tracks[trackIndex()].art}.fsh`, 'TrackArt');
    if (name === 'prerace') raceView = -1;
    const bind: Bindings = {
      choice,
      select,
      watch,
      level: (src) => metric(src)?.level ?? null,
      press,
      enabled: (it) => !isSoon(it),
      text: (it) => {
        if (it === FREE) return OWN.freeRide;
        const chrLabel = chrLabels.get(it);
        if (chrLabel !== undefined) return chrLabel;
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
      visible: (it) =>
        bottom.items.includes(it)
          ? bottomVisible(layout, it)
          : (it.name !== 'ID_MERGEDLISTCARSETUP' || it.id !== 'NFS5.GOTOBUTTON') &&
            // Гараж: «зняти з продажу» на місці «продати» (продаж у порту миттєвий); салон: колір салону — немає даних.
            it.name !== 'ID_REMOVEFMBUTTON' && it.props.get('accessor') !== 'DealerCar.IntColour' &&
            // Заїзди події: «вийти з події» — лише коли подія триває.
            (it.name !== 'ID_FORFEITBUTTON' || cs?.active?.event === selEvent()?.index),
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
          if (it.id !== 'NFS5.CarLogo' || name.startsWith('chr')) continue;
          const [lx, ly] = layPair(it, 'pos') ?? [0, 0];
          const [lw, lh] = layPair(it, 'size') ?? [100, 30];
          const which = it.props.get('accessor') === 'GenericCar2.Car' ? car2() : car();
          const align = name === 'settings' ? 'center' : layNum(it, 'align', 0) === 2 ? 'right' : 'left';
          drawLogo(g, which, lx, ly, lw, Math.min(lh, 30), align);
        }
        if (name === 'location') drawTrackArt(g);
        if (name === 'records') drawRecords(g, layout);
        if (name === 'chronicle') drawChronicle(g);
        if (name === 'chrphoto' || name === 'chrpress') drawChronPicture(g);
        if (name === 'career') drawRaces(g);
        if (name === 'prerace') {
          const e = selEvent();
          const t = e && trackById(e.races[viewRace(e)].track);
          if (t) drawTrackArt(g, t);
        }
        if (name === 'options') {
          // Смуга над полями (у налаштуваннях там логотип машини).
          const f = listFont;
          const t = OWN.optTitle;
          f.draw(g, t, Math.round(320 - f.measure(t) / 2), 168, '#d8d8d8');
        }
        if (toast && performance.now() < toast.until) {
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
    view.setPainter(new ScreenPainter(prep, strings, bind));
    // 3D-машини макета: у швидких перегонах — одна (вибрана), у порівнянні — дві (accessor=GenericCar2.Car — друга,
    // у фарбі 1 її .clr).
    const slots = layout.items
      .filter((i) => i.id === 'NFS5.3DCAR')
      .slice(0, 2)
      .map((item, k) => ({ item, view3d: k === 0 ? car3d : car3dB, second: item.props.get('accessor') === 'GenericCar2.Car' }));
    const second2Paint = { crp: '', paint: null as Paint | null };
    const showSlot = (sl: (typeof slots)[number]) => {
      const acc = sl.item.props.get('accessor');
      if (acc === 'OwnedCars.Car') {
        const o = ownedCar();
        const c = ownedRec();
        if (!o || !c) return sl.view3d.hide();
        const p = ownedPaints.get(c.crp.toLowerCase());
        if (!p) void carPaints(c.crp).then((x) => ownedPaints.set(c.crp.toLowerCase(), x));
        return void sl.view3d.show(c.crp, c.style, p?.[o.color]?.section ?? null);
      }
      if (acc === 'DealerCar.Car') {
        const c = dealerCar();
        if (!c) return sl.view3d.hide();
        return void sl.view3d.show(c.crp, c.style, dealerPaints[dealerColor]?.section ?? null);
      }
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

  /** Мініатюри хроніки (рядки «фото» й «преса» в ChronicleMainBoxControl 92,175 456×160) і роки під ними. */
  const drawChronicle = (g: CanvasRenderingContext2D) => {
    const f = smallFont;
    (['p', 'M'] as const).forEach((kind, r) => {
      const row = chrRow(kind).slice(chrPage * CHRON_PAGE, (chrPage + 1) * CHRON_PAGE);
      if (!row.length) f.draw(g, OWN.chronEmpty, 98, 232 + r * 64, '#808080');
      row.forEach((c, k) => {
        const x = 98 + k * 45;
        const y = 226 + r * 64;
        const sh = getShapes(`${c.file}.fsh`, 'Chron');
        const icon = sh && chronIcon(sh);
        if (icon) g.drawImage(icon, x, y);
        else {
          g.fillStyle = 'rgba(255,255,255,0.1)';
          g.fillRect(x, y, 41, 25);
        }
        const yr = String(c.year);
        f.draw(g, yr, Math.round(x + 20 - f.measure(yr) / 2), y + 28, '#202020');
      });
    });
    // Роки видимої сторінки — підсвітка на шкалі timeline.fsh (1948 ≈ x 152, 2000 ≈ x 483; *заміряно* на знімку).
    const page = (['p', 'M'] as const).flatMap((k) => chrRow(k).slice(chrPage * CHRON_PAGE, (chrPage + 1) * CHRON_PAGE));
    if (page.length) {
      const yx = (y: number) => 152 + ((y - 1948) * 331) / 52;
      const a = Math.min(...page.map((c) => c.year));
      const b = Math.max(...page.map((c) => c.year));
      g.fillStyle = 'rgba(255,187,0,0.35)';
      g.fillRect(yx(a) - 3, 352, yx(b) - yx(a) + 6, 16);
      const t = `${a} – ${b}   ${chrPage + 1}/${chrPages()}`;
      f.draw(g, t, Math.round(320 - f.measure(t) / 2), 398, '#202020');
    }
  };

  /** Відкрита картинка хроніки в полі ChroniclePicture 91,121 458×286; сторінки преси — з прокруткою. */
  const drawChronPicture = (g: CanvasRenderingContext2D) => {
    if (!chrOpen) return;
    const pic = chrPicture(chrOpen);
    const f = smallFont;
    const cap = `${chrOpen.kind === 'p' ? OWN.chronPhoto : OWN.chronPress}, ${chrOpen.year}`;
    f.draw(g, cap, Math.round(320 - f.measure(cap) / 2), 106, '#202020');
    if (!pic) return;
    // На ширину поля 458 (сторінки преси бувають ширші); вище за поле — прокрутка «гортати сторінку».
    const k = CHRON_WIDTH / pic.width;
    const h = 286;
    const maxScroll = Math.max(0, pic.height * k - h);
    if (chrScroll > maxScroll) chrScroll = chrScroll - 200 >= maxScroll ? 0 : maxScroll;
    const sh = Math.min(h, pic.height * k);
    g.drawImage(pic, 0, chrScroll / k, pic.width, sh / k, 91, 121, CHRON_WIDTH, sh);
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

  await show('main', false);
  if (backFromRace && cs) {
    await show('career');
    if (cs.news.length) say(cs.news.join(' · '), 6000);
    cs.news = [];
    saveCareer(cs);
  }
  // Налагодження: `?mode=fe&screen=quick` — одразу на екран (назад веде в головне меню).
  const first = new URLSearchParams(location.search).get('screen') as ScreenName | null;
  if (first && first in LAYOUT && first !== 'main') await show(first);
}
