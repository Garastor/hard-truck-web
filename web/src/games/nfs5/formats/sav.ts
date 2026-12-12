/**
 * Профіль гравця NFS5 (`SaveData/<портрет><ім'я>.sav`, шаблон нового гравця — `XXDefXX.sav`). Реверс —
 * re/notes/nfs5/save.md (завантажувач 0x4de9b0, зберігач 0x4deda0). Числа — little-endian, рядки — C-рядки latin1.
 *
 * Файл — послідовність блоків «назва (C-рядок) + дані»; спільної довжини немає, кожен блок читає свій модуль:
 * - `Missions` — u32 розмір + образ `nfs5.fac` (34 × 0xF0) з результатами Factory Driver (`+0xE8` u16 виконано,
 *   `+0xEA/+0xEC/+0xEE` u16 результат — одиниці *не розібрано*);
 * - `PartsMarket` — u32 n + n × 0x168: склад деталей гравця (повні записи `nfs5.prt`);
 * - `Tournament` — «Еволюція»: u32 рік, i32 заїзд, i32 подія, u32 ера (0x209…0x20b), i32 заїзд і i32 подія в гонці,
 *   u32 «кар'єру завершено», u32 розмір + образ `nfs5.trn` (35 × 0xD40) з результатами заїздів і лічильниками;
 * - `PlayerInfo` — u32 n + n машин гаража, i32 гроші, u32 портрет (0…7, 8 — не вибрано), ім'я, мережеве ім'я,
 *   3 × u8 «вступ показано» (кар'єра, вітання й перше завдання Factory Driver), 8 × u32 власні кольори ARGB;
 * - `TrackRecords` — без даних (рекорди — окремий `SaveData/nfs5.trk`);
 * - `UsedCarMarket` — u32 n, u32 рік, n машин ринку;
 * - `Personalities` — u32 n + n × u16 водії `nfs5.per` останнього відбору суперників;
 * - `Knockout` — 0x84 Б стану серії нокауту;
 * - `CDPlayer` — u32 n + n × u32 номери пісень;
 * - `accessor` — u32 розмір, далі записи «ім'я + значення» за зростанням імені (strcmp); формат значення задає клас
 *   аксесора, у файлі його немає — розбір перебором із поверненням (як у зонді реверсу).
 *
 * Машина (`0x4ee6a0`/`0x4ee8d0`): 0x758 Б образу (+4…+0x674 — копія запису `nfs5.car`; поля — `carInfo`), u32 кількість
 * заводських деталей, u32 кількість встановлених, далі пари {i32 номер `nfs5.prt`, f32 пошкодження}.
 *
 * `writeSav(parseSav(f))` дає ті самі байти (golden-тест) — на цьому стоїть експорт профілю порту в оригінал.
 */

export const SAV_CAR_IMAGE = 0x758;
export const SAV_PART = 0x168;
export const SAV_KNOCKOUT = 0x84;
export const SAV_FAC_RECORD = 0xf0;
export const SAV_TRN_RECORD = 0xd40;

export interface SavPart {
  id: number;
  damage: number;
}

export interface SavCar {
  /** 0x758 Б образу об'єкта машини. */
  image: Uint8Array;
  stock: SavPart[];
  installed: SavPart[];
}

export interface SavTournament {
  year: number;
  race: number;
  event: number;
  era: number;
  raceNow: number;
  eventNow: number;
  finished: number;
  /** Образ `nfs5.trn` з результатами. */
  image: Uint8Array;
}

export interface SavPlayer {
  cars: SavCar[];
  money: number;
  portrait: number;
  name: string;
  netName: string;
  careerIntro: number;
  factWelcome: number;
  factFirst: number;
  /** 8 власних кольорів ARGB. */
  colors: number[];
}

export type AccessorKind = 'int' | 'none' | 'colour' | 'str' | 'ctrl' | 'deadzone' | 'charvect' | 'opponents';

export interface SavAccessor {
  name: string;
  kind: AccessorKind;
  /** Байти значення як у файлі. */
  value: Uint8Array;
}

export interface Sav {
  /** Порядок блоків у файлі (для запису). */
  order: string[];
  /** Образ `nfs5.fac` з результатами. */
  missions: Uint8Array;
  parts: Uint8Array[];
  tournament: SavTournament;
  player: SavPlayer;
  used: { year: number; cars: SavCar[] };
  personalities: number[];
  knockout: Uint8Array;
  cd: number[];
  accessors: SavAccessor[];
}

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

class Reader {
  p = 0;
  readonly v: DataView;
  constructor(readonly b: Uint8Array, readonly end = b.length) {
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  need(n: number): void {
    if (this.p + n > this.end) throw new RangeError(`sav: кінець даних @${this.p}`);
  }
  u8(): number {
    this.need(1);
    return this.b[this.p++];
  }
  u16(): number {
    this.need(2);
    const x = this.v.getUint16(this.p, true);
    this.p += 2;
    return x;
  }
  u32(): number {
    this.need(4);
    const x = this.v.getUint32(this.p, true);
    this.p += 4;
    return x;
  }
  i32(): number {
    this.need(4);
    const x = this.v.getInt32(this.p, true);
    this.p += 4;
    return x;
  }
  f32(): number {
    this.need(4);
    const x = this.v.getFloat32(this.p, true);
    this.p += 4;
    return x;
  }
  raw(n: number): Uint8Array {
    this.need(n);
    const x = this.b.slice(this.p, this.p + n);
    this.p += n;
    return x;
  }
  cstr(): string {
    let e = this.p;
    while (e < this.end && this.b[e] !== 0) e++;
    if (e >= this.end) throw new RangeError('sav: рядок без нуля');
    const s = latin1(this.b.subarray(this.p, e));
    this.p = e + 1;
    return s;
  }
}

class Writer {
  private buf = new Uint8Array(1 << 16);
  private v = new DataView(this.buf.buffer);
  p = 0;
  private room(n: number): void {
    if (this.p + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.p + n) size *= 2;
    const nb = new Uint8Array(size);
    nb.set(this.buf.subarray(0, this.p));
    this.buf = nb;
    this.v = new DataView(nb.buffer);
  }
  u8(x: number): void {
    this.room(1);
    this.buf[this.p++] = x & 255;
  }
  u16(x: number): void {
    this.room(2);
    this.v.setUint16(this.p, x, true);
    this.p += 2;
  }
  u32(x: number): void {
    this.room(4);
    this.v.setUint32(this.p, x >>> 0, true);
    this.p += 4;
  }
  i32(x: number): void {
    this.room(4);
    this.v.setInt32(this.p, x | 0, true);
    this.p += 4;
  }
  f32(x: number): void {
    this.room(4);
    this.v.setFloat32(this.p, x, true);
    this.p += 4;
  }
  raw(b: Uint8Array): void {
    this.room(b.length);
    this.buf.set(b, this.p);
    this.p += b.length;
  }
  /** C-рядок latin1; символи поза latin1 — «?». */
  cstr(s: string): void {
    for (const ch of s) this.u8(ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 63);
    this.u8(0);
  }
  bytes(): Uint8Array {
    return this.buf.slice(0, this.p);
  }
}

function readCar(r: Reader): SavCar {
  const image = r.raw(SAV_CAR_IMAGE);
  const nStock = r.u32();
  const nInst = r.u32();
  if (nStock + nInst > 4096) throw new RangeError('sav: забагато деталей');
  const part = () => ({ id: r.i32(), damage: r.f32() });
  const stock = Array.from({ length: nStock }, part);
  const installed = Array.from({ length: nInst }, part);
  return { image, stock, installed };
}

function writeCar(w: Writer, c: SavCar): void {
  w.raw(c.image);
  w.u32(c.stock.length);
  w.u32(c.installed.length);
  for (const p of [...c.stock, ...c.installed]) {
    w.i32(p.id);
    w.f32(p.damage);
  }
}

/** Поля образу машини (0x758 Б), які потрібні порту. */
export interface SavCarInfo {
  /** Номер запису `nfs5.car` (+4). */
  id: number;
  name: string;
  /** Рік моделі (+4 + 0x1F8). */
  year: number;
  /** Кольори ARGB: кузов, салон, смуга 1, смуга 2. */
  ext: number;
  int: number;
  s1: number;
  s2: number;
  /** Пакет смуг 0…7, гоночний номер (−1 — без). */
  pkg: number;
  decal: number;
  asking: number;
  mileage: number;
  wins: number;
  /** Ціна купівлі. */
  paid: number;
  /** 10 зон пошкодження вигляду. */
  zones: number[];
  /** 17 налаштувань гаража (FDownForce…Gear7). */
  setup: number[];
}

export function carInfo(c: SavCar): SavCarInfo {
  const v = new DataView(c.image.buffer, c.image.byteOffset, c.image.byteLength);
  const u = (o: number) => v.getUint32(o, true);
  let e = 6;
  while (e < 0x38 && c.image[e]) e++;
  return {
    id: v.getUint16(4, true),
    name: latin1(c.image.subarray(6, e)),
    year: u(4 + 0x1f8),
    ext: u(0x674), int: u(0x678), s1: u(0x67c), s2: u(0x680), pkg: u(0x684), decal: v.getInt32(0x688, true),
    asking: u(0x68c), mileage: u(0x698), wins: u(0x69c), paid: u(0x6a4),
    zones: Array.from({ length: 10 }, (_, k) => v.getFloat32(0x6a8 + 4 * k, true)),
    setup: Array.from({ length: 17 }, (_, k) => v.getFloat32(0x6d0 + 4 * k, true)),
  };
}

/** Значення аксесора за видом (розміри — re/notes/nfs5/save.md). Повертає кінець значення або кидає RangeError. */
function skipValue(r: Reader, kind: AccessorKind): void {
  switch (kind) {
    case 'int':
      r.i32();
      return;
    case 'none':
      return;
    case 'colour':
      r.raw(8);
      return;
    case 'str':
      r.cstr();
      return;
    case 'ctrl':
      r.raw(0x18);
      return;
    case 'deadzone':
      r.raw(0x44);
      return;
    case 'charvect': {
      const n = r.u32();
      if (n > 1000) throw new RangeError('charvect');
      for (let i = 0; i < n; i++) r.cstr();
      r.i32();
      return;
    }
    case 'opponents':
      r.i32();
      for (let i = 0; i < 7; i++) readCar(r);
      return;
  }
}

const KINDS: AccessorKind[] = ['int', 'none', 'colour', 'str', 'ctrl', 'deadzone', 'charvect', 'opponents'];

/** Ім'я аксесора: ASCII-ідентифікатор до 64 символів. */
function nameAt(b: Uint8Array, p: number, end: number): { name: string; next: number } | null {
  let e = p;
  while (e < end && b[e] !== 0 && e - p <= 64) e++;
  if (e >= end || b[e] !== 0 || e === p || e - p > 64) return null;
  const c0 = b[p];
  if (!((c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122))) return null;
  for (let i = p; i < e; i++) if (b[i] <= 32 || b[i] >= 127) return null;
  return { name: latin1(b.subarray(p, e)), next: e + 1 };
}

/** strcmp для ASCII-імен. */
const before = (a: string, b: string) => a < b;

function readAccessors(r: Reader): SavAccessor[] {
  const size = r.u32();
  const start = r.p;
  const end = start + size;
  if (end > r.end) throw new RangeError('sav: accessor за межами файлу');
  const out: SavAccessor[] = [];
  // Перебір із поверненням ітеративно (записів сотні — рекурсія завглибшки сотні рівнів допустима, але стек — явний).
  const stack: { at: number; k: number; prev: string | null; name: string; next: number }[] = [];
  let at = start;
  let prev: string | null = null;
  let k = 0;
  for (;;) {
    if (at === end) break;
    const nm = nameAt(r.b, at, end);
    let ok = false;
    if (nm && (prev === null || before(prev, nm.name))) {
      const kinds = nm.name === 'Comms.IPList' || nm.name === 'Comms.PhoneList' ? ['charvect' as AccessorKind, ...KINDS.filter((x) => x !== 'charvect')] : KINDS;
      for (; k < kinds.length; k++) {
        const rr = new Reader(r.b, end);
        rr.p = nm.next;
        try {
          skipValue(rr, kinds[k]);
        } catch {
          continue;
        }
        stack.push({ at, k, prev, name: nm.name, next: rr.p });
        out.push({ name: nm.name, kind: kinds[k], value: r.b.slice(nm.next, rr.p) });
        prev = nm.name;
        at = rr.p;
        k = 0;
        ok = true;
        break;
      }
    }
    if (ok) continue;
    // Повернення: попередній запис — наступний вид.
    const top = stack.pop();
    if (!top) throw new RangeError('sav: accessor не розбирається');
    out.pop();
    at = top.at;
    prev = top.prev;
    k = top.k + 1;
  }
  r.p = end;
  return out;
}

export function parseSav(b: Uint8Array): Sav {
  const r = new Reader(b);
  const s: Partial<Sav> & { order: string[] } = { order: [] };
  while (r.p < b.length) {
    const name = r.cstr();
    s.order.push(name);
    switch (name) {
      case 'Missions':
        s.missions = r.raw(r.u32());
        break;
      case 'PartsMarket': {
        const n = r.u32();
        s.parts = Array.from({ length: n }, () => r.raw(SAV_PART));
        break;
      }
      case 'Tournament': {
        const t = { year: r.u32(), race: r.i32(), event: r.i32(), era: r.u32(), raceNow: r.i32(), eventNow: r.i32(), finished: r.u32() };
        s.tournament = { ...t, image: r.raw(r.u32()) };
        break;
      }
      case 'PlayerInfo': {
        const n = r.u32();
        const cars = Array.from({ length: n }, () => readCar(r));
        s.player = {
          cars, money: r.i32(), portrait: r.u32(), name: r.cstr(), netName: r.cstr(),
          careerIntro: r.u8(), factWelcome: r.u8(), factFirst: r.u8(), colors: Array.from({ length: 8 }, () => r.u32()),
        };
        break;
      }
      case 'TrackRecords':
        break;
      case 'UsedCarMarket': {
        const n = r.u32();
        const year = r.u32();
        s.used = { year, cars: Array.from({ length: n }, () => readCar(r)) };
        break;
      }
      case 'Personalities': {
        const n = r.u32();
        s.personalities = Array.from({ length: n }, () => r.u16());
        break;
      }
      case 'Knockout':
        s.knockout = r.raw(SAV_KNOCKOUT);
        break;
      case 'CDPlayer': {
        const n = r.u32();
        s.cd = Array.from({ length: n }, () => r.u32());
        break;
      }
      case 'accessor':
        s.accessors = readAccessors(r);
        break;
      default:
        throw new Error(`sav: невідомий блок «${name}» @${r.p - name.length - 1}`);
    }
  }
  for (const k of ['missions', 'parts', 'tournament', 'player', 'used', 'personalities', 'knockout', 'cd', 'accessors'] as const) {
    if (s[k] === undefined) throw new Error(`sav: немає блоку ${k}`);
  }
  return s as Sav;
}

export function writeSav(s: Sav): Uint8Array {
  const w = new Writer();
  for (const name of s.order) {
    w.cstr(name);
    switch (name) {
      case 'Missions':
        w.u32(s.missions.length);
        w.raw(s.missions);
        break;
      case 'PartsMarket':
        w.u32(s.parts.length);
        s.parts.forEach((p) => w.raw(p));
        break;
      case 'Tournament': {
        const t = s.tournament;
        w.u32(t.year);
        w.i32(t.race);
        w.i32(t.event);
        w.u32(t.era);
        w.i32(t.raceNow);
        w.i32(t.eventNow);
        w.u32(t.finished);
        w.u32(t.image.length);
        w.raw(t.image);
        break;
      }
      case 'PlayerInfo': {
        const p = s.player;
        w.u32(p.cars.length);
        p.cars.forEach((c) => writeCar(w, c));
        w.i32(p.money);
        w.u32(p.portrait);
        w.cstr(p.name);
        w.cstr(p.netName);
        w.u8(p.careerIntro);
        w.u8(p.factWelcome);
        w.u8(p.factFirst);
        p.colors.forEach((c) => w.u32(c));
        break;
      }
      case 'TrackRecords':
        break;
      case 'UsedCarMarket':
        w.u32(s.used.cars.length);
        w.u32(s.used.year);
        s.used.cars.forEach((c) => writeCar(w, c));
        break;
      case 'Personalities':
        w.u32(s.personalities.length);
        s.personalities.forEach((x) => w.u16(x));
        break;
      case 'Knockout':
        w.raw(s.knockout);
        break;
      case 'CDPlayer':
        w.u32(s.cd.length);
        s.cd.forEach((x) => w.u32(x));
        break;
      case 'accessor': {
        const body = new Writer();
        for (const a of s.accessors) {
          body.cstr(a.name);
          body.raw(a.value);
        }
        const bytes = body.bytes();
        w.u32(bytes.length);
        w.raw(bytes);
        break;
      }
      default:
        throw new Error(`sav: невідомий блок «${name}»`);
    }
  }
  return w.bytes();
}

/** Ціле значення аксесора `name` (вид `int`) чи null. */
export function accessorInt(s: Sav, name: string): number | null {
  const a = s.accessors.find((x) => x.name === name && x.kind === 'int');
  return a ? new DataView(a.value.buffer, a.value.byteOffset, 4).getInt32(0, true) : null;
}
