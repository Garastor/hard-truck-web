/**
 * З'єднання двох гравців напряму (WebRTC, канали даних): господар створює запрошення, гість відповідає, обмін
 * кодами — QR чи текстом (signal.ts), без сервера. Лише локальна мережа: без STUN — адреси в мережі (на iPhone —
 * імена *.local). Два канали, домовлені наперед (negotiated, без зайвого обміну): `ctrl` — надійний і впорядкований
 * (привітання, події гри), `fast` — без повторів і порядку (стан машин 32 рази на секунду — запізнілий не потрібен).
 * Будова — копія games/ht2/net/peer.ts (Docs/ht2/multiplayer.md §2: зависання й обрив); повідомлення — свої
 * (екрани мережевої гри NFS5: creategame/joingame, Docs/nfs5/multiplayer.md).
 */
import { decodeSignal, encodeSignal, sdpFromSignal, sdpMid, signalFromSdp, SignalError } from './signal';
import type { DrivePaint } from '../driveUrl';

/** Версія протоколу: різні версії порту не з'єднуються (повідомлення гравцям). Коди `NFS5:` іншим іграм не підходять. */
export const NET_VERSION = 4;
/** Скільки чекати збору адрес (у локальній мережі — частки секунди), мс. */
const GATHER_TIMEOUT = 4000;
/**
 * Пінг і обрив (як HT2, М5): без жодного повідомлення довше за STALL_AFTER — зв'язок «завис» (onStall: гравцям
 * показують «чекаємо», нічого не закривається), довше за LOST_AFTER — втрачено. WebRTC сам відновлює зв'язок після
 * короткого провалу Wi-Fi, якщо з'єднання не закрити; після ICE `failed` — лише нові коди.
 */
const PING_EVERY = 1000;
/** Стільки останніх пінгів для різниці годинників. */
const CLOCK_PINGS = 20;
export const STALL_AFTER = 3000;
export const LOST_AFTER = 40000;

export type NetMessage =
  | { t: 'hello'; v: number; name: string }
  | { t: 'ping'; at: number }
  /** Відповідь: той самий at і свій годинник now, мс, — різниця годинників (`NetPeer.clock`). */
  | { t: 'pong'; at: number; now: number }
  | { t: 'bye' }
  /** Господар — усім: вибір заїзду (екрани creategame, locationMP, settingsMP). */
  | { t: 'setup'; setup: NetSetup }
  /** Господар — новому гостю: його номер у сесії (місце на старті). */
  | { t: 'welcome'; id: number }
  /** Господар — усім: гравці сесії. */
  | { t: 'roster'; players: NetPlayer[] }
  /** Машина гравця id (екран joingame/creategame: «машина», «колір», налаштування). */
  | { t: 'pick'; car: NetCar; id: number }
  /** Кнопка «готовий» гостя (joingame `READY`); `garage` — він у гаражі (тоді й «не готовий»). */
  | { t: 'ready'; id: number; on: boolean; garage?: boolean }
  /** Господар вилучив гостя (creategame `EJECTPLAYER`) — гість закриває з'єднання. */
  | { t: 'eject' }
  /** Чат лобі (CHATINPUTBOX → CHATDISPLAYBOX): гравець id написав text; від господаря без id — службовий рядок. */
  | { t: 'chat'; id: number; text: string }
  /** Господар почав заїзд: вибір і гравці з машинами в порядку решітки (усі вантажать трасу). */
  | { t: 'start'; setup: NetSetup; players: NetPlayer[]; bots?: NetBot[] }
  /** Гравець id завантажив трасу — готовий до відліку. */
  | { t: 'loaded'; id: number }
  /** Господар: усі завантажились — відлік почався. */
  | { t: 'go' }
  /** Гравець id фінішував: час від старту, с (як `Racer.finish`). */
  | { t: 'finish'; time: number; id: number }
  /**
   * Удар машини from об машину to, порахований на телефоні from (net/netHits.ts): зміна швидкості to (x, z, м/с) і
   * рискання, нормаль (від перешкоди до to) і сила для пошкоджень.
   */
  | { t: 'hit'; from: number; to: number; dv: [number, number]; dw: number; n: [number, number]; force: number }
  /** Гравець id повернувся із заїзду до лобі. */
  | { t: 'lobby'; id: number };

/**
 * Вибір господаря — поля екранів creategame/locationMP/settingsMP: траса, напрямок, кола, пошкодження, зіткнення
 * машин гравців. Машина, фарба й допомога водію (коробка, ABS, антибукс, дах) — у кожного свої (NetCar).
 */
export interface NetSetup {
  track: string;
  reverse: boolean;
  laps: number;
  /** 0 — вимк., 1 — вигляд, 2 — повні (`Game.Damage`). */
  damage: number;
  /** `Comms.Collision`: машини гравців зіштовхуються (true) чи проходять одна крізь одну. */
  collision: boolean;
  /** Суперники-боти (`Game.NumOpponents` на locationMP): скільки господар хоче; у заїзді — не більше вільних місць. */
  bots: number;
  /** Машина ботів — запис `nfs5.car` (`OpponentCar.Car`), null — як у господаря. */
  botCar: number | null;
  /** Машини ботів за правилом «авто суперників» (ера/клас; race/opponentPick.ts) — замість `botCar`. */
  botCars?: number[];
  /** Складність ботів — вибір господаря для швидких перегонів (0…2). */
  difficulty: number;
}

export const DEFAULT_SETUP: NetSetup = { track: 'alps', reverse: false, laps: 2, damage: 0, collision: true, bots: 0, botCar: null, difficulty: 1 };

/** Бот мережевого заїзду: їде автопілотом у господаря, гостям — стан у пакеті машин з номером `BOT_ID + k`. */
export interface NetBot {
  carId: number;
  /** Номер кольору (`opponentColors`): з ним фарба суперника однакова в усіх (зерно — номер і місце). */
  color: number;
  /** Водій — `id` запису `nfs5.per` (особистість і ім'я, race/opponentNames.ts); роздає господар. */
  driver?: number;
}

/** Номер першого бота в пакетах машин (гравці — 0…7). */
export const BOT_ID = 16;
/** Машин у заїзді найбільше: гравець + 7 суперників (`drive.ts`, `oppCount`). */
export const MAX_CARS = 8;

/** Машина гравця: запис `nfs5.car`, модель і стиль (для DriveOptions), фарба, допомога водію. */
export interface NetCar {
  carId: number;
  crp: string;
  style: number;
  /** Секція `.clr` (без paint). */
  color: number;
  paint?: DrivePaint;
  /** Назва машини для списку лобі. */
  label: string;
  transmission: number;
  abs: number;
  traction: number;
  /** Деталі тюнінгу машини з гаража (номери `nfs5.prt`): інші бачать її бампери, спойлери й диски (render/carParts.ts). */
  parts?: number[];
}

/** Гравець сесії: номер (0 — господар; місце на старті), ім'я, машина, готовність, чи зараз на трасі. */
export interface NetPlayer {
  id: number;
  name: string;
  car: NetCar | null;
  /** Гість натиснув «готовий» (господар — завжди). */
  ready: boolean;
  driving: boolean;
  /** Вибирає машину в гаражі (лише показ у списку; поле необов'язкове — версії протоколу не змінює). */
  garage?: boolean;
  /** Зв'язок сервера з цим гравцем завис (чекаємо відновлення, STALL_AFTER…LOST_AFTER). */
  stalled?: boolean;
}

export type CloseReason = 'bye' | 'lost' | 'failed' | 'version' | 'local';

export interface NetPeerEvents {
  /** Канал відкрито й друг привітався (його ім'я). */
  onReady?: (name: string) => void;
  onMessage?: (m: NetMessage) => void;
  /** Пакет каналу `fast` (стан машин). */
  onFast?: (data: ArrayBuffer) => void;
  onClose?: (reason: CloseReason) => void;
  /** Зв'язок завис (true: друг мовчить понад STALL_AFTER) чи відновився (false). */
  onStall?: (stalled: boolean) => void;
}

export class NetPeer {
  readonly pc = new RTCPeerConnection({ iceServers: [] });
  readonly ctrl = this.pc.createDataChannel('ctrl', { negotiated: true, id: 0, ordered: true });
  readonly fast = this.pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
  /** Ім'я друга (після привітання). */
  peerName: string | null = null;
  /** Час туди й назад, мс (згладжений). */
  rtt: number | null = null;
  /**
   * Годинник друга мінус свій, мс: за пінгом з найменшим часом туди й назад серед останніх CLOCK_PINGS (відповідь — на
   * середині шляху; довгий шлях — черга в один бік, він бреше). null — ще не виміряно.
   */
  clock: number | null = null;
  private readonly pings: { rtt: number; clock: number }[] = [];
  private ev: NetPeerEvents = {};
  /** Повідомлення, що прийшли, поки ніхто не слухав (екран з'єднання вже закрито, сесія ще не підписалась). */
  private readonly pending: NetMessage[] = [];
  get events(): NetPeerEvents {
    return this.ev;
  }
  set events(e: NetPeerEvents) {
    this.ev = e;
    if (e.onMessage) for (const m of this.pending.splice(0)) e.onMessage(m);
  }
  private closed = false;
  /** З'єднання ще живе. */
  get open(): boolean {
    return !this.closed;
  }
  private lastHeard = performance.now();
  private timer = 0;
  /** Друг мовчить понад STALL_AFTER (зв'язок завис, але ще не втрачений). */
  stalled = false;
  /** Перевірка: до цього часу (performance.now) нічого не надсилати й не приймати — імітація обриву. */
  private muteUntil = 0;
  /**
   * Свій застосунок повертається з фону (iPhone призупиняє сторінку): тиша — через нас, а не друга; годинник тиші — з
   * нуля, щоб не закрити живе з'єднання першим же пінгом.
   */
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible') this.lastHeard = performance.now();
  };

  private constructor(
    readonly host: boolean,
    private readonly name: string,
  ) {
    this.ctrl.onopen = () => {
      this.send({ t: 'hello', v: NET_VERSION, name: this.name });
      this.lastHeard = performance.now();
      this.timer = window.setInterval(() => this.tick(), PING_EVERY);
    };
    this.ctrl.onmessage = (e) => this.receive(e.data);
    this.fast.binaryType = 'arraybuffer';
    this.fast.onmessage = (e) => {
      if (!(e.data instanceof ArrayBuffer) || this.muted) return;
      this.heard();
      this.ev.onFast?.(e.data);
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisible);
    this.ctrl.onclose = () => this.finish('lost');
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === 'failed') this.finish('failed');
    };
  }

  /** Господар: запрошення для друга. */
  static async host(name: string): Promise<{ peer: NetPeer; code: string }> {
    const peer = new NetPeer(true, name);
    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    await peer.gathered();
    return { peer, code: encodeSignal(signalFromSdp('offer', peer.pc.localDescription!.sdp)) };
  }

  /** Гість: відповідь на запрошення господаря. */
  static async join(name: string, offerCode: string): Promise<{ peer: NetPeer; code: string }> {
    const offer = decodeSignal(offerCode);
    if (offer.kind !== 'offer') throw new SignalError('Відскануйте код того, хто створив гру');
    const peer = new NetPeer(false, name);
    try {
      await peer.pc.setRemoteDescription({ type: 'offer', sdp: sdpFromSignal(offer) });
      await peer.pc.setLocalDescription(await peer.pc.createAnswer());
      await peer.gathered();
      return { peer, code: encodeSignal(signalFromSdp('answer', peer.pc.localDescription!.sdp)) };
    } catch (e) {
      peer.close();
      throw e;
    }
  }

  /** Господар: відповідь друга — далі з'єднання встановлюється саме. */
  async accept(answerCode: string): Promise<void> {
    const answer = decodeSignal(answerCode);
    if (answer.kind !== 'answer') throw new SignalError('Відскануйте код друга, що приєднується');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: sdpFromSignal(answer, sdpMid(this.pc.localDescription!.sdp)) });
  }

  send(m: NetMessage): void {
    if (this.ctrl.readyState === 'open' && !this.muted) this.ctrl.send(JSON.stringify(m));
  }

  /** Перевірка повторного зʼєднання: ms мілісекунд тиші в обидва боки (як провал Wi-Fi). */
  simulateOutage(ms: number): void {
    this.muteUntil = performance.now() + ms;
  }

  private get muted(): boolean {
    return performance.now() < this.muteUntil;
  }

  /** Від друга щось прийшло: годинник тиші — з нуля, зависання минуло. */
  private heard(): void {
    this.lastHeard = performance.now();
    if (!this.stalled) return;
    this.stalled = false;
    this.ev.onStall?.(false);
  }

  /** Стан машини (канал без повторів); якщо канал ще не відкрито чи переповнений — пакет пропускаємо. */
  sendFast(data: ArrayBuffer): void {
    if (this.fast.readyState === 'open' && this.fast.bufferedAmount < 16384 && !this.muted) this.fast.send(data);
  }

  /** Тип з'єднання: адреса в мережі (host) чи через зовнішню адресу (srflx). */
  async route(): Promise<string | null> {
    const stats = await this.pc.getStats();
    let pairId: string | undefined;
    stats.forEach((r) => {
      if (r.type === 'transport' && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId;
    });
    let local: string | null = null;
    stats.forEach((r) => {
      if (r.type === 'candidate-pair' && (pairId ? r.id === pairId : r.state === 'succeeded' && r.nominated)) {
        local = stats.get(r.localCandidateId)?.candidateType ?? null;
      }
    });
    return local;
  }

  /** Закрити з'єднання (друг отримає «bye»). */
  close(): void {
    if (this.closed) return;
    this.send({ t: 'bye' });
    this.finish('local');
  }

  private gathered(): Promise<void> {
    if (this.pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.pc.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = () => this.pc.iceGatheringState === 'complete' && done();
      const t = setTimeout(done, GATHER_TIMEOUT);
      this.pc.addEventListener('icegatheringstatechange', check);
    });
  }

  private receive(data: unknown): void {
    if (typeof data !== 'string' || this.muted) return;
    let m: NetMessage;
    try {
      m = JSON.parse(data) as NetMessage;
    } catch {
      return;
    }
    this.heard();
    switch (m.t) {
      case 'hello':
        if (m.v !== NET_VERSION) {
          this.finish('version');
          return;
        }
        this.peerName = String(m.name).slice(0, 24) || 'Гравець';
        this.ev.onReady?.(this.peerName);
        return;
      case 'ping':
        this.send({ t: 'pong', at: m.at, now: performance.now() });
        return;
      case 'pong': {
        const rtt = performance.now() - m.at;
        this.rtt = this.rtt === null ? rtt : this.rtt * 0.7 + rtt * 0.3;
        if (Number.isFinite(m.now)) {
          this.pings.push({ rtt, clock: m.now - (m.at + rtt / 2) });
          if (this.pings.length > CLOCK_PINGS) this.pings.shift();
          this.clock = this.pings.reduce((a, b) => (b.rtt < a.rtt ? b : a)).clock;
        }
        break;
      }
      case 'bye':
        this.finish('bye');
        return;
    }
    if (this.ev.onMessage) this.ev.onMessage(m);
    else if (this.pending.length < 64) this.pending.push(m);
  }

  private tick(): void {
    const silent = performance.now() - this.lastHeard;
    if (silent > LOST_AFTER) {
      this.finish('lost');
      return;
    }
    if (silent > STALL_AFTER && !this.stalled) {
      this.stalled = true;
      this.ev.onStall?.(true);
    }
    this.send({ t: 'ping', at: performance.now() });
  }

  private finish(reason: CloseReason): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisible);
    // Дати «bye» піти перед закриттям каналу.
    setTimeout(() => this.pc.close(), reason === 'local' ? 200 : 0);
    this.ev.onClose?.(reason);
  }
}
