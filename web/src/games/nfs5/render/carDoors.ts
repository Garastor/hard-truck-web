/**
 * Інтерактив машини в гаражі меню, як віджет 3D-машини оригіналу (Docs/nfs5/look.md §10ж, re/notes/nfs5/look.md §6х):
 * дверцята, капот, багажник і погляд із салону.
 *
 * - Деталі — статті CRP із суглобом `Base+0x4B`: 6 — дверцята зони 1, 7 — дверцята зони 2, 8 — капот, 9 — багажник;
 *   шарнір — матриця `tr` статті, кут — оберти навколо осі статті (0x43c830).
 * - Зона під курсором (0x4c0d10) — не за геометрією, а за дробовою частиною кута повороту кімнати f і x миші у
 *   віджеті: f > 0,9 чи ≤ 0,1 — багажник (4); 0,4 < f ≤ 0,6 — капот (3); 0,6 < f ≤ 0,9 — крайня шоста частина
 *   ширини зліва — капот, справа — багажник, решта — дверцята 1; 0,1 < f ≤ 0,4 — навпаки (зліва багажник, справа
 *   капот), решта — дверцята 2. Дах кабріолетів (зона 0) — морфовий `Cabrio` (CarScene.roof), y у верхніх 5/16 віджета.
 * - Дверцята (0x4c0520): стан 0…255 лінійно — відчинити за 77 тактів, зачинити за 99 (такт — 1/128 с); кут суглоба
 *   6 = стан/255·0,15 оберта навколо y, суглоба 7 — з мінусом (вісь `dooraxis` з `.tpg`, типово y; нетипова лише в
 *   gt1 — `-181.992,305.564,550.95`, двері-«крила» вгору й уперед; для суглоба 7 x осі дзеркалиться).
 * - Капот і багажник (0x439a00…0x439bd0, 0x438440): кут суглоба 8/9 навколо x лінійно за 1 с до `hoodextent` /
 *   `trunkextent` з `[header]` `.tpg` (типово 0,15 і −0,15) і назад до 0; повторний клік чекає, доки скінчиться
 *   логічний стан (капот 89 тактів, багажник 143 / 102).
 * - Клік по дверцятах (0x4c0eb0): зачинені — відчинити й поставити прапорець; із прапорцем — у салон; відчинені без
 *   прапорця (після виходу з салону) — зачинити. У салоні клік будь-де — назовні, прапорець знімається з дверцят зони
 *   під курсором (так і в оригіналі). Між входом і виходом — щонайменше 64 такти. Наближення — лінійно за 64 такти.
 */
import * as THREE from 'three';
import type { CarScene } from './crpScene';

/** Курсор над машиною: рука на дверцятах, рука-підйом на кришці, вказівник на даху, лупа «+» (у салон) і «−» (назовні). */
export type DoorCursor = 'door' | 'lift' | 'roof' | 'zoomIn' | 'zoomOut';

/** Суглоб фар, що піднімаються (`HeadLight`, `GlareHeadLight` 914/928/944): поворот навколо x статті на `headlightextent`. */
export const HEADLIGHT_JOINT = 0x11;

/** Суглоб кришки відсіку даху (`MoveSpoiler`, `MoveSpoilerIn` 996/Boxster): кут `movespoilerextent`. */
export const HATCH_JOINT = 0x10;

/** Число з `[header]` `.tpg` (`headlightextent`, `movespoilerextent`); 0 — немає. */
export function headerTurns(header: Map<string, string> | undefined, key: string): number {
  const v = Number(header?.get(key) ?? 0);
  return Number.isFinite(v) ? v : 0;
}

/**
 * Кут кришки відсіку даху за позицією морфа даху t (кадри; 0x438440, лише меню): t < 1 — t·extent, t ≥ max − 1 —
 * (max − t)·extent, інакше extent; max — кадрів морфа (ГІПОТЕЗА: car+0x588 не з'ясовано, узгоджено з x = кадрів·стан).
 * Дах піднятий чи складений — кришка закрита, відкрита лише поки дах рухається.
 */
export function hatchTurns(t: number, max: number, extent: number): number {
  if (t < 1) return t * extent;
  if (t >= max - 1) return Math.max(0, max - t) * extent;
  return extent;
}

/**
 * Швидкісне антикрило в заїзді (морф каналу 2, 0x438440): вище 80 км/год — піднімається, нижче 50 — опускається
 * (між ними стан не змінюється); рух лінійний за 2000 мс від поточного кадру до цілі (max каналу — ГІПОТЕЗА: кадрів − 1).
 * Нова команда — лише коли минув попередній інтервал; поки умова тримається, інтервал перезапускається (тож зворотний
 * рух починається із затримкою 0–2 с). Однаково для гравця, суперників і трафіку.
 */
export class SpeedWing {
  static readonly UP = 80 / 3.6;
  static readonly DOWN = 50 / 3.6;
  static readonly MS = 2000;
  /** Поточна позиція морфа, кадри. */
  x = 0;
  private from = 0;
  private to = 0;
  private t0 = -Infinity;
  constructor(private car: CarScene) {}

  get active(): boolean {
    return !!this.car.wing;
  }

  /** Крок: швидкість, м/с (модуль — ГІПОТЕЗА для заднього ходу), час, мс. */
  update(speed: number, nowMs: number): void {
    const wing = this.car.wing;
    if (!wing) return;
    const max = wing.frames - 1;
    const at = (t: number) => this.from + (this.to - this.from) * Math.max(0, Math.min(1, (t - this.t0) / SpeedWing.MS));
    if (nowMs - this.t0 >= SpeedWing.MS) {
      const v = Math.abs(speed);
      const target = v > SpeedWing.UP ? max : v < SpeedWing.DOWN ? 0 : null;
      if (target !== null) {
        this.from = at(nowMs);
        this.to = target;
        this.t0 = nowMs;
      }
    }
    const x = at(nowMs);
    if (x !== this.x) {
      this.x = x;
      wing.set(x / wing.frames);
    }
  }
}

/** `headlightextent` з `[header]` `.tpg` (914 0,19; 944 0,14; 928 −0,18 оберта); 0 — фар, що піднімаються, немає. */
export function headlightExtent(header: Map<string, string> | undefined): number {
  return headerTurns(header, 'headlightextent');
}

/**
 * Фари, що піднімаються, у заїзді (§6ю): за зміною стану фар суглоб 0x11 іде до `headlightextent` чи до 0 лінійно за
 * 1000 мс; сила ламп 0/1 — поточний кут / extent (світло з'являється, поки фари піднімаються).
 */
export class PopupLamps {
  /** Поточний кут, оберти. */
  turns = 0;
  constructor(
    private car: CarScene,
    readonly extent: number,
    /** Стан на старті: фари підняті (нічна траса — увімкнені з першого кадру). */
    raised = false,
  ) {
    if (raised) this.turns = extent;
    if (this.active) turnJoint(car, HEADLIGHT_JOINT, 'x', this.turns);
  }

  /** Є що піднімати: extent ≠ 0 і в моделі є стаття із суглобом 0x11. */
  get active(): boolean {
    return this.extent !== 0 && this.car.joints.some((j) => j.joint === HEADLIGHT_JOINT);
  }

  /** Крок, dt — секунди; повертає множник сили фар (ламп 0 і 1). */
  update(on: boolean, dt: number): number {
    if (!this.active) return on ? 1 : 0;
    const target = on ? this.extent : 0;
    const step = Math.abs(this.extent) * dt;
    const before = this.turns;
    this.turns = Math.abs(target - this.turns) <= step ? target : this.turns + Math.sign(target - this.turns) * step;
    if (this.turns !== before) turnJoint(this.car, HEADLIGHT_JOINT, 'x', this.turns);
    return this.turns / this.extent;
  }
}

/** Суглоби дверцят (6, 7), капота (8) і багажника (9). */
export const DOOR_JOINTS: ReadonlySet<number> = new Set([6, 7, 8, 9]);

/** Числа оригіналу (такти по 1/128 с). */
export const GARAGE = {
  doorTurns: 0.15,
  doorOpenTicks: 77,
  doorCloseTicks: 99,
  hoodTicks: 89,
  trunkOpenTicks: 143,
  trunkCloseTicks: 102,
  lidSeconds: 1,
  roofTicks: 383,
  cabinTicks: 64,
  hoodExtent: 0.15,
  trunkExtent: -0.15,
} as const;

/** Звуки `fesfx.bnk` (0x4aadb0): дверцята, капот, багажник — відчиняється / зачинилися. */
export const GARAGE_SFX = { roof: 0x0d, doorOpen: 0x30, doorShut: 0x31, hoodOpen: 0x32, hoodShut: 0x33, trunkOpen: 0x34, trunkShut: 0x35 } as const;

/** Події для звуку. */
export type GarageEvent = keyof typeof GARAGE_SFX;

/** Зона 1…4 (1, 2 — дверцята, 3 — капот, 4 — багажник) за дробовою частиною повороту `f` і x у віджеті [left, right]. */
export function garageZone(f: number, x: number, left: number, right: number): 1 | 2 | 3 | 4 {
  f -= Math.floor(f);
  const w = Math.floor((right - left) / 6);
  if (f > 0.9 || f <= 0.1) return 4;
  if (f > 0.4 && f <= 0.6) return 3;
  const edgeL = x < left + w;
  const edgeR = x > right - w;
  if (f > 0.6) return edgeL ? 3 : edgeR ? 4 : 1;
  return edgeL ? 4 : edgeR ? 3 : 2;
}

const rot = new THREE.Matrix4();
const axisV = new THREE.Vector3();

/**
 * Повернути суглоб `joint` машини на `turns` обертів навколо локальної осі `axis` (x, y чи вектор в осях оригіналу; z
 * оригіналу — дзеркальна: вісь (x, y, −z), кут — з мінусом, як і для x, y).
 */
export function turnJoint(car: CarScene, joint: number, axis: 'x' | 'y' | readonly [number, number, number], turns: number): void {
  const a = turns * 2 * Math.PI;
  if (axis === 'x') rot.makeRotationX(-a);
  else if (axis === 'y') rot.makeRotationY(-a);
  else rot.makeRotationAxis(axisV.set(axis[0], axis[1], -axis[2]).normalize(), -a);
  for (const j of car.joints) {
    if (j.joint !== joint) continue;
    j.node.matrix.multiplyMatrices(j.base, rot);
    j.node.matrixWorldNeedsUpdate = true;
  }
}

const KIND = ['', 'door', 'door', 'hood', 'trunk'] as const;

/** Стан інтерактиву однієї машини; час — такти кімнати. */
export class GarageCar {
  /** Зони 1…4: стан 0…255, напрям ±1, чи йде анімація, такт старту. */
  private st = [0, 0, 0, 0, 0];
  private dir = [0, 0, 0, 0, 0];
  private anim = [false, false, false, false, false];
  private start = [0, 0, 0, 0, 0];
  /** Прапорці дверцят (зона 1, 2): «відчинено кліком — наступний клік веде в салон». */
  private flag = [false, false, false];
  /** Кут кришок (8, 9), оберти: від, до, такт старту, поточний. */
  private lid = new Map<number, { from: number; to: number; t0: number; now: number }>([
    [8, { from: 0, to: 0, t0: -1e9, now: 0 }],
    [9, { from: 0, to: 0, t0: -1e9, now: 0 }],
  ]);
  /** Дах (зона 0) складено — `Car.Roof`: клік перемикає (0x4c0f8b). */
  onRoof: ((down: boolean) => void) | null = null;
  /** У салоні. */
  inside = false;
  private insideT = -1e9;
  /** Наближення в салон 0…1. */
  zoom = 0;
  onEvent: ((e: GarageEvent) => void) | null = null;

  constructor(
    readonly car: CarScene,
    private extents: { hood: number; trunk: number } = { hood: GARAGE.hoodExtent, trunk: GARAGE.trunkExtent },
    /** `dooraxis` з `.tpg` (осі оригіналу); null — типова y. */
    private axis: readonly [number, number, number] | null = null,
    /** Стан даху на старті: `Car.Roof` ≠ 0 — складено (стан 255, 0x4bfdc0). */
    roofDown = false,
  ) {
    this.st[0] = car.roof && roofDown ? 255 : 0;
  }

  /** Є дах, що складається (зона 0 — лише з морфом каналу 1). */
  get hasRoof(): boolean {
    return !!this.car.roof;
  }

  cursor(zone: number): DoorCursor {
    if (this.inside) return 'zoomOut';
    if (zone === 0) return 'roof';
    if (zone === 1 || zone === 2) return this.flag[zone] ? 'zoomIn' : 'door';
    return 'lift';
  }

  click(zone: number, ticks: number): void {
    if (this.inside) {
      if (ticks - this.insideT <= GARAGE.cabinTicks) return;
      this.inside = false;
      this.insideT = ticks;
      this.flag[zone === 1 ? 1 : 2] = false;
      return;
    }
    if (this.anim[zone]) return;
    if (zone === 0) {
      if (!this.car.roof) return;
      const down = this.st[0] === 0;
      this.dir[0] = down ? 1 : -1;
      this.anim[0] = true;
      this.start[0] = ticks;
      this.onRoof?.(down);
      this.onEvent?.('roof');
      return;
    }
    if ((zone === 1 || zone === 2) && this.flag[zone]) {
      if (ticks - this.insideT <= GARAGE.cabinTicks) return;
      this.inside = true;
      this.insideT = ticks;
      return;
    }
    const opening = this.st[zone] === 0;
    if ((zone === 1 || zone === 2) && opening) this.flag[zone] = true;
    this.dir[zone] = opening ? 1 : -1;
    this.anim[zone] = true;
    this.start[zone] = ticks;
    if (zone === 3 || zone === 4) {
      const l = this.lid.get(zone === 3 ? 8 : 9)!;
      // Інтерполяція кришки, що ще триває, нового старту не приймає (0x439a00).
      if (ticks - l.t0 >= GARAGE.lidSeconds * 128) {
        l.from = l.now;
        l.to = opening ? (zone === 3 ? this.extents.hood : this.extents.trunk) : 0;
        l.t0 = ticks;
      }
    }
    if (opening) this.onEvent?.(`${KIND[zone]}Open` as GarageEvent);
  }

  /** Кадр: стани, кути суглобів, наближення. */
  update(ticks: number): void {
    for (let i = 0; i <= 4; i++) {
      if (!this.anim[i]) continue;
      const open = this.dir[i] > 0;
      const len =
        i === 0
          ? GARAGE.roofTicks
          : i <= 2 ? (open ? GARAGE.doorOpenTicks : GARAGE.doorCloseTicks) : i === 3 ? GARAGE.hoodTicks : open ? GARAGE.trunkOpenTicks : GARAGE.trunkCloseTicks;
      const n = Math.min(255, Math.floor(((ticks - this.start[i]) / len) * 255));
      this.st[i] = open ? n : 255 - n;
      if (n >= 255) {
        this.anim[i] = false;
        if (!open && i > 0) this.onEvent?.(`${KIND[i]}Shut` as GarageEvent);
      }
    }
    const roof = this.car.roof;
    if (roof) {
      roof.set(this.st[0] / 255);
      if (this.car.hatchExtent) turnJoint(this.car, HATCH_JOINT, 'x', hatchTurns((roof.frames * this.st[0]) / 255, roof.frames, this.car.hatchExtent));
    }
    // Вісь дверей зони 2 — дзеркальна за x (0x43c830).
    const ax = this.axis;
    turnJoint(this.car, 6, ax ?? 'y', (this.st[1] / 255) * GARAGE.doorTurns);
    turnJoint(this.car, 7, ax ? [-ax[0], ax[1], ax[2]] : 'y', (-this.st[2] / 255) * GARAGE.doorTurns);
    for (const [j, l] of this.lid) {
      const p = Math.min(1, Math.max(0, (ticks - l.t0) / (GARAGE.lidSeconds * 128)));
      l.now = l.from + (l.to - l.from) * p;
      turnJoint(this.car, j, 'x', l.now);
    }
    const s = Math.min(1, Math.max(0, (ticks - this.insideT) / GARAGE.cabinTicks));
    this.zoom = this.inside ? s : 1 - s;
  }
}

/** Вісь дверей `dooraxis=x,y,z` з `[header]` `.tpg` (осі оригіналу); null — типова (0, 1, 0). */
export function doorAxis(header: ReadonlyMap<string, string> | undefined): [number, number, number] | null {
  const v = header?.get('dooraxis')?.split(',').map(Number);
  return v && v.length === 3 && v.every(Number.isFinite) && Math.hypot(...v) > 0 ? [v[0], v[1], v[2]] : null;
}

/** `hoodextent` / `trunkextent` з `[header]` `.tpg` (оберти; без них — типові). */
export function doorExtents(header: ReadonlyMap<string, string> | undefined): { hood: number; trunk: number } {
  const num = (k: string, d: number) => {
    const v = Number(header?.get(k));
    return Number.isFinite(v) && header?.has(k) ? v : d;
  };
  return { hood: num('hoodextent', GARAGE.hoodExtent), trunk: num('trunkextent', GARAGE.trunkExtent) };
}
