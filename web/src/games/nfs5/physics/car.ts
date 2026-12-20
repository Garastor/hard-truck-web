/**
 * Рух машини NFS5 за оригіналом (`Porsche.exe` `0x49f160` і довкола; re/notes/nfs5/drive.md): фіксований крок 1/32 с,
 * без пружин — кожне колесо має «межу зчеплення» (частку ваги з перенесенням), шини дають бічну силу за кутом
 * ковзання й поздовжню за запитом тяги/гальм, обидві обрізає коло тертя. Рискання — від різниці сил осей і боків.
 * Вертикаль кінематична: машина лягає на площину під колесами, у повітрі — гравітація ×1,16. Тангаж і крен кузова —
 * лише для вигляду. Усі «сили» тут — прискорення, м/с² (як в оригіналі).
 *
 * Система — сцена Three.js: y угору, перед машини +z локально, ліво +x; рискання ψ додатне — поворот уліво.
 * Позиція `pos` — середина між центрами коліс. Власні рішення (там, де реверс не дав чисел) позначено `ГІПОТЕЗА`.
 */
import { WALL_STRIDE, type Ground, type GroundHit, type Walls } from './ground';
import { torqueAt, type CarSpec } from './params';
import { Damage } from './damage';

/** Крок фізики оригіналу, с. */
export const STEP = 1 / 32;
const G = 9.8;
/** Гравітація в повітрі: 9,8 × `car+0x84` (1,16). */
const AIR_G = 9.8 * 1.16;
/** Пружність удару об землю за поверхнями (`0x5d0b98`, 16 чисел з Porsche.exe). */
const BOUNCE = [0.5, 0.4, 0.7, 0.6, 0.5, 0.6, 0.5, 0.4, 0.7, 0.6, 0.5, 0.25, 0.5, 0.4, 0.4, 0.1];
/**
 * Перекинута машина: скільки чекати, поки гра поставить її на дорогу (`0x40f740`, лічильник `car+0x1100` = 192 виклики).
 * ГІПОТЕЗА: частота виклику невідома; запис 202240 — від up_y < 0,1 (58,33 с) до скидання (60,81 с) ≈ 2,5 с.
 */
export const OVERTURN_WAIT = 2.5;
/** Межа кутової швидкості кузова твердого тіла: ±0,75 об/с на вісь (`0x4964d0`, `0x5b260c`). */
const OMEGA_MAX = 0.75 * 2 * Math.PI;
/** 1/256 оберту в радіанах — одиниця кутів оригіналу. */
const UNIT = (2 * Math.PI) / 256;
/** Крок інтегрування рискання (1/48; в «аркадному» режимі 1/32) і перевід кутової швидкості гри в рад/с. */
const YAW_DT = 1 / 48;
const YAW_RAD = 6.4;
/** Підгазовка при пониженні (передача 2…6 оригіналу = 1-а…5-а), об/тік. */
const BLIP = [250, 200, 175, 150, 125];
/**
 * Множник зчеплення за поверхнею (суха таблиця `0x5d0d50`, рядок на тип поверхні 0…11: вуличні, дощові, гоночні
 * шини; 12+ — 1). Мокра `0x5d0e4c` — та сама з переставленими «вуличні ↔ дощові» (див. `surfaceGrip`).
 * Типи (назви за текстурами — ГІПОТЕЗА): 1 асфальт, 2 гравій, 3 трава, 4 бруківка, 5 ґрунтовка, 6 вода, 7 настил,
 * 8 лід, 9 сніг.
 */
const SURFACE_GRIP = [
  [0.5, 0.5, 0.5], [1.0, 0.9, 1.1], [0.85, 0.9, 0.85], [0.7, 0.775, 0.625], [0.95, 0.9, 1.05], [0.85, 0.875, 0.8],
  [0.7, 0.8, 0.6], [0.9, 0.9, 1.0], [0.6, 0.75, 0.5], [0.675, 0.75, 0.6], [0.85, 0.8, 0.95], [0.9, 0.85, 0.9],
];

/**
 * Множник зчеплення колеса (`0x4a1900`): поверхня під колесом (молодші 4 біти), клас шин 0 вуличні / 1 дощові /
 * 2 гоночні; мокро — таблиця з переставленими класами 0 ↔ 1. Суперникам гра сама міняє шини під погоду: у дощ
 * вуличні → дощові, на сухому дощові → вуличні.
 */
export function surfaceGrip(surface: number, tireClass: number, wet: boolean, ai: boolean): number {
  let c = tireClass;
  if (ai && wet && c === 0) c = 1;
  if (ai && !wet && c === 1) c = 0;
  if (wet && c < 2) c = 1 - c;
  return SURFACE_GRIP[surface & 15]?.[c] ?? 1;
}

export interface CarControls {
  steer: number; // −1 ліво … 1 право
  throttle: number; // 0…1
  brake: number; // 0…1
  handbrake: boolean;
}

export interface WheelState {
  /** Хід колеса відносно кузова, м (+ — угору в арку); для вигляду (`car+0x820`). */
  compression: number;
  contact: boolean;
  /** Кутова швидкість, рад/с, і кут повороту колеса (для анімації). */
  omega: number;
  spin: number;
  /** Межа зчеплення, м/с² (частка ваги з перенесенням). */
  load: number;
  /** Сили колеса минулого тіку в системі машини, м/с²: уліво й уперед (для телеметрії й звірки). */
  fLat: number;
  fLong: number;
  /** Ковзання 0…1 (для диму й вереску, `+0xb8`), кут ковзання в 1/256 оберту. */
  slip: number;
  slipAngle: number;
  material: number;
  /** Тип поверхні під колесом (`колесо+0x88`; ground.ts `GroundHit.surface`). */
  surface: number;
  /** Юз (колесо заблоковане). */
  locked: boolean;
}

/**
 * Решта стану руху, крім місця, повороту, швидкості, рискання, обертів двигуна й кута коліс: з нею крок фізики йде далі
 * так само, як у власника машини (мережева гра: передбачення чужої машини, net/predict.ts).
 */
export interface CarMotion {
  controls: CarControls;
  steerUnits: number;
  gear: number;
  shiftTicks: number;
  shiftUp: boolean;
  fromNeutral: boolean;
  cut: number;
  /** Кінематика: тангаж і крен, об/с; тверде тіло (`free`): ω навколо x і z світу, рад/с. */
  rates: [number, number];
  lastLat: number;
  lastLong: number;
  dc4: number;
  dc8: number;
  gravityK: number;
  clearance: number;
  /** Дорога під машиною минулого тіку відносно `pos.y`, м; null — не було. */
  road: number | null;
  load: [number, number, number, number];
  wheelAir: [boolean, boolean, boolean, boolean];
  automatic: boolean;
  abs: boolean;
  traction: boolean;
  held: boolean;
  finished: boolean;
  free: boolean;
  stalled: boolean;
  onGround: boolean;
  rearAir: boolean;
}

export function emptyMotion(): CarMotion {
  return {
    controls: { steer: 0, throttle: 0, brake: 0, handbrake: false }, steerUnits: 0, gear: 1, shiftTicks: 0, shiftUp: true, fromNeutral: false, cut: 0,
    rates: [0, 0], lastLat: 0, lastLong: 0, dc4: 0, dc8: 0, gravityK: 1, clearance: 0, road: null, load: [0, 0, 0, 0],
    wheelAir: [false, false, false, false], automatic: true, abs: true, traction: true, held: false, finished: false, free: false, stalled: false,
    onGround: true, rearAir: false,
  };
}

type Quat = [number, number, number, number];

/** Кватерніон з ортонормованого базису (стовпці — осі x, y, z тіла у світі). */
function quatFromBasis(x: number[], y: number[], z: number[]): Quat {
  const m00 = x[0], m01 = y[0], m02 = z[0];
  const m10 = x[1], m11 = y[1], m12 = z[1];
  const m20 = x[2], m21 = y[2], m22 = z[2];
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  const l = Math.hypot(...q);
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

const clamp = (x: number, m: number): number => Math.max(-m, Math.min(m, x));

function normQuat(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

/** y-складова вектора (x, y, z), поверненого кватерніоном q. */
function rotY(q: Quat, x: number, y: number, z: number): number {
  const [qx, qy, qz, qw] = q;
  // t = 2·(q.xyz × v); v' = v + w·t + q.xyz × t
  const tx = 2 * (qy * z - qz * y), tz = 2 * (qx * y - qy * x);
  return y + qw * 2 * (qz * x - qx * z) + (qz * tx - qx * tz);
}

/** Поворот вектора кватерніоном. */
function rotVec(q: Quat, x: number, y: number, z: number): [number, number, number] {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  return [x + qw * tx + (qy * tz - qz * ty), y + qw * ty + (qz * tx - qx * tz), z + qw * tz + (qx * ty - qy * tx)];
}

function mulQuat(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** Наближений модуль швидкості гри: `max + 0,25·min` (`car+0x35c`). */
const approxLen = (a: number, b: number) => {
  const x = Math.abs(a), y = Math.abs(b);
  return Math.max(x, y) + 0.25 * Math.min(x, y);
};

/** Робочі місця для перевірки дороги під точками кузова (стіни). */
const wallCache = { elem: -1 };
/** Дорога далі від машини за висотою — інший ярус, м (`0x5b2404`). */
const LEVEL_GAP = 4;
const wallHit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };

export class Car {
  /** Середина між центрами коліс, світ. */
  readonly pos = [0, 0, 0];
  readonly vel = [0, 0, 0];
  /** Рискання (рад; 0 — уперед +z) і його швидкість, рад/с. */
  yaw = 0;
  yawRate = 0;
  /** Орієнтація кузова (з площиною дороги, тангажем і креном) — для вигляду й камер. */
  q: Quat = [0, 0, 0, 1];
  /** Стан попереднього кроку — для плавного малювання між тіками 32 Гц. */
  readonly prevPos = [0, 0, 0];
  prevQ: Quat = [0, 0, 0, 1];
  readonly wheels: WheelState[];
  /** Передача: −1 — задня, 0 — нейтраль, 1…n. */
  gear = 1;
  rpm = 0;
  /** Скільки разів машину переставляли (`place`): мережа показує це стрибком (net/state.ts `FLAG_PLACED`). */
  placed = 0;
  /** Кермо в одиницях гри (±127, додатне — уліво) і кут передніх коліс, рад (додатний — уліво). */
  steerUnits = 0;
  steerAngle = 0;
  automatic = true;
  /**
   * До старту (відлік, тіки ≤ 448): машина стоїть на решітці, коробка на нейтралі — газ лише крутить оберти, кермо
   * повертає колеса; на старті (`held = false`) передача вмикається з тими обертами, що є (запис: 6400…7450 з повним
   * газом, 0 без газу).
   */
  held = false;
  private wasHeld = false;
  /** ABS (`cfg+0x24`) і антибукс (`cfg+0x20`) — з налаштувань заїзду. */
  abs = true;
  traction = true;
  /** Сила удару в стіну за останній крок (для звуку), м/с. */
  impact = 0;
  /** Пошкодження (physics/damage.ts); null — вимкнено. */
  damage: Damage | null = null;
  private ticks = 0;
  airTime = 0;
  onGround = true;
  /**
   * Задня вісь у повітрі (`DAT_00628f98 = 0` у `0x49f160`: обидва задні колеса з прапорцем `+0x83c` і просвіт > 0,05) —
   * двигун крутиться вільно, як на нейтралі (`0x49e440`): на трампліні з газом оберти ростуть до обмежувача.
   */
  rearAir = false;
  /**
   * Гравець перетнув фініш (`0x49dd20`: людина, `car+0xb50 > 1`): газ 0, гальмо до упору (`d80 = 0xff`), кермо
   * застигає там, де було на лінії (`d94` більше не наздоганяє введення), коробка не перемикається й задня не
   * вмикається (`d98 = 0` — педалі не міняються місцями). Знімає `place`.
   */
  finished = false;
  /**
   * Контакт цього тіку для іскор (`car+0x430`/`0x438`/`0x440`): стіна чи кузов об землю; null — не було. Точка — у
   * системі порту, м; поріг сили 1,5 — у того, хто малює.
   */
  spark: { x: number; y: number; z: number; force: number; kind: 'wall' | 'ground' } | null = null;
  readonly controls: CarControls = { steer: 0, throttle: 0, brake: 0, handbrake: false };
  /** Сумарні сили минулого тіку (бічна, поздовжня), м/с² — для перенесення ваги й кузова. */
  private lastLat = 0;
  private lastLong = 0;
  /** Перемикання: тіки, що лишилися, і напрям (1 — угору, −1 — униз). */
  private shiftTicks = 0;
  private shiftDir = 0;
  /** Перемикання з нейтралі (`car+0xd81 == 1`): оберти не скидаються. */
  private fromNeutral = false;
  /** Відсічка палива на обмежувачі, тіки. */
  private cut = 0;
  /** Відсічка обмежувача обертів зараз (звук двигуна грає її як повний газ, 0x4aa050). */
  get limiterCut(): boolean {
    return this.cut > 0;
  }
  /**
   * Кузов (`0x499a70`): `dc4`/`dc8` — згладжені поздовжнє й бічне прискорення (`car+0xdc4`/`0xdc8`, знак оригіналу:
   * бічне — вправо); тангаж і крен — кути відносно площини дороги, рад (+ тангаж — ніс униз, + крен — правий бік униз);
   * кутові швидкості тангажу й крену — оберти за секунду, як у `car+0x388`.
   */
  dc4 = 0;
  dc8 = 0;
  pitch = 0;
  roll = 0;
  private pitchRate = 0;
  private rollRate = 0;
  /**
   * Повна модель кузова й опори (`0x499a70`): гравець і суперники. false — спрощена машина (рівна площина під
   * колесами, кузов за нормаллю), лише для власних перевірок.
   */
  bodyMotion = true;
  /**
   * Тверде тіло (`0x496610` → `0x495f30`): нахилена машина (up·n < 0,939) торкається землі кузовом чи перекидається в
   * повітрі. Орієнтацію веде кватерніон і кутова швидкість `omega` (світ, рад/с), а не рискання/тангаж/крен.
   */
  free = false;
  readonly omega = [0, 0, 0];
  /** Двигун заглух: машина перевернулась (up·n < 0, `0x49bd40`); запускає його лише скидання на дорогу. */
  stalled = false;
  /** Лишилось до скидання перекинутої машини, с (0 — не перекинута). */
  private overturnLeft = 0;
  /** Перекинулась і сама не встала — час поставити на дорогу (`0x40f540`). */
  needsReset = false;
  /** Точки кузова для дотику з землею (локальні): низ 4 коліс і 4 кути даху. */
  private readonly bodyPts: [number, number, number][];
  /**
   * Вертикаль гравця (`0x49bd40` → `0x499a70` → `0x49a900`): висота дороги під машиною минулого тіку (`car+0x41c`),
   * множник гравітації `car+0x84`, просвіт `car+0x424` (м, + — над дорогою) і прапорці «колесо в повітрі» (`+0x83c`).
   */
  private roadPrev: number | null = null;
  gravityK = 1;
  clearance = 0;
  private readonly wheelAir = [false, false, false, false];
  /** Поточний елемент поверхні на колесо (трекер `car+0x7bc + i·0xc4`). */
  private readonly surf = [{ elem: -1 }, { elem: -1 }, { elem: -1 }, { elem: -1 }];
  /**
   * Площина дороги під центром машини (`0x499520`: `car+0x3e8` — нормаль, `+0x400` — точка) — з останньої дорожньої
   * грані під ним; поки грані немає, лишається попередня. На ній стоять колеса, під якими дороги немає.
   */
  private readonly centre = { elem: -1 };
  private readonly base = { known: false, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
  /** Скільки секунд під машиною немає взагалі нічого (поза світом траси). */
  private lostTime = 0;
  /** Стан нерівностей на колесо: попередній і наступний рівні, фаза (м). */
  private readonly bumps = [0, 1, 2, 3].map(() => ({ prev: 0, next: 0, phase: 0 }));
  /** Нормаль дороги під машиною. */
  readonly up = [0, 1, 0];
  /** Зсуви коліс від `pos` у системі машини: ліво (x), уперед (z). */
  private readonly offs: [number, number][];
  private readonly track: number;
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
  private readonly heights = [0, 0, 0, 0];
  private readonly hits = [false, false, false, false];
  /** Випадкові числа (для автомата й відсічки) — підмінні в тестах. */
  random = Math.random;
  /** Людина (відсічка 10–29 тіків) чи суперник (2–3). */
  human = true;
  /** Решітка до 416-го тіку заїзду (race/race.ts): на обмежувачі суперник ріже паливо на 10–29 тіків (`0x49e440`). */
  gridRev = false;
  /**
   * Мокра дорога для зчеплення (`DAT_00606ae0` і не під «стелею», `0x473330`): ставить заїзд за опадами (ГІПОТЕЗА:
   * поріг опадів; тунелі не враховано).
   */
  wet = false;

  constructor(readonly p: CarSpec) {
    const w = p.geo.wheels;
    const cx = w.reduce((s, x) => s + x[0], 0) / w.length;
    const cz = w.reduce((s, x) => s + x[2], 0) / w.length;
    this.offs = w.map((x) => [x[0] - cx, x[2] - cz]);
    this.track = Math.abs(w[0][0] - w[1][0]) || 1.5;
    this.wheels = w.map(() => ({ compression: 0, contact: false, omega: 0, spin: 0, load: 0, fLat: 0, fLong: 0, slip: 0, slipAngle: 0, material: 0, surface: 1, locked: false }));
    // Точки дотику кузова (`car+0x1dc`, кількість `0x32c` з моделі): низ коліс і кути даху. ГІПОТЕЗА: дах — висота
    // моделі над землею мінус радіус колеса (pos — на висоті центрів коліс), кути — 0,85 колії й 0,75 бази.
    const R = p.geo.wheelRadius, roof = Math.max(0.6, p.geo.size[1] - R);
    this.bodyPts = [
      ...this.offs.map(([ox, oz]) => [ox, -R, oz] as [number, number, number]),
      ...this.offs.map(([ox, oz]) => [ox * 0.85, roof, oz * 0.75] as [number, number, number]),
    ];
  }

  /** Центр коліс у системі моделі — сюди drive.ts зсуває модель. */
  static wheelCenter(geo: CarSpec['geo']): [number, number, number] {
    const w = geo.wheels;
    return [0, 1, 2].map((k) => w.reduce((s, x) => s + x[k], 0) / w.length) as [number, number, number];
  }

  get forwardSpeed(): number {
    return this.vel[0] * Math.sin(this.yaw) + this.vel[2] * Math.cos(this.yaw);
  }

  get speed(): number {
    return Math.hypot(this.vel[0], this.vel[1], this.vel[2]);
  }

  get gearCount(): number {
    return this.p.rpmPerMs.length - 2;
  }

  /** Повний кут керма на поточній швидкості, рад (`0x49f160`: на місці до 20/256 оберту, від 30 м/с — f47/256). */
  get steerMax(): number {
    const v = approxLen(this.vel[0], this.vel[2]);
    const L = v < 30 ? Math.min(20, this.p.steerLock * (1.75 - 0.025 * v)) : this.p.steerLock;
    return L * UNIT;
  }

  /** Оберти для тахометра й звуку: на холостих двигун оригіналу має 0 — показуємо холості (ГІПОТЕЗА: 800). */
  get displayRpm(): number {
    return Math.max(800, this.rpm);
  }

  /**
   * Старт AI (`0x40bfe0`): перша передача з від'єднаним на `ticks` кроків двигуном (в оригіналі — випадкові 4…11 тіків).
   */
  launch(ticks: number): void {
    this.shift(1);
    this.shiftTicks = Math.max(0, Math.round(ticks));
  }

  shift(gear: number): void {
    if (this.finished) return;
    const g = Math.max(-1, Math.min(this.gearCount, gear));
    if (g === this.gear) return;
    this.shiftDir = g > this.gear ? 1 : -1;
    this.fromNeutral = this.gear === 0;
    this.gear = g;
    this.shiftTicks = g === 0 ? 0 : this.p.shiftTicks;
  }

  /** Висоти дороги під колесами; повертає кількість коліс над дорогою. */
  private sample(ground: Ground): number {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let n = 0;
    const top = this.pos[1] + 1.2;
    const sticky = this.bodyMotion && 'wheel' in ground;
    const b = this.base;
    let road = false;
    if (sticky) {
      const h = ground.wheel(this.pos[0], this.pos[2], this.pos[1], this.hit, this.centre);
      if (h) {
        road = b.known = true;
        b.x = this.pos[0];
        b.y = h.y;
        b.z = this.pos[2];
        // Надто крута грань (`0x5b2604`) — горизонтальна площина.
        const flat = h.ny <= 0.1;
        b.nx = flat ? 0 : h.nx;
        b.ny = flat ? 1 : h.ny;
        b.nz = flat ? 0 : h.nz;
      }
    }
    for (let i = 0; i < 4; i++) {
      const [ox, oz] = this.offs[i];
      // Ліво = (cos ψ, 0, −sin ψ), уперед = (sin ψ, 0, cos ψ).
      const x = this.pos[0] + ox * c + oz * s;
      const z = this.pos[2] - ox * s + oz * c;
      // Поверхня з «липким» елементом на колесо (`0x474060`) — гравець і суперники. Якщо елемента немає чи він далі
      // за 4 м від кузова (`0x494480`) — площина дороги під центром машини. Променем її шукати не можна: за стіною він
      // знаходив грань парапету, дорога «стрибала» на пів метра за тік, і жорстка посадка підкидала машину вгору.
      // Без `bodyMotion` (спрощена машина) — промінь униз.
      let h: GroundHit | null = null;
      if (sticky) {
        const wy = this.pos[1] + rotY(this.q, ox, -this.p.geo.wheelRadius, oz);
        h = ground.wheel(x, z, wy, this.hit, this.surf[i]);
        if (h && Math.abs(h.y - this.pos[1]) > LEVEL_GAP) h = null;
        if (h) road = true;
        else if (b.known) {
          this.hits[i] = true;
          this.heights[i] = b.y - (b.nx * (x - b.x) + b.nz * (z - b.z)) / b.ny;
          if (this.surf[i].elem < 0) this.wheels[i].surface = 0;
          n++;
          continue;
        }
      }
      if (!h) h = ground.height(x, z, top, this.hit);
      this.hits[i] = !!h;
      if (h) {
        const w = this.wheels[i];
        w.material = h.material;
        w.surface = h.surface ?? 1;
        // Нерівності (`0x499730`, з `0x499a70`) — у гравця й суперників (у предметів траси з `0x80` їх немає).
        this.heights[i] = h.y + (this.bodyMotion ? this.bump(i, w.surface) : 0);
        n++;
      }
    }
    if (sticky) {
      // ГІПОТЕЗА (запобіжник порту): площина нескінченна, тож машина, що опинилася поза світом траси, їхала б нею
      // вічно. 2,5 с без жодної грані внизу — на дорогу; раніше так само спрацьовувало падіння (`airTime`).
      const lost = !road && !ground.height(this.pos[0], this.pos[2], Infinity, this.hit);
      this.lostTime = lost ? this.lostTime + STEP : 0;
      if (this.lostTime > 2.5) this.needsReset = true;
    }
    return n;
  }

  /**
   * Нерівність дороги під колесом i (`0x499730`): лінійний перехід між випадковими рівнями з [−5A/6; A/6], новий
   * рівень — щоразу, як колесо пройде L метрів. Лише коли кузов рівно на дорозі (up·n ≥ 0,86).
   */
  private bump(i: number, surface: number): number {
    if (this.bodyUpDot(this.up) < 0.86) return 0;
    const [A, L] = surface === 3 || surface === 5 || surface === 9 ? [0.1, 2.5]
      : surface === 2 || surface === 7 ? [0.03, 0.25]
      : surface === 4 || surface === 10 ? [0.03, 0.5] : [0, 0.5];
    const b = this.bumps[i];
    // ГІПОТЕЗА: оригінал додає v/32 за виклик і кличе двічі за тік фізики; тут — шлях колеса за тік порту.
    b.phase += Math.hypot(this.vel[0], this.vel[2]) * STEP;
    if (b.phase > L || A < 0.01) {
      b.phase = 0;
      b.prev = b.next;
      b.next = A / 6 - A * this.random();
    }
    return b.prev + (b.phase / L) * (b.next - b.prev);
  }

  /** Площина під колесами: висота центру й нормаль (з різниць перед/зад і ліво/право). */
  private plane(out: number[]): number {
    const h = this.heights, ok = this.hits;
    // Відсутні колеса — висотою сусіда по осі чи боку.
    const get = (i: number, alt: number[]) => {
      if (ok[i]) return h[i];
      for (const j of alt) if (ok[j]) return h[j];
      return h[i];
    };
    const fl = get(0, [1, 2, 3]), fr = get(1, [0, 3, 2]), rl = get(2, [3, 0, 1]), rr = get(3, [2, 1, 0]);
    const base = this.p.base || 2.4;
    const sp = (fl + fr - rl - rr) / 2 / base;
    const sl = (fl + rl - fr - rr) / 2 / this.track;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    // Градієнт висоти у світі = sp·уперед + sl·ліво; нормаль = (−градієнт, 1) нормована.
    const gx = sp * s + sl * c, gz = sp * c - sl * s;
    const l = Math.hypot(gx, 1, gz);
    out[0] = -gx / l;
    out[1] = 1 / l;
    out[2] = -gz / l;
    return (fl + fr + rl + rr) / 4;
  }

  place(ground: Ground, x: number, y: number, z: number, dirX: number, dirZ: number): void {
    this.placed++;
    this.pos[0] = x;
    this.pos[1] = y + 1;
    this.pos[2] = z;
    this.yaw = Math.atan2(dirX, dirZ);
    this.vel.fill(0);
    this.yawRate = 0;
    this.centre.elem = -1;
    this.base.known = false;
    this.lostTime = 0;
    if (this.sample(ground)) this.pos[1] = this.plane(this.up) + this.p.geo.wheelRadius;
    else this.up.splice(0, 3, 0, 1, 0);
    this.roadPrev = null;
    this.gravityK = 1;
    this.clearance = 0;
    this.wheelAir.fill(false);
    for (const c of this.surf) c.elem = -1;
    for (const b of this.bumps) b.prev = b.next = b.phase = 0;
    this.onGround = true;
    this.rearAir = false;
    this.finished = false;
    this.gear = 1;
    this.rpm = 0;
    this.shiftTicks = 0;
    this.cut = 0;
    this.airTime = 0;
    this.steerUnits = 0;
    this.lastLat = this.lastLong = this.dc4 = this.dc8 = 0;
    this.pitch = this.roll = 0;
    this.free = false;
    this.omega.fill(0);
    this.stalled = false;
    this.overturnLeft = 0;
    this.needsReset = false;
    for (const w of this.wheels) w.compression = 0;
    // Кузов уздовж площини дороги під колесами (раніше нулі після levelBody ставили машину горизонтально на схилі).
    this.levelBody();
    this.orient();
    this.prevPos.splice(0, 3, ...this.pos);
    this.prevQ = this.q;
  }

  /** Двигун і трансмісія за тік (`0x49e440`): повертає поздовжнє прискорення без опору повітря й сам опір. */
  private engine(vf: number, throttle: number): number {
    const p = this.p;
    const red = p.redline;
    // Відсічка цього тіку (газ 0) — і коли лічильник саме дійшов до нуля.
    let cutting = this.cut > 0;
    if (this.cut > 0) {
      this.cut--;
      throttle = 0;
    } else if (this.rpm >= red && this.rpm < red + 250 && throttle > 0) {
      // Обмежувач: оберти f21+50 і відсічка палива (`0x49e440`, лічильник `0x548`): на нейтралі чи в повітрі — 2–3 тіки,
      // на передачі — номер передачі оригіналу (1-ша — 2)·3 + 0…1 (1-ша — 6–7 тіків, 2-га — 9–10); цей тік — перший.
      // Записи 114308, 134936: гравець на нейтралі — 2–3 тіки (раніше порт давав людині 10–29 — так оригінал робить
      // лише до 416-го тіку заїзду машинам без прапорця `0x52c & 4`, тобто суперникам на решітці), GT1 на 1-й — 6.
      this.rpm = red + 50;
      const n = this.gear === 0 || this.rearAir ? (this.gridRev && !this.human ? 10 + Math.floor(this.random() * 20) : 2 + Math.floor(this.random() * 2)) : Math.floor(this.random() * 2) + (this.gear + 1) * 3;
      this.cut = n - 1;
      cutting = true;
      throttle = 0;
    }
    const gi = this.gear + 1;
    // Вільно (`0x49e440`): нейтраль, перемикання або задня вісь у повітрі (`DAT_00628f98`) — тоді тяги немає, оберти
    // +250 за тік до газ·(червона + 250), спад −200; після приземлення різницю з колесами знімає зчеплення, що ковзає
    // (повний момент — поштовх). Задня вісь — і в повнопривідних (оригінал перевіряє лише її).
    const free = this.gear === 0 || this.shiftTicks > 0 || this.rearAir;
    const target = throttle * (red + (free ? 250 : 100));
    if (free) {
      // Двигун від'єднано: вільні оберти до цілі (+250/тік, спад −200/тік); при перемиканні між передачами —
      // скидання чи підгазовка, з нейтралі — оберти не ростуть, лише спадають до цілі (запис 114308: 6750 на старті).
      if (this.shiftTicks > 0 && !this.fromNeutral) {
        this.shiftTicks--;
        if (this.shiftDir > 0) this.rpm -= this.gear >= 4 ? 200 : 100;
        else this.rpm = Math.min(red, this.rpm + (BLIP[Math.max(0, gi - 2)] ?? 125));
      } else if (this.shiftTicks > 0) {
        this.shiftTicks--;
        if (this.rpm >= target) this.rpm = Math.max(target, this.rpm - 200);
      } else if (this.rpm < target) this.rpm = Math.min(target, this.rpm + 250);
      else this.rpm = Math.max(target, this.rpm - 200);
      this.rpm = Math.max(0, this.rpm);
      return 0;
    }
    const N = p.rpmPerMs[gi];
    const W = N * vf;
    const aW = Math.abs(W);
    const dmg = this.damage;
    // Пошкодження двигуна й коробки зменшують момент (0x4938a0, 0x493aa0).
    const dmgTorque = dmg ? Math.max(0, (1 - dmg.engine / 300) * (1 - dmg.gearbox * 0.005)) : 1;
    const aFull = torqueAt(p.torque, this.rpm) * p.accelPerLbFt[gi] * dmgTorque;
    let a: number;
    if (this.gear > 0 && vf < -0.5 && throttle > 0) {
      // Котиться назад на передній передачі — зупинка (оберти «від'ємні»).
      a = -vf * 32;
      this.rpm = 0;
    } else if (this.rpm - aW > 250 && (throttle > 0 || cutting)) {
      // Зчеплення ковзає (`0x49e440`): на відсічці обмежувача (газ 0) оберти теж спадають лише на різниця/6, а не до
      // коліс одразу — інакше GT1 на рушанні з відсічкою глухла до 0 об/хв (запис 134936). Умова оригіналу газу не
      // перевіряє; без газу й без відсічки порт лишає гальмування двигуном (ГІПОТЕЗА: інакше після перемикання без газу
      // повний момент рушав би машину зі стоянки). На колеса — повний момент; оберти тягнуться до коліс на
      // min(різниця, (1 − газ)·100 + (100 − (|a|·15 − Σмеж ведучих коліс))/max(газ, 0,3)) за тік (повний привід —
      // 120 і 4 колеса). Коли момент більший за зчеплення, крок від'ємний — оберти ростуть (рушання на 6000+).
      // Газ < 0,5 — спад на різниця/6; час перемикання < 5 тіків і передача ≥ 2 — ще різниця/6.
      const diff = this.rpm - aW;
      const w = this.wheels;
      const four = p.frontDrive > 0;
      const grip = four ? w[0].load + w[1].load + w[2].load + w[3].load : w[2].load + w[3].load;
      const drop = (four ? 120 : 100) - (Math.abs(aFull * 15) - grip);
      if (p.shiftTicks < 5 && this.gear >= 2) this.rpm -= diff / 6;
      if (throttle < 0.5) this.rpm -= diff / 6;
      else this.rpm -= Math.min(diff, (1 - throttle) * 100 + drop / Math.max(throttle, 0.3));
      a = aFull;
    } else if (Math.abs(target - aW) < 125 && target <= red - 300) {
      // Мертва зона (`0x49e440`): |ціль − |W|| < 125 — різниці немає, тяги теж; оберти — від коліс зі знаком. Від'ємні
      // (котиться проти передачі, повільніше ≈1,3 км/год на 1-й) — зупинка −v·32 і оберти 0: так оригінал тримає
      // машину на стоянці без газу й гальма (раніше гальмування двигуном тут штовхало назад і розганяло).
      this.rpm = W;
      a = 0;
      if (W < 0) {
        this.rpm = 0;
        a = -vf * 32;
      }
    } else if (aW < target) {
      // Розгін: оберти до коліс кроками 200.
      const d = aW - this.rpm;
      this.rpm = Math.abs(d) <= 200 ? aW : this.rpm + Math.sign(d) * 200;
      a = aFull * throttle;
    } else if (aW - target < 1) {
      // Рівно на цілі: тяга врівноважує опір (на місці без газу — нуль).
      this.rpm = aW;
      a = 0;
    } else {
      // Гальмування двигуном.
      a = -aFull * p.engineBrake * (this.cut > 0 ? 4 : 1);
      if (aW > red + 500) a = -aFull;
      this.rpm = Math.max(target, aW);
    }
    this.rpm = Math.max(0, Math.min(this.rpm, 1.25 * red));
    return a;
  }

  /** Автомат (`0x49daf0`). */
  private autoShift(v: number, throttle: number, slip: number): void {
    if (this.shiftTicks > 0 || this.gear < 1) return;
    const p = this.p;
    const red = p.redline;
    const g = this.gear + 1;
    const now = Math.min(v * p.rpmPerMs[g], this.rpm);
    const lower = this.gear > 1 ? v * p.rpmPerMs[g - 1] : Infinity;
    if (throttle <= 0.5 && now <= red) {
      if (lower < 0.8 * red && Math.abs(slip) < 0.1) this.shift(this.gear - 1);
    } else if (now > red * (0.9 + 0.1 * this.random()) && g < p.topAuto) this.shift(this.gear + 1);
    else if (lower < 0.8 * red) this.shift(this.gear - 1);
  }

  step(ground: Ground, walls: Walls | null): void {
    this.spark = null;
    if (!this.held) {
      // Старт (тік > 448, `0x49dd20`): автомат сам вмикає першу (час перемикання f5 — двигун від'єднаний, оберти
      // старту переходять у рушання через зчеплення, що ковзає); ручна лишається на нейтралі.
      if (this.wasHeld && this.automatic && this.gear === 0) this.shift(1);
      this.wasHeld = false;
      return this.move(ground, walls);
    }
    this.wasHeld = true;
    // Тримаємо на місці: крок на нейтралі (оберти, кермо, колеса), потім положення й швидкості — як були.
    const pos = [...this.pos], q = this.q, yaw = this.yaw, pitch = this.pitch, roll = this.roll;
    this.gear = 0;
    this.shiftTicks = 0;
    this.vel.fill(0);
    this.yawRate = 0;
    this.move(ground, walls);
    this.pos.splice(0, 3, ...pos);
    this.prevPos.splice(0, 3, ...pos);
    this.q = this.prevQ = q;
    this.yaw = yaw;
    this.pitch = pitch;
    this.roll = roll;
    this.pitchRate = this.rollRate = 0;
    this.vel.fill(0);
    this.yawRate = 0;
    for (const w of this.wheels) w.omega = 0;
  }

  private move(ground: Ground, walls: Walls | null): void {
    const p = this.p;
    const c = this.controls;
    const dt = STEP;
    this.prevPos.splice(0, 3, ...this.pos);
    this.prevQ = this.q;
    const R = p.geo.wheelRadius;

    // Дорога під колесами.
    const n = this.sample(ground);
    const up = [0, 1, 0];
    const road = n ? this.plane(up) : -Infinity;
    const target = road + R;
    if (this.bodyMotion) {
      if (this.free) this.rigid(n, road, up);
      else this.vertical(n, road, up);
      // Під мостом чи в тунелі, вище 8 м над дорогою — назад униз (кінець `0x49bd40`).
      if (this.vel[1] > 0 && this.base.known && this.pos[1] - this.base.y > 8 && 'ceiling' in ground && ground.ceiling(this.pos[0], this.pos[2], this.pos[1]))
        this.vel[1] = -this.vel[1];
      this.overturn();
    } else if (n && this.pos[1] <= target + (this.onGround ? 0.25 : 0)) {
      if (!this.onGround) {
        // Приземлення: нормальну складову швидкості гасимо (ГІПОТЕЗА: відскок `0.4·surf·Δv` не відтворено).
        const vn = this.vel[0] * up[0] + this.vel[1] * up[1] + this.vel[2] * up[2];
        if (vn < 0) for (let k = 0; k < 3; k++) this.vel[k] -= up[k] * vn;
      }
      this.onGround = true;
      this.rearAir = false;
      this.pos[1] = target;
      this.up.splice(0, 3, ...up);
    } else {
      this.onGround = false;
      this.rearAir = true;
    }

    const s = Math.sin(this.yaw), co = Math.cos(this.yaw);
    // Осі в площині дороги: уперед — горизонтальне «уперед», спроєктоване на площину; ліво = up × уперед.
    const u = this.up;
    let fx = s, fy = 0, fz = co;
    const d = fx * u[0] + fz * u[2];
    fx -= u[0] * d;
    fy -= u[1] * d;
    fz -= u[2] * d;
    const fl = Math.hypot(fx, fy, fz);
    fx /= fl;
    fy /= fl;
    fz /= fl;
    const lx = u[1] * fz - u[2] * fy, ly = u[2] * fx - u[0] * fz, lz = u[0] * fy - u[1] * fx;
    const vf = this.vel[0] * fx + this.vel[1] * fy + this.vel[2] * fz;
    const vl = this.vel[0] * lx + this.vel[1] * ly + this.vel[2] * lz;
    const v = approxLen(vf, vl);
    const slip = vf > 5 ? vl / vf : 0;

    // Керування (`0x49dd20`): задня на стоянці з гальмом, у задній педалі міняються.
    if (this.finished) {
      c.throttle = 0;
      c.brake = 1;
      c.handbrake = false;
    }
    let throttle = c.throttle, brake = c.brake;
    if (this.automatic && !this.held && !this.finished) {
      if (this.gear >= 0 && v < 0.2 && brake > 128 / 255 && throttle < 0.01) this.shift(-1);
      else if (this.gear < 0 && v < 0.2 && throttle > 0.5 && brake < 0.01) this.shift(1);
      else if (this.gear === 0 && throttle > 0) this.shift(1);
    }
    if (this.gear < 0) [throttle, brake] = [brake, throttle];
    if (this.automatic && !this.held && !this.finished) this.autoShift(v, throttle, slip);

    // Кермо (`0x49dd20`, `car+0xd94`): наздоганяє введення ≤12 од./тік; після фінішу — застигле.
    if (!this.finished) this.steerUnits += Math.max(-12, Math.min(12, -c.steer * 127 - this.steerUnits));
    // Уже після обмеження швидкості (`0x49f160`): ухил дороги round(g_бік·8), ±64 — бічна складова тяжіння в площині
    // дороги (запис 114308: кут колеса оригіналу при нульовому кермі = цей доданок·17/127, кореляція 0,82), тяга вбік
    // від різниці передніх кутів і смикання від підвіски раз на 4 тіки (`0x493bc0`); сума обрізається до ±127. Раніше
    // доданки йшли в ціль керма без обрізки: на повному кермі в повороті з ухилом порт мав до 137 од. — +8 % кута.
    let extra = 0;
    const dmg = this.damage;
    this.ticks++;
    if (dmg) {
      // Оригінал: d94 += (зона 2 − зона 0)·0,25, де d94 > 0 — праворуч (запис 003253: steer > 0 → рискання до `rt`);
      // у порту одиниці керма дзеркальні (> 0 — ліворуч), тож знак навпаки: зім'ятий лівий передній кут тягне вліво.
      extra += (dmg.zones[0] - dmg.zones[2]) * 0.25;
      const S = dmg.suspension;
      if (S > 0 && this.ticks % 4 === 0) extra += (this.random() - 0.5) * S * 0.5 * (v < 15 ? v / 15 : 1);
    }
    const slope = Math.max(-64, Math.min(64, Math.round(-G * ly * 8)));
    const steerTotal = Math.max(-127, Math.min(127, Math.round(extra) + this.steerUnits + slope));
    let lock = this.steerMax / 127;
    if (vf > 80) lock *= 80 / vf;
    const toe = p.toe; // ГІПОТЕЗА: додатне сходження звертає колеса досередини
    // Пошкоджені передні кути зменшують кут свого колеса (зона 0 — ліве, 2 — праве, ×(1 − зона/512)).
    const dl = (steerTotal - toe) * lock * (dmg ? 1 - dmg.zones[0] / 512 : 1);
    const dr = (steerTotal + toe) * lock * (dmg ? 1 - dmg.zones[2] / 512 : 1);
    this.steerAngle = (this.steerAngle + steerTotal * lock) / 2;

    // Двигун і опір повітря.
    // Перекинута (up·n < 0,5, `0x49fd30`): шин немає, оберти −500 за тік до нуля (запис 202240: 7200 → 0 за 0,5 с);
    // заглухлий двигун не тягне, поки машину не поставлять на дорогу.
    const flipped = this.free && this.bodyUpDot(u) < 0.5;
    const aEng = this.stalled || flipped ? ((this.rpm = Math.max(0, this.rpm - 500)), 0) : this.engine(vf, throttle);
    const aDrag = p.dragS * vf * vf * vf;

    if (!this.onGround || flipped) {
      // Обидві осі в повітрі: сил шин немає, `0x4a1900` не викликається — множник гравітації лишається з землі.
      // Кузов на землі (перекинута машина лежить) — не політ.
      if (this.clearance > 0.05) this.airTime += dt;
      else this.airTime = 0;
      if (!this.bodyMotion) this.vel[1] -= AIR_G * dt;
      this.vel[0] -= fx * aDrag * dt;
      this.vel[2] -= fz * aDrag * dt;
      if (!this.free) this.yawRate *= 0.99;
      for (const w of this.wheels) {
        w.contact = false;
        w.spin += w.omega * dt;
      }
      this.integrate(dt, ground, walls);
      return;
    }
    this.airTime = 0;

    // Межі зчеплення (`0x4a1900`).
    const mu = p.grip;
    const base = u[1] * mu * G;
    // Поверхня — під кожним колесом окремо (`колесо+0x8c`).
    const sg = (i: number) => surfaceGrip(this.wheels[i].surface, p.tireClass, this.wet, !this.human);
    const lim = [0, 0, 0, 0];
    lim[0] = sg(0) * p.weightFront * base * 0.5;
    lim[1] = sg(1) * p.weightFront * base * 0.5;
    lim[2] = sg(2) * (1 - p.weightFront) * base * 0.5;
    lim[3] = sg(3) * (1 - p.weightFront) * base * 0.5;
    let dL = this.lastLong * p.cgHeight * 0.0204 * base / p.stiffness;
    if (throttle > 0 && vf > 1) dL *= Math.max(0, 1 - 10 * Math.abs(slip));
    lim[0] -= dL;
    lim[1] -= dL;
    lim[2] += dL;
    lim[3] += dL;
    // Поперечне: бічне прискорення вліво вантажить праві (зовнішні) колеса.
    const dT = Math.abs(this.lastLat) * p.cgHeight * 0.0204 * base / p.stiffness;
    const [outer, inner] = this.lastLat > 0 ? [[1, 3], [0, 2]] : [[0, 2], [1, 3]];
    for (const i of outer) lim[i] += dT;
    for (const i of inner) lim[i] -= dT / p.lateralSplit;
    // Множник гравітації (`0x4a1900`): 1,16, на швидкості й рівній дорозі + 8·f52·v (запис 225753: 13,9 м/с² у
    // польоті з 117 км/год, 15,0 — зі 175).
    const aero = this.damage ? Math.max(0, 1 - this.damage.aero * 0.005) : 1;
    this.gravityK = 1.16 + (vf > 5 && this.bodyUpDot(u) > 0.939 ? 8 * aero * p.downforceRear * vf : 0);
    if (vf > 5) {
      // Притискна сила `f51·0,001·v` (як в оригіналі — мала: у записі 114308 сума меж коліс ≈18,5 від місця до
      // 180 км/год; з колишнім ×base порт мав +12 % зчеплення на 120–180 км/год). Поділ на колеса осі — ГІПОТЕЗА.
      lim[0] += (aero * p.downforceFront * vf) / 2;
      lim[1] += (aero * p.downforceFront * vf) / 2;
      lim[2] += (aero * p.downforceRear * vf) / 2;
      lim[3] += (aero * p.downforceRear * vf) / 2;
    }
    if (this.damage) {
      const k = Math.max(0, 1 - this.damage.tires * 0.005);
      for (let i = 0; i < 4; i++) lim[i] *= k;
    }
    for (let i = 0; i < 4; i++) lim[i] = Math.max(0.05, lim[i]);

    // Тяга: між осями за f7, на осі — за навантаженням; гальма — за f50.
    let aBr = p.brakeDecel * brake * (this.damage ? Math.max(0, 1 - this.damage.brakes * 0.005) : 1);
    aBr = Math.min(aBr, 32 * Math.abs(vf));
    const brakeSign = vf >= 0 ? -1 : 1;
    const front = aEng * p.frontDrive, rear = aEng * (1 - p.frontDrive);
    const req = [
      (front * lim[0]) / (lim[0] + lim[1]) + (brakeSign * aBr * p.brakeFront) / 2,
      (front * lim[1]) / (lim[0] + lim[1]) + (brakeSign * aBr * p.brakeFront) / 2,
      (rear * lim[2]) / (lim[2] + lim[3]) + (brakeSign * aBr * (1 - p.brakeFront)) / 2,
      (rear * lim[3]) / (lim[2] + lim[3]) + (brakeSign * aBr * (1 - p.brakeFront)) / 2,
    ];

    // Шини (`0x4a20d0`).
    const sf = v >= 10 ? (v + 70) * 0.0125 : (v + 30) * 0.025;
    const arm = (p.base / 2) * this.yawRate * sf;
    const k0 = p.tireClass === 2 ? 6 : 8;
    let sumLat = 0, sumLong = 0, frontLat = 0, rearLat = 0, leftLong = 0, rightLong = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const isFront = i < 2;
      const delta = i === 0 ? dl : i === 1 ? dr : 0;
      const cs = Math.cos(delta), sn = Math.sin(delta);
      const pl = vl + (isFront ? arm : -arm);
      // Швидкість точки в системі колеса.
      const pw = pl * cs - vf * sn;
      const qw = vf * cs + pl * sn;
      const L = lim[i];
      let r = req[i];
      // Гальмо не розганяє назад: запит проти руху не більший за швидкість точки (×16) — лише при газі ≤ 0,25 чи на
      // N/R (`0x4a20d0`); інакше тяга на передачі, що ледь котиться назад схилом, з'їдалась би до нуля.
      if ((throttle <= 0.25 || this.gear <= 0) && r * qw < 0 && Math.abs(r) > 16 * Math.abs(qw)) r = -Math.sign(qw) * 16 * Math.abs(qw);
      r *= mu;
      const driven = isFront ? p.frontDrive > 0 : p.frontDrive < 1;
      let locked = c.handbrake && !isFront && v > 0.5;
      // Гальмо понад межу: без ABS при педалі > 235/255 на ходу — юз; з ABS — запит до межі.
      if (Math.abs(r) > L) {
        if (!this.abs && r * qw < 0 && brake > 235 / 255 && v >= 5) locked = true;
        r = Math.sign(r) * L;
      }
      // Кут ковзання α = atan2(p, −0,5·q) в 1/256 оберту.
      const alpha = Math.atan2(2 * Math.abs(pw), Math.abs(qw)) / UNIT;
      let Fy: number;
      if (isFront) {
        Fy = (L * Math.min(alpha, 16)) / 12;
        if (Math.abs(pw) + Math.abs(qw) < 2) Fy = Math.min(Fy, 16 * Math.abs(pw));
      } else Fy = Math.min(L * 0.5 * Math.max(1, Math.min(alpha, 2)), 16 * Math.abs(pw));
      Fy *= -Math.sign(pw);
      let Fx = r;
      let k = k0;
      if (driven && (throttle >= 0.99 || this.rpm - Math.abs(vf * p.rpmPerMs[this.gear + 1]) > 250)) k = 4;
      if (locked) {
        // Юз: сила проти швидкості точки, модуль лім − лім/k — без ×μ (телеметрія: 0,86 межі), тож після ділення
        // поздовжньої суми на μ юз гальмує слабше, ніж колесо, що котиться.
        const sp = Math.hypot(pw, qw) || 1;
        const m = L - L / k;
        Fx = (-qw / sp) * m;
        Fy = (-pw / sp) * m;
      } else {
        // Коло тертя.
        const a = Math.abs(0.9 * Fx), b = Math.abs(Fy);
        const m = Math.max(a, b) + 0.25 * Math.min(a, b);
        if (m > L) {
          // Антибукс при малому ковзанні — просто обрізка до межі, без штрафу.
          const f = this.traction && Math.abs(slip) < 0.15 ? L / m : (L - Math.min((m - L) / k, L / k)) / m;
          Fx *= f;
          if (this.gear >= 1) Fy *= f;
          w.slip = Math.min(1, (3 * w.slip + (m - L) * (isFront ? 0.5 : 1 / 12)) / 4);
        } else w.slip = (3 * w.slip) / 4;
      }
      if (locked) w.slip = Math.min(1, (3 * w.slip + 1) / 4);
      w.locked = locked;
      w.contact = true;
      w.load = L;
      w.slipAngle = alpha;
      // Назад у систему машини.
      const fLeft = Fx * sn + Fy * cs;
      const fFwd = Fx * cs - Fy * sn;
      w.fLat = fLeft;
      w.fLong = fFwd;
      sumLat += fLeft;
      sumLong += fFwd;
      if (isFront) frontLat += fLeft;
      else rearLat += fLeft;
      if (i % 2 === 0) leftLong += fFwd;
      else rightLong += fFwd;
      // Обертання колеса: котиться за швидкістю точки; ведуче на пробуксовці — швидше, заблоковане — стоїть.
      let om = qw / R;
      if (locked) om = 0;
      else if (driven && k === 4 && Math.abs(r) >= L * 0.99) om += Math.sign(aEng || 1) * 8;
      w.omega = om;
      w.spin += om * dt;
      locked = false;
    }
    // Схил (`0x49f0c0`, після сум шин): уздовж — g/2 на «вперед»·y кузова, поки педаль гальма < 64/252; убік — 2g на
    // «вправо»·y, лише коли машина ковзає вбік (|vx| > 1 м/с) чи сильно нахилена (up_y < 0,833). Без цього машина
    // порту на схилі не котилася (нейтраль на 5,7° — ≈0), а гальмування двигуном на задній тягло вгору (запис 135033).
    const [qx, qy, qz, qw] = this.q;
    const bodyFy = 2 * (qy * qz - qw * qx), bodyUy = 1 - 2 * (qx * qx + qz * qz), bodyLy = 2 * (qx * qy + qw * qz);
    // Педаль — справжній байт гальма `d80` (клавіша «назад»), а не переставлена на задній: `0x49dd20` міняє місцями
    // лише числа газу й гальма для двигуна й шин. Інакше на R «гальмом» ставав газ (0), схил тягнув машину вперед,
    // і запит проти руху (обмежений на N/R) з'їдав тягу назад — машина не рушала назад уже на ухилі 1 %.
    const slopeLong = c.brake < 64 / 252 ? -4.9 * bodyFy : 0;
    const slopeLat = Math.abs(vl) > 1 || bodyUy < 0.833 ? -19.6 * bodyLy : 0;
    const aLat = sumLat + slopeLat;
    const aLong = sumLong / mu - aDrag + slopeLong;
    // Момент рискання `[(Fx_перед − Fx_зад) − (Fz_лів − Fz_прав)]`: бічна вісь оригіналу — «вправо», у порту — «вліво»,
    // тож поздовжній доданок береться з протилежним знаком (телеметрія: сильніше гальмо зовнішнього колеса під
    // ручником докручує поворот).
    const M = (frontLat - rearLat + (leftLong - rightLong)) / (3.2 * p.base);
    this.lastLat = aLat;
    this.lastLong = sumLong / mu;
    for (let k = 0; k < 3; k++) {
      const lk = k === 0 ? lx : k === 1 ? ly : lz;
      const fk = k === 0 ? fx : k === 1 ? fy : fz;
      this.vel[k] += (lk * aLat + fk * aLong) * dt;
    }
    const dYaw = YAW_RAD * M * YAW_DT;
    if (this.free) {
      // Тверде тіло: момент шин — навколо осі «вгору» кузова.
      const bu = rotVec(this.q, 0, 1, 0);
      for (let k = 0; k < 3; k++) this.omega[k] += bu[k] * dYaw;
    } else this.yawRate += dYaw;
    // Нейтраль: повільне згасання (`·0,998`); ручник на місці — зупинка.
    if (this.gear === 0 && brake === 0) {
      for (let k = 0; k < 3; k++) this.vel[k] *= 0.998;
      if (!this.free) this.yawRate *= 0.99;
    }
    if (c.handbrake && v < 1) for (let k = 0; k < 3; k++) this.vel[k] *= 0.5;
    // Суперники: на дорозі швидкість лишається в її площині (ГІПОТЕЗА: модуль зберігаємо). Гравцеві вертикальну
    // швидкість задає vertical() наступного тіку (`vy = vg`), проєкції на площину в оригіналі немає.
    if (!this.bodyMotion) {
      const vn = this.vel[0] * u[0] + this.vel[1] * u[1] + this.vel[2] * u[2];
      const sp0 = Math.hypot(this.vel[0], this.vel[1], this.vel[2]);
      for (let k = 0; k < 3; k++) this.vel[k] -= u[k] * vn;
      const sp1 = Math.hypot(this.vel[0], this.vel[1], this.vel[2]);
      if (sp1 > 1e-6) for (let k = 0; k < 3; k++) this.vel[k] *= sp0 / sp1;
    }

    if (this.bodyMotion && !this.free) this.body(n);
    this.integrate(dt, ground, walls);
  }

  private carrySpeed = 0;

  /**
   * Кузов машини, яку веде кінематика (трафік, `0x408840`): положення в площині й курс задано ззовні, а висоту,
   * тангаж і крен рахує та сама 4-колісна вертикаль (`0x49bd40` → `0x499a70`), що в гравця (реверс: трафік має
   * її теж, з `default.sim`). `fresh` — машина щойно з'явилась: кузов уздовж площини дороги.
   * ГІПОТЕЗА: бічне прискорення для крену (`dc8`) у трафіку — 0, поздовжнє — зі зміни швидкості.
   */
  carry(ground: Ground, x: number, y: number, z: number, yaw: number, speed: number, fresh: boolean): void {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    if (fresh) {
      this.place(ground, x, y, z, fx, fz);
      this.carrySpeed = speed;
    }
    this.pos[0] = x;
    this.pos[2] = z;
    this.yaw = yaw;
    this.yawRate = 0;
    this.vel[0] = fx * speed;
    this.vel[2] = fz * speed;
    const n = this.sample(ground);
    const up = [0, 1, 0];
    const road = n ? this.plane(up) : -Infinity;
    this.vertical(n, road, up);
    // Трафік кінематичний і малюється на дорозі (висота з `race/traffic.ts`), тож кузов не злітає: на гребені
    // вертикаль `0x49a900` зберігала набрану швидкість угору, кузов відривався, кути в польоті застигали (машина
    // «стояла горизонтально» на схилі), а після приземлення ніс бив униз. Притискаємо кузов до дороги.
    if (n && this.clearance > 0.005) {
      this.pos[1] -= this.clearance;
      this.vel[1] = Math.min(this.vel[1], 0);
      this.clearance = 0;
      this.onGround = true;
      this.rearAir = false;
    }
    this.lastLong = (speed - this.carrySpeed) / STEP;
    this.lastLat = 0;
    this.carrySpeed = speed;
    this.body(n);
    this.pos[1] += this.vel[1] * STEP;
    const a = 2 * Math.PI * STEP;
    this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + this.pitchRate * a));
    this.roll = Math.max(-1.2, Math.min(1.2, this.roll - this.rollRate * a));
    this.orient();
  }

  /**
   * Порядок кроку — сили, зіткнення, рух: удар рахується на місці до переміщення, але зі швидкістю вже після сил.
   * Записи `nfs5/collisions`: швидкість змінюється лише на непарних тіках 64 Гц (79 ударів із 79; на ≈25 тис. парних —
   * жодної зміни), кут кузова видно за стіною 1–2 тіки до удару, а c дорівнює нормальній швидкості разом із силами
   * цього тіку. Тому між дотиками в ковзанні машина встигає відійти, і шини далі тиснуть її до стіни.
   */
  private integrate(dt: number, ground: Ground, walls: Walls | null): void {
    this.impact = 0;
    if (walls) this.collideWalls(ground, walls);
    this.advance(dt);
  }

  /** Переміщення й поворот кузова за його швидкостями на dt (від'ємний — назад; удар машин, physics/carHit.ts). */
  advance(dt: number): void {
    for (let k = 0; k < 3; k++) this.pos[k] += this.vel[k] * dt;
    if (!this.free && this.bodyMotion) {
      // Кут — кутова швидкість в обертах за секунду на тік (`0x49b8e0`). Кути — абсолютні (кузов не прив'язаний до
      // площини дороги, як в оригіналі). Кузов перевалюється далі за 1,1 рад (у повітрі після трампліна чи удару) —
      // далі тверде тіло, без меж кутів.
      const a = 2 * Math.PI * dt;
      const pitch = this.pitch + this.pitchRate * a, roll = this.roll - this.rollRate * a;
      if (Math.abs(pitch) <= 1.1 && Math.abs(roll) <= 1.1) {
        this.pitch = pitch;
        this.roll = roll;
        this.yaw += this.yawRate * dt;
        this.orient();
        return;
      }
      this.enterFree();
    }
    if (this.free) {
      // Тверде тіло: поворот на ω·dt (`0x49b8e0`), рискання й кути — з кватерніона (для стін, камери, шин).
      const w = this.omega, a = Math.hypot(w[0], w[1], w[2]) * dt;
      if (Math.abs(a) > 1e-9) {
        const s = Math.sin(a / 2) / (a / dt);
        this.q = normQuat(mulQuat([w[0] * s, w[1] * s, w[2] * s, Math.cos(a / 2)], this.q));
      }
      this.anglesFromQuat();
      this.yawRate = w[1];
      return;
    }
    this.yaw += this.yawRate * dt;
    this.pitch = this.roll = 0;
    this.orient();
  }

  /** Записати решту стану руху в m. */
  getMotion(m: CarMotion): void {
    Object.assign(m.controls, this.controls);
    m.steerUnits = this.steerUnits;
    m.gear = this.gear;
    m.shiftTicks = this.shiftTicks;
    m.shiftUp = this.shiftDir > 0;
    m.fromNeutral = this.fromNeutral;
    m.cut = this.cut;
    m.rates[0] = this.free ? this.omega[0] : this.pitchRate;
    m.rates[1] = this.free ? this.omega[2] : this.rollRate;
    m.lastLat = this.lastLat;
    m.lastLong = this.lastLong;
    m.dc4 = this.dc4;
    m.dc8 = this.dc8;
    m.gravityK = this.gravityK;
    m.clearance = this.clearance;
    m.road = this.roadPrev === null ? null : this.roadPrev - this.pos[1];
    for (let i = 0; i < 4; i++) {
      m.load[i] = this.wheels[i].load;
      m.wheelAir[i] = this.wheelAir[i];
    }
    m.automatic = this.automatic;
    m.abs = this.abs;
    m.traction = this.traction;
    m.held = this.held;
    m.finished = this.finished;
    m.free = this.free;
    m.stalled = this.stalled;
    m.onGround = this.onGround;
    m.rearAir = this.rearAir;
  }

  /**
   * Продовжити з чужого стану: `pos`, `q`, `vel`, `yawRate`, `rpm`, `steerAngle` уже записано, решта — з m.
   * `far` — машина не там, де була: грані дороги під колесами шукати заново.
   */
  setMotion(m: CarMotion, far: boolean): void {
    Object.assign(this.controls, m.controls);
    this.steerUnits = m.steerUnits;
    this.gear = m.gear;
    this.shiftTicks = m.shiftTicks;
    this.shiftDir = m.shiftUp ? 1 : -1;
    this.fromNeutral = m.fromNeutral;
    this.cut = m.cut;
    this.free = m.free;
    this.pitchRate = m.free ? 0 : m.rates[0];
    this.rollRate = m.free ? 0 : m.rates[1];
    this.omega[0] = m.free ? m.rates[0] : 0;
    this.omega[1] = m.free ? this.yawRate : 0;
    this.omega[2] = m.free ? m.rates[1] : 0;
    this.anglesFromQuat();
    this.lastLat = m.lastLat;
    this.lastLong = m.lastLong;
    this.dc4 = m.dc4;
    this.dc8 = m.dc8;
    this.gravityK = m.gravityK;
    this.clearance = m.clearance;
    this.roadPrev = m.road === null ? null : m.road + this.pos[1];
    for (let i = 0; i < 4; i++) {
      this.wheels[i].load = m.load[i];
      this.wheelAir[i] = m.wheelAir[i];
    }
    this.automatic = m.automatic;
    this.abs = m.abs;
    this.traction = m.traction;
    this.held = this.wasHeld = m.held;
    this.finished = m.finished;
    this.stalled = m.stalled;
    this.onGround = m.onGround;
    this.rearAir = m.rearAir;
    this.airTime = this.overturnLeft = this.lostTime = 0;
    this.needsReset = false;
    if (far) {
      for (const c of this.surf) c.elem = -1;
      this.centre.elem = -1;
      this.base.known = false;
    }
  }

  /** Осі кузова у світі: ліво, вгору, уперед. */
  axes(left: number[], up: number[], fwd: number[]): void {
    const l = rotVec(this.q, 1, 0, 0), u = rotVec(this.q, 0, 1, 0), f = rotVec(this.q, 0, 0, 1);
    for (let k = 0; k < 3; k++) (left[k] = l[k]), (up[k] = u[k]), (fwd[k] = f[k]);
  }

  /** Кутова швидкість у світі, рад/с. */
  getOmega(out: number[]): number[] {
    if (this.free) for (let k = 0; k < 3; k++) out[k] = this.omega[k];
    else {
      const l = rotVec(this.q, 1, 0, 0), f = rotVec(this.q, 0, 0, 1);
      const pr = this.pitchRate * 2 * Math.PI, rr = -this.rollRate * 2 * Math.PI;
      for (let k = 0; k < 3; k++) out[k] = l[k] * pr + f[k] * rr + (k === 1 ? this.yawRate : 0);
    }
    return out;
  }

  /** Додає до кутової швидкості dw (рад/с, світ); межа кожної складової — 0,75 об/с (`0x49bba0`). */
  addOmega(dw: readonly number[]): void {
    const lim = 0.75 * 2 * Math.PI;
    if (this.free) {
      for (let k = 0; k < 3; k++) this.omega[k] = clamp(this.omega[k] + dw[k], lim);
      this.yawRate = this.omega[1];
      return;
    }
    this.yawRate = clamp(this.yawRate + dw[1], lim);
    if (!this.bodyMotion) return;
    const l = rotVec(this.q, 1, 0, 0), f = rotVec(this.q, 0, 0, 1);
    this.pitchRate = clamp(this.pitchRate + (dw[0] * l[0] + dw[2] * l[2]) / (2 * Math.PI), 0.75);
    this.rollRate = clamp(this.rollRate - (dw[0] * f[0] + dw[2] * f[2]) / (2 * Math.PI), 0.75);
  }

  /**
   * Поштовх кузова від удару силою force у зону zone (`0x494500`; записи 003424 і 004716: ω по осях кузова за тік
   * змінюється на ∓0,165 об/с). k = ½·min(F/32; 0,33); понад 80 сила ділиться на 8, межа 2, ×1,2, а машину підкидає:
   * vy += F/24. Тангаж — за зонами переду, рискання й крен — за боками. `car` — удар машини: там ω в рад/с, тож
   * поштовх у 2π разів слабший, зате понад 80 кузов дістає випадкове обертання (якщо майже не обертається).
   */
  kick(zone: number, force: number, car: boolean): void {
    if (zone < 0) return;
    let p = Math.min(0.33, force / 32);
    if (force > 80) {
      const f = force / 8;
      p = Math.min(2, f / 32) * 1.2;
      if (this.clearance < 0.1) this.pos[1] += 0.1;
      this.vel[1] += f / 3;
      if (car) {
        const w = this.getOmega([0, 0, 0]);
        if (Math.abs(w[0]) < 0.5 && Math.abs(w[2]) < 0.5)
          this.addOmega([this.random() * 5 - 2.5 - w[0], this.random() * 2 - 1 - w[1], this.random() * 5 - 2.5 - w[2]]);
      }
    }
    const k = p * 0.5 * (car ? 1 : 2 * Math.PI);
    const side = zone >= 2 && zone <= 4 ? 1 : -1;
    const l = rotVec(this.q, 1, 0, 0), u = rotVec(this.q, 0, 1, 0), f = rotVec(this.q, 0, 0, 1);
    // Порт дзеркальний за z: тангаж — той самий знак навколо «ліво», рискання й крен — протилежний.
    const pitch = zone <= 2 ? -k : k, rest = -side * k;
    this.addOmega([0, 1, 2].map((i) => l[i] * pitch + (u[i] + f[i]) * rest));
    if (!car && this.bodyMotion) {
      const a = 2 * Math.PI * this.rollRate, [w, h] = this.p.geo.size;
      this.pos[1] += (Math.sin(a) * (w / 2) * l[1] - Math.cos(a) * (h / 2) * u[1]) / 32;
    }
  }

  /**
   * Стан твердого тіла ззовні (стенд запису): осі кузова «ліво», «вгору», «уперед» у світі й ω (рад/с, світ).
   * Майже рівна машина (вгору·y > 0,7) лишається на кінематиці — тоді кути задає викликач.
   */
  setBody(left: number[], up: number[], fwd: number[], omega: number[]): void {
    this.free = up[1] <= 0.7;
    this.omega.fill(0);
    if (!this.free) {
      // Кінематика: тангаж і крен — складові ω у системі кузова (об/с), рискання — світова y.
      const [x, y, z, w] = this.q;
      const b = rotVec([-x, -y, -z, w], omega[0], omega[1], omega[2]);
      this.pitchRate = clamp(b[0] / (2 * Math.PI), 0.75);
      this.rollRate = clamp(-b[2] / (2 * Math.PI), 0.75);
      return;
    }
    this.q = quatFromBasis(left, up, fwd);
    for (let k = 0; k < 3; k++) this.omega[k] = omega[k];
    this.anglesFromQuat();
  }

  /** Двигун знову живий, лічильник перекидання скинуто (машину поставили на колеса). */
  revive(): void {
    this.stalled = false;
    this.overturnLeft = 0;
    this.needsReset = false;
  }

  /** Перехід у тверде тіло: ω у світі з рискання й кутових швидкостей тангажу та крену. */
  private enterFree(): void {
    if (this.free) return;
    const hy = this.yaw / 2, hp = this.pitch / 2;
    const qy: Quat = [0, Math.sin(hy), 0, Math.cos(hy)];
    const ax = rotVec(qy, 1, 0, 0);
    const az = rotVec(mulQuat(qy, [Math.sin(hp), 0, 0, Math.cos(hp)]), 0, 0, 1);
    const pr = this.pitchRate * 2 * Math.PI, rr = -this.rollRate * 2 * Math.PI;
    for (let k = 0; k < 3; k++) this.omega[k] = (k === 1 ? this.yawRate : 0) + ax[k] * pr + az[k] * rr;
    this.free = true;
  }

  /** Повернення до кінематики: кути з кватерніона, кутові швидкості — складові ω у системі кузова. */
  private leaveFree(): void {
    this.anglesFromQuat();
    const [x, y, z, w] = this.q;
    const b = rotVec([-x, -y, -z, w], this.omega[0], this.omega[1], this.omega[2]);
    this.pitchRate = clamp(b[0] / (2 * Math.PI), 0.75);
    this.rollRate = clamp(-b[2] / (2 * Math.PI), 0.75);
    this.yawRate = this.omega[1];
    this.omega.fill(0);
    this.free = false;
    this.orient();
  }

  /** Рискання, тангаж і крен з кватерніона (q = Ry(рискання)·Rx(тангаж)·Rz(крен)). */
  private anglesFromQuat(): void {
    const f = rotVec(this.q, 0, 0, 1), l = rotVec(this.q, 1, 0, 0);
    this.yaw = Math.atan2(f[0], f[2]);
    this.pitch = -Math.asin(Math.max(-1, Math.min(1, f[1])));
    const cp = Math.cos(this.pitch);
    this.roll = cp > 1e-6 ? Math.asin(Math.max(-1, Math.min(1, l[1] / cp))) : 0;
    // На даху (вісь «вгору» донизу) крен — понад 90°.
    if (rotY(this.q, 0, 1, 0) < 0) this.roll = (this.roll >= 0 ? Math.PI : -Math.PI) - this.roll;
  }

  /**
   * Тверде тіло на землі (`0x49bd40` → `0x496610` → `0x495f30`): гравітація, поштовх у середній точці дотику кузова
   * з площиною дороги, тертя, виштовхування. Маса — 1 (ділиться в формулах), момент інерції — 2 (ГІПОТЕЗА: поля
   * `.sim` для інерції немає; I = 2m дає стрибок кутової швидкості при ударі дахом об укіс, як у записі 202240 на
   * 58,63 с: 0,45 проти 0,41 об/с; I = 6m — 0,21).
   */
  private rigid(n: number, road: number, nrm: number[]): void {
    if (!n) {
      this.vel[1] -= 0.30625 * this.gravityK;
      this.roadPrev = null;
      this.clearance = 1;
      this.onGround = false;
      this.rearAir = true;
      return;
    }
    this.roadPrev = road;
    const q = this.q, pos = this.pos, v = this.vel, w = this.omega;
    let minD = Infinity, pen = 0, cnt = 0, wheelTouch = 0;
    const P = [0, 0, 0];
    for (let i = 0; i < this.bodyPts.length; i++) {
      const [bx, by, bz] = this.bodyPts[i];
      const r = rotVec(q, bx, by, bz);
      const d = r[0] * nrm[0] + (pos[1] + r[1] - road) * nrm[1] + r[2] * nrm[2];
      minD = Math.min(minD, d);
      if (i < 4 && d < 0.05) wheelTouch++;
      if (d < 0.01) {
        for (let k = 0; k < 3; k++) P[k] += r[k];
        cnt++;
        pen = Math.max(pen, -d);
      }
    }
    this.clearance = minD;
    // Гравітація — завжди (ГІПОТЕЗА: на рівній гілці `0x49bd40` лише при просвіті > 0,005, тут без неї машина висіла б
    // на ребрі колеса): тягне центр, а поштовх у точці опори дає момент — машина сама перевалюється.
    v[1] -= 0.30625 * this.gravityK;
    this.up.splice(0, 3, ...nrm);
    const upn = this.bodyUpDot(nrm);
    this.onGround = wheelTouch >= 2 && upn >= 0.5;
    this.rearAir = !this.onGround;
    this.wheelAir.fill(false);
    if (cnt) {
      const r = [P[0] / cnt, P[1] / cnt, P[2] / cnt];
      const vp = [v[0] + w[1] * r[2] - w[2] * r[1], v[1] + w[2] * r[0] - w[0] * r[2], v[2] + w[0] * r[1] - w[1] * r[0]];
      const vn = vp[0] * nrm[0] + vp[1] * nrm[1] + vp[2] * nrm[2];
      const rn = [r[1] * nrm[2] - r[2] * nrm[1], r[2] * nrm[0] - r[0] * nrm[2], r[0] * nrm[1] - r[1] * nrm[0]];
      const invI = 1 / 2, invM = 1;
      const j = 0.3 * (-vn / (invI * (rn[0] ** 2 + rn[1] ** 2 + rn[2] ** 2) + invM / 4));
      if (j >= 0.001) {
        // Тертя: проти дотичної швидкості точки, μ·j, не більше, ніж її погасити. μ — `0x5d0b94[поверхня]` (на 4 байти
        // раніше за таблицю відскоку `0x5d0b98`, тобто сусіднє число), при up·n > 0,707 — 0,1.
        const sf = this.wheels[0].surface & 15;
        const mu = upn > 0.707 ? 0.1 : sf > 0 ? BOUNCE[sf - 1] : 0.5;
        const vt = [vp[0] - nrm[0] * vn, vp[1] - nrm[1] * vn, vp[2] - nrm[2] * vn];
        const vtl = Math.hypot(vt[0], vt[1], vt[2]);
        const jt = vtl > 1e-6 ? Math.min(mu * j, vtl / (invM / 2)) / vtl : 0;
        const J = [nrm[0] * j - vt[0] * jt, nrm[1] * j - vt[1] * jt, nrm[2] * j - vt[2] * jt];
        const tq = [r[1] * J[2] - r[2] * J[1], r[2] * J[0] - r[0] * J[2], r[0] * J[1] - r[1] * J[0]];
        for (let k = 0; k < 3; k++) {
          v[k] += (J[k] * invM) / 2;
          w[k] += 2 * invI * tq[k];
        }
        // Спокій: лежить (up·n < 0,2), просвіт малий, поштовх слабкий, обертання повільне — гасне.
        if (upn < 0.2 && minD < 0.005 && j < 10 && Math.max(...w.map(Math.abs)) < 2 * Math.PI) {
          for (let k = 0; k < 3; k++) (w[k] *= 0.75), (v[k] *= 0.95);
        }
      } else for (let k = 0; k < 3; k++) (v[k] *= 0.9), (w[k] *= 0.9);
      for (let k = 0; k < 3; k++) {
        pos[k] += nrm[k] * pen;
        w[k] = clamp(w[k], OMEGA_MAX);
      }
      // Іскри (`0x496610`): середня точка дотику, сила — 4·|v·n| після поштовху.
      const sv = 4 * Math.abs(v[0] * nrm[0] + v[1] * nrm[1] + v[2] * nrm[2]);
      this.spark = { x: pos[0] + r[0], y: pos[1] + r[1], z: pos[2] + r[2], force: sv, kind: 'ground' };
      // Удар кузовом об землю на нахилі: відскок за поверхнею, ковзання й обертання гаснуть (`0x49bd40`).
      if (upn < 0.707 && v[1] < -2) {
        v[1] -= BOUNCE[this.wheels[0].surface & 15] * v[1];
        for (let k = 0; k < 3; k++) w[k] *= 0.95;
        v[0] *= 0.95;
        v[2] *= 0.95;
      }
    }
    if (upn < 0) this.stalled = true;
    // Знову на колесах (up·n ≥ 0,939) — назад до кінематики кузова.
    if (upn >= 0.939 && wheelTouch >= 3) this.leaveFree();
  }

  /**
   * Перекинута машина (`0x40f740`): лічильник стартує, коли вісь «вгору» кузова майже горизонтальна чи донизу
   * (ГІПОТЕЗА: нормаль зрізу траси `car+0x3c4` — як світова вертикаль); встала сама з живим двигуном — скидається;
   * дійшов до нуля — `needsReset` (drive ставить машину на дорогу).
   */
  private overturn(): void {
    const upY = rotY(this.q, 0, 1, 0);
    if (this.overturnLeft <= 0 && upY < 0.1) this.overturnLeft = OVERTURN_WAIT;
    if (this.overturnLeft <= 0) return;
    if (upY > 0.75 && !this.stalled) this.overturnLeft = 0;
    // Без дороги під центром лічильник іде вдесятеро швидше (`car+0x464` = 0).
    else if ((this.overturnLeft -= this.base.known && this.centre.elem < 0 ? 10 * STEP : STEP) <= 0) {
      this.overturnLeft = 0;
      this.needsReset = true;
    }
  }

  /**
   * Кузов без пружин (`0x499a70`): точки коліс (низ коліс у системі кузова) порівнюємо з дорогою під ними. Занурення
   * `h` (дорога − точка) дає хід колеса для вигляду, а різниці занурень по осях і боках разом зі згладженими
   * прискореннями `dc4`/`dc8` — прирости кутових швидкостей тангажу й крену. Рівновага: Σзадніх − Σпередніх = 8·dc4.
   */
  private body(n: number): void {
    const p = this.p;
    const lon = this.lastLong, lat = -this.lastLat; // бічне в оригіналі — уздовж «вправо»
    this.dc4 = 0.8 * this.dc4 + p.pitchGain * lon * (lon <= 0 ? 0.175 : 0.125);
    this.dc8 = 0.8 * this.dc8 + p.rollGain * lat * 0.25;
    const R = p.geo.wheelRadius;
    const q = this.q;
    const H = [0, 0, 0, 0];
    let air = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const [ox, oz] = this.offs[i];
      // Точка колеса, опущена на f56 (заниження), у світі: pos + q·(ox, −R − f56, oz).
      const py = this.pos[1] + rotY(q, ox, -R - p.lowering, oz);
      const d = this.hits[i] ? this.heights[i] - py : -1;
      // Хід колеса: у повітрі — до −1,6·f57 зі згладженням навпіл; стиснення — до (f57 − f56)·0,9 спереду, ·0,75 ззаду.
      const top = (p.travel - p.lowering) * (i < 2 ? 0.9 : 0.75);
      let k = 1;
      if (d <= 0) w.compression = (Math.max(d, -1.6 * p.travel) + w.compression) * 0.5;
      else {
        if (d > 2 * top) k = 1.25;
        w.compression = Math.min(d, top);
      }
      // Занурення не менше −0,30625; нижче −0,2042 колесо в повітрі, і його внесок ×0,8.
      let h = Math.max(-0.30625, d) * this.up[1];
      this.wheelAir[i] = h < -0.2042;
      if (h < -0.2042) {
        h *= 0.8;
        air++;
      }
      H[i] = k * h;
    }
    // Нахил дороги понад 45° чи всі колеса в повітрі: прискорення вдвічі менші, кутові швидкості не оновлюються.
    if (!n || !this.onGround || air === 4 || this.up[1] < 0.707) {
      if (this.up[1] < 0.707) {
        this.dc4 *= 0.5;
        this.dc8 *= 0.5;
      }
      return;
    }
    const D = 8;
    const tp = clamp((H[2] + H[3] - H[0] - H[1]) / D - this.dc4, p.pitchLimit);
    const tr = clamp((H[1] + H[3] - H[0] - H[2]) / D + (1 - this.controls.throttle * 0.2) * this.dc8, p.rollLimit);
    this.pitchRate = clamp(p.pitchDamp * 0.925 * this.pitchRate + tp, 0.75);
    this.rollRate = clamp(p.rollDamp * this.rollRate + tr, 0.75);
  }

  /** Кузов уздовж площини дороги (на старті й після скидання): абсолютні тангаж і крен з нормалі `up`. */
  private levelBody(): void {
    this.pitchRate = this.rollRate = 0;
    if (!this.bodyMotion) return;
    const u = this.up, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    // Нахил уздовж руху й упоперек: похідні площини (−n_x/n_y, −n_z/n_y) уздовж «уперед» і «ліво».
    const gf = -(u[0] * s + u[2] * c) / u[1];
    const gl = -(u[0] * c - u[2] * s) / u[1];
    this.pitch = -Math.atan(gf);
    this.roll = Math.atan(gl * Math.cos(this.pitch));
    this.orient();
  }

  /** Скалярний добуток «вгору» кузова з нормаллю дороги (`car+0x3a0`). */
  private bodyUpDot(n: number[]): number {
    const [x, y, z, w] = this.q;
    // Друга колонка матриці кватерніона — вісь «вгору» кузова.
    const ux = 2 * (x * y - w * z), uy = 1 - 2 * (x * x + z * z), uz = 2 * (y * z + w * x);
    return ux * n[0] + uy * n[1] + uz * n[2];
  }

  /**
   * Висота кузова гравця (`0x49a900`, викликається з `0x499a70`). Снепу до полігона немає:
   * - точки коліс P_i = pos + R·(низ колеса) порівнюються з площиною дороги (G — середнє 4 точок дороги, n — нормаль):
   *   d_i = (P_i − G)·n; просвіт c = ½·(середнє d + найменше d) на рівній машині (up·n > 0,939), інакше найменше d;
   * - vg = (G_y − G_y минулого тіку)·32 — вертикальна швидкість дороги;
   * - гравітація лише при c > 0,005: vy −= 0,30625·k (`car+0x84`);
   * - на землі (vg − vy ≤ 6, c < 0,005): кузов піднімається на −c за тік, vy = vg, а поки обидві додатні —
   *   max(vy, vg): на гребені й трампліні машина зберігає набрану вертикальну швидкість і злітає;
   * - сильний удар (vg − vy > 6, c < −0,05): піднімає до −0,05 і відскакує vy = vg + 0,4·b·(vg − vy), b — таблиця
   *   поверхонь `0x5d0b98` (ГІПОТЕЗА: матеріали порту ще не зіставлено, береться b[0] = 0,5);
   * - вісь у повітрі, якщо обидва її колеса в повітрі й c > 0,05; обидві осі — сил шин немає.
   */
  private vertical(n: number, road: number, nrm: number[]): void {
    const R = this.p.geo.wheelRadius;
    if (!n) {
      this.vel[1] -= 0.30625 * this.gravityK;
      this.roadPrev = null;
      this.clearance = 1;
      this.onGround = false;
      this.rearAir = true;
      return;
    }
    // ГІПОТЕЗА (запобіжник порту, в оригіналі межі не знайдено): дорога, що за тік змінилася більш як на 4 м, — інший
    // ярус (політ під мостом, повернення з-за меж світу), а не підйом: без межі це давало vy у сотні м/с.
    const vg = this.roadPrev === null || Math.abs(road - this.roadPrev) > LEVEL_GAP ? 0 : (road - this.roadPrev) * 32;
    this.roadPrev = road;
    const q = this.q;
    const P: number[][] = [];
    let gx = 0, gz = 0;
    for (let i = 0; i < 4; i++) {
      const [ox, oz] = this.offs[i];
      const pt = rotVec(q, ox, -R, oz);
      P.push([this.pos[0] + pt[0], this.pos[1] + pt[1], this.pos[2] + pt[2]]);
      gx += P[i][0] / 4;
      gz += P[i][2] / 4;
    }
    const d = P.map((pt) => (pt[0] - gx) * nrm[0] + (pt[1] - road) * nrm[1] + (pt[2] - gz) * nrm[2]);
    const upn = this.bodyUpDot(nrm);
    const min = Math.min(...d);
    let c = upn > 0.939 ? 0.5 * ((d[0] + d[1] + d[2] + d[3]) / 4 + min) : min;
    if (c > 0.005) this.vel[1] -= 0.30625 * this.gravityK;
    const vy = this.vel[1];
    const rel = vg - vy;
    const settle = () => {
      this.pos[1] -= c;
      c = 0;
      this.vel[1] = vy <= 0 || vg <= 0 ? vg : Math.max(vy, vg);
    };
    if (upn >= 0.939 || c >= 0.001) {
      if (rel <= 6) {
        if (c < 0.005) settle();
      } else if (c < -0.05) {
        this.pos[1] += -0.05 - c;
        c = -0.05;
        // Пружність — за поверхнею під найнижчою точкою (ГІПОТЕЗА: яке колесо бере оригінал, не з'ясовано).
        this.vel[1] = vg + 0.4 * BOUNCE[this.wheels[d.indexOf(min)].surface & 15] * rel;
      }
    } else {
      // Нахилена (up·n < 0,939) і торкається землі — тверде тіло (`0x496610`).
      this.enterFree();
      this.rigid(n, road, nrm);
      return;
    }
    this.clearance = c;
    this.up.splice(0, 3, ...nrm);
    const air = this.wheelAir;
    const frontAir = air[0] && air[1] && c > 0.05, rearAir = air[2] && air[3] && c > 0.05;
    this.onGround = !(frontAir && rearAir);
    this.rearAir = rearAir;
  }

  /** Орієнтація: площина дороги + рискання, далі тангаж (навколо осі «ліво») і крен (навколо «уперед»). */
  private orient(): void {
    if (this.bodyMotion) {
      // Гравець: рискання навколо світової вертикалі, далі абсолютні тангаж і крен (`0x49b8e0`, без прив'язки до нормалі).
      const hy = this.yaw / 2, hp = this.pitch / 2, hr = this.roll / 2;
      const base: Quat = [0, Math.sin(hy), 0, Math.cos(hy)];
      this.q = mulQuat(base, mulQuat([Math.sin(hp), 0, 0, Math.cos(hp)], [0, 0, Math.sin(hr), Math.cos(hr)]));
      return;
    }
    const u = this.up;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let fx = s, fy = 0, fz = c;
    const d = fx * u[0] + fz * u[2];
    fx -= u[0] * d;
    fy -= u[1] * d;
    fz -= u[2] * d;
    const l = Math.hypot(fx, fy, fz);
    const f = [fx / l, fy / l, fz / l];
    const left = [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]];
    const base = quatFromBasis(left, u, f);
    const hp = this.pitch / 2, hr = this.roll / 2;
    const qp: Quat = [Math.sin(hp), 0, 0, Math.cos(hp)];
    const qr: Quat = [0, 0, Math.sin(hr), Math.cos(hr)];
    this.q = mulQuat(base, mulQuat(qp, qr));
  }

  /** Чи є під точкою дорога не далі за 4 м від висоти y (`0x474060` + межа `0x5b2404`). */
  private onRoad(ground: Ground, x: number, z: number, y: number): boolean {
    wallCache.elem = -1;
    const h = ground.wheel(x, z, y, wallHit, wallCache);
    return !!h && Math.abs(h.y - y) <= LEVEL_GAP;
  }

  /**
   * Межі траси `.edg` (`0x495020` → `0x494000` → `0x493f10` → `0x493e40`). Вісім точок кузова (низ — на всю довжину,
   * верх — на половину) рахуються один раз; точка, під якою є дорога, стіни не зачіпає. Решта — промінь від
   * поточного центру машини (якщо й центр поза дорогою — від місця тік тому) до точки; з ребер, які він перетнув,
   * береться одне — найближче за висотою. Ребро однобічне: нормаль (−e_z, e_x) дивиться на дорогу. Тоді:
   * - нормальна швидкість −v·n = c > 0 обертається з відскоком 0,1 (`v += n·c·1,1`), тертя вздовж стіни немає;
   * - зсув точки до лінії ребра ×1,01·1,05 — лише якщо точка після нього лягає на дорогу;
   * - рискання **задається** (не додається), якщо c < 15 м/с або швидкість уперед < 20 м/с:
   *   ±0,25·min(|n·вперед|, |n·вправо|) об/с, ззаду ×0,5, знак — від стіни (кут, що вдарився, відходить);
   * - швидкість ×0,998; сила 3·c (якщо c < |v|/8 — 3·|v|/12), понад 20 — пошкодження й поштовх кузова (`kick`).
   */
  collideWalls(ground: Ground, walls: Walls): void {
    const [w, h, len] = this.p.geo.size;
    const W = w / 2, H = h / 2, L = len / 2;
    const s = walls.seg;
    const l = rotVec(this.q, 1, 0, 0), up = rotVec(this.q, 0, 1, 0), f = rotVec(this.q, 0, 0, 1);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const rx = -fz, rz = fx; // «вправо» машини (у порту z дзеркальна)
    // Центр коробки: низ коліс — на H нижче.
    const off = H - this.p.geo.wheelRadius;
    const c0 = [this.pos[0] + up[0] * off, this.pos[1] + up[1] * off, this.pos[2] + up[2] * off];
    const cy = c0[1];
    let back = -1; // зсув початку променя: 0 — центр на дорозі, 1/32 — поза нею
    let vf = this.vel[0] * fx + this.vel[2] * fz;
    const bottom = this.pos[1] - this.p.geo.wheelRadius;
    let sx0 = 0, sy0 = 0, sz0 = 0, sf = 0;
    for (let k = 0; k < 8; k++) {
      const sv = k < 4 ? -H : H, sl = (k & 2 ? -1 : 1) * (k < 4 ? L : L / 2), sw = k & 1 ? -W : W;
      const kx = c0[0] + up[0] * sv + f[0] * sl + l[0] * sw;
      const ky = c0[1] + up[1] * sv + f[1] * sl + l[1] * sw;
      const kz = c0[2] + up[2] * sv + f[2] * sl + l[2] * sw;
      const near = walls.near(kx, kz);
      if (!near.length) continue;
      if (back < 0) back = this.onRoad(ground, this.pos[0], this.pos[2], cy) ? 0 : 1 / 32;
      const sx = this.pos[0] + up[0] * off - this.vel[0] * back, sz = this.pos[2] + up[2] * off - this.vel[2] * back;
      const dx = kx - sx, dz = kz - sz, my = (cy + ky) / 2;
      let best = Infinity, e = -1;
      for (const i of near) {
        const o = i * WALL_STRIDE;
        const ax = s[o], az = s[o + 1], ex = s[o + 2] - ax, ez = s[o + 3] - az;
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-9) continue;
        // Перетин відрізків центр→точка і A→B.
        const t = ((ax - sx) * ez - (az - sz) * ex) / den;
        const u = ((ax - sx) * dz - (az - sz) * dx) / den;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const dy = Math.abs((s[o + 4] + s[o + 5]) / 2 - my);
        if (dy < best) (best = dy), (e = o);
      }
      if (e < 0 || this.onRoad(ground, kx, kz, cy)) continue;
      // Точка іскор (`0x495020`): останній кут за стіною, ще до виштовхування, навіть якщо машина вже відходить.
      sx0 = kx;
      sy0 = k < 4 ? bottom : bottom + h;
      sz0 = kz;
      const ax = s[e], az = s[e + 1], ex = s[e + 2] - ax, ez = s[e + 3] - az;
      const el = Math.hypot(ex, ez);
      const nx = ez / el, nz = -ex / el;
      const c = -(this.vel[0] * nx + this.vel[2] * nz);
      if (c <= 0) continue;
      const depth = ((ax - kx) * nx + (az - kz) * nz) * 1.01;
      const v = approxLen(this.vel[0], this.vel[2]);
      const force = c >= 0.125 * v ? 3 * c : (3 * v) / 12;
      sf = Math.max(sf, force);
      this.vel[0] += nx * c * 1.1;
      this.vel[2] += nz * c * 1.1;
      if (this.onRoad(ground, kx + nx * depth, kz + nz * depth, cy)) {
        this.pos[0] += nx * depth * 1.05;
        this.pos[2] += nz * depth * 1.05;
      }
      if (c < 15 || vf < 20) {
        const a = nx * fx + nz * fz, b = nx * rx + nz * rz;
        let m = Math.min(Math.abs(a), Math.abs(b)) * 0.25;
        if (a >= 0) m = (b > 0 ? -m : m) * 0.5;
        else if (b < 0) m = -m;
        // Оригінал: додатне рискання — праворуч, у порту yawRate (рад/с) зі зворотним знаком.
        this.yawRate = -2 * Math.PI * m;
        if (this.free) this.omega[1] = this.yawRate;
      }
      for (let i = 0; i < 3; i++) this.vel[i] *= 0.998;
      vf = this.vel[0] * fx + this.vel[2] * fz;
      this.impact = Math.max(this.impact, c);
      if (force > 20) {
        this.damage?.hit(nx, nz, this.yaw, force);
        this.kick(Damage.zoneOf(nx, nz, this.yaw), force, false);
      }
    }
    if (sf > 0) this.spark = { x: sx0, y: sy0, z: sz0, force: sf, kind: 'wall' };
  }
}
