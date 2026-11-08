import * as THREE from 'three';
import { walk, type B3d } from '../formats/b3d';
import { g2t } from '../physics/world';
import type { ControlState } from '../input/input';

/**
 * Мережа доріг з ліній `way_*` (блоки 20) і водій, що їде по ній.
 * Основа для суперників (`aicar` у truck.ini) і для автотестів фізики.
 */
export interface WayLine {
  name: string;
  pts: THREE.Vector3[];
  /** Лінії, що починаються біля кінця цієї (і продовжують її без різкого зламу). */
  next: WayLine[];
}

/** Кінець лінії й початок наступної — ближче за стільки метрів. */
const JOIN_DIST = 8;
/**
 * Найменший косинус кута між кінцем лінії й початком наступної. На Кільці кишеня `way_099_3` кінцем лягає біля
 * початку `way_005` під кутом ≈ 85° (cos 0,09) — це не продовження, а зріз півкола; справжні стики — cos ≥ 0,44.
 */
const JOIN_COS = 0.3;
/** Скільки метрів коротша за найдовшу гілка розвилки вважається відгалуженням (глухий кут, стоянка). */
const SPUR_SHORTER = 150;
/** Небезпечне місце: радіус (м) і у скільки разів повільніше за швидкість, на якій кренило, його проходити. */
const HAZARD_RADIUS = 12;
const HAZARD_SLOW = 0.75;
/** Найменша швидкість у найкрутішому повороті, км/год. */
const MIN_CORNER = 18;

/** Точка на мережі: лінія, індекс сегмента, параметр на ньому, відстань до запиту. */
export interface WayPoint {
  line: WayLine;
  seg: number;
  t: number;
  dist: number;
}

/** Вибір продовження в кінці лінії (на розвилці); null — продовження немає. */
export type PickNext = (line: WayLine) => WayLine | null;

const flatDir = (a: THREE.Vector3, b: THREE.Vector3) => b.clone().sub(a).setY(0).normalize();

export class WayNet {
  readonly lines: WayLine[] = [];
  /**
   * Відгалуження: гілки розвилок, що ведуть у глухий кут набагато раніше за інші (на Кільці за фінішем `way_098`
   * розходиться на 9 ліній `way_099_*`; 8 із них — кишені до x = 0…70, z = −45, далі доріг немає).
   * Суперники на них не звертають, а пошук найближчої лінії для водія їх оминає.
   */
  readonly spurs = new Set<WayLine>();
  /** Скільки можна проїхати від початку лінії далі мережею (м; Infinity — по колу). */
  private readonly reach = new Map<WayLine, number>();
  /**
   * Пам'ять траси: місця, де машину на швидкості небезпечно кренило (поперечні горби — на гребені MOUNT біля
   * x ≈ 90…110 нерухома машина стоїть із креном 9…18°), і швидкість, з якою їх проходити. Спільна для всіх водіїв
   * заїзду: перший потрапив — решта пригальмовує.
   */
  readonly hazards: { pos: THREE.Vector3; cap: number }[] = [];

  /** Позначити небезпечне місце (швидкість, км/год, на якій кренило); поруч уже позначене — ще повільніше. */
  markHazard(pos: THREE.Vector3, speedKmh: number): void {
    const near = this.hazards.find((h) => h.pos.distanceTo(pos) < HAZARD_RADIUS);
    if (near) near.cap = Math.max(MIN_CORNER, Math.min(near.cap, speedKmh) * HAZARD_SLOW);
    else this.hazards.push({ pos: pos.clone(), cap: Math.max(MIN_CORNER, speedKmh * HAZARD_SLOW) });
  }

  constructor(b3d: B3d) {
    for (const [blk] of walk(b3d.blocks)) {
      if (blk.data.t !== 20 || !blk.name.toLowerCase().startsWith('way') || blk.data.points.length < 2) continue;
      this.lines.push({ name: blk.name, pts: blk.data.points.map((p) => g2t(p)), next: [] });
    }
    for (const a of this.lines) {
      const end = a.pts[a.pts.length - 1];
      const endDir = flatDir(a.pts[a.pts.length - 2], end);
      for (const b of this.lines) {
        if (b === a || b.pts[0].distanceTo(end) >= JOIN_DIST) continue;
        if (endDir.dot(flatDir(b.pts[0], b.pts[1])) < JOIN_COS) continue;
        a.next.push(b);
      }
    }
    for (const l of this.lines) this.reachOf(l, new Set());
    for (const l of this.lines) {
      if (l.next.length < 2) continue;
      const best = Math.max(...l.next.map((b) => this.reach.get(b)!));
      for (const b of l.next) if (this.reach.get(b)! < best - SPUR_SHORTER) this.spurs.add(b);
    }
  }

  private reachOf(l: WayLine, path: Set<WayLine>): number {
    const known = this.reach.get(l);
    if (known !== undefined) return known;
    if (path.has(l)) return Infinity;
    path.add(l);
    let len = 0;
    for (let i = 1; i < l.pts.length; i++) len += l.pts[i].distanceTo(l.pts[i - 1]);
    const r = len + Math.max(0, ...l.next.map((b) => this.reachOf(b, path)));
    path.delete(l);
    // Усередині ще не замкненого обходу скінченне значення може бути заниженим — запам'ятовуємо лише остаточні.
    if (r === Infinity || path.size === 0) this.reach.set(l, r);
    return r;
  }

  /** Продовження лінії, якими можна їхати далі (без відгалужень, якщо є інші). */
  branches(l: WayLine): WayLine[] {
    const main = l.next.filter((b) => !this.spurs.has(b));
    return main.length ? main : l.next;
  }

  /** Типове продовження — перша гілка без відгалужень. */
  readonly firstBranch: PickNext = (l) => this.branches(l)[0] ?? null;

  /** Найближча точка мережі поза відгалуженнями (для водія й повернення машини на дорогу). */
  nearestMain(p: THREE.Vector3, heading?: THREE.Vector3): WayPoint | null {
    return this.nearest(p, heading, this.lines.filter((l) => !this.spurs.has(l)));
  }

  /** Найближча точка мережі: лінія, індекс сегмента, параметр (`among` — лише серед цих ліній). */
  nearest(p: THREE.Vector3, heading?: THREE.Vector3, among: Iterable<WayLine> = this.lines): WayPoint | null {
    let best: WayPoint | null = null;
    const ab = new THREE.Vector3();
    const ap = new THREE.Vector3();
    for (const line of among) {
      for (let i = 0; i + 1 < line.pts.length; i++) {
        const a = line.pts[i];
        ab.subVectors(line.pts[i + 1], a);
        const len2 = ab.lengthSq();
        if (!len2) continue;
        const t = THREE.MathUtils.clamp(ap.subVectors(p, a).dot(ab) / len2, 0, 1);
        let dist = a.clone().addScaledVector(ab, t).distanceTo(p);
        // Лінії проти руху штрафуємо, щоб не розвертатися.
        if (heading && ab.clone().setY(0).normalize().dot(heading) < -0.2) dist += 30;
        if (!best || dist < best.dist) best = { line, seg: i, t, dist };
      }
    }
    return best;
  }

  /**
   * Точка на відстані `back` назад уздовж мережі від позиції (line, seg, t) і напрям руху там (на початку лінії —
   * далі назад лінією, що закінчується біля нього). Розстановка на старті мережевої гри — ряди йдуть за дорогою.
   */
  behind(line: WayLine, seg: number, t: number, back: number): { pos: THREE.Vector3; dir: THREE.Vector3 } {
    let l = line;
    let i = seg;
    let cur = l.pts[seg].clone().lerp(l.pts[seg + 1], t);
    let left = back;
    const dir = l.pts[seg + 1].clone().sub(l.pts[seg]);
    for (let guard = 0; guard < 200; guard++) {
      if (i < 0) {
        const prev = this.lines.find((p) => p.next.includes(l) && !this.spurs.has(p)) ?? this.lines.find((p) => p.next.includes(l));
        if (!prev) break;
        l = prev;
        i = l.pts.length - 2;
        cur = l.pts[l.pts.length - 1].clone();
        continue;
      }
      const d = cur.distanceTo(l.pts[i]);
      dir.subVectors(l.pts[i + 1], l.pts[i]);
      if (d >= left) {
        cur.lerp(l.pts[i], left / d);
        break;
      }
      left -= d;
      cur = l.pts[i].clone();
      i--;
    }
    return { pos: cur, dir: dir.setY(0).normalize() };
  }

  /**
   * Точки вздовж мережі від позиції (line, seg, t) через кожні `step` м (перша — сама позиція), не більше `count`
   * кроків; у глухому куті — менше. На розвилках — за `pick`.
   */
  along(line: WayLine, seg: number, t: number, step: number, count: number, pick: PickNext = this.firstBranch): THREE.Vector3[] {
    let cur = line.pts[seg].clone().lerp(line.pts[seg + 1], t);
    const out = [cur.clone()];
    let left = step;
    let l = line;
    let i = seg + 1;
    for (let guard = 0; guard < 4000 && out.length <= count; guard++) {
      if (i >= l.pts.length) {
        const nx = pick(l);
        if (!nx) break;
        l = nx;
        i = 1;
        cur = l.pts[0].clone();
        continue;
      }
      const d = cur.distanceTo(l.pts[i]);
      if (d >= left) {
        cur.lerp(l.pts[i], left / d);
        out.push(cur.clone());
        left = step;
        continue;
      }
      left -= d;
      cur = l.pts[i].clone();
      i++;
    }
    return out;
  }

  /** Точка на відстані `ahead` уздовж мережі від позиції (line, seg, t); у глухому куті — його кінець. */
  advance(line: WayLine, seg: number, t: number, ahead: number, pick: PickNext = this.firstBranch): THREE.Vector3 {
    const pts = this.along(line, seg, t, ahead, 1, pick);
    if (pts.length > 1) return pts[1];
    // Глухий кут ближче за `ahead` — кінець останньої лінії.
    let l = line;
    for (let guard = 0; guard < 200; guard++) {
      const nx = pick(l);
      if (!nx) break;
      l = nx;
    }
    return l.pts[l.pts.length - 1].clone();
  }
}

/**
 * Вміння водія. Швидкість у повороті — з бічного прискорення (v = √(a·R)), перед поворотом водій скидає швидкість
 * із заданим сповільненням, на прямій — до крейсерської.
 */
export interface PilotSkill {
  /** Крейсерська швидкість на прямій, км/год. */
  cruise: number;
  /** Бічне прискорення в повороті, м/с² (більше — швидше в поворотах, але ближче до перекидання). */
  lateral: number;
  /** Сповільнення перед поворотом, м/с² (менше — гальмує раніше). */
  decel: number;
}

/** Типове вміння (автопілот гравця, автотести): обережний водій. */
export const CAREFUL: PilotSkill = { cruise: 60, lateral: 2.2, decel: 2 };

/** Крок і вікно оцінки кривизни дороги попереду, м (вершини ліній way_* — через 10…25 м). */
const CURVE_STEP = 5;
const CURVE_WINDOW = 4;
/** Найменше сповільнення, на яке водій розраховує на крутому спуску, м/с². */
const DECEL_MIN = 1;
/** Шпилька попереду (планована швидкість нижча, км/год): тут не обганяють. */
const NO_PASS_IN_CORNER = 45;
/** Відхилення від лінії (м), з якого водій пригальмовує, і кермо (частка), яке вважається «до упору». */
const OFF_LINE = 2.5;
const STEER_SATURATED = 0.7;
/** Яку частку ваги машина може «втратити» на гребені горба (1 — відрив коліс). */
const CREST_G = 0.7;
/** Імовірність звернути на розвилці не на основний маршрут, а в обʼїзд. */
const DETOUR = 0.25;
/**
 * Крен кузова (рад). Стійкі вантажівки в поворотах кренять до 6…7°; КамАЗ та Iveco після ≈ 9° уже не рятуються —
 * крен росте до 60° за 0,7 с навіть із прямим кермом. Тож водій учиться заздалегідь: щоразу, як крен перевищує
 * ROLL_CARE, він трохи зменшує своє бічне прискорення (ROLL_LEARN, не нижче ROLL_LEARN_MIN частки, не частіше
 * ніж раз на ROLL_LEARN_GAP с) і відпускає газ, пригальмовуючи (з ROLL_WARN — слабше: різке гальмо в
 * глибокому крені лише додає). ROLL_WARN на швидкості ще й позначає місце в пам'яті траси (WayNet.hazards).
 */
const ROLL_CARE = (6.5 * Math.PI) / 180;
const ROLL_WARN = (9 * Math.PI) / 180;
const ROLL_LEARN = 0.95;
const ROLL_LEARN_MIN = 0.5;
const ROLL_LEARN_GAP = 1;
/** Поріг перекидання (g), з якого водій довіряє машині повністю. */
const TIP_TRUSTED = 0.9;
/** Більший крен — машина вже перекидається (місце позначено раніше, швидкість уже не та). */
const ROLL_LOST = (30 * Math.PI) / 180;
/** Повільніше (км/год) крен — від схилу, а не від повороту. */
const ROLL_MIN_SPEED = 25;

export class AutoPilot {
  readonly state: ControlState = { steer: 0, throttle: 0, brake: 0, handbrake: false };
  skill: PilotSkill;
  private stuck = 0;
  private reversing = 0;
  /** Бічний зсув для обгону (м), плавно змінюється. */
  private offset = 0;
  /** Де водій на мережі зараз — шукаємо далі вздовж своєї лінії, а не по всій мережі. */
  private at: WayPoint | null = null;
  /** Вибрані гілки розвилок (на кожному колі — заново: запис знімається, коли водій поїхав далі). */
  private readonly choice = new Map<WayLine, WayLine | null>();
  private seed: number;
  /** Частка бічного прискорення, яку водій собі дозволяє (зменшується після небезпечних кренів). */
  private caution = 1;
  /** Скільки ще триває порятунок від крену, с. */
  private rescue = 0;
  private learnGap = 0;
  private hazardGap = 0;

  constructor(
    private readonly net: WayNet,
    skill: PilotSkill = CAREFUL,
    seed = 1,
  ) {
    this.skill = { ...skill };
    this.seed = seed;
  }

  /**
   * Водій знає свою машину: за статичним порогом перекидання (g) — початкова обережність у поворотах
   * (Iveco й КамАЗ з ≈ 0,5 g інакше перекидались на першому ж швидкому повороті).
   */
  knowTruck(tipG: number): void {
    this.caution = THREE.MathUtils.clamp(tipG / TIP_TRUSTED, ROLL_LEARN_MIN, 1);
  }

  /** Крейсерська швидкість, км/год (сумісність). */
  get cruise(): number {
    return this.skill.cruise;
  }
  set cruise(v: number) {
    this.skill.cruise = v;
  }

  private random(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 2 ** 32;
  }

  /** На розвилці — найпряміше продовження (основний маршрут) або, з імовірністю DETOUR, інша гілка. */
  private readonly pick: PickNext = (l) => {
    if (!this.choice.has(l)) {
      const end = flatDir(l.pts[l.pts.length - 2], l.pts[l.pts.length - 1]);
      const straight = (b: WayLine) => flatDir(b.pts[0], b.pts[1]).dot(end);
      const b = [...this.net.branches(l)].sort((x, y) => straight(y) - straight(x));
      const k = b.length > 1 && this.random() < DETOUR ? 1 + Math.floor(this.random() * (b.length - 1)) : 0;
      this.choice.set(l, b[k] ?? null);
    }
    return this.choice.get(l)!;
  };

  /** Де машина на мережі: спершу своя лінія й дві наступні за вибором, інакше — уся мережа без відгалужень. */
  private locate(pos: THREE.Vector3, forward: THREE.Vector3): WayPoint | null {
    if (this.at) {
      const cand = [this.at.line];
      for (let l: WayLine | null = this.at.line, k = 0; k < 2 && l; k++) {
        l = this.pick(l);
        if (l && !cand.includes(l)) cand.push(l);
      }
      const n = this.net.nearest(pos, forward, cand);
      if (n && n.dist < 12) {
        if (n.line !== this.at.line) this.choice.delete(this.at.line);
        return (this.at = n);
      }
    }
    this.choice.clear();
    return (this.at = this.net.nearestMain(pos, forward));
  }

  /** Найбільша швидкість зараз (км/год), щоб устигнути загальмувати перед поворотами попереду. */
  private plannedSpeed(n: WayPoint, speedKmh: number): number {
    const { cruise, decel } = this.skill;
    const lateral = this.skill.lateral * this.caution;
    const v = speedKmh / 3.6;
    const horizon = Math.min(220, Math.max(40, (v * v) / (2 * decel * 0.6) + 30)); // запас на спуски
    const pts = this.net.along(n.line, n.seg, n.t, CURVE_STEP, Math.ceil(horizon / CURVE_STEP) + 2 * CURVE_WINDOW, this.pick);
    let want = cruise / 3.6;
    const minV = MIN_CORNER / 3.6;
    // Сповільнення до точки k: на спуску сила тяжіння забирає частину гальм (шпилька після спуску в MOUNT —
    // вантажівки влітали в неї й гальмували вже в повороті).
    const brakeTo = (k: number) => {
      const down = (pts[0].y - pts[k].y) / Math.max(CURVE_STEP, k * CURVE_STEP);
      return Math.max(DECEL_MIN, decel - 9.8 * Math.max(0, down));
    };
    for (let k = CURVE_WINDOW; k + CURVE_WINDOW < pts.length; k++) {
      const a = flatDir(pts[k - CURVE_WINDOW], pts[k - CURVE_WINDOW + 1]);
      const b = flatDir(pts[k + CURVE_WINDOW - 1], pts[k + CURVE_WINDOW]);
      const turn = Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1));
      // Гребінь горба: ухил падає — на швидкості √(g·R·CREST_G) колеса ще тиснуть на дорогу.
      const span = CURVE_WINDOW * CURVE_STEP;
      const crest = (pts[k].y - pts[k - CURVE_WINDOW].y) / span - (pts[k + CURVE_WINDOW].y - pts[k].y) / span;
      let corner = turn > 1e-3 ? Math.sqrt(lateral * ((2 * span) / turn)) : Infinity;
      if (crest > 0.01) corner = Math.min(corner, Math.sqrt(9.8 * CREST_G * (span / crest)));
      if (corner === Infinity) continue;
      corner = Math.max(minV, corner);
      const dist = Math.max(0, (k - CURVE_WINDOW) * CURVE_STEP);
      want = Math.min(want, Math.sqrt(corner * corner + 2 * brakeTo(k) * dist));
    }
    // Небезпечні місця з пам'яті траси попереду — як поворот зі своєю швидкістю.
    for (const h of this.net.hazards) {
      const k = pts.findIndex((p) => p.distanceTo(h.pos) < HAZARD_RADIUS);
      if (k < 0) continue;
      const cap = h.cap / 3.6;
      want = Math.min(want, Math.sqrt(cap * cap + 2 * brakeTo(k) * Math.max(0, k * CURVE_STEP - HAZARD_RADIUS)));
    }
    // Глухий кут попереду (кінець траси) — зупинитися біля нього.
    if (pts.length < Math.ceil(horizon / CURVE_STEP)) {
      const dist = Math.max(0, (pts.length - 1) * CURVE_STEP - 8);
      want = Math.min(want, Math.sqrt(2 * decel * dist));
    }
    return want * 3.6;
  }

  update(
    pos: THREE.Vector3,
    forward: THREE.Vector3,
    speedKmh: number,
    dt = 1 / 60,
    others: readonly THREE.Vector3[] = [],
    /** Крен кузова, рад (0 — невідомо). */
    roll = 0,
  ): ControlState {
    const s = this.state;
    // Застряг (газ є, швидкості немає) → здати назад з протилежним кермом.
    if (this.reversing > 0) {
      this.reversing -= dt;
      s.throttle = 0;
      s.brake = 1;
      return s;
    }
    if (s.throttle > 0.5 && speedKmh < 2) this.stuck += dt;
    else this.stuck = 0;
    if (this.stuck > 1.5) {
      this.stuck = 0;
      this.reversing = 1.6;
      s.steer = -s.steer;
    }
    const n = this.locate(pos, forward);
    if (!n) {
      s.throttle = 0;
      s.brake = 1;
      return s;
    }
    const look = 5 + speedKmh * 0.18;
    const target = this.net.advance(n.line, n.seg, n.t, look, this.pick);
    // Машини попереду в «коридорі» → обгін зсувом убік, а якщо дуже близько — гальмуємо.
    const rightV = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    let blockDist = Infinity;
    let blockSide = 0;
    for (const o of others) {
      const rel = o.clone().sub(pos);
      const ahead = rel.dot(forward);
      const lateral = rel.dot(rightV) - this.offset;
      if (ahead > 0 && ahead < 25 && Math.abs(lateral) < 3) {
        if (ahead < blockDist) {
          blockDist = ahead;
          blockSide = lateral >= 0 ? -1 : 1;
        }
      }
    }
    let want = this.plannedSpeed(n, speedKmh);
    // Обгін — лише там, де попереду нема крутого повороту: зсув на 3 м у шпильці виносив зграю на узбіччя
    // (MOUNT, перша шпилька, 10 суперників — перекидання одне на одному). У повороті — триматися позаду.
    const corner = want < NO_PASS_IN_CORNER;
    if (corner && blockDist < 14) want = Math.min(want, speedKmh - 4);
    const wantOffset = blockDist < 25 && !corner ? blockSide * 3.2 : 0;
    this.offset += THREE.MathUtils.clamp(wantOffset - this.offset, -2 * dt, 2 * dt);
    target.addScaledVector(rightV, this.offset);
    const to = target.clone().sub(pos).setY(0);
    const angle = Math.atan2(to.dot(rightV), to.dot(forward));
    s.steer = THREE.MathUtils.clamp(angle * 2.2, -1, 1);
    // Знесло з лінії чи кермо майже до упору — машина не встигає за поворотом (на гребені в MOUNT вантажівки
    // сповзали на узбіччя й зі схилу): скинути швидкість.
    const drift = n.dist - Math.abs(this.offset); // зсув для обгону — навмисний
    if (drift > OFF_LINE) want = Math.min(want, Math.max(MIN_CORNER, want * (1 - (drift - OFF_LINE) * 0.15)));
    if (Math.abs(s.steer) > STEER_SATURATED && speedKmh > 30) want = Math.min(want, speedKmh - 12);
    s.throttle = speedKmh < want ? Math.min(1, (want - speedKmh) / 8 + 0.3) : 0;
    s.brake = speedKmh > want + 4 ? Math.min(1, (speedKmh - want) / 15) : 0;
    if (blockDist < 9 && speedKmh > 8) {
      s.throttle = 0;
      s.brake = 0.6;
    }
    // Великий крен назовні повороту (кермо в один бік, крен — у другий; горби не рахуються): урок на майбутнє
    // (повороти тихіше), а небезпечний — газ геть.
    const outward = s.steer * roll < 0 && Math.abs(s.steer) > 0.15 && speedKmh > ROLL_MIN_SPEED ? Math.abs(roll) : 0;
    this.learnGap = Math.max(0, this.learnGap - dt);
    if (outward > ROLL_CARE && this.learnGap <= 0) {
      this.caution = Math.max(ROLL_LEARN_MIN, this.caution * ROLL_LEARN);
      this.learnGap = ROLL_LEARN_GAP;
    }
    this.rescue = Math.max(0, this.rescue - dt);
    if (outward > ROLL_CARE) this.rescue = 0.5;
    // Небезпечний крен на швидкості (будь-який: і від повороту, і від горба) — запам'ятати місце для всіх.
    this.hazardGap = Math.max(0, this.hazardGap - dt);
    if (Math.abs(roll) > ROLL_WARN && Math.abs(roll) < ROLL_LOST && speedKmh > ROLL_MIN_SPEED && this.hazardGap <= 0) {
      this.net.markHazard(pos, speedKmh);
      this.hazardGap = ROLL_LEARN_GAP;
    }
    // Кермо не чіпаємо: контррулення на бічному схилі (крен від рельєфу) зносило машину з дороги.
    if (this.rescue > 0) {
      s.throttle = 0;
      s.brake = Math.max(s.brake, outward > ROLL_WARN ? 0.15 : 0.3);
    }
    s.handbrake = false;
    return s;
  }
}
