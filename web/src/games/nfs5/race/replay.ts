/**
 * Повтори заїздів (Docs/nfs5/driving.md «Повтори»): запис стану машин щокроку фізики (1/32 с) і програвання без
 * фізики. Кадр машини квантовано в цілі (канали нижче), кожен канал — дельти між кроками, усе разом стиснено
 * `deflate-raw` (CompressionStream; немає — без стиснення). Сховище — IndexedDB `nfs5.replays` (байти) і список у
 * localStorage `nfs5.replays.v1` (метадані для меню), не більше REPLAY_MAX повторів і REPLAY_BYTES байтів разом.
 */

/** Канали кадру машини: ім'я → масштаб квантування (ціле = round(значення × масштаб)). */
export const REPLAY_CHANNELS = [
  ['x', 100], ['y', 100], ['z', 100], // позиція, см
  ['qx', 32767], ['qy', 32767], ['qz', 32767], ['qw', 32767], // орієнтація
  ['vx', 100], ['vy', 100], ['vz', 100], // швидкість, см/с (частинки, звук)
  ['yaw', 1000], // курс (камери)
  ['steer', 1000], // кут коліс
  ['throttle', 100], // газ (звук двигуна)
  ['spinF', 1000], ['spinR', 1000], // оберт передніх/задніх коліс, рад (за модулем 2π)
  ['rpm', 1], ['gear', 1], ['flags', 1], // flags: 1 — гальмо, 2 — ручне гальмо
] as const;
export type ReplayChannel = (typeof REPLAY_CHANNELS)[number][0];
export type ReplayFrame = Record<ReplayChannel, number>;
const NCH = REPLAY_CHANNELS.length;

/** Що потрібно, щоб відтворити сцену: параметри заїзду (як в адресі їзди) і машини. */
export interface ReplayHeader {
  version: 1;
  /** Параметри адреси їзди (track, car, style, color, reverse, opponents, opponentCars, …) — сцену будує drive.ts. */
  params: Record<string, string>;
  /** Кількість машин (гравець — 0, далі суперники в порядку `opponents`). */
  cars: number;
  /** Кількість кроків (1/32 с). */
  ticks: number;
  /** Час гравця на фініші, с (немає — не фінішував). */
  finish: number | null;
}

export interface ReplayMeta {
  id: string;
  date: number;
  track: string;
  car: string;
  reverse: boolean;
  /** Тривалість, с. */
  duration: number;
  finish: number | null;
  /** Розмір запису, Б. */
  bytes: number;
  /** Ім'я гравця (профіль меню) і місце на фініші — для рядка списку; немає — не відомо. */
  player?: string;
  place?: number;
  /** Параметри адреси заїзду (як `ReplayHeader.params`) — адреса програвання: `replayUrl(meta)`. */
  params: Record<string, string>;
}

/** Адреса програвання повтору: параметри заїзду + `replay=<id>` (відносно сторінки гри). */
export function replayUrl(m: Pick<ReplayMeta, 'id' | 'params'>): string {
  return `?${new URLSearchParams({ ...m.params, mode: 'drive', replay: m.id })}`;
}

export const REPLAY_MAX = 10;
export const REPLAY_BYTES = 24 * 1024 * 1024;
/** Найдовший запис, кроків (15 хв): далі не пишемо. */
export const REPLAY_MAX_TICKS = 32 * 60 * 15;
export const REPLAY_LIST_KEY = 'nfs5.replays.v1';

const TWO_PI = Math.PI * 2;
const wrap = (a: number) => a - Math.floor(a / TWO_PI) * TWO_PI;

/** Запис: `push(кадри всіх машин)` щокроку, `finish()` — заголовок і стиснені байти. */
export class ReplayRecorder {
  /** Канали × машини, послідовно по кроках: data[(ch * cars + car)][tick]. */
  private readonly data: Int32Array[];
  ticks = 0;
  constructor(readonly cars: number, private readonly maxTicks = REPLAY_MAX_TICKS) {
    this.data = Array.from({ length: NCH * cars }, () => new Int32Array(1024));
  }
  get full(): boolean {
    return this.ticks >= this.maxTicks;
  }
  push(frames: ReplayFrame[]): void {
    if (this.full) return;
    const t = this.ticks;
    if (t >= this.data[0].length) {
      for (let i = 0; i < this.data.length; i++) {
        const n = new Int32Array(this.data[i].length * 2);
        n.set(this.data[i]);
        this.data[i] = n;
      }
    }
    for (let c = 0; c < this.cars; c++) {
      const f = frames[c];
      for (let k = 0; k < NCH; k++) {
        const [name, scale] = REPLAY_CHANNELS[k];
        let v = f[name];
        if (name === 'spinF' || name === 'spinR') v = wrap(v);
        this.data[k * this.cars + c][t] = Math.round(v * scale);
      }
    }
    this.ticks++;
  }
  /** Канали, дельта-кодовані (перший крок — як є), в одному Int32Array. */
  encode(): Int32Array {
    const n = this.ticks;
    const out = new Int32Array(this.data.length * n);
    this.data.forEach((ch, i) => {
      let prev = 0;
      for (let t = 0; t < n; t++) {
        out[i * n + t] = ch[t] - prev;
        prev = ch[t];
      }
    });
    return out;
  }
}

/** Розкодований запис: кадр машини на кроці (з інтерполяцією між кроками — `frame(car, t, a)`). */
export class ReplayData {
  private readonly ch: Int32Array;
  constructor(readonly header: ReplayHeader, deltas: Int32Array) {
    const n = header.ticks;
    this.ch = new Int32Array(deltas.length);
    for (let i = 0; i < deltas.length / Math.max(1, n); i++) {
      let acc = 0;
      for (let t = 0; t < n; t++) {
        acc += deltas[i * n + t];
        this.ch[i * n + t] = acc;
      }
    }
  }
  get ticks(): number {
    return this.header.ticks;
  }
  /** Значення каналу `k` машини `car` на кроці `t` (обрізається в межі запису). */
  value(k: number, car: number, t: number): number {
    const n = this.header.ticks;
    const tt = Math.max(0, Math.min(n - 1, t));
    return this.ch[(k * this.header.cars + car) * n + tt] / REPLAY_CHANNELS[k][1];
  }
  frame(car: number, t: number): ReplayFrame {
    const f = {} as ReplayFrame;
    for (let k = 0; k < NCH; k++) f[REPLAY_CHANNELS[k][0]] = this.value(k, car, t);
    return f;
  }
}

// --- Байти: [u32 довжина JSON-заголовка][JSON][Int32 дельти], усе після магії стиснено. ---
const MAGIC = 0x4c50524e; // 'NRPL'

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream as unknown as TransformStream<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function packReplay(header: ReplayHeader, deltas: Int32Array): Promise<Uint8Array> {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const raw = new Uint8Array(4 + json.length + deltas.byteLength);
  new DataView(raw.buffer).setUint32(0, json.length, true);
  raw.set(json, 4);
  raw.set(new Uint8Array(deltas.buffer, deltas.byteOffset, deltas.byteLength), 4 + json.length);
  const zip = typeof CompressionStream !== 'undefined';
  const body = zip ? await pipe(raw, new CompressionStream('deflate-raw')) : raw;
  const out = new Uint8Array(8 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, MAGIC, true);
  v.setUint32(4, zip ? 1 : 0, true);
  out.set(body, 8);
  return out;
}

export async function unpackReplay(bytes: Uint8Array): Promise<ReplayData> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0, true) !== MAGIC) throw new Error('повтор: не той формат');
  const body = bytes.subarray(8);
  const raw = v.getUint32(4, true) ? await pipe(body, new DecompressionStream('deflate-raw')) : body;
  const rv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const jl = rv.getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + jl))) as ReplayHeader;
  const d = raw.slice(4 + jl);
  return new ReplayData(header, new Int32Array(d.buffer, d.byteOffset, d.byteLength >> 2));
}

// --- Сховище ---
const DB = 'nfs5.replays';
const STORE = 'replays';

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((res, rej) => {
        const req = f(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      }),
  );
}

/**
 * Список повторів (найновіші першими) — синхронно з localStorage. Модуль легкий (без three.js і рушія): меню
 * імпортує його напряму.
 */
export function listReplays(): ReplayMeta[] {
  try {
    const v = JSON.parse(localStorage.getItem(REPLAY_LIST_KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function writeList(l: ReplayMeta[]) {
  try {
    localStorage.setItem(REPLAY_LIST_KEY, JSON.stringify(l));
  } catch {
    /* приватний режим */
  }
}

/** Зберегти повтор; найстаріші — геть, щоб умістилось у REPLAY_MAX і REPLAY_BYTES. */
export async function saveReplay(meta: Omit<ReplayMeta, 'id' | 'bytes'>, bytes: Uint8Array): Promise<ReplayMeta> {
  const m: ReplayMeta = { ...meta, id: `r${meta.date.toString(36)}`, bytes: bytes.length };
  await tx('readwrite', (s) => s.put(bytes, m.id));
  const list = [m, ...listReplays().filter((x) => x.id !== m.id)];
  let total = 0;
  const keep: ReplayMeta[] = [];
  for (const x of list) {
    if (keep.length < REPLAY_MAX && total + x.bytes <= REPLAY_BYTES) {
      keep.push(x);
      total += x.bytes;
    } else await tx('readwrite', (s) => s.delete(x.id)).catch(() => undefined);
  }
  writeList(keep);
  return m;
}

/** Список без записів, байтів яких немає в IndexedDB (почищений список зберігається). */
export async function refreshReplays(): Promise<ReplayMeta[]> {
  const list = listReplays();
  const keys = await tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys()).catch(() => null);
  if (!keys) return list;
  const have = new Set(keys.map(String));
  const keep = list.filter((m) => have.has(m.id));
  if (keep.length !== list.length) writeList(keep);
  return keep;
}

export async function loadReplay(id: string): Promise<ReplayData | null> {
  const b = await tx<Uint8Array | undefined>('readonly', (s) => s.get(id) as IDBRequest<Uint8Array | undefined>).catch(() => undefined);
  return b ? unpackReplay(b) : null;
}

export async function deleteReplay(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id)).catch(() => undefined);
  writeList(listReplays().filter((x) => x.id !== id));
}
