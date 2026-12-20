import { describe, expect, it, vi } from 'vitest';
import type { CloseReason, NetMessage, NetPeer, NetPeerEvents } from '../../../src/games/nfs5/net/peer';
import { MAX_PLAYERS, NetSession } from '../../../src/games/nfs5/net/session';
import { emptyState, packFleet, unpackFleet } from '../../../src/games/nfs5/net/state';

/** Підставне з'єднання в пам'яті: два кінці, повідомлення — одразу іншому кінцю (як канали WebRTC, по порядку). */
class FakePeer {
  other!: FakePeer;
  peerName: string | null;
  rtt = 5;
  open = true;
  private ev: NetPeerEvents = {};
  private readonly pending: NetMessage[] = [];
  constructor(name: string) {
    this.peerName = name;
  }
  get events(): NetPeerEvents {
    return this.ev;
  }
  set events(e: NetPeerEvents) {
    this.ev = e;
    if (e.onMessage) for (const m of this.pending.splice(0)) e.onMessage(m);
  }
  send(m: NetMessage): void {
    const o = this.other;
    const copy = JSON.parse(JSON.stringify(m)) as NetMessage;
    if (o.ev.onMessage) o.ev.onMessage(copy);
    else o.pending.push(copy);
  }
  sendFast(d: ArrayBuffer): void {
    this.other.ev.onFast?.(d);
  }
  close(reason: CloseReason = 'bye'): void {
    if (!this.open) return;
    this.open = false;
    this.other.open = false;
    this.other.ev.onClose?.(reason);
    this.ev.onClose?.('local');
  }
}

/** Пара: кінець господаря (ім'я — гостя) і кінець гостя (ім'я — господаря). */
function pair(hostName: string, guestName: string): [NetPeer, NetPeer] {
  const h = new FakePeer(guestName);
  const g = new FakePeer(hostName);
  h.other = g;
  g.other = h;
  return [h as unknown as NetPeer, g as unknown as NetPeer];
}

const car = (carId: number, color = 0) => ({ carId, crp: `car${carId}`, style: 0, color, label: `машина ${carId}`, transmission: 0, abs: 1, traction: 1 });
const P911 = car(10, 1);
const P356 = car(2, 3);
const P959 = car(30, 0);

async function threeWay() {
  vi.stubGlobal('window', globalThis);
  const host = NetSession.hostFor('Олег', P911);
  const [h1, g1] = pair('Олег', 'Іра');
  host.addGuest(h1);
  const ira = await NetSession.join(g1, 'Іра', P356);
  const [h2, g2] = pair('Олег', 'Тарас');
  host.addGuest(h2);
  const taras = await NetSession.join(g2, 'Тарас', P959);
  return { host, ira, taras, h1, g1, h2, g2 };
}

describe('сесія мережевої гри NFS5', () => {
  it('гостям — номери за порядком; гравці з машинами в усіх однакові', async () => {
    const { host, ira, taras } = await threeWay();
    expect(ira.myId).toBe(1);
    expect(taras.myId).toBe(2);
    const view = (s: NetSession) => s.list.map((p) => `${p.id}:${p.name}:${p.car?.carId}`);
    expect(view(host)).toEqual(['0:Олег:10', '1:Іра:2', '2:Тарас:30']);
    expect(view(ira)).toEqual(view(host));
    expect(view(taras)).toEqual(view(host));
    ira.pickCar(car(44, 2));
    expect(taras.players.get(1)?.car).toMatchObject({ carId: 44, color: 2 });
    host.close();
  });

  it('готовність гостей, вибір заїзду й старт — від господаря всім', async () => {
    const { host, ira, taras } = await threeWay();
    expect(host.allReady).toBe(false);
    ira.setReady(true);
    taras.setReady(true);
    expect(host.allReady).toBe(true);
    expect(taras.players.get(1)?.ready).toBe(true);
    const setup = { track: 'monaco', reverse: true, laps: 3, damage: 2, collision: false, bots: 3, botCar: 44, difficulty: 2 };
    host.setSetup(setup);
    expect(ira.setup).toEqual(setup);
    const got: NetMessage[] = [];
    taras.events = { onMessage: (m) => got.push(m) };
    host.start([{ carId: 44, color: 0 }, { carId: 44, color: 1 }]);
    // Боти — у повідомленні старту (кожен будує їх тими самими суперниками після машин гравців).
    expect(got[0]).toMatchObject({ t: 'start', setup: { track: 'monaco', laps: 3, bots: 3 }, bots: [{ carId: 44, color: 0 }, { carId: 44, color: 1 }] });
    expect((got[0] as { players: { id: number }[] }).players.map((p) => p.id)).toEqual([0, 1, 2]);
    expect(taras.players.get(0)?.driving).toBe(true);
    // Завантаження трас лічить господар.
    ira.send({ t: 'loaded', id: ira.myId });
    expect([...host.loaded].sort()).toEqual([0, 1]);
    // Після заїзду гість знову «не готовий».
    ira.backToLobby();
    expect(host.players.get(1)).toMatchObject({ driving: false, ready: false });
    host.close();
  });

  it('гараж: гість там «не готовий», старт недоступний; інші бачать стан; фарба, смуги й номер доходять усім', async () => {
    const { host, ira: a, taras: b } = await threeWay();
    a.setReady(true);
    b.setReady(true);
    expect(host.allReady).toBe(true);
    a.setGarage(true);
    expect(host.allReady).toBe(false);
    expect(a.me.ready).toBe(false);
    for (const s of [host, a, b]) expect(s.players.get(a.myId)).toMatchObject({ garage: true, ready: false });
    const paint = { colors: [1, 2, 3, 4].map((r) => ({ r, g: 20, b: 30 })), package: 3, raceNumber: 77 };
    a.pickCar({ ...P959, paint, parts: [5, 9] });
    for (const s of [host, b]) expect(s.players.get(a.myId)!.car).toMatchObject({ carId: 30, paint, parts: [5, 9] });
    // Повернувся в лобі — готовність тисне сам.
    a.setGarage(false);
    expect(host.players.get(a.myId)).toMatchObject({ garage: false, ready: false });
    a.setReady(true);
    expect(host.allReady).toBe(true);
    // Господар у гаражі — видно гостям; старт прибирає стан у всіх.
    host.setGarage(true);
    expect(b.players.get(0)!.garage).toBe(true);
    host.setGarage(false);
    const m = host.start();
    expect(m.players.find((p) => p.id === a.myId)!.car!.paint).toEqual(paint);
    for (const s of [host, a, b]) expect(s.list.every((p) => p.driving && !p.garage)).toBe(true);
  });

  it('старт, що розминувся з входом гостя в гараж, однаково забирає його в заїзд', async () => {
    const { host, ira: a } = await threeWay();
    const got: string[] = [];
    a.events.onMessage = (m) => got.push(m.t);
    a.setGarage(true);
    host.start();
    expect(got).toContain('start');
    expect(a.me).toMatchObject({ driving: true, garage: false });
  });

  it('чат: рядки всім, новий гість отримує історію; службові — від господаря', async () => {
    const { host, ira, taras } = await threeWay();
    ira.say('  привіт  ');
    expect(taras.chat.at(-1)).toEqual({ id: 1, text: 'привіт' });
    expect(host.chat.some((c) => c.id === -1 && c.text.includes('Тарас'))).toBe(true);
    taras.noteLocal('1. Тарас 1:02.00');
    expect(ira.chat.some((c) => c.text.startsWith('1. Тарас'))).toBe(false);
    const [h3, g3] = pair('Олег', 'Ліна');
    host.addGuest(h3);
    const lina = await NetSession.join(g3, 'Ліна', P911);
    expect(lina.chat.some((c) => c.text === 'привіт')).toBe(true);
    host.close();
  });

  it('стан машин господар збирає й шле кожному гостю одним пакетом; фініш — пересилає, з номером', async () => {
    const { host, ira, taras } = await threeWay();
    const fast: number[][] = [];
    const msgs: NetMessage[] = [];
    taras.events = { onFast: (d) => fast.push(unpackFleet(d)!.map((c) => c.id)), onMessage: (m) => msgs.push(m) };
    const st = (time: number) => Object.assign(emptyState(), { time });
    ira.sendFast(packFleet([{ id: 1, s: st(1) }]));
    host.sendFast(packFleet([{ id: 0, s: st(5) }]));
    expect(fast).toEqual([[1, 0]]);
    ira.send({ t: 'finish', time: 90, id: 99 });
    expect(msgs[0]).toMatchObject({ t: 'finish', time: 90, id: 1 });
    host.close();
  });

  it('удар отримує лише власник машини: гість — через господаря, з номером від господаря; боти — в господаря', async () => {
    const { host, ira, taras } = await threeWay();
    const got: Record<string, NetMessage[]> = { host: [], ira: [], taras: [] };
    for (const [k, s] of Object.entries({ host, ira, taras })) s.events = { onMessage: (m) => got[k].push(m) };
    const hit = (from: number, to: number) => ({ t: 'hit' as const, from, to, dv: [1, 2] as [number, number], dw: 0.1, n: [0, 1] as [number, number], force: 9 });
    ira.sendHit(hit(7, 2));
    expect(got).toEqual({ host: [], ira: [], taras: [hit(1, 2)] });
    ira.sendHit(hit(1, 0));
    ira.sendHit(hit(1, 16));
    expect(got.host).toEqual([hit(1, 0), hit(1, 16)]);
    // Бот господаря вдарив гостя.
    host.sendHit(hit(17, 1));
    expect(got.ira).toEqual([hit(17, 1)]);
    expect(got.taras).toHaveLength(1);
    host.close();
  });

  it('вилучений гість дізнається, що його вилучили; господар вийшов — сесію закрито', async () => {
    vi.useFakeTimers();
    const { host, ira, taras, h2 } = await threeWay();
    let why = '';
    ira.events = { onLeave: (_id, r) => (why = r) };
    host.eject(1);
    vi.advanceTimersByTime(200);
    expect(why).toBe('eject');
    expect([...taras.players.keys()].sort()).toEqual([0, 2]);
    let closed = -1;
    taras.events = { onLeave: (id) => (closed = id) };
    (h2 as unknown as FakePeer).close('bye');
    expect(closed).toBe(0);
    expect(taras.closed).toBe(true);
    vi.useRealTimers();
  });

  it('господар і не більше 7 гостей', async () => {
    const { host } = await threeWay();
    expect(MAX_PLAYERS).toBe(8);
    for (let i = 3; i < MAX_PLAYERS; i++) {
      const [h, g] = pair('Олег', `Гість ${i}`);
      expect(host.addGuest(h)).toBe(true);
      expect((await NetSession.join(g, `Гість ${i}`, P911)).myId).toBe(i);
    }
    expect(host.full).toBe(true);
    const [hx] = pair('Олег', 'Зайвий');
    expect(host.addGuest(hx)).toBe(false);
    host.close();
  });
});
