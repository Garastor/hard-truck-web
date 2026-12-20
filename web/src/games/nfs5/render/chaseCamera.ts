/**
 * Камера переслідування (види «ззаду» й «ззаду далеко»): зсув і запізнення — оригіналу (`0x461e80`, re/notes/nfs5/
 * drive.md «Камера гравця»), а далі — ВІДСТУПИ на прохання користувача (2026-12-20):
 * - камера завжди над машиною у світі: крен, тангаж і перевертання кузова її не нахиляють і не опускають (оригінал
 *   бере повну орієнтацію кузова, а перекинуту машину, up.y < 0,5, показує окремим видом згори `0x461590`);
 * - між машиною й камерою немає видимої непрозорої геометрії (CameraBlockers). Оригінал перевіряє лише предмети,
 *   вищі за 2 м, межі `.edg` і землю; стелю він шукає (`0x461370`), але результату не використовує.
 *
 * Порядок кадру: курс → зсув із запізненням → висота над дорогою → вільний шлях (м'який запас — плавно, жорсткий —
 * одразу) → обхід (нижче, вище, вбік) → коротка відстань піднімає камеру над дахом.
 */
import type { GroundHit } from '../physics/ground';
import type { CameraBlockers, CastHit } from './cameraBlockers';

export interface CameraGround {
  height(x: number, z: number, top: number, out: GroundHit): GroundHit | null;
}

export interface ChaseInput {
  /** Центр машини оригіналу, світ. */
  x: number;
  y: number;
  z: number;
  /** Орієнтація кузова. */
  q: { x: number; y: number; z: number; w: number };
  vx: number;
  vz: number;
  /** Швидкість оригіналу (max + ¼ min складових), м/с. */
  speed: number;
  /** Зсув виду: назад і вгору, м. */
  back: number;
  up: number;
  far: boolean;
  /** Відстань від ока до кута ближньої площини, м. */
  near: number;
}

/** Найменша довжина зсуву після усталення (режими 2–4), м. */
const MIN_LEN = 4.94;
/** Камера над дорогою, м (оригінал `0x464330`), і лінія погляду над гребенем між машиною й камерою. */
const ABOVE_ROAD = 1;
const ABOVE_CREST = 0.7;
/** Опора погляду над центром машини (дах), м. */
const ANCHOR = 0.6;
/** М'який запас до перешкод, м: до нього камера наближається плавно. */
const SOFT = 0.6;
/** Жорсткий запас понад кут ближньої площини, м. */
const HARD = 0.08;
/** Ближче цієї відстані (у плані) камера піднімається над дахом, щоб машина не закривала екран, м. */
const CLOSE = 3;
const CLOSE_RISE = 1;
/** Швидкості, 1/с: наближення, віддалення, обхід; затримка перед віддаленням, с. */
const RATE_IN = 13;
const RATE_OUT = 3;
const RATE_AROUND = 3.5;
const HOLD = 0.4;
/** Камеру притисло до машини (ближче CLOSE): затримка, с, і у скільки разів швидші віддалення й обхід. */
const TIGHT_HOLD = 0.05;
const TIGHT = 2.5;
/** Перешкода, яку видно з обох боків на цій відстані, — тонка (стовп): не заважає. */
const THIN = 0.8;
/** Випередження: шлях перевіряємо й для місця машини за AHEAD с (не далі AHEAD_MAX м) — камера береться до справи завчасу. */
const AHEAD = 0.25;
const AHEAD_MAX = 10;
/** Варіанти обходу: поворот навколо машини, рад, і висота, м. */
const SWINGS = [0, 0.35, -0.35, 0.8, -0.8];
const RISES = [0, -0.5, 0.9];
const AROUND_EVERY = 0.05;
/** Курс перекинутої машини, рад/с: повернення до кузова й поворот за рухом. */
const YAW_BACK = 1.5;
const YAW_MOVE = 1;

const wrap = (a: number) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export class ChaseCamera {
  /** Позиція камери й точка, куди вона дивиться. */
  readonly pos = { x: 0, y: 0, z: 0 };
  readonly look = { x: 0, y: 0, z: 0 };
  /** Частка вільної відстані, поворот і висота обходу (налагодження, заміри). */
  reach = 1;
  swing = 0;
  rise = 0;
  yaw = 0;
  /** false — лише кут і висота, без перешкод. */
  enabled = true;

  private fresh = true;
  private settle = 0;
  private locked = true;
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private slope = 0;
  private hold = 0;
  private speed = 0;
  private wantSwing = 0;
  private wantRise = 0;
  private aroundAge = 0;
  private lift = 0;
  private soft = SOFT;
  private ahead = false;
  private sx = 0;
  private sy = 0;
  private sz = 0;
  private hard = HARD;
  private n = 0;
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
  private readonly cast: CastHit = { t: 1, tri: -1 };
  private readonly side: CastHit = { t: 1, tri: -1 };
  /** Опора й кінець шляху. */
  private ax = 0;
  private ay = 0;
  private az = 0;
  private px = 0;
  private py = 0;
  private pz = 0;

  constructor(private readonly ground: CameraGround | null, private readonly blockers: CameraBlockers | null) {}

  /** Наступний кадр — одразу на місці (телепорт, зміна виду). */
  reset(): void {
    this.fresh = true;
  }

  update(dt: number, c: ChaseInput): void {
    const fresh = this.fresh;
    this.fresh = false;
    this.heading(dt, c, fresh);
    this.offset(dt, c, fresh);
    // Опора — над дахом; під низькою стелею — нижче за неї.
    let hard = c.near + HARD;
    this.ax = c.x;
    this.az = c.z;
    const len = Math.hypot(this.ox, this.oz);
    if (this.blockers && this.enabled) {
      const R = len + 2, v = Math.hypot(c.vx, c.vz);
      const s = v > 2 ? Math.min(AHEAD, AHEAD_MAX / v) : 0;
      this.sx = c.vx * s;
      this.sz = c.vz * s;
      this.sy = this.slope * (this.sx * Math.sin(this.yaw) + this.sz * Math.cos(this.yaw));
      this.n = this.blockers.gather(
        c.x - R + Math.min(0, this.sx), c.y - 4 + Math.min(0, this.sy), c.z - R + Math.min(0, this.sz),
        c.x + R + Math.max(0, this.sx), c.y + Math.max(this.oy, 0) + 4 + Math.max(0, this.sy), c.z + R + Math.max(0, this.sz),
      );
      this.ay = c.y + ANCHOR * this.blockers.sweep(this.n, c.x, c.y, c.z, c.x, c.y + ANCHOR, c.z, hard, this.cast).t;
      // Стіна впритул до машини не має притягувати камеру: запас — не більший, ніж є біля самої опори.
      const room = this.blockers.clearance(this.n, this.ax, this.ay, this.az, SOFT + 0.05) - 0.05;
      this.soft = Math.max(0.05, Math.min(SOFT, room));
      hard = this.hard = Math.max(0.05, Math.min(hard, room));
      // Попереду стіна (машина повертає) — місце за AHEAD с недосяжне, вперед не дивимось.
      this.ahead = s > 0 && this.blockers.sweep(this.n, this.ax, this.ay, this.az, this.ax + this.sx, this.ay + this.sy, this.az + this.sz, 0.3, this.cast).tri < 0;
    } else {
      this.n = 0;
      this.ay = c.y + ANCHOR;
    }

    this.aroundAge += dt;
    if (fresh) {
      this.swing = this.rise = this.wantSwing = this.wantRise = 0;
      this.reach = 1;
      this.hold = 0;
      this.lift = 0;
      this.aroundAge = AROUND_EVERY;
    }
    if (this.n && this.aroundAge >= AROUND_EVERY) {
      this.aroundAge = 0;
      this.around(c);
    } else if (!this.n) this.wantSwing = this.wantRise = 0;
    const tight = !fresh && this.reach * len < CLOSE;
    if (tight) this.hold = Math.min(this.hold, TIGHT_HOLD);
    const k = fresh ? 1 : ease(RATE_AROUND * (tight ? TIGHT : 1), dt);
    this.swing += (this.wantSwing - this.swing) * k;
    this.rise += (this.wantRise - this.rise) * k;

    this.place(c, this.swing, this.rise);
    const soft = this.room();
    if (fresh) {
      this.reach = soft;
      this.speed = 0;
    } else {
      // Пружина без коливань: і наближення, і віддалення починаються без ривка, а ціль не перелітають.
      const inward = soft < this.reach;
      if (inward) this.hold = HOLD;
      else this.hold -= dt;
      if (!inward && this.hold > 0) this.speed = 0;
      else {
        const w = inward ? RATE_IN : RATE_OUT * (tight ? TIGHT : 1), e = Math.exp(-w * dt), gap = this.reach - soft, m = this.speed + w * gap;
        this.reach = soft + (gap + m * dt) * e;
        this.speed = (this.speed - w * m * dt) * e;
        if (this.reach - soft < 0 === inward) {
          this.reach = soft;
          this.speed = 0;
        }
      }
    }
    const stop = this.free(hard);
    if (stop < this.reach) {
      this.reach = stop;
      this.speed = Math.min(0, this.speed);
      this.hold = HOLD;
    }

    const f = this.reach;
    let x = this.ax + (this.px - this.ax) * f, z = this.az + (this.pz - this.az) * f;
    let y = this.ay + (this.py - this.ay) * f;
    // Близько — над дахом, наскільки пускає стеля.
    const d = Math.hypot(x - this.ax, z - this.az);
    const up = Math.max(0, CLOSE - d) * CLOSE_RISE;
    this.lift += (up - this.lift) * (fresh ? 1 : ease(up > this.lift ? RATE_IN : RATE_OUT * (tight ? TIGHT : 1), dt));
    if (this.lift > 1e-3) y += this.lift * (this.n ? this.blockers!.sweep(this.n, x, y, z, x, y + this.lift, z, hard, this.cast).t : 1);
    // Машина треться об стіну — запас біля опори менший за ближню площину: відсунути камеру від найближчої грані.
    if (this.n) {
      const B = this.blockers!, want = c.near + HARD;
      for (let i = 0; i < 2; i++) {
        const has = B.clearance(this.n, x, y, z, want);
        if (has >= want || has < 1e-3) break;
        const m = want / has - 1;
        const nx = x + (x - B.near.x) * m, ny = y + (y - B.near.y) * m, nz = z + (z - B.near.z) * m;
        if (B.sweep(this.n, x, y, z, nx, ny, nz, 0.02, this.cast).tri >= 0) break;
        x = nx; y = ny; z = nz;
      }
      // Клин між гранями — відсунути нікуди: ближче до машини.
      for (let i = 0; i < 4 && B.clearance(this.n, x, y, z, c.near) < c.near; i++) {
        x += (this.ax - x) * 0.3;
        y += (this.ay + this.lift * 0.5 - y) * 0.3;
        z += (this.az - z) * 0.3;
      }
    }
    this.pos.x = x;
    this.pos.y = y;
    this.pos.z = z;
    // Погляд (`0x464bf0`): (машина − камера)·0,25, y += 0,325; зблизька зсув угору менший — інакше машина йде з кадру.
    const dist = Math.hypot(c.x - x, c.y - y, c.z - z);
    this.look.x = x + (c.x - x) * 0.25;
    this.look.y = y + (c.y - y) * 0.25 + 0.325 * Math.min(1, dist / MIN_LEN);
    this.look.z = z + (c.z - z) * 0.25;
  }

  /** Курс: кузова, а поки машина не на колесах — останній надійний, що повільно йде за рухом. */
  private heading(dt: number, c: ChaseInput, fresh: boolean): void {
    const { x, y, z, w } = c.q;
    const fx = 2 * (x * z + w * y), fz = 1 - 2 * (x * x + y * y), upY = 1 - 2 * (x * x + z * z);
    const good = upY > 0.5 && Math.hypot(fx, fz) > 0.3;
    if (fresh) {
      this.yaw = Math.atan2(fx, fz);
      this.locked = good;
    } else if (good) {
      const to = wrap(Math.atan2(fx, fz) - this.yaw);
      const max = YAW_BACK * dt;
      if (this.locked || Math.abs(to) <= max) {
        this.yaw += to;
        this.locked = true;
      } else this.yaw += Math.sign(to) * max;
    } else {
      this.locked = false;
      if (Math.hypot(c.vx, c.vz) > 4) {
        const to = wrap(Math.atan2(c.vx, c.vz) - this.yaw);
        if (Math.abs(to) < 1.7) this.yaw += Math.sign(to) * Math.min(Math.abs(to), YAW_MOVE * dt);
      }
    }
  }

  /** Зсув із запізненням оригіналу; замість нахилу кузова — схил дороги, і не нижче за 0,7 висоти виду над машиною. */
  private offset(dt: number, c: ChaseInput, fresh: boolean): void {
    const hx = Math.sin(this.yaw), hz = Math.cos(this.yaw);
    const g = this.ground?.height(c.x, c.z, c.y + 0.5, this.hit);
    if (g && c.y - g.y < 2) {
      const s = Math.max(-0.6, Math.min(0.6, -(g.nx * hx + g.nz * hz) / Math.max(0.3, g.ny)));
      this.slope += (s - this.slope) * (fresh ? 1 : ease(4, dt));
    }
    const wx = -hx * c.back, wz = -hz * c.back, wy = Math.max(c.up * 0.7, c.up - this.slope * c.back);
    if (fresh) {
      this.ox = wx; this.oy = wy; this.oz = wz;
      this.settle = 0;
    }
    const ticks = dt * 64, calm = this.settle >= 50;
    const kxz = 1 - (1 - (c.far && calm ? Math.min(0.1, Math.max(0.02, c.speed / 900)) : 0.1)) ** ticks;
    const ky = 1 - (1 - (calm ? 0.05 : 0.1)) ** ticks;
    this.settle += ticks;
    this.ox += (wx - this.ox) * kxz;
    this.oy += (wy - this.oy) * ky;
    this.oz += (wz - this.oz) * kxz;
    const len = Math.hypot(this.ox, this.oy, this.oz);
    if (calm && len > 1e-3 && len < MIN_LEN) {
      const m = MIN_LEN / len;
      this.ox *= m; this.oy *= m; this.oz *= m;
    }
  }

  /** Кінець шляху px…pz для обходу (поворот, висота), піднятий над дорогою й гребенем між ним і машиною. */
  private place(c: ChaseInput, swing: number, rise: number): void {
    const s = Math.sin(swing), k = Math.cos(swing);
    this.px = c.x + this.ox * k + this.oz * s;
    this.pz = c.z - this.ox * s + this.oz * k;
    let y = c.y + this.oy + rise;
    // Дорога — «кроками» від машини: поверхня, вища за попередню більш ніж на крок, — не дорога, а навіс чи міст.
    let last = c.y - 0.2;
    if (this.ground)
      for (let i = 0; i <= 4; i++) {
        const f = i / 4;
        const g = this.ground.height(this.ax + (this.px - this.ax) * f, this.az + (this.pz - this.az) * f, Math.max(last + (i ? 1.2 : 0), c.y - 0.2), this.hit);
        if (!g) continue;
        last = g.y;
        if (i === 4) y = Math.max(y, g.y + ABOVE_ROAD);
        else if (i) y = Math.max(y, this.ay + (g.y + ABOVE_CREST - this.ay) / f);
      }
    this.py = y;
  }

  /** Вільна частка шляху опора → (px, py, pz) для кулі r (k = 1 — для місця за AHEAD с); тонку перешкоду пропускаємо. */
  private free(r: number, k = 0): number {
    if (!this.n) return 1;
    const B = this.blockers!, n = this.n;
    const ax = this.ax + this.sx * k, ay = this.ay + this.sy * k, az = this.az + this.sz * k;
    const px = this.px + this.sx * k, py = this.py + this.sy * k, pz = this.pz + this.sz * k;
    const h = B.sweep(n, ax, ay, az, px, py, pz, r, this.cast);
    if (h.tri < 0) return 1;
    const t = h.t;
    const dx = px - ax, dz = pz - az, l = Math.hypot(dx, dz) || 1;
    const ox = (-dz / l) * (THIN + r), oz = (dx / l) * (THIN + r);
    for (const s of [1, -1]) if (B.sweep(n, ax + ox * s, ay, az + oz * s, px + ox * s, py, pz + oz * s, r, this.side).tri >= 0) return t;
    return B.touches(n, px, py, pz, r) ? t : 1;
  }

  /** Вільна частка з м'яким запасом; він лише відсуває камеру від стін — ближче CLOSE без потреби не притягує. */
  private room(): number {
    const r = Math.max(this.soft, this.hard);
    const now = this.free(r);
    const soft = this.ahead ? Math.min(now, this.free(this.hard, 1)) : now;
    const least = CLOSE / Math.max(CLOSE, Math.hypot(this.px - this.ax, this.pz - this.az));
    return soft >= least ? soft : Math.max(soft, Math.min(least, this.free(this.hard)));
  }

  /** Найкращий обхід: втрачені метри + ціна повороту, висоти й зміни вибору. */
  private around(c: ChaseInput): void {
    let best = Infinity;
    let bs = 0;
    let br = 0;
    for (const swing of SWINGS)
      for (const rise of RISES) {
        const price = Math.abs(swing) * 2.5 + Math.abs(rise) * 0.8 + Math.abs(swing - this.wantSwing) * 0.8 + Math.abs(rise - this.wantRise) * 0.4;
        if (price >= best) continue;
        this.place(c, swing, rise);
        const len = Math.hypot(this.px - this.ax, this.pz - this.az);
        const d = this.room() * len;
        const cost = price + (len - d) + 2 * Math.max(0, CLOSE - d);
        if (cost < best) {
          best = cost;
          bs = swing;
          br = rise;
        }
        // Прямий шлях вільний і обходу немає — далі не шукаємо.
        if (!swing && !rise && len - d < 0.05 && !this.wantSwing && !this.wantRise) return;
      }
    this.wantSwing = bs;
    this.wantRise = br;
  }
}
