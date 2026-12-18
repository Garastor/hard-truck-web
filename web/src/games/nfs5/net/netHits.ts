/**
 * Удари між машинами різних телефонів (Docs/nfs5/multiplayer.md §3 «Зіткнення»). Кожен телефон рахує фізику лише своїх
 * машин, а чужу бачить із запізненням — тож на двох екранах удар різний, а часто є лише на одному (хто наздоганяє,
 * вдаряє; в того, кого вдарили, чужа машина ще позаду). Тому:
 * - хто побачив удар своєї машини об чужу — рахує його тим самим ударом, що й гонка (`physics/carHit.ts`: коробки, маси,
 *   обертання), бере свою половину (швидкість, рискання, пошкодження), а чужу шле її власнику (`hit`);
 * - показ чужої машини відлітає одразу (`RemoteView.impulse`), не чекаючи її пакетів, — без повторних ударів об стару
 *   швидкість;
 * - власник застосовує отриману половину, якщо сам цього удару не порахував (OWN_WINDOW), і сам об цю машину якийсь
 *   час не вдаряється (GOT_HOLD) — один удар не рахується двічі.
 * `Race` чужих машин не чіпає (`Racer.ghost`).
 */
import type { Car } from '../physics/car';
import { collideCars, hitBody, newHitBody, YAW_LIMIT } from '../physics/carHit';
import type { NetMessage } from './peer';
import type { RemoteView } from './remoteView';

/** Свій удар об цю машину був не раніше — отриманий той самий, не рахувати, с. */
export const OWN_WINDOW = 0.7;
/** Після отриманого удару сам об цю машину не вдаряється, с. */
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
  view: Pick<RemoteView, 'impulse'>;
  /** Зараз без зіткнень. */
  ghost: boolean;
}

interface Pair {
  /** Час останнього свого й отриманого удару. */
  own: number;
  got: number;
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

  constructor(private readonly send: (m: HitMessage) => void) {}

  private pair(mine: number, other: number): Pair {
    const k = mine * 256 + other;
    let p = this.pairs.get(k);
    if (!p) this.pairs.set(k, (p = { own: -Infinity, got: -Infinity, sent: -Infinity, wait: null }));
    return p;
  }

  /** Після кроку гонки: свої машини об чужі; now — годинник кроків, с. */
  step(now: number, mine: Iterable<{ id: number; car: Car }>, others: Iterable<HitRemote>): void {
    for (const m of mine)
      for (const r of others) {
        const p = this.pair(m.id, r.id);
        if (!r.ghost && now - p.got >= GOT_HOLD) this.collide(now, m, r, p);
        if (p.wait && now - p.sent >= SEND_EVERY) {
          this.send(p.wait);
          p.wait = null;
          p.sent = now;
        }
      }
  }

  private collide(now: number, m: { id: number; car: Car }, r: HitRemote, p: Pair): void {
    const a = m.car, b = r.car;
    const dx = b.pos[0] - a.pos[0], dz = b.pos[2] - a.pos[2];
    if (dx * dx + dz * dz > 64 || Math.abs(b.pos[1] - a.pos[1]) > 3) return;
    const px = b.pos[0], pz = b.pos[2], vx = b.vel[0], vz = b.vel[2], w = b.yawRate;
    const h = collideCars(hitBody(a, true, this.a), hitBody(b, true, this.b));
    const dvx = b.vel[0] - vx, dvz = b.vel[2] - vz;
    // Розведення чужої машини — теж у показ, навіть коли вони вже розходяться (h = null).
    if (b.pos[0] !== px || b.pos[2] !== pz || h) r.view.impulse(dvx, dvz, b.pos[0] - px, b.pos[2] - pz);
    if (!h) return;
    a.yawRate = this.a.yawRate;
    a.damage?.hit(-h.nx, -h.nz, a.yaw, h.forceA);
    a.impact = Math.max(a.impact, h.dvA);
    p.own = now;
    this.stats.own++;
    const q = (p.wait ??= { t: 'hit', from: m.id, to: r.id, dv: [0, 0], dw: 0, n: [0, 0], force: 0 });
    q.dv[0] += dvx;
    q.dv[1] += dvz;
    q.dw += this.b.yawRate - w;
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
    if (now - p.own < OWN_WINDOW) {
      this.stats.same++;
      return false;
    }
    p.got = now;
    this.stats.got++;
    const k = Math.min(1, MAX_DV / Math.max(1e-6, Math.hypot(v[0], v[1])));
    car.vel[0] += v[0] * k;
    car.vel[2] += v[1] * k;
    car.yawRate = Math.max(-YAW_LIMIT, Math.min(YAW_LIMIT, car.yawRate + v[2]));
    car.damage?.hit(v[3], v[4], car.yaw, Math.min(MAX_FORCE, v[5]));
    car.impact = Math.max(car.impact, Math.hypot(v[0], v[1]) * k);
    return true;
  }
}
