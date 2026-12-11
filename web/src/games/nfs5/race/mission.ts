/**
 * Випробування Factory Driver у їзді (`FEData/Data/nfs5.fac` + `Track/<траса>_st<код>.scn`). Власна реалізація за
 * даними й текстами брифінгів (festrings 3001…3505); правила оригіналу в коді гри не розбирались — ГІПОТЕЗИ:
 *
 * Сцена завдання (`_st<код>.scn`):
 * - `TRIGGER_ELEMENT`: перше число — вид (2 — старт, 0 — ворота, 1 — кінець); восьме — номер воріт по порядку;
 *   наступний рядок — 2 точки лінії воріт поперек шляху (система гри). У старту останній рядок `… 2 dx dy dz` —
 *   напрям старту.
 * - `GEOM_ELEMENT`: конуси `CONE` (збиті — штраф), стрілки `ARW1…4` (показ), `ENDW` (стіни кінця).
 *
 * Види (за записом `nfs5.fac`, `missionMode`):
 * - `race` — є суперники (0xD0) чи немає сцени (код 0): звичайна гонка (кола з 0x22), перемога — 1-е місце й час у
 *   межах ліміту;
 * - `course` — ворота по черзі від старту до кінця за ліміт часу; збитий конус — +2 с (текст 3001: «кожен збитий додає
 *   час», скільки — невідомо); розвороти (коди 13 і 110, тексти 3045/3150) — 1 і 2 оберти на 360°: умови курсу й руху
 *   воріт сцени (0x4704e0, `MissionGate.face/move`), окремого лічильника кута немає;
 *   доставка (прапорець 0x26 = 1 без суперників, тексти 3090…: «не подряпати») — пошкодження ввімкнено, зона ≥ 25 —
 *   провал, на дорозі трафік з міліцією.
 */
import type { Path, PathPoint } from './driver';
import { FAC_RECORD, parseFac } from '../formats/fac';
import type { ScnElement } from '../formats/trackData';

/** Завдання для їзди: поля запису `nfs5.fac` (formats/fac.ts) + прапорці 0x26. */
export interface MissionDef {
  /** Номер запису в `nfs5.fac` (0…33). */
  index: number;
  name: string;
  /** Код сцени `<траса>_st<код>.scn` (0 — без сцени). */
  code: number;
  kind: number;
  /** Ліміт часу, с (0 — без ліміту). */
  timeLimit: number;
  laps: number;
  /** Машини суперників (`nfs5.car`). */
  rivals: number[];
  /** Машина завдання (`nfs5.car`). */
  car: number;
  /** Номер траси (`nfs5.trk`). */
  track: number;
  /** u16 0x26 (1 — доставка чи дорожній заїзд, ГІПОТЕЗА). */
  flags: number;
  /** 6 рядків `hud.loc` (0x58): 0–2 — репліки успіху, 3–5 — провалу; 0 — немає. */
  messages: number[];
}

/** Завдання з `nfs5.fac` за номером запису. */
export function missionDef(fac: Uint8Array, index: number): MissionDef | null {
  const m = parseFac(fac)[index];
  if (!m) return null;
  const v = new DataView(fac.buffer, fac.byteOffset, fac.byteLength);
  const flags = v.getUint16(index * FAC_RECORD + 0x26, true);
  const messages = Array.from({ length: 6 }, (_, i) => v.getUint32(index * FAC_RECORD + 0x58 + i * 4, true));
  return {
    index, name: m.name, code: m.code, kind: m.kind, timeLimit: m.timeLimit, laps: m.laps,
    rivals: m.rivals.map((r) => r.car), car: m.car, track: m.track, flags, messages,
  };
}

export interface MissionGate {
  /** Кінці лінії воріт, система порту (x, z). */
  ax: number;
  az: number;
  bx: number;
  bz: number;
  order: number;
  end: boolean;
  /**
   * Умови воріт (0x4704e0): напрямок руху (+0xBC, ліва половина рядка `тип x y z  тип x y z`) і курс носа (+0xC8,
   * права половина) — одиничні вектори порту (x, z); null — без умови. Зараховуються, якщо скалярний добуток з
   * напрямком швидкості / носа > GATE_DOT (рух — лише на ходу).
   */
  move?: { x: number; z: number } | null;
  face?: { x: number; z: number } | null;
}

/** Поріг умов воріт: cos 60° (0x5b23f0). */
export const GATE_DOT = 0.5;

export interface MissionCone {
  x: number;
  y: number;
  z: number;
}

export interface MissionCourse {
  start: { x: number; y: number; z: number; dx: number; dz: number } | null;
  /** Ворота по черзі; останні — кінець. */
  gates: MissionGate[];
  cones: MissionCone[];
}

/** Ворота, старт і конуси зі сцени завдання (координати порту: z = −z гри). */
export function missionCourse(elements: ScnElement[]): MissionCourse {
  const gates: MissionGate[] = [];
  const cones: MissionCone[] = [];
  let start: MissionCourse['start'] = null;
  for (const e of elements) {
    if (e.kind === 'GEOM') {
      const v = (e.lines[0]?.[1] ?? 0) >>> 0;
      if (v === CONE_CODE) cones.push({ x: e.pos.x, y: e.pos.y, z: -e.pos.z });
      continue;
    }
    if (e.kind !== 'TRIGGER') continue;
    const head = e.lines[0] ?? [];
    const line = e.lines.find((l) => l.length === 6);
    const type = head[0];
    if (type === 2) {
      const tail = e.lines[e.lines.length - 1] ?? [];
      let dx = tail.length >= 8 ? tail[5] : 0;
      let dz = tail.length >= 8 ? -tail[7] : 0;
      const l = Math.hypot(dx, dz);
      if (l > 1e-3) {
        dx /= l;
        dz /= l;
      }
      start = { x: e.pos.x, y: e.pos.y, z: -e.pos.z, dx: l > 1e-3 ? dx : 0, dz: l > 1e-3 ? dz : 0 };
      continue;
    }
    if (!line) continue;
    // Рядок умов: тип і вектор руху, тип і вектор курсу (система гри; z порту — навпаки).
    const cond = e.lines.find((l) => l.length === 8);
    const dir = (t?: number, x?: number, z?: number) => {
      const l = Math.hypot(x ?? 0, z ?? 0);
      return t && l > 1e-3 ? { x: x! / l, z: -z! / l } : null;
    };
    gates.push({
      ax: line[0], az: -line[2], bx: line[3], bz: -line[5], order: head[7] ?? 0, end: type === 1,
      move: cond ? dir(cond[0], cond[1], cond[3]) : null,
      face: cond ? dir(cond[4], cond[5], cond[7]) : null,
    });
  }
  gates.sort((a, b) => Number(a.end) - Number(b.end) || a.order - b.order);
  // Старт без напряму — до перших воріт.
  if (start && !start.dx && !start.dz && gates[0]) {
    const gx = (gates[0].ax + gates[0].bx) / 2 - start.x, gz = (gates[0].az + gates[0].bz) / 2 - start.z;
    const l = Math.hypot(gx, gz) || 1;
    start.dx = gx / l;
    start.dz = gz / l;
  }
  return { start, gates, cones };
}

/**
 * Маршрут автопілота для випробування (власний, для перевірок): старт → точки в воротах по черзі → 30 м за кінцевими,
 * згладжено сплайном Кетмелла — Рома й поділено на точки через 6 м (крок, на який розрахований SliceDriver).
 * Ширина «дороги» — половина воріт. y — висота старту (ворота майже пласкі; ГІПОТЕЗА для пагорбів).
 */
export function courseRoute(course: MissionCourse, step = 6, margin = 6.5, track?: Path): PathPoint[] {
  const y = course.start?.y ?? 0;
  const key: { x: number; z: number; half: number }[] = [];
  if (course.start) key.push({ x: course.start.x, z: course.start.z, half: 4 });
  for (const g of course.gates) key.push({ x: (g.ax + g.bx) / 2, z: (g.az + g.bz) / 2, half: Math.hypot(g.bx - g.ax, g.bz - g.az) / 2 });
  if (key.length < 2) return [];
  // «Натягнута нитка»: точка в кожних воротах — проєкція середнього сусідів на лінію воріт з відступом margin м від
  // країв (там конуси), повторено до збіжності. Так шлях пряміший за середини широких воріт.
  const off = course.start ? 1 : 0;
  for (let it = 0; it < 60; it++) {
    course.gates.forEach((g, gi) => {
      const i = gi + off;
      const prev = key[i - 1], next = key[i + 1] ?? key[i];
      if (!prev) return;
      const mx = (prev.x + next.x) / 2, mz = (prev.z + next.z) / 2;
      const dx = g.bx - g.ax, dz = g.bz - g.az;
      const len = Math.hypot(dx, dz) || 1;
      const m = Math.min(margin, len / 2) / len;
      const t = Math.max(m, Math.min(1 - m, ((mx - g.ax) * dx + (mz - g.az) * dz) / (len * len)));
      key[i].x = g.ax + dx * t;
      key[i].z = g.az + dz * t;
    });
  }
  // Довгі відрізки (> LONG_LEG м: доставки, де кінець за кілометри) — уздовж маршруту траси: від точки шляху біля
  // початку до точки біля кінця (на першому відрізку — у бік напрямку старту), далі — прямо.
  if (track && track.pts.length > 1) {
    const full = [key[0]];
    for (let i = 1; i < key.length; i++) {
      const p = key[i - 1], q = key[i];
      if (Math.hypot(q.x - p.x, q.z - p.z) > LONG_LEG) {
        const hint = i === 1 && course.start ? [course.start.dx, course.start.dz] : null;
        full.push(...trackLeg(track, p, q, y, hint));
      }
      full.push(q);
    }
    key.splice(0, key.length, ...full);
  }
  const a = key[key.length - 2], b = key[key.length - 1];
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  key.push({ x: b.x + ((b.x - a.x) / l) * 30, z: b.z + ((b.z - a.z) / l) * 30, half: b.half });
  const out: { x: number; z: number; half: number }[] = [];
  for (let i = 0; i + 1 < key.length; i++) {
    const p0 = key[Math.max(0, i - 1)], p1 = key[i], p2 = key[i + 1], p3 = key[Math.min(key.length - 1, i + 2)];
    const n = Math.max(1, Math.round(Math.hypot(p2.x - p1.x, p2.z - p1.z) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const cr = (q0: number, q1: number, q2: number, q3: number) =>
        0.5 * (2 * q1 + (q2 - q0) * t + (2 * q0 - 5 * q1 + 4 * q2 - q3) * t2 + (3 * q1 - q0 - 3 * q2 + q3) * t3);
      out.push({ x: cr(p0.x, p1.x, p2.x, p3.x), z: cr(p0.z, p1.z, p2.z, p3.z), half: p1.half + (p2.half - p1.half) * t });
    }
  }
  out.push(key[key.length - 1]);
  return out.map((p, i) => {
    const q = out[Math.min(out.length - 1, i + 1)], r = out[Math.max(0, i - 1)];
    const dx = q.x - r.x, dz = q.z - r.z;
    const len = Math.hypot(dx, dz) || 1;
    // Бічний вектор (знак неважливий: автопілот випробування їде серединою, lane = 0).
    return { x: p.x, y, z: p.z, sx: -dz / len, sz: dx / len, half: p.half };
  });
}

const LONG_LEG = 150;

/** Точки маршруту траси між найближчими до p і q (без кінців); напрям — за підказкою (dx, dz) чи коротший. */
function trackLeg(track: Path, p: { x: number; z: number }, q: { x: number; z: number }, y: number, hint: number[] | null) {
  const n = track.pts.length;
  const i0 = track.nearest(p.x, y, p.z), i1 = track.nearest(q.x, y, q.z);
  let dir: number;
  if (hint) {
    const a = track.pts[Math.max(0, i0 - 1)], b = track.pts[Math.min(n - 1, i0 + 1)];
    dir = (b.x - a.x) * hint[0] + (b.z - a.z) * hint[1] >= 0 ? 1 : -1;
  } else if (track.loop) dir = (i1 - i0 + n) % n <= n / 2 ? 1 : -1;
  else dir = i1 >= i0 ? 1 : -1;
  const out: { x: number; z: number; half: number }[] = [];
  for (let i = i0, k = 0; i !== i1 && k < n; k++) {
    const nx = i + dir;
    if (!track.loop && (nx < 0 || nx >= n)) break;
    i = (nx + n) % n;
    const t = track.pts[i];
    out.push({ x: t.x, z: t.z, half: t.half });
  }
  return out;
}

/** Код кону `CONE` у сцені — u32 з молодшим байтом першим ('C','O','N','E'). */
export const CONE_CODE = 0x454e4f43;

export type MissionMode = 'race' | 'course';

/** Розвороти на 360° за кодом завдання (тексти 3045 «один розворот», 3150 «кілька»; ГІПОТЕЗА — 2). */
const SPINS: Record<number, number> = { 13: 1, 110: 2 };
/** Штраф за збитий конус, с (ГІПОТЕЗА). */
export const CONE_PENALTY = 2;
/** Доставка: провал, коли якась зона пошкодження досягла (ГІПОТЕЗА). */
export const DELIVERY_DAMAGE = 25;

export function missionMode(m: MissionDef): MissionMode {
  return m.rivals.length > 0 || m.code === 0 ? 'race' : 'course';
}

export function isDelivery(m: MissionDef): boolean {
  return missionMode(m) === 'course' && (m.flags & 1) === 1;
}

/** Підсумкова репліка (номер рядка `hud.loc`) — випадкова з успішних чи провальних слотів; 0 — немає. */
export function missionMessage(m: MissionDef, won: boolean, random: () => number = Math.random): number {
  const list = m.messages.slice(won ? 0 : 3, won ? 3 : 6).filter((x) => x);
  return list.length ? list[Math.floor(random() * list.length)] : 0;
}

export function spinsNeeded(m: MissionDef): number {
  return SPINS[m.code] ?? 0;
}

/** Перетин відрізків p0→p1 і a→b у площині XZ. */
function crosses(p0x: number, p0z: number, p1x: number, p1z: number, g: MissionGate): boolean {
  const d = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d1 = d(g.ax, g.az, g.bx, g.bz, p0x, p0z);
  const d2 = d(g.ax, g.az, g.bx, g.bz, p1x, p1z);
  const d3 = d(p0x, p0z, p1x, p1z, g.ax, g.az);
  const d4 = d(p0x, p0z, p1x, p1z, g.bx, g.bz);
  // Точка рівно на лінії — на «додатному» боці (інакше крок, що закінчився на лінії, і наступний її не перетнуть).
  return d1 > 0 !== d2 > 0 && d3 > 0 !== d4 > 0;
}

export type MissionEvent = 'gate' | 'cone' | 'spin' | 'done' | 'timeout' | 'damaged';

/** Хід випробування «course»: ворота по черзі, конуси, розвороти, ліміт часу. */
export class MissionRun {
  time = 0;
  next = 0;
  penalties = 0;
  spins = 0;
  finished = false;
  failed = false;
  readonly knocked: boolean[];
  private px = NaN;
  private pz = NaN;

  constructor(
    readonly course: MissionCourse,
    readonly timeLimit: number,
    readonly spinsRequired = 0,
    readonly delivery = false,
  ) {
    this.knocked = course.cones.map(() => false);
  }

  /** Час із штрафами, с. */
  get total(): number {
    return this.time + this.penalties * CONE_PENALTY;
  }

  /**
   * Крок dt для машини: позиція, курс (рад, уперед = (sin, cos)), швидкість (x, z), габарити (ширина, довжина),
   * найбільша зона пошкодження. Повертає події кроку.
   */
  step(dt: number, x: number, z: number, yaw: number, vx: number, vz: number, width: number, length: number, damage = 0): MissionEvent[] {
    const ev: MissionEvent[] = [];
    if (this.finished || this.failed) return ev;
    this.time += dt;
    // Конуси: точка в прямокутнику кузова (+0,3 м).
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    this.course.cones.forEach((c, i) => {
      if (this.knocked[i]) return;
      const dx = c.x - x, dz = c.z - z;
      if (Math.abs(dx * fx + dz * fz) < length / 2 + 0.3 && Math.abs(dx * fz - dz * fx) < width / 2 + 0.3) {
        this.knocked[i] = true;
        this.penalties++;
        ev.push('cone');
      }
    });
    // Ворота по черзі (0x416170): лише наступні за номером і лише з виконаними умовами курсу й руху (0x4704e0);
    // інакше нічого — ні штрафу, ні скидання, треба перетнути ще раз. Оберт на 360° (1m03, 1m10) — це ворота з курсом
    // −z, −x, +z, +x, −z при русі −z: розворот, їзда задом, ще розворот; окремого лічильника кута в оригіналі немає.
    const v = Math.hypot(vx, vz);
    const g = this.course.gates[this.next];
    const ok = (c: { x: number; z: number } | null | undefined, ux: number, uz: number) => !c || c.x * ux + c.z * uz > GATE_DOT;
    if (g && Number.isFinite(this.px) && crosses(this.px, this.pz, x, z, g) && ok(g.face, fx, fz) && (!g.move || (v > 0.1 && ok(g.move, vx / v, vz / v)))) {
      if (!g.end) {
        this.next++;
        ev.push('gate');
        // Оберт завершено: курс знову за рухом після воріт, де він був не за рухом (для табло).
        const prev = this.course.gates[this.next - 2];
        const along = (q: MissionGate | undefined) => !!q?.face && !!q.move && q.face.x * q.move.x + q.face.z * q.move.z > GATE_DOT;
        if (g.face && along(g) && prev?.face && !along(prev)) {
          this.spins++;
          ev.push('spin');
        }
      } else if (this.spins >= this.spinsRequired) {
        this.next++;
        this.finished = true;
        this.failed = this.total > this.timeLimit;
        ev.push('done');
      }
    }
    this.px = x;
    this.pz = z;
    if (!this.finished && this.timeLimit > 0 && this.total > this.timeLimit) {
      this.failed = true;
      ev.push('timeout');
    }
    if (!this.finished && !this.failed && this.delivery && damage >= DELIVERY_DAMAGE) {
      this.failed = true;
      ev.push('damaged');
    }
    return ev;
  }
}
