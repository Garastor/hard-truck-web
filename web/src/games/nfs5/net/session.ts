/**
 * Сесія мережевої гри на 2–8 гравців «зіркою»: кожен гість з'єднаний лише з господарем (обмін кодами — з кожним
 * окремо), господар збирає стан машин усіх гравців і шле кожному гостю один пакет з рештою машин (FleetMixer), а
 * події гравців (`pick`, `ready`, `chat`, `finish`, `lobby`) пересилає. Гравців і вибір заїзду знає господар: розсилає
 * `roster` і `setup`, гості їх лише показують. Номер гравця — місце на старті (0 — господар, гості — 1…7 у порядку
 * приєднання). Будова — як у games/ht2/net/session.ts (Docs/ht2/multiplayer.md §2); поля — свої (екрани creategame /
 * joingame NFS5: машина, колір, «готовий», «вилучити гравця», чат).
 */
import { BOT_ID, DEFAULT_SETUP, type CloseReason, type NetBot, type NetCar, type NetMessage, type NetPeer, type NetPlayer, type NetSetup } from './peer';
import { FleetMixer, STATE_RATE } from './state';

/** Господар і до 7 гостей: в оригіналі мережева гра — 2…8 гравців, у заїзді — до 8 машин (як решітка швидких перегонів). */
export const MAX_PLAYERS = 8;
/** Скільки гість чекає свого номера від господаря після з'єднання, мс. */
const WELCOME_TIMEOUT = 8000;
/** Без власних пакетів господаря довше за це (мс) — він не на трасі, машини гостей розсилає таймер. */
const OWN_SILENT = 200;
/** Рядків чату, що пам'ятає сесія (CHATDISPLAYBOX показує останні). */
export const CHAT_KEEP = 40;

export interface ChatLine {
  /** Номер гравця; −1 — службовий рядок (вхід, вихід, результати). */
  id: number;
  text: string;
}

export interface SessionEvents {
  /** Змінились гравці, вибір господаря чи чат. */
  onChange?: () => void;
  /** Подія гри (start, loaded, go, finish, lobby) — після обліку сесією. */
  onMessage?: (m: NetMessage) => void;
  /** Пакет стану машин (уже переслано іншим гостям). */
  onFast?: (data: ArrayBuffer) => void;
  /** Гравець відключився; у гостя id 0 — господар, сесію закрито (`eject` — його вилучили). */
  onLeave?: (id: number, reason: CloseReason | 'eject') => void;
  /** Зв'язок із гравцем id завис (true) чи відновився (false), без нових кодів. У гостя — лише з господарем (id 0). */
  onStall?: (id: number, stalled: boolean) => void;
}

export class NetSession {
  readonly players = new Map<number, NetPlayer>();
  setup: NetSetup = { ...DEFAULT_SETUP };
  events: SessionEvents = {};
  /** Гравці, що завантажили трасу поточного заїзду (лічить господар). */
  readonly loaded = new Set<number>();
  /** Чат лобі (останні CHAT_KEEP рядків). */
  readonly chat: ChatLine[] = [];
  closed = false;
  /** З'єднання: у господаря — з кожним гостем за номером, у гостя — одне, з господарем (номер 0). */
  private readonly links = new Map<number, NetPeer>();
  /** Господар: найновіші стани машин для гостей; розсилка — зі своїм пакетом чи, якщо свого немає, за таймером. */
  private readonly mixer = new FleetMixer();
  private relayTimer = 0;
  /** Коли господар востаннє слав свій пакет (він на трасі — розсилка з ним, таймер мовчить), мс. */
  private lastOwn = -Infinity;

  private constructor(
    readonly host: boolean,
    public myId: number,
    me: NetPlayer,
  ) {
    this.players.set(me.id, me);
  }

  /** Господар: сесія без гостей (гостей додає addGuest). */
  static hostFor(name: string, car: NetCar, setup: NetSetup = DEFAULT_SETUP): NetSession {
    const s = new NetSession(true, 0, { id: 0, name, car, ready: true, driving: false });
    s.setup = { ...setup };
    return s;
  }

  /** Гість: з'єднання з господарем → чекаємо свого номера й гравців. */
  static join(peer: NetPeer, name: string, car: NetCar): Promise<NetSession> {
    return new Promise((resolve, reject) => {
      const s = new NetSession(false, -1, { id: -1, name, car, ready: false, driving: false });
      const timer = window.setTimeout(() => {
        peer.close();
        reject(new Error('Господар не відповів'));
      }, WELCOME_TIMEOUT);
      s.links.set(0, peer);
      s.listen(0, peer, (m) => {
        if (m.t !== 'welcome') return false;
        clearTimeout(timer);
        s.players.delete(-1);
        s.myId = m.id;
        s.players.set(m.id, { id: m.id, name, car, ready: false, driving: false });
        peer.send({ t: 'pick', car, id: m.id });
        resolve(s);
        return true;
      });
    });
  }

  get me(): NetPlayer {
    return this.players.get(this.myId)!;
  }

  get full(): boolean {
    return this.players.size >= MAX_PLAYERS;
  }

  /** Гравці за номером (місцем на старті). */
  get list(): NetPlayer[] {
    return [...this.players.values()].sort((a, b) => a.id - b.id);
  }

  /** Господар: усі гості натиснули «готовий» (і є хоч один гість). */
  get allReady(): boolean {
    return this.players.size > 1 && this.list.every((p) => (p.ready && !p.garage) || p.id === 0);
  }

  /** Затримка до гравця id, мс (у гостя — до господаря для всіх). */
  rtt(id: number): number | null {
    return (this.links.get(this.host ? id : 0) ?? null)?.rtt ?? null;
  }

  /** Додати до свого годинника — годинник господаря (спільний час сесії), с; null — ще не виміряно. */
  get clockShift(): number | null {
    if (this.host) return 0;
    const c = this.links.get(0)?.clock ?? null;
    return c === null ? null : c / 1000;
  }

  /** З'єднання з гравцем id (перевірка обриву: `link(1).simulateOutage(9000)`). */
  link(id: number): NetPeer | null {
    return this.links.get(this.host ? id : 0) ?? null;
  }

  /** Господар: новий гість — найменший вільний номер, вітання, усім — гравці й вибір. */
  addGuest(peer: NetPeer): boolean {
    if (!this.host || this.full) return false;
    let id = 1;
    while (this.players.has(id)) id++;
    const name = peer.peerName ?? `Гравець ${id + 1}`;
    this.players.set(id, { id, name, car: null, ready: false, driving: false });
    this.links.set(id, peer);
    this.listen(id, peer);
    // Господар не на трасі (власних пакетів немає) — машини гостей однаково розсилаються.
    this.relayTimer ||= window.setInterval(() => {
      if (performance.now() - this.lastOwn > OWN_SILENT) this.relay();
    }, 1000 / STATE_RATE);
    peer.send({ t: 'welcome', id });
    this.sendSetup();
    this.sendRoster();
    for (const c of this.chat) peer.send({ t: 'chat', id: c.id, text: c.text });
    this.note(`${name} — у грі`);
    return true;
  }

  /** Господар: вилучити гостя (creategame `EJECTPLAYER`). */
  eject(id: number): void {
    const p = this.links.get(id);
    if (!this.host || !p || id === 0) return;
    p.send({ t: 'eject' });
    // Дати повідомленню дійти, потім закрити (onClose прибере гравця).
    window.setTimeout(() => p.close(), 150);
  }

  /** Подія всім (господар) чи господарю (гість). */
  send(m: NetMessage): void {
    for (const p of this.links.values()) p.send(m);
  }

  /** Удар — власнику машини m.to: гість — через господаря; боти (`BOT_ID`…) — у господаря. */
  sendHit(m: NetMessage & { t: 'hit' }): void {
    (this.host ? this.links.get(m.to) : this.links.get(0))?.send(m);
  }

  /** Свій пакет машин: гість — господарю; господар — разом з машинами гостей, кожному гостю один пакет. */
  sendFast(data: ArrayBuffer): void {
    if (!this.host) {
      for (const p of this.links.values()) p.sendFast(data);
      return;
    }
    this.lastOwn = performance.now();
    this.mixer.add(data);
    this.relay();
  }

  /** Господар: оновлені машини — гостям (кожному без його власної). */
  relay(): void {
    this.mixer.flush(this.links.keys(), (to, d) => this.links.get(to)?.sendFast(d));
  }

  /** Своя машина (екрани creategame/joingame: машина, колір, налаштування). */
  pickCar(car: NetCar): void {
    const same = JSON.stringify(this.me.car) === JSON.stringify(car);
    this.me.car = car;
    if (same) return;
    if (this.host) this.sendRoster();
    else this.send({ t: 'pick', car, id: this.myId });
    this.events.onChange?.();
  }

  /** Гість: «готовий» (joingame `READY`). */
  setReady(on: boolean): void {
    if (this.host) return;
    this.me.ready = on;
    this.send({ t: 'ready', id: this.myId, on });
    this.events.onChange?.();
  }

  /** Відкрив чи закрив гараж: гість там — «не готовий» (старт господаря недоступний), інші бачать «у гаражі». */
  setGarage(on: boolean): void {
    if (!!this.me.garage === on) return;
    this.me.garage = on;
    if (this.host) this.sendRoster();
    else {
      if (on) this.me.ready = false;
      this.send({ t: 'ready', id: this.myId, on: this.me.ready, garage: on });
    }
    this.events.onChange?.();
  }

  /** Господар: вибір заїзду. */
  setSetup(setup: NetSetup): void {
    if (JSON.stringify(setup) === JSON.stringify(this.setup)) return;
    this.setup = { ...setup };
    this.sendSetup();
    this.events.onChange?.();
  }

  /** Рядок чату від себе. */
  say(text: string): void {
    const t = text.trim().slice(0, 120);
    if (!t) return;
    this.addChat({ id: this.myId, text: t });
    this.send({ t: 'chat', id: this.myId, text: t });
  }

  /** Господар: службовий рядок чату (усім). */
  note(text: string): void {
    this.addChat({ id: -1, text });
    if (this.host) this.send({ t: 'chat', id: -1, text });
  }

  /** Службовий рядок лише у своєму чаті (результати заїзду — кожен бачить свої). */
  noteLocal(text: string): void {
    this.addChat({ id: -1, text });
  }

  /** Господар: старт заїзду — усім вибір, гравці з машинами й боти; усі вважаються на трасі. */
  start(bots: NetBot[] = []): NetMessage & { t: 'start' } {
    for (const p of this.players.values()) (p.driving = true), (p.garage = false);
    this.loaded.clear();
    this.loaded.add(0);
    const m = { t: 'start' as const, setup: { ...this.setup }, players: this.list.map((p) => ({ ...p })), bots };
    this.send(m);
    this.sendRoster();
    return m;
  }

  /** Повернувся із заїзду до лобі. Гість — знову «не готовий» (як після заїзду в оригіналі, ГІПОТЕЗА). */
  backToLobby(): void {
    this.me.driving = false;
    if (!this.host) this.me.ready = false;
    this.send({ t: 'lobby', id: this.myId });
    if (this.host) this.sendRoster();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.relayTimer);
    for (const p of this.links.values()) p.close();
    this.links.clear();
  }

  private addChat(c: ChatLine): void {
    this.chat.push(c);
    if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
    this.events.onChange?.();
  }

  private sendSetup(): void {
    if (this.host) this.send({ t: 'setup', setup: this.setup });
  }

  private sendRoster(): void {
    if (this.host) this.send({ t: 'roster', players: this.list });
  }

  /** Події з'єднання з гравцем id; first — обробник до сесійного (вітання гостя). */
  private listen(id: number, peer: NetPeer, first?: (m: NetMessage) => boolean): void {
    let ejected = false;
    peer.events = {
      onFast: (data) => {
        // Господар запам'ятовує стан машини гостя для інших гостей (relay).
        if (this.host) this.mixer.add(data);
        this.events.onFast?.(data);
      },
      onMessage: (m) => {
        if (first?.(m)) return;
        if (m.t === 'eject' && !this.host) ejected = true;
        this.receive(id, m);
      },
      onStall: (stalled) => {
        if (this.host) {
          const p = this.players.get(id);
          if (p) p.stalled = stalled;
          // Відновився — і список, і вибір ще раз (раптом щось загубилось).
          if (!stalled) this.sendSetup();
          this.sendRoster();
          this.events.onChange?.();
        } else {
          // Гість: завис зв'язок із господарем — видно в списку й у гаражі.
          const p = this.players.get(0);
          if (p) p.stalled = stalled;
          this.events.onChange?.();
        }
        this.events.onStall?.(this.host ? id : 0, stalled);
      },
      onClose: (reason) => {
        this.links.delete(id);
        if (!this.host) {
          this.closed = true;
          this.events.onLeave?.(0, ejected ? 'eject' : reason);
          return;
        }
        const p = this.players.get(id);
        this.players.delete(id);
        this.loaded.delete(id);
        this.mixer.drop(id);
        this.sendRoster();
        if (p) this.note(`${p.name} — вийшов`);
        this.events.onLeave?.(id, reason);
        this.events.onChange?.();
      },
    };
  }

  private receive(from: number, m: NetMessage): void {
    if (this.host) {
      // Від гостя: облік і пересилання іншим гостям (номер — того, від кого прийшло).
      const relay = (x: NetMessage) => {
        for (const [k, p] of this.links) if (k !== from) p.send(x);
      };
      const pl = this.players.get(from);
      if (!pl) return;
      switch (m.t) {
        case 'pick':
          pl.car = m.car;
          this.sendRoster();
          this.events.onChange?.();
          return;
        case 'ready':
          pl.ready = !!m.on;
          pl.garage = !!m.garage;
          this.sendRoster();
          this.events.onChange?.();
          return;
        case 'chat': {
          const text = String(m.text).slice(0, 120);
          this.addChat({ id: from, text });
          relay({ t: 'chat', id: from, text });
          return;
        }
        case 'loaded':
          this.loaded.add(from);
          break;
        case 'finish':
          relay({ ...m, id: from });
          break;
        case 'hit': {
          const x = { ...m, from };
          if (m.to === from) return;
          if (m.to === this.myId || m.to >= BOT_ID) this.events.onMessage?.(x);
          else this.links.get(m.to)?.send(x);
          return;
        }
        case 'lobby':
          pl.driving = false;
          pl.ready = false;
          pl.garage = false;
          relay({ ...m, id: from });
          this.sendRoster();
          this.events.onChange?.();
          break;
        default:
          return;
      }
      this.events.onMessage?.({ ...m, id: from } as NetMessage);
      return;
    }
    // Від господаря.
    switch (m.t) {
      case 'roster': {
        // Свою машину й готовність — зі свого вибору: список господаря міг розминутися з нашим pick.
        const mine = this.players.get(this.myId);
        this.players.clear();
        for (const p of m.players) this.players.set(p.id, p);
        if (mine) this.players.set(this.myId, { ...(this.players.get(this.myId) ?? mine), car: mine.car, ready: mine.ready, garage: mine.garage });
        this.events.onChange?.();
        return;
      }
      case 'setup':
        this.setup = { ...m.setup };
        this.events.onChange?.();
        return;
      case 'chat':
        this.addChat({ id: m.id, text: String(m.text) });
        return;
      case 'start':
        for (const p of this.players.values()) (p.driving = true), (p.garage = false);
        break;
      case 'lobby': {
        const p = this.players.get(m.id);
        if (p) p.driving = false;
        break;
      }
      case 'eject':
        // Закриє з'єднання господар; onClose повідомить 'eject'.
        return;
      case 'go':
      case 'finish':
      case 'hit':
        break;
      default:
        return;
    }
    this.events.onMessage?.(m);
  }
}
