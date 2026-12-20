/**
 * Мережеве лобі в меню оригіналу (Docs/nfs5/multiplayer.md §1–2): «мережева гра...» головного меню → protocol.lay
 * (у порту — лише «локальна мережа») → local.lay («створити...» / «приєднатися...» — обмін кодами QR, net/codes.ts) →
 * creategame.lay (господар) чи joingame.lay (гість): машина, колір, налаштування (settingsMP.lay), траса (locationMP.lay,
 * лише господар), список гравців, чат, «вилучити гравця», «готовий». Господар — «гонка» нижньої смуги: заїзд на тій
 * самій сторінці (з'єднання WebRTC живе), після нього — знову лобі тієї самої сесії з результатами в чаті.
 *
 * Меню (fe/index.ts) знає лише `FeNet`/`FeNetApi` (net/hooks.ts); машину, колір, трасу, напрямок і допомогу водію
 * вибирає меню, як для швидких перегонів (`quickOpts`), — лобі їх лише читає й розсилає.
 */
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import { parsePer, pickPersonalities } from '../formats/per';
import type { DriveOptions } from '../drive';
import type { DrivePaint } from '../driveUrl';
import type { Bindings, Choice, DrawState, Hit } from '../fe/screen';
import type { FeFont } from '../fe/font';
import { layNum, type LayItem, type Layout } from '../formats/lay';
import { currentPlayerName } from '../fe/profiles';
import type { FeNet, FeNetApi, FeNetFactory } from './hooks';
import { connectPanel } from './codes';
import { NetSession } from './session';
import { MAX_CARS, type CloseReason, type NetBot, type NetCar, type NetMessage, type NetPlayer, type NetSetup } from './peer';
import { NetRace } from './netRace';
import { NET_OWN, NET_UK } from './strings';

/** Результат їзди (`nfs5.result.v1`, fe/career.ts): мережевий заїзд його не пише — меню не зараховує його кар'єрі. */
const RESULT_KEY = 'nfs5.result.v1';
/** Вибір господаря, якого немає в меню швидких перегонів: кола, зіткнення. */
const PREF_KEY = 'nfs5.net.v1';
/** Ім'я гравця для цієї вкладки (перевірка двома вкладками з одним профілем). */
const NAME_KEY = 'nfs5.netName';
/** Як часто лобі перечитує вибір меню (машина, траса) і розсилає зміни, мс. */
const SYNC_EVERY = 400;
const LAPS = [1, 2, 3, 4, 5, 6, 7, 8];
/**
 * Екрани лобі: поки відкрито один з них чи екран, відкритий з лобі (гараж, фарбування, опції — `api.inLobby`), — сесія
 * жива; вийшли нижче (local, protocol, головне) — сесію закрито.
 */
const LOBBY = ['mpcreate', 'mpjoin', 'mpsettings', 'mplocation'];
/** Усі екрани мережевої гри: прив'язки лобі діють лише на них (одиночні екрани мають ті самі `Track1.Laps`…). */
const NET_SCREENS = [...LOBBY, 'mplocal', 'protocol'];
/** Ботів найбільше: усі місця решітки, крім господаря. */
const BOTS_MAX = MAX_CARS - 1;

interface Pref {
  laps: number;
  collision: boolean;
  bots: number;
}

function loadPref(): Pref {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? 'null') as Partial<Pref> | null;
    const bots = Math.round(Number(p?.bots ?? 0));
    return { laps: LAPS.includes(p?.laps ?? 0) ? p!.laps! : 2, collision: p?.collision !== false, bots: bots >= 0 && bots <= BOTS_MAX ? bots : 0 };
  } catch {
    return { laps: 2, collision: true, bots: 0 };
  }
}

/**
 * Боти на екрані траси (locationMP.lay): «машина суперників» і «суперники» — копії полів QuickRace.lay (секції 5, 6:
 * ті самі місця на «сходах» праворуч, рядки 15004/15005, підказки 1165/1166), бо мережевий макет оригіналу їх не має.
 */
const combo = (index: number, name: string, pos: string, accessor: string, width: number, stem: number, help: number, stringID: number): LayItem => ({
  index, id: 'NFS5.ComboBoxSlider', name,
  props: new Map([['state', 'normal'], ['pos', pos], ['stemleftheight', String(stem)], ['offset', '0'], ['accessor', accessor],
    ['width', String(width)], ['height', '18'], ['selectionboxwidth', String(width)], ['selectionboxmaxheight', '160'],
    ['transon', 'RIGHT'], ['transoff', 'SAME'], ['nolabel', '0'], ['dropshadow', '1'], ['glintybox', '1'],
    ['helptext', String(help)], ['stringID', String(stringID)]]),
});
const BOT_CAR = combo(991, 'ID_OWN_NETBOTCAR', '428,95', 'OpponentCar.Car(SHORT)', 162, 13, 1165, 15004);
const BOT_COUNT = combo(992, 'ID_OWN_NETBOTS', '479,119', 'Game.NumOpponents', 152, 27, 1166, 15005);
/** Складність ботів на settingsMP.lay — поле singleplayer.lay (`Game.Difficutly`, рядок 15707) на вільній сходинці 479,119. */
const BOT_SKILL = combo(993, 'ID_OWN_NETBOTSKILL', '479,119', 'Game.Difficutly', 152, 27, 1155, 15707);

function netName(): string {
  try {
    const own = sessionStorage.getItem(NAME_KEY);
    if (own) return own.slice(0, 24);
  } catch {
    /* приватний режим */
  }
  return currentPlayerName() || 'Гравець';
}

/** Кнопка «запросити...» (своя; на «сходах» правих кнопок creategame.lay після «режим», 413,89). */
const INVITE: LayItem = {
  index: 990, id: 'NFS5.GOTOBUTTON', name: 'ID_OWN_NETINVITE',
  props: new Map([['pos', '456,110'], ['width', '152'], ['height', '18'], ['stringID', '0'], ['callback', 'NETINVITE'],
    ['maincolor', '0xFFBC0000'], ['hovercolor', '0xffffBB00'], ['disabledcolor', '0x30FF0000'], ['dropshadow', '1'], ['glintybox', '5']]),
};

/** Рядки списку гравців — синтетичні пункти для натиску (вибір гравця, якого вилучити). */
const rowItems = new Map<number, LayItem>();
const rowItem = (id: number): LayItem => {
  let it = rowItems.get(id);
  if (!it) rowItems.set(id, (it = { index: 960 + id, id: 'NFS5.NetRow', name: `ID_OWN_NETROW_${id}`, props: new Map() }));
  return it;
};

/**
 * «гараж...» оригіналу (`ID_MERGEDLISTCARSETUP`, destination=garage) у лобі — завжди, на вільній сходинці ліворуч: в
 * оригіналі вона — лише для машини з гаража, на місці кольору (109,68). Там, де обидві кнопки потрібні разом, місця мало.
 */
export const GARAGE_BUTTON = 'ID_MERGEDLISTCARSETUP';
export const GARAGE_AT: Record<string, [string, string][] | undefined> = {
  mpcreate: [['pos', '2,131'], ['width', '138']],
  mpjoin: [['pos', '31,110'], ['width', '152'], ['stemrightheight', '15']],
};
/** Екрани, що стану «у гаражі» не змінюють (опції нижньої смуги). */
const NEUTRAL = ['options', 'display'];

/** Лобі: одне на сторінку (меню перебудовується після кожного заїзду, сесія — ні). */

export function netLobby(ctx: GameContext, source: FileSource, rerunMenu: (screens?: string[]) => Promise<void>): FeNetFactory {
  let api: FeNetApi | null = null;
  /** Меню зараз на екрані (після leave — ні, до наступного runFrontEnd). */
  let feAlive = false;
  let session: NetSession | null = null;
  let race: NetRace | null = null;
  /** Новий старт господаря, поки гість ще в попередньому заїзді. */
  let pending: (NetMessage & { t: 'start' }) | null = null;
  const pref = loadPref();
  let selected = -1;
  let chatText = '';
  let lastSync = 0;
  let busy = false;
  /** Меню відкриває екрани до лобі після заїзду (protocol → local → лобі): сесію не закривати. */
  let restoring = false;
  /** Екран завантаження заїзду: їзда ховає його після першого кадру; вкладка у фоні кадру не малює — прибрати на виході. */
  let loadingScreen: { remove(): void } | null = null;

  const say = (text: string, ms = 2500) => api?.say(text, ms);
  const savePref = () => {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(pref));
    } catch {
      /* приватний режим */
    }
  };

  const carOf = (o: Omit<DriveOptions, 'onExit'>): NetCar => ({
    carId: o.carId ?? 0, crp: o.car, style: o.style, color: o.color, ...(o.paint ? { paint: o.paint } : {}),
    label: api && o.carId !== undefined ? api.carLabel(o.carId) : o.car,
    transmission: o.transmission ?? 0, abs: o.abs ?? 1, traction: o.traction ?? 1,
    ...(o.parts?.length ? { parts: o.parts.slice(0, 20) } : {}),
  });
  const setupOf = (o: Omit<DriveOptions, 'onExit'>): NetSetup => ({
    track: o.track, reverse: o.reverse, laps: pref.laps, damage: o.damage ?? 0, collision: pref.collision,
    bots: pref.bots, botCar: o.opponentCarId ?? null, ...(o.opponentCars?.length ? { botCars: o.opponentCars } : {}), difficulty: o.difficulty ?? 1,
  });

  /** Вибір меню → сесія: своя машина; господар — ще й заїзд. */
  const sync = () => {
    if (!api || !feAlive || !session || session.closed) return;
    const o = api.quickOpts();
    session.pickCar(carOf(o));
    if (session.host) session.setSetup(setupOf(o));
  };

  const closeSession = (why?: string) => {
    if (!session) return;
    session.close();
    session = null;
    selected = -1;
    chatText = '';
    if (why) say(why);
  };

  /** Вийти з екранів лобі (сесії більше немає). */
  const leaveLobbyScreens = () => {
    if (!api || !feAlive) return;
    for (let k = 0; k < 16 && (LOBBY.includes(api.current()) || api.inLobby()); k++) api.back();
  };

  const attach = (s: NetSession) => {
    session = s;
    s.events = {
      onMessage: (m) => onMessage(m),
      onFast: (d) => race?.fast(d),
      onLeave: (id, reason) => onLeave(id, reason),
      onStall: (id, stalled) => race?.stall(id, stalled),
    };
  };

  const onMessage = (m: NetMessage) => {
    if (m.t === 'start') {
      if (!session?.host) void begin(m);
      return;
    }
    race?.message(m);
  };

  const onLeave = (id: number, reason: CloseReason | 'eject') => {
    if (!session) return;
    if (session.host) {
      if (selected === id) selected = -1;
      race?.left(id);
      return;
    }
    // Гість: господаря немає — сесії теж.
    race?.left(0);
    const why = reason === 'eject' ? NET_OWN.ejected : NET_OWN.hostLeft;
    session = null;
    selected = -1;
    if (race) return;
    // Спершу вийти (з гаража теж), потім повідомлення: перехід його прибирає.
    leaveLobbyScreens();
    say(why, 4000);
  };

  const createGame = () => {
    if (!api) return;
    const o = api.quickOpts();
    attach(NetSession.hostFor(netName(), carOf(o), setupOf(o)));
    api.show('mpcreate');
  };

  const joinGame = async () => {
    const skin = api?.painter();
    if (busy || !api || !skin) return;
    busy = true;
    try {
      const peer = await connectPanel(netName(), 'join', skin);
      if (!peer || !api) return;
      const s = await NetSession.join(peer, netName(), carOf(api.quickOpts()));
      attach(s);
      api.show('mpjoin');
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), 4000);
    } finally {
      busy = false;
    }
  };

  const invite = async () => {
    const skin = api?.painter();
    if (busy || !session?.host || !skin) return;
    if (session.full) return say(NET_OWN.full);
    busy = true;
    try {
      const peer = await connectPanel(session.me.name, 'host', skin);
      if (!peer) return;
      if (!session || session.closed || !session.addGuest(peer)) {
        peer.close();
        say(NET_OWN.full);
      }
    } finally {
      busy = false;
    }
  };

  /** Господар уже читає водіїв ботів (повторне «старт» тим часом — без дії). */
  let starting = false;
  const startRace = () => {
    if (!session?.host) return;
    if (session.players.size < 2) return say(NET_OWN.needGuest);
    if (!session.allReady) return say(NET_OWN.notReadyAll);
    sync();
    // Боти — на вільних місцях решітки; машина — вибрана чи як у господаря, кольори — по черзі.
    const n = Math.max(0, Math.min(session.setup.bots, MAX_CARS - session.players.size));
    // «Авто суперників» за правилом (ера/клас, race/opponentPick.ts) — список з меню господаря.
    const list = session.setup.botCars;
    const carId = session.setup.botCar ?? session.me.car?.carId ?? 0;
    const bots: NetBot[] = Array.from({ length: n }, (_, k) => ({ carId: list?.length ? list[k % list.length] : carId, color: k }));
    // Водії ботів (особистість і ім'я) — як у швидких перегонах: випадково без повторів з групи складності.
    const host = session;
    if (!n) return void begin(host.start(bots));
    if (starting) return;
    starting = true;
    void source.read('FEData/Data/nfs5.per').then(parsePer).catch(() => []).then((per) => {
      starting = false;
      if (session !== host) return;
      const group = Math.max(0, Math.min(2, host.setup.difficulty ?? 1));
      pickPersonalities(per, group, n).forEach((p, k) => (bots[k].driver = p.id));
      void begin(host.start(bots));
    });
  };

  /** Заїзд мережевої гри: меню геть, їзда на цій сторінці; суперники — інші гравці в порядку номерів. */
  const begin = async (m: NetMessage & { t: 'start' }) => {
    const s = session;
    if (!s || s.closed) return;
    if (race) {
      // Господар почав новий заїзд, поки цей ще триває, — вийти й одразу в новий.
      pending = m;
      race.exit();
      return;
    }
    if (feAlive && api) {
      sync();
      api.leave();
      feAlive = false;
    }
    const myCar = s.me.car ?? m.players.find((p) => p.id === s.myId)?.car;
    if (!myCar) {
      restoring = true;
      await rerunMenu(menuScreens());
      restoring = false;
      return;
    }
    // Свою машину — зі свого вибору; решта — як прислав господар (за номером, без себе).
    const order = m.players.map((p) => (p.id === s.myId ? { ...p, car: myCar } : p));
    const others = order.filter((p) => p.id !== s.myId);
    const mine = order.findIndex((p) => p.id === s.myId);
    const fallback = (p: NetPlayer): NetCar => p.car ?? myCar;
    const bots = m.bots ?? [];
    const r = new NetRace(s, order, () => void finishRace(), bots);
    race = r;
    const resultBackup = localStorage.getItem(RESULT_KEY);
    r.onClose = () => {
      try {
        if (resultBackup === null) localStorage.removeItem(RESULT_KEY);
        else localStorage.setItem(RESULT_KEY, resultBackup);
      } catch {
        /* приватний режим */
      }
    };
    const setup = m.setup;
    const opts: DriveOptions = {
      track: setup.track, reverse: setup.reverse, laps: setup.laps, damage: setup.damage,
      car: myCar.crp, style: myCar.style, color: myCar.color, ...(myCar.paint ? { paint: myCar.paint } : {}), carId: myCar.carId,
      transmission: myCar.transmission, abs: myCar.abs, traction: myCar.traction,
      ...(myCar.parts?.length ? { parts: myCar.parts } : {}),
      // Суперники: машини інших гравців (за номерами), далі боти; решітка — гравці за номерами, боти — позаду.
      opponents: others.length + bots.length,
      opponentCars: [...others.map((p) => fallback(p).carId), ...bots.map((b) => b.carId)],
      opponentColors: [...others.map((p) => fallback(p).color), ...bots.map((b) => b.color)],
      // Без фарби — з палітри запису за кольором і місцем (зерно однакове в усіх), як у суперників одиночної гри.
      opponentPaints: others.map((p) => fallback(p).paint) as DrivePaint[],
      // Деталі машин гравців — їхній вигляд (боти — заводські, без деталей).
      // Водії: гравці — без особистості (-1, ведуть себе самі), боти — від господаря (їхні імена в усіх однакові).
      opponentDrivers: [...others.map(() => -1), ...bots.map((b) => (Number.isInteger(b.driver) ? b.driver! : -1))],
      opponentParts: [...others.map((p) => (Array.isArray(fallback(p).parts) ? fallback(p).parts!.filter(Number.isInteger).slice(0, 20) : [])), ...bots.map(() => [])],
      grid: mine + 1,
      // Складність — для водія ботів (веде їх лише господар).
      traffic: 0, cops: false, difficulty: setup.difficulty ?? 1,
      net: r,
      onExit: () => void finishRace(),
    };
    const { createLoadingScreen } = await import('../ui/loading');
    const loading = createLoadingScreen(source, 'ЗАВАНТАЖУЮ', { track: setup.track, reverse: setup.reverse, trackMap: true });
    loadingScreen = loading;
    try {
      const { runDrive } = await import('../drive');
      await runDrive({ ...ctx, setStatus: (t) => loading.status(t) }, loading.source, opts);
    } catch (e) {
      loading.remove();
      console.error('NFS5 мережа: заїзд не запустився', e);
      void finishRace();
    }
  };

  /** Кінець заїзду (вихід їзди): результати в чат, назад у лобі (чи одразу в новий заїзд господаря). */
  const finishRace = async () => {
    const r = race;
    if (!r) return;
    const lines = r.results();
    r.close();
    race = null;
    loadingScreen?.remove();
    loadingScreen = null;
    console.info('NFS5 мережа: кінець заїзду');
    const s = session;
    if (s && !s.closed) {
      s.backToLobby();
      if (lines.length) s.noteLocal(`${NET_OWN.results}: ${lines.join(' · ')}`);
      const next = pending;
      pending = null;
      if (next) return begin(next);
    }
    pending = null;
    restoring = !!session;
    await rerunMenu(menuScreens());
    restoring = false;
    if (!session) say(NET_OWN.hostLeft, 4000);
  };

  const menuScreens = () => (session && !session.closed ? ['protocol', 'mplocal', session.host ? 'mpcreate' : 'mpjoin'] : ['protocol', 'mplocal']);

  // ——— Вибір у списках ———

  const onOff = ['вимк.', 'увімк.'];
  /** Списки лобі; undefined — не наш (меню). */
  const netChoice = (screen: string, acc: string): Choice | null | undefined => {
    if (!NET_SCREENS.includes(screen)) return undefined;
    switch (acc) {
      case 'Game.NumOpponents': {
        const n = session?.host === false ? session.setup.bots : pref.bots;
        return { labels: Array.from({ length: BOTS_MAX + 1 }, (_, i) => (i ? String(i) : NET_OWN.noBots)), index: Math.min(BOTS_MAX, n) };
      }
      case 'Track1.Laps':
        return { labels: LAPS.map(String), index: Math.max(0, LAPS.indexOf(session?.host === false ? session.setup.laps : pref.laps)) };
      case 'Comms.Positional':
        return { labels: [NET_OWN.race], index: 0 };
      case 'Comms.Collision':
        return { labels: onOff, index: (session && !session.host ? session.setup.collision : pref.collision) ? 1 : 0 };
      case 'Game.Damage':
        // Пошкодження — вибір господаря; гість бачить його вибір.
        if (screen === 'mpsettings' && session && !session.host) return { labels: ['вимк.', 'вигляд', 'повні'], index: session.setup.damage };
        return undefined;
      default:
        return undefined;
    }
  };
  /** Вибір у списку лобі: true — оброблено. */
  const netSelect = (screen: string, acc: string, i: number): boolean => {
    if (netChoice(screen, acc) === undefined) return false;
    if (session && !session.host && acc !== 'Comms.Positional') {
      say(NET_OWN.hostPicks);
      return true;
    }
    if (acc === 'Track1.Laps') pref.laps = LAPS[i] ?? pref.laps;
    else if (acc === 'Comms.Collision') pref.collision = i === 1;
    else if (acc === 'Game.NumOpponents') pref.bots = Math.max(0, Math.min(BOTS_MAX, i));
    savePref();
    lastSync = 0;
    return true;
  };

  // ——— Малювання ———

  /** Текст, що вміщається в ширину w (з «..»). */
  const fit = (f: FeFont, t: string, w: number): string => {
    if (f.measure(t) <= w) return t;
    let s = t;
    while (s.length > 1 && f.measure(`${s}..`) > w) s = s.slice(0, -1);
    return `${s}..`;
  };

  const status = (p: NetPlayer): string => {
    if (p.stalled) return NET_OWN.stalled;
    if (p.driving) return NET_OWN.driving;
    if (p.garage) return NET_OWN.garage;
    if (p.id === 0) return NET_OWN.host;
    return p.ready ? NET_OWN.ready : NET_OWN.notReady;
  };

  /** Список гравців (ListBox `Comms.PlayerList`): колонки — за мітками макета (ID_NAMEPOS, ID_CARPOS, ID_STATUSPOS). */
  const drawPlayers = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[]) => {
    if (!api || !session) return;
    const f = api.fonts.small;
    const w = layNum(it, 'width', 440);
    const row = 12;
    session.list.forEach((p, k) => {
      const ry = y + 2 + k * row;
      const sel = p.id === selected;
      if (sel) {
        g.fillStyle = 'rgba(255,187,0,0.28)';
        g.fillRect(x + 1, ry - 1, w - 2, row);
      }
      const me = p.id === session!.myId;
      const color = p.stalled ? '#888888' : me ? '#ffbb00' : '#ffffff';
      f.draw(g, fit(f, `${p.name}${me ? ` ${NET_OWN.you}` : ''}`, 86), x + 12, ry, color);
      const rtt = me ? null : session!.rtt(p.id);
      f.draw(g, rtt === null ? (me ? '' : '—') : String(Math.round(rtt)), x + 104, ry, color);
      f.draw(g, fit(f, p.car?.label ?? '—', 228), x + 146, ry, color);
      f.draw(g, fit(f, status(p), 60), x + 378, ry, color);
      if (session!.host && p.id !== 0)
        hits.push({ x, y: ry - 1, w, h: row, item: rowItem(p.id), help: '', run: () => (selected = selected === p.id ? -1 : p.id) });
    });
  };

  /** Список ігор local.lay: у порту ігор не шукаємо — підказка, як з'єднатися. */
  const drawLanInfo = (g: CanvasRenderingContext2D, x: number, y: number) => {
    if (!api) return;
    const f = api.fonts.small;
    NET_OWN.lanInfo.forEach((l, k) => f.draw(g, l, x + 12, y + 14 + k * 14, k === 2 ? '#ffbb00' : '#ffffff'));
  };

  /** Чат (CHATDISPLAYBOX): останні рядки знизу вгору. */
  const drawChat = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number) => {
    if (!api || !session) return;
    const f = api.fonts.small;
    const w = layNum(it, 'width', 440);
    const h = layNum(it, 'height', 77);
    const row = 11;
    const lines: { text: string; color: string }[] = [];
    for (const c of session.chat) {
      const who = c.id < 0 ? null : (session.players.get(c.id)?.name ?? `гравець ${c.id + 1}`);
      const text = who ? `${who}: ${c.text}` : c.text;
      const color = c.id < 0 ? '#ffbb00' : '#ffffff';
      // Перенос за шириною поля.
      let rest = text;
      while (rest) {
        let n = rest.length;
        while (n > 1 && f.measure(rest.slice(0, n)) > w - 10) n = rest.lastIndexOf(' ', n - 1) > 0 ? rest.lastIndexOf(' ', n - 1) : n - 1;
        lines.push({ text: rest.slice(0, n), color });
        rest = rest.slice(n).trimStart();
      }
    }
    const fitRows = Math.max(1, Math.floor((h - 4) / row));
    lines.slice(-fitRows).forEach((l, k) => f.draw(g, l.text, x + 5, y + 3 + k * row, l.color));
  };

  /** Поле повідомлення (CHATINPUTBOX): дотик — поле вводу меню, Enter — надіслати. */
  const drawChatInput = (g: CanvasRenderingContext2D, it: LayItem, x: number, y: number, hits: Hit[]) => {
    if (!api || !session) return;
    const f = api.fonts.small;
    const w = layNum(it, 'width', 440);
    const h = layNum(it, 'height', 28);
    f.draw(g, chatText ? fit(f, chatText, w - 10) : NET_OWN.chatHint, x + 5, y + 9, chatText ? '#ffffff' : '#808080');
    hits.push({
      x, y, w, h, item: it, help: '',
      run: () => {
        if (!api || !session) return;
        const v = api.view;
        v.openInput(x + 2, y + 5, w - 4, 18, chatText, 120, (t) => (chatText = t), () => {
          session?.say(chatText);
          chatText = '';
          v.closeInput();
        });
        // Поле меню з'являється без фокуса (номер машини — друге торкання); чат — одразу з клавіатурою.
        const field = [...document.querySelectorAll<HTMLInputElement>('input[type=text]')].pop();
        field?.focus();
      },
    });
  };

  /** Останній рядок чату, який гравець уже бачив (у лобі чи повідомленням у гаражі). */
  let seenChat: unknown = null;
  /** У гаражі (і далі від лобі): зв'язок — рядком унизу ліворуч, нові рядки чату — повідомленням меню. */
  const drawAway = (g: CanvasRenderingContext2D) => {
    if (!api || !session) return;
    const f = api.fonts.small;
    const host = session.players.get(0);
    const rtt = session.host ? null : session.rtt(0);
    const down = session.list.some((p) => p.stalled && (session!.host || p.id === 0));
    const t = down
      ? `${session.host ? `${session.list.find((p) => p.stalled)!.name}: ` : `${host?.name ?? ''}: `}${NET_OWN.stalled}`
      : `${NET_OWN.players}: ${session.players.size}${rtt === null ? '' : ` · ${NET_OWN.ping} ${Math.round(rtt)}`}`;
    const w = f.measure(t);
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(4, 440, w + 8, 13);
    f.draw(g, t, 8, 442, down ? '#ff5040' : '#d8d8d8');
  };
  const chatToast = (away: boolean) => {
    const c = session?.chat[session.chat.length - 1];
    if (!c || c === seenChat) return;
    seenChat = c;
    if (away && c.id !== session!.myId) say(c.id < 0 ? c.text : `${session!.players.get(c.id)?.name ?? ''}: ${c.text}`, 4000);
  };

  // ——— Плагін меню ———

  const plugin = (screenApi: FeNetApi): FeNet => {
    api = screenApi;
    feAlive = true;
    lastSync = 0;
    return {
      layout(screen: string, layout: Layout) {
        if (screen === 'mpcreate' && !layout.items.includes(INVITE)) layout.items.unshift(INVITE);
        const garage = GARAGE_AT[screen] && layout.items.find((i) => i.name === GARAGE_BUTTON);
        if (garage) for (const [k, v] of GARAGE_AT[screen]!) garage.props.set(k, v);
        if (screen === 'mplocation' && !layout.items.includes(BOT_COUNT)) layout.items.unshift(BOT_CAR, BOT_COUNT);
        if (screen === 'mpsettings' && !layout.items.includes(BOT_SKILL)) layout.items.unshift(BOT_SKILL);
      },
      wrap(screen: string, bind: Bindings): Bindings {
        // Вийшли з лобі нижче (local, protocol, головне меню) — сесію закрито; гараж над лобі — сесія жива.
        const away = !LOBBY.includes(screen) && screenApi.inLobby();
        if (LOBBY.includes(screen)) restoring = false;
        else if (session && !restoring && !away) closeSession(NET_OWN.left);
        if (session && (away || LOBBY.includes(screen)) && !NEUTRAL.includes(screen)) session.setGarage(away);
        lastSync = 0;
        return {
          ...bind,
          choice: (acc) => {
            const c = netChoice(screen, acc);
            return c !== undefined ? c : (bind.choice?.(acc) ?? null);
          },
          select: (acc, i) => {
            if (netSelect(screen, acc, i)) return;
            bind.select?.(acc, i);
            lastSync = 0;
          },
          watch: (acc) => {
            const st = session?.setup;
            switch (acc) {
              case 'Comms.Data(GAMENAME)':
                return session ? `${session.players.get(0)?.name ?? ''}` : '';
              case 'Comms.Data(MYIPADDRESS)':
                return '';
              case 'Comms.Data(TRACKNAME)':
                return st && api ? api.trackLabel(st.track) : '';
              case 'Comms.Data(TRACKDIRECTION)':
                return st ? (st.reverse ? 'назад' : 'уперед') : '';
              case 'Comms.Data(TRACKLAPS)':
                return st ? String(st.laps) : '';
              case 'Comms.Data(POSITIONALUPDATES)':
                // Режим і боти господаря (у joingame окремого поля для ботів немає).
                return st?.bots ? `${NET_OWN.race}, ${NET_OWN.bots}: ${st.bots}` : NET_OWN.race;
              default:
                return bind.watch?.(acc) ?? '';
            }
          },
          text: (it) => {
            if (it === INVITE) return NET_OWN.invite;
            const id = layNum(it, 'stringID', 0);
            if (id && NET_UK[id] !== undefined && LOBBY.concat('mplocal', 'protocol').includes(screen)) return NET_UK[id];
            return bind.text?.(it) ?? null;
          },
          enabled: (it) => {
            const n = it.name;
            if (screen === 'protocol' && (n === 'ID_COMMSINTERNET' || n === 'ID_COMMSMODEM' || n === 'ID_COMMSPEER')) return false;
            if (it === INVITE) return !!session?.host && !session.full;
            if (it.props.get('callback') === 'EJECTPLAYER') return !!session?.host && session.players.size > 1;
            return bind.enabled ? bind.enabled(it) : true;
          },
          selected: (it) => {
            if (it.props.get('callback') === 'READY') return !!session?.me.ready;
            return bind.selected?.(it) ?? false;
          },
          visible: (it) => {
            // «гараж...» у лобі — завжди (заводську машину теж вибирають у гаражі); деінде — вирішує меню.
            if (it.name === GARAGE_BUTTON && GARAGE_AT[screen]) return true;
            // Складність ботів — вибір господаря: гостю не показувати.
            if (it === BOT_SKILL) return session?.host !== false;
            return bind.visible ? bind.visible(it) : true;
          },
          custom: (g, it, x, y, hits, st: DrawState) => {
            const acc = it.props.get('accessor') ?? '';
            if (it.id === 'NFS5.ListBox' && acc === 'Comms.PlayerList') return drawPlayers(g, it, x, y, hits);
            if (it.id === 'NFS5.ListBox' && acc === 'Comms.GamesList') return drawLanInfo(g, x, y);
            if (it.id === 'NFS5.CHATDISPLAYBOX') return drawChat(g, it, x, y);
            if (it.id === 'NFS5.CHATINPUTBOX') return drawChatInput(g, it, x, y, hits);
            bind.custom?.(g, it, x, y, hits, st);
          },
          overlay: (g, t) => {
            const now = performance.now();
            if (session && now - lastSync > SYNC_EVERY) {
              lastSync = now;
              sync();
            }
            chatToast(away);
            if (away) drawAway(g);
            bind.overlay?.(g, t);
          },
        };
      },
      press(screen: string, it: LayItem): boolean {
        const cb = it.props.get('callback') ?? '';
        if (cb === 'SETMODENET' || cb === 'SETMODEMODEM' || cb === 'SETMODEIP') {
          say(NET_OWN.onlyLan);
          return true;
        }
        if (screen === 'mplocal' && cb === 'CREATE') return createGame(), true;
        if (screen === 'mplocal' && cb === 'JOIN') return void joinGame(), true;
        if (cb === 'NETINVITE') return void invite(), true;
        if (cb === 'EJECTPLAYER') {
          if (!session?.host) return true;
          if (selected <= 0 || !session.players.has(selected)) return say(NET_OWN.pickPlayer), true;
          session.eject(selected);
          selected = -1;
          return true;
        }
        if (cb === 'READY') {
          if (session && !session.host) session.setReady(!session.me.ready);
          return true;
        }
        if (cb === 'PLAYGAME' && (LOBBY.includes(screen) || screenApi.inLobby())) {
          if (session?.host && LOBBY.includes(screen)) startRace();
          return true;
        }
        if ((it.id === 'NFS5.ComboBoxSlider' || it.id === 'NFS5.ColorBox') && api) {
          const acc = it.props.get('accessor') ?? '';
          const ch = netChoice(screen, acc);
          if (ch === undefined) return false;
          if (ch) api.openCombo(it, ch, (i) => netSelect(screen, acc, i));
          return true;
        }
        return false;
      },
      playVisible(screen: string): boolean | undefined {
        if (screen === 'mpcreate') return true;
        if (LOBBY.includes(screen) || screenApi.inLobby() || screen === 'mplocal' || screen === 'protocol') return false;
        return undefined;
      },
    };
  };
  // Налагодження (Docs/nfs5/multiplayer.md «Як перевіряти»): сесія, заїзд.
  (window as unknown as { nfs5net: unknown }).nfs5net = {
    get session() {
      return session;
    },
    get race() {
      return race;
    },
    get api() {
      return api;
    },
    create: () => createGame(),
    join: () => joinGame(),
    invite: () => invite(),
    start: () => startRace(),
  };
  return plugin;
}
