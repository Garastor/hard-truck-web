/**
 * Мережевий заїзд (Docs/nfs5/multiplayer.md §3): машини інших гравців — суперники їзди (`DriveOptions.net`), позначені
 * `Racer.remote`: без водія й фізики, стан щокроку — з `SimView`: та сама фізика від останнього пакета до теперішнього часу (старий показ — `?netpredict=0`:
 * `RemoteTrack`, запізнення 0,1 с, Ерміт, slerp; без пакетів —
 * далі вздовж її дороги до 2 с, `RoadGuide`; переставлена — стрибком), стрибки згладжує `Smoother` (0,4 с, телепорт понад 18 м, без зіткнень,
 * поки похибка велика), висоту й нахил дає полотно під показаним місцем (`RoadSeat`). Перевірка поганої мережі — `?netlag=…` (`LagSim`). Своя машина — щокроку в мережу (`packFleet`). Відлік чекає, поки трасу завантажать усі (`loaded` → `go`).
 * Фініш — `finish` усім; результати — таблиця їзди, кнопка «до лобі» — назад у лобі тієї самої сесії.
 * Боти (`NetBot`) — суперники після машин гравців: у господаря їх веде водій гонки, як у швидких перегонах, і їхній
 * стан іде в його пакеті з номерами `BOT_ID + k`; у гостей вони — такі самі машини з мережі.
 */
import * as THREE from 'three';
import { STEP, type Car } from '../physics/car';
import type { Racer } from '../race/race';
import { formatTime } from '../fe/records';
import type { DriveNet, DriveNetCars } from './hooks';
import { BOT_ID, type NetBot, type NetMessage, type NetPlayer } from './peer';
import type { NetSession } from './session';
import { emptyState, fillState, FLAG_BRAKE, FLAG_REVERSE, FLAG_WHEEL, packFleet, readFleet, type CarState } from './state';
import { RemoteView } from './remoteView';
import { SimView, Trail } from './simView';
import { manualSpec } from '../physics/params';
import { LagSim } from './lagSim';
import { NetHits, type HitMessage } from './netHits';
import { Damage } from '../physics/damage';

/** Скільки господар чекає, поки всі завантажать трасу, мс (далі — старт без них). */
export const NET_READY_TIMEOUT = 30000;
/** Годинник показу чужих машин іде кроками фізики; розійшовся з настінним більше ніж на це, с — підтягнути. */
const CLOCK_SNAP = 0.25;
/** Зсув до часу сесії (різниця годинників + відставання годинника кроків від настінного) міняється з такою сталою, с. */
const SHIFT_TAU = 2;
/** Показ чужих машин фізикою до теперішнього часу (net/simView.ts); `?netpredict=0` — старий, між пакетами із запізненням. */
const predicting = () => new URLSearchParams(location.search).get('netpredict') !== '0';

const CSS = `
.nfs5-net-lobby { position: fixed; left: 50%; bottom: calc(14px + env(safe-area-inset-bottom)); transform: translateX(-50%);
  z-index: 40; font: 700 15px system-ui, sans-serif; color: #ffbb00; background: #000c; border: 1px solid #ffbb00;
  padding: 8px 22px; border-radius: 3px; letter-spacing: .04em; text-transform: lowercase; cursor: pointer; }
.nfs5-net-lobby:active { color: #fff; border-color: #fff; }
.nfs5-net-note { position: fixed; left: 50%; top: calc(8px + env(safe-area-inset-top)); transform: translateX(-50%);
  z-index: 40; font: 600 13px system-ui, sans-serif; color: #ffbb00; background: #000a; padding: 4px 12px;
  border-radius: 3px; pointer-events: none; white-space: nowrap; }
`;

interface Remote {
  id: number;
  racer: Racer;
  car: Car;
  root: THREE.Object3D;
  /** Показ фізикою (типово) чи старий — між пакетами. */
  view: SimView | RemoteView;
  gone: boolean;
  /** Зараз без зіткнень (вимкнено, корекція місця, щойно телепорт, вийшов). */
  ghost: boolean;
}

/** Пошкодження чужої машини — лише з її пакетів: місцеві удари їх не міняють. */
class RemoteDamage extends Damage {
  override hit(): number {
    return -1;
  }
}

export class NetRace implements DriveNet {
  readonly names: string[];
  /** Гравці заїзду за номером; суперник i — `others[i]`. */
  private readonly others: NetPlayer[];
  private d: DriveNetCars | null = null;
  private readonly remotes = new Map<number, Remote>();
  private go = false;
  private holdSince = performance.now();
  private finishSent = false;
  private clock = performance.now() / 1000;
  /** Додати до clock — спільний час сесії, с; null — годинник господаря ще не виміряно. */
  private shift: number | null = null;
  private readonly predict = predicting();
  /** Місця своїх машин за останню секунду — їхні удари повторює передбачення чужих. */
  private trails: { trail: Trail; car: Car }[] = [];
  /** Зіткнення увімкнено в налаштуваннях сесії. */
  private collide = true;
  /** Удари об чужі машини (net/netHits.ts). */
  readonly hitting = new NetHits((m) => this.session.sendHit(m), this.predict);
  /** Налагодження: штучні запізнення й втрати вхідних пакетів (`?netlag=`). */
  private readonly lag = LagSim.fromUrl((d) => this.receive(d));
  private readonly own: CarState = emptyState();
  private readonly ownList: { id: number; s: CarState }[] = [{ id: 0, s: this.own }];
  /** Господар: боти, яких веде він сам (стан — у пакеті, фініш — усім). */
  private readonly hostBots: { id: number; racer: Racer; car: Car; s: CarState; finishSent: boolean }[] = [];
  private readonly q = new THREE.Quaternion();
  private readonly fwd = new THREE.Vector3();
  private readonly ui: HTMLElement[] = [];
  private note: HTMLElement | null = null;
  private noteUntil = 0;
  private closed = false;
  /** Після close (лобі відновлює `nfs5.result.v1`). */
  onClose: (() => void) | null = null;

  constructor(
    private readonly session: NetSession,
    players: NetPlayer[],
    /** Кінець заїзду: «до лобі», вихід з паузи. */
    private readonly onDone: () => void,
    /** Боти — суперники після машин гравців (той самий порядок у всіх). */
    private readonly bots: NetBot[] = [],
  ) {
    this.others = players.filter((p) => p.id !== session.myId);
    // Боти — без імені тут: його дає особистість водія (race/opponentNames.ts, `NetBot.driver`), однакову в усіх.
    this.names = [...this.others.map((p) => p.name), ...bots.map(() => '')];
    this.ownList[0].id = session.myId;
  }

  attach(d: DriveNetCars): void {
    this.d = d;
    this.collide = this.session.setup.collision;
    if (this.predict && this.collide) {
      const bots = this.session.host ? this.bots.map((_, k) => ({ id: BOT_ID + k, car: d.opponents[this.others.length + k]?.car })) : [];
      for (const m of [{ id: this.session.myId, car: d.car }, ...bots]) if (m.car) this.trails.push({ trail: new Trail(m.id), car: m.car });
    }
    this.others.forEach((p, i) => {
      const racer = d.race.racers[i];
      const o = d.opponents[i];
      if (!racer || !o) return;
      racer.remote = true;
      racer.ghost = true;
      racer.name = p.name;
      this.remotes.set(p.id, this.remote(p.id, racer, o.car, o.root, true, p.car?.transmission === 1));
    });
    const ghost = !this.collide;
    this.bots.forEach((_, k) => {
      const i = this.others.length + k;
      const racer = d.race.racers[i];
      const o = d.opponents[i];
      if (!racer || !o) return;
      const id = BOT_ID + k;
      racer.ghost = ghost;
      racer.name = this.names[i] || racer.name;
      if (this.session.host) {
        const s = emptyState();
        this.hostBots.push({ id, racer, car: o.car, s, finishSent: false });
        this.ownList.push({ id, s });
      } else {
        racer.remote = true;
        racer.ghost = true;
        this.remotes.set(id, this.remote(id, racer, o.car, o.root));
      }
    });
    const me = d.race.racers.find((r) => r.player);
    if (me) me.name = this.session.me.name;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    this.ui.push(style);
    this.holdSince = performance.now();
    // Господар сам «завантажився»; гості — повідомляють.
    if (!this.session.host) this.session.send({ t: 'loaded', id: this.session.myId });
    this.checkGo();
  }

  holding(): boolean {
    if (!this.go && this.session.host && performance.now() - this.holdSince > NET_READY_TIMEOUT) this.startCountdown();
    return !this.go;
  }

  /** Пакет машин з мережі. */
  fast(data: ArrayBuffer): void {
    if (this.lag) this.lag.push(data);
    else this.receive(data);
  }

  private receive(data: ArrayBuffer): void {
    const now = performance.now() / 1000;
    readFleet(data, (id, s) => this.remotes.get(id)?.view.track.push(s, now));
  }

  /** Подія сесії під час заїзду. */
  message(m: NetMessage): void {
    if (m.t === 'loaded') this.checkGo();
    else if (m.t === 'go') this.go = true;
    else if (m.t === 'finish') {
      const r = this.remotes.get(m.id);
      if (r && Number.isFinite(m.time)) r.racer.finish = m.time;
      if (r && m.id < BOT_ID) this.say(`${r.racer.name}: фініш`);
    } else if (m.t === 'hit') {
      // Погана мережа для перевірки — і для ударів (канал з повторами: лише запізнення).
      if (this.lag) setTimeout(() => this.hit(m), this.lag.p.delay);
      else this.hit(m);
    } else if (m.t === 'lobby') {
      const r = this.remotes.get(m.id);
      if (r && r.racer.finish === null) this.drop(m.id, 'зійшов');
    }
  }

  /** Гравець вийшов із сесії. */
  left(id: number): void {
    this.drop(id, 'вийшов');
    if (this.session.host) this.checkGo();
  }

  /** Зв'язок завис / відновився. */
  stall(id: number, stalled: boolean): void {
    const name = id === 0 && !this.session.host ? 'господар' : (this.session.players.get(id)?.name ?? `гравець ${id + 1}`);
    this.say(stalled ? `${name}: зв'язок перервано, чекаємо…` : `${name}: зв'язок відновлено`);
  }

  step(): void {
    const d = this.d;
    if (!d || this.closed) return;
    const wall = performance.now() / 1000;
    this.clock += STEP;
    if (Math.abs(this.clock - wall) > CLOCK_SNAP) {
      this.clock = wall;
      this.shift = null;
    }
    const master = this.session.clockShift;
    if (master !== null) {
      const to = master + wall - this.clock;
      this.shift = this.shift === null ? to : this.shift + ((to - this.shift) * STEP) / SHIFT_TAU;
    }
    for (const r of this.remotes.values()) if (!r.gone) this.apply(r);
    // Час у пакеті — годинник кроків (рівно STEP між пакетами), не настінний: кроки йдуть пачками по кадрах, і два
    // кроки одного кадру мали б майже один час при різних місцях — інтерполяція в інших смикалася б.
    for (const b of this.hostBots) {
      this.fill(b.s, b.car, b.racer);
      if (b.racer.finish !== null && !b.finishSent) {
        b.finishSent = true;
        this.session.send({ t: 'finish', time: b.racer.finish, id: b.id });
      }
    }
    const me = d.race.racers.find((x) => x.player);
    this.send(d.car, me);
    if (me && me.finish !== null && !this.finishSent) {
      this.finishSent = true;
      this.session.send({ t: 'finish', time: me.finish, id: this.session.myId });
      this.showLobbyButton();
    }
    if (this.note && performance.now() > this.noteUntil) this.note.hidden = true;
  }

  /** Після кроку гонки: удари своїх машин (у господаря — і ботів) об машини з мережі. */
  hits(): void {
    if (!this.d || this.closed || !this.collide) return;
    for (const t of this.trails) t.trail.push(this.clock + STEP, t.car);
    this.hitting.step(this.clock, this.mine(), this.remotes.values());
  }

  /** Свої машини: гравця й (у господаря) ботів. */
  private mine(): { id: number; car: Car }[] {
    return (this.mineList ??= [{ id: this.session.myId, car: this.d!.car }, ...this.hostBots.map((b) => ({ id: b.id, car: b.car }))]);
  }
  private mineList: { id: number; car: Car }[] | null = null;

  private hit(m: HitMessage): void {
    if (!this.d || this.closed || !this.collide || !this.remotes.has(m.from)) return;
    const c = this.mine().find((x) => x.id === m.to);
    if (c) this.hitting.receive(this.clock, m, c.car);
  }

  /** Заїзд закінчено (вихід їзди): прибрати своє, звільнити сцену. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const el of this.ui) el.remove();
    const scene = this.d?.scene;
    if (scene) disposeScene(scene);
    this.d = null;
    this.onClose?.();
  }

  /** Підсумок для чату лобі: «1. Ім'я 3:12.45», хто не доїхав — «—»; ніхто не доїхав — порожньо. */
  results(): string[] {
    const race = this.d?.race;
    // Ніхто не доїхав (вийшли із заїзду) — без рядка в чаті.
    if (!race || race.racers.every((r) => r.finish === null)) return [];
    return race.standings().map((r, i) => `${i + 1}. ${r.name} ${r.finish !== null ? formatTime(r.finish) : '—'}`);
  }

  /** Вийти із заїзду (кнопка «до лобі»; новий старт господаря). */
  exit(): void {
    if (this.d) this.d.exit();
    else this.onDone();
  }

  private checkGo(): void {
    if (!this.session.host || this.go || !this.d) return;
    const all = [...this.session.players.keys()].every((id) => this.session.loaded.has(id) || !this.remotes.has(id) || this.remotes.get(id)!.gone);
    if (all) this.startCountdown();
  }

  private startCountdown(): void {
    if (this.go) return;
    this.go = true;
    this.session.send({ t: 'go' });
  }

  private remote(id: number, racer: Racer, car: Car, root: THREE.Object3D, human = false, manual = false): Remote {
    const layout = car.damage?.layout;
    if (car.damage) car.damage = new RemoteDamage(layout);
    const { ground, walls, roads } = this.d!;
    const net = roads?.net;
    const view = this.predict
      ? new SimView(manual ? manualSpec(car.p) : car.p, car.damage && new RemoteDamage(layout), { ground, walls, net, trails: this.trails.map((t) => t.trail) }, human)
      : new RemoteView(net, ground, car.p.geo);
    return { id, racer, car, root, view, gone: false, ghost: true };
  }

  private apply(r: Remote): void {
    // Стрибки стану — плавно; поки похибка велика чи щойно телепорт — без зіткнень.
    const v = r.view, sim = v instanceof SimView ? v : null;
    if (sim) sim.wet = r.car.wet;
    const s = v instanceof SimView ? v.step(this.clock, STEP, this.shift) : v.step(this.clock, STEP);
    if (!s) return;
    r.ghost = !this.collide || v.ghost;
    const c = r.car;
    c.prevPos[0] = c.pos[0];
    c.prevPos[1] = c.pos[1];
    c.prevPos[2] = c.pos[2];
    c.prevQ = c.q;
    c.pos[0] = s.pos.x;
    c.pos[1] = s.pos.y;
    c.pos[2] = s.pos.z;
    c.q = [s.quat.x, s.quat.y, s.quat.z, s.quat.w];
    if (r.view.snapped) {
      // Телепорт — без проміжних кадрів між старим і новим місцем.
      c.prevPos[0] = c.pos[0];
      c.prevPos[1] = c.pos[1];
      c.prevPos[2] = c.pos[2];
      c.prevQ = c.q;
    }
    c.vel[0] = s.vel.x;
    c.vel[1] = s.vel.y;
    c.vel[2] = s.vel.z;
    this.fwd.set(0, 0, 1).applyQuaternion(this.q.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w));
    c.yaw = Math.atan2(this.fwd.x, this.fwd.z);
    c.yawRate = s.yawRate;
    c.steerAngle = s.steer;
    c.rpm = s.rpm;
    c.gear = s.flags & FLAG_REVERSE ? -1 : 1;
    c.controls.brake = s.flags & FLAG_BRAKE ? 1 : 0;
    c.controls.throttle = s.throttle;
    // Колеса — як у власника: хід підвіски, оберти (юз, буксування), ковзання, дотик; покриття — з полотна під ними.
    const seat = v instanceof SimView ? null : v.seat;
    const air = !(v instanceof SimView) && v.air;
    c.wheels.forEach((w, i) => {
      w.compression = s.comp[i];
      w.omega = s.omega[i];
      w.spin += s.omega[i] * STEP;
      w.slip = s.slip[i];
      w.contact = (s.flags & (FLAG_WHEEL << i)) !== 0 && !air;
      if (sim) {
        w.material = sim.sim.wheels[i].material;
        w.surface = sim.sim.wheels[i].surface;
      }
      if (!seat) return;
      w.material = seat.material[i];
      w.surface = seat.surface[i];
    });
    if (c.damage) c.damage.zones.set(s.damage);
    // Місце на маршруті й коло — за дорогою й колом власника: однакові в усіх, і після розриву теж.
    const net = this.d?.roads?.net;
    const road = net && s.road >= 0 && s.road < net.n ? net.along(s.road, s.pos.x, s.pos.z) : null;
    r.racer.place = road ? { ...road, lap: s.lap } : null;
  }

  /** Свій стан (у господаря — разом з ботами) — у мережу. */
  private send(c: Car, me: Racer | undefined): void {
    this.fill(this.own, c, me);
    this.session.sendFast(packFleet(this.ownList));
  }

  /** Стан своєї машини для пакета: рух, дорога під нею, коло. */
  private fill(s: CarState, c: Car, r: Racer | undefined): void {
    fillState(s, c, this.clock);
    s.road = this.d?.roads?.of(c).at ?? -1;
    s.lap = r?.lap ?? 0;
    s.shift = this.shift;
  }

  /** Машина гравця, що вийшов чи зійшов: схована, без зіткнень, на місці. */
  private drop(id: number, why: string): void {
    const r = this.remotes.get(id);
    if (!r || r.gone) return;
    r.gone = true;
    r.root.visible = false;
    r.ghost = true;
    this.say(`${r.racer.name}: ${why}`);
  }

  private say(text: string): void {
    if (!this.note) {
      this.note = document.createElement('div');
      this.note.className = 'nfs5-net-note';
      document.body.append(this.note);
      this.ui.push(this.note);
    }
    this.note.textContent = text;
    this.note.hidden = false;
    this.noteUntil = performance.now() + 3000;
  }

  private showLobbyButton(): void {
    const b = document.createElement('button');
    b.className = 'nfs5-net-lobby';
    b.textContent = 'до лобі';
    b.addEventListener('click', () => this.exit());
    document.body.append(b);
    this.ui.push(b);
  }
}

/** Звільнити геометрію, матеріали й текстури сцени заїзду (рендерер спільний для меню й заїздів). */
function disposeScene(scene: THREE.Scene): void {
  const textures = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) textures.add(v);
      mat.dispose();
    }
  });
  for (const t of textures) t.dispose();
  scene.clear();
}
