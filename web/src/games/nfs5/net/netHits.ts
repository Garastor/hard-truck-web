/**
 * Удари між машинами різних телефонів (Docs/nfs5/multiplayer.md §3 «Зіткнення»). Кожен телефон рахує фізику лише своїх
 * машин, а чужу бачить із запізненням — тож на двох екранах удар різний, а часто є лише на одному (хто наздоганяє,
 * вдаряє; в того, кого вдарили, чужа машина ще позаду). Тому:
 * - хто побачив удар своєї машини об чужу — рахує його тим самим ударом, що й гонка (`physics/carHit.ts`: коробки, маси,
 *   обертання), бере свою половину (швидкість, рискання, пошкодження), а чужу шле її власнику (`hit`);
 * - показ чужої машини відлітає одразу (`RemoteView.impulse`), не чекаючи її пакетів, — без повторних ударів об стару
 *   швидкість;
 * - власник застосовує отриману половину, якщо сам цього (чи сильнішого) удару не порахував (OWN_WINDOW), і сам об цю машину якийсь
 *   час не вдаряється (GOT_HOLD) — один удар не рахується двічі.
 * `Race` чужих машин не чіпає (`Racer.ghost`).
 */
import type { Car } from '../physics/car';
import { applyHit, collideCars, contact, hitBody, newHitBody, separate, storeBody } from '../physics/carHit';
import { Damage } from '../physics/damage';
import type { NetMessage } from './peer';

/** Свій удар об цю машину був не раніше — отриманий той самий, не рахувати, с. */
export const OWN_WINDOW = 0.7;
/**
 * …крім значно сильнішого: машини щойно терлись боками, а потім друг таранить — це новий удар. Отримана зміна швидкості
 * понад NEW_DV м/с і в NEW_RATIO разів більша за найсильніший свій удар у вікні (не за суму: у терті дотиків десятки на
 * секунду). Так само й навпаки: після отриманих дотиків свій удар рахується одразу (попри GOT_HOLD), якщо швидкість
 * зближення настільки ж більша за отримане. Власне рішення порту.
 */
const NEW_DV = 1;
const NEW_RATIO = 3;
/** Після отриманого удару сам об цю машину не вдаряється, с (крім значно сильнішого — вище). */
export const GOT_HOLD = 0.35;
/** Тривалий дотик — повідомлення не частіше, с (імпульси складаються). */
const SEND_EVERY = 0.1;
/** Межі отриманого: зміна швидкості, м/с; сила. */
const MAX_DV = 60;
const MAX_FORCE = 1000;

export type HitMessage = Extract<NetMessage, { t: 'hit' }>;

/** Чужа машина: те, що треба для удару. */
export interface HitRemote {
  id: number;
  car: Car;
  view: { impulse(dvx: number, dvz: number, dx: number, dz: number, dw?: number): void };
  /** Зараз без зіткнень. */
  ghost: boolean;
}

interface Pair {
  /** Час останнього свого й отриманого удару. */
  own: number;
  got: number;
  /** Найсильніший свій удар вікна — зміна швидкості своєї машини, м/с (згасає); удар — усі дотики за SEND_EVERY. */
  ownDv: number;
  /** Поточний удар: початок і сума дотиків. */
  burstAt: number;
  burst: number;
  /** Найсильніший отриманий удар, м/с (так само згасає). */
  gotDv: number;
  sent: number;
  /** Ще не надіслане. */
  wait: HitMessage | null;
}

export class NetHits {
  private readonly pairs = new Map<number, Pair>();
  private readonly a = newHitBody();
  private readonly b = newHitBody();
  /** Налагодження: свої удари, отримані й відкинуті як ті самі. */
  readonly stats = { own: 0, got: 0, same: 0 };

  /**
   * live — чужі машини показано там, де вони зараз (net/simView.ts): дотик обидва телефони бачать водночас, і кожен
   * рахує свою половину сам. Слабкий отриманий дотик тоді зайвий: друг торкнувся, а тут між машинами сантиметри —
   * застосований із запізненням, він лише розводив би розрахунки двох телефонів. Сильний удар, якого тут не видно,
   * рахується, як завжди.
   */
  constructor(private readonly send: (m: HitMessage) => void, private readonly live = false) {}

  private pair(mine: number, other: number): Pair {
    const k = mine * 256 + other;
    let p = this.pairs.get(k);
    if (!p) {
      p = { own: -Infinity, got: -Infinity, ownDv: 0, burstAt: -Infinity, burst: 0, gotDv: 0, sent: -Infinity, wait: null };
      this.pairs.set(k, p);
    }
    return p;
  }

  /** Після кроку гонки: свої машини об чужі; now — годинник кроків, с. */
  step(now: number, mine: Iterable<{ id: number; car: Car }>, others: Iterable<HitRemote>): void {
    for (const m of mine)
      for (const r of others) {
        const p = this.pair(m.id, r.id);
        if (!r.ghost) {
          if (now - p.got >= GOT_HOLD || this.stronger(now, m.car, r.car, p)) this.collide(now, m, r, p);
          else this.part(m, r);
        }
        if (p.wait && now - p.sent >= SEND_EVERY) {
          this.send(p.wait);
          p.wait = null;
          p.sent = now;
        }
      }
  }

  private static far(a: Car, b: Car): boolean {
    const dx = b.pos[0] - a.pos[0], dz = b.pos[2] - a.pos[2];
    return dx * dx + dz * dz > 64 || Math.abs(b.pos[1] - a.pos[1]) > 3;
  }

  /** Машини зближуються значно швидше, ніж пояснюють отримані дотики, — це новий удар, а не той самий. */
  private stronger(now: number, a: Car, b: Car, p: Pair): boolean {
    if (NetHits.far(a, b)) return false;
    const A = hitBody(a, this.a), B = hitBody(b, this.b), c = contact(A, B);
    if (!c) return false;
    const closing = (b.vel[0] - a.vel[0]) * c.n[0] + (b.vel[2] - a.vel[2]) * c.n[2];
    return closing > NEW_DV && closing > NEW_RATIO * p.gotDv * Math.exp((p.got - now) / OWN_WINDOW);
  }

  /**
   * Щойно отримано удар — свого не рахуємо, але чужу машину крізь свою не показуємо: відсувається лише її показ
   * (власне рішення порту). Інакше притиснута машина, що весь час лише отримує удари, бачила б сусідів у собі.
   */
  private part(m: { car: Car }, r: HitRemote): void {
    if (NetHits.far(m.car, r.car)) return;
    const A = hitBody(m.car, this.a), B = hitBody(r.car, this.b), [px, , pz] = B.pos;
    A.mass = 1e9;
    if (!separate(A, B)) return;
    const mx = B.pos[0] - px, mz = B.pos[2] - pz;
    r.car.pos[0] += mx;
    r.car.pos[2] += mz;
    r.view.impulse(0, 0, mx, mz);
  }

  private collide(now: number, m: { id: number; car: Car }, r: HitRemote, p: Pair): void {
    const a = m.car, b = r.car;
    if (NetHits.far(a, b)) return;
    const ax = a.vel[0], az = a.vel[2];
    const A = hitBody(a, this.a), B = hitBody(b, this.b);
    const [px, , pz] = B.pos, [vx, vy, vz] = b.vel, w = B.omega[1];
    const h = collideCars(A, B, (q) => applyHit(a, A, q, true));
    // Розведення без імпульсу теж зсуває машину.
    storeBody(a, A);
    // Чужій — лише рух у площині: висоту, обертання й пошкодження дають її пакети.
    const mx = B.pos[0] - px, mz = B.pos[2] - pz, dvx = b.vel[0] - vx, dvz = b.vel[2] - vz;
    b.pos[0] += mx;
    b.pos[2] += mz;
    b.vel[1] = vy;
    if (mx || mz || h) r.view.impulse(dvx, dvz, mx, mz, B.omega[1] - w);
    if (!h) return;
    if (now - p.burstAt >= SEND_EVERY) {
      p.burstAt = now;
      p.burst = 0;
    }
    p.burst += Math.hypot(a.vel[0] - ax, a.vel[2] - az);
    p.ownDv = Math.max(p.ownDv * Math.exp((p.own - now) / OWN_WINDOW), p.burst);
    p.own = now;
    this.stats.own++;
    const q = (p.wait ??= { t: 'hit', from: m.id, to: r.id, dv: [0, 0], dw: 0, n: [0, 0], force: 0 });
    q.dv[0] += dvx;
    q.dv[1] += dvz;
    q.dw += B.omega[1] - w;
    if (h.forceB >= q.force) {
      q.force = h.forceB;
      q.n = [h.nx, h.nz];
    }
  }

  /** Удар, порахований на іншому телефоні, — по своїй машині car. Повертає false, якщо той самий уже пораховано. */
  receive(now: number, m: HitMessage, car: Car): boolean {
    const v = [m.dv?.[0], m.dv?.[1], m.dw, m.n?.[0], m.n?.[1], m.force].map(Number);
    if (!v.every(Number.isFinite)) return false;
    const p = this.pair(m.to, m.from);
    const dv = Math.hypot(v[0], v[1]);
    if (this.live && dv < NEW_DV) {
      this.stats.same++;
      return false;
    }
    if (now - p.own < OWN_WINDOW && (dv < NEW_DV || dv < NEW_RATIO * p.ownDv)) {
      this.stats.same++;
      return false;
    }
    p.gotDv = Math.max(p.gotDv * Math.exp((p.got - now) / OWN_WINDOW), dv);
    p.got = now;
    this.stats.got++;
    const k = Math.min(1, MAX_DV / Math.max(1e-6, dv));
    car.vel[0] += v[0] * k;
    car.vel[2] += v[1] * k;
    car.addOmega([0, v[2], 0]);
    const force = Math.min(MAX_FORCE, v[5]);
    if (force > 10) {
      car.damage?.hit(v[3], v[4], car.yaw, force);
      car.kick(Damage.zoneOf(v[3], v[4], car.yaw), force, true);
    }
    car.impact = Math.max(car.impact, dv * k);
    return true;
  }
}
