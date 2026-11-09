/**
 * Віддача (force feedback) старих коліс Logitech (MOMO Racing, MOMO Force, Driving Force, Formula Force EX) через
 * WebHID — лише Chrome / Edge на ПК; у Safari WebHID немає. Gamepad API віддачі коліс не має, тож команди йдуть
 * напряму пристрою: «класичний» протокол Logitech, 7 байтів на звіт (як відкритий драйвер Linux hid-lg4ff /
 * new-lg4ff). Без цього колесо після ввімкнення тримає власну жорстку пружину самоцентрування — гра її вимикає й
 * дає свої сили (ffbModel.ts). Копія з першої гри (спільного коду між іграми немає); у другій грі загальна сила —
 * повзунок «віддача» меню Esc «Керування» (ht2.settings.v1 `force`, як [EFFECTS] force king.exe), знак — ht2.ffb.v1.
 *
 * Слоти: 0 — постійна сила (самоцентрування, поштовхи), 1 — демпфер (в'язкість керма).
 */

export const LOGITECH_VID = 0x046d;

/** Мінімальні типи WebHID (у lib.dom TypeScript їх немає). */
interface HIDDeviceLike {
  readonly opened: boolean;
  readonly vendorId: number;
  readonly productId: number;
  readonly productName: string;
  readonly collections: readonly { outputReports?: readonly unknown[] }[];
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: BufferSource): Promise<void>;
}
interface HIDLike {
  getDevices(): Promise<HIDDeviceLike[]>;
  requestDevice(o: { filters: { vendorId: number }[] }): Promise<HIDDeviceLike[]>;
  addEventListener(t: 'disconnect', f: (e: { device: HIDDeviceLike }) => void): void;
}
const hid = (): HIDLike | null => ((navigator as Navigator & { hid?: HIDLike }).hid ?? null);

export const ffbSupported = (): boolean => hid() !== null;

const cmd = (...b: number[]): Uint8Array => {
  const out = new Uint8Array(7);
  out.set(b.slice(0, 7));
  return out;
};
const u8 = (x: number) => Math.max(0, Math.min(255, Math.round(x)));

/** Зупинити всі сили. */
export const STOP_ALL = cmd(0xf3);
/** Вимкнути вбудовану пружину самоцентрування колеса. */
export const AUTOCENTER_OFF = cmd(0xf5);

/**
 * Вбудована пружина з силою m 0…1 (повернути колесу «як було» при виході). Формула — як у hid-lg4ff
 * (set_autocenter_default): дві ділянки, MOMO без поправки, решта коліс — половина першого коефіцієнта.
 */
export function packAutocenter(m: number, momo: boolean): Uint8Array[] {
  const mag = Math.round(Math.max(0, Math.min(1, m)) * 0xffff);
  if (mag === 0) return [AUTOCENTER_OFF];
  let a: number;
  let b: number;
  if (mag <= 0xaaaa) {
    a = 0x0c * mag;
    b = 0x80 * mag;
  } else {
    a = 0x0c * 0xaaaa + 0x06 * (mag - 0xaaaa);
    b = 0x80 * 0xaaaa + 0xff * (mag - 0xaaaa);
  }
  if (!momo) a >>= 1;
  const ka = Math.floor(a / 0xaaaa);
  return [cmd(0xfe, 0x0d, ka, ka, Math.floor(b / 0xaaaa)), cmd(0x14)];
}

/** Постійна сила, слот 0: level −1…1 → байт навколо 0x80 (знак — див. WheelFfb.invert). */
export function packConstant(level: number): Uint8Array {
  return cmd(0x11, 0x00, u8(0x80 + Math.max(-1, Math.min(1, level)) * 0x7f));
}

/** Демпфер, слот 1: коефіцієнт k 0…1 (4 біти на бік), межа сили clip 0…1. k = 0 — вимкнути слот. */
export function packDamper(k: number, clip = 1): Uint8Array {
  const kk = Math.max(0, Math.min(15, Math.round(k * 15)));
  if (kk === 0) return cmd(0x23);
  return cmd(0x21, 0x0c, kk, 0, kk, 0, u8(clip * 255));
}

/** Початковий стан слотів (як init_slots у new-lg4ff): постійна сила нуль, решта вимкнені. */
export const INIT_SLOTS = [cmd(0x11, 0x00, 0x80), cmd(0x23), cmd(0x43), cmd(0x83)];

/** Колеса MOMO (046d:c295 MOMO Force, 046d:ca03 MOMO Racing). */
const MOMO = new Set([0xc295, 0xca03]);

/**
 * Пристрій віддачі. Звіти відправляються по одному (sendReport — асинхронний): поки попередній іде, нові значення
 * слотів лише запам'ятовуються, і йде останнє — USB не засипається чергою застарілих сил.
 */
export class WheelFfb {
  /** Обернути знак сили (напрям «вправо» в колес різний; визначає перевірка в майстрі). */
  invert = false;
  /** Загальна сила 0…1 (налаштування). */
  gain = 1;
  private readonly wanted = new Map<number, Uint8Array>();
  private readonly sent = new Map<number, string>();
  private busy = false;
  private dead = false;

  private constructor(readonly device: HIDDeviceLike) {}

  get name(): string {
    return this.device.productName;
  }
  get productId(): number {
    return this.device.productId;
  }

  /** Чи це той самий пристрій, що й геймпад (Chrome пише в Gamepad.id «Vendor: 046d Product: ca03»). */
  matches(gamepadId: string): boolean {
    const m = /Product:\s*([0-9a-f]{4})/i.exec(gamepadId) ?? /([0-9a-f]{4})-([0-9a-f]{4})/i.exec(gamepadId);
    const pid = m ? parseInt(m[m.length - 1], 16) : NaN;
    return Number.isNaN(pid) || pid === this.device.productId;
  }

  /** Попросити дозвіл (лише в жесті користувача): вікно вибору пристрою браузера. */
  static async request(): Promise<WheelFfb | null> {
    const h = hid();
    if (!h) return null;
    const [d] = await h.requestDevice({ filters: [{ vendorId: LOGITECH_VID }] }).catch(() => []);
    return d ? WheelFfb.start(d) : null;
  }

  /** Пристрій, на який дозвіл уже дано (без жесту) — під час старту заїзду. */
  static async reconnect(): Promise<WheelFfb | null> {
    const h = hid();
    if (!h) return null;
    const ds = await h.getDevices().catch(() => []);
    const d = ds.find((x) => x.vendorId === LOGITECH_VID && x.collections.some((c) => c.outputReports?.length));
    return d ? WheelFfb.start(d) : null;
  }

  private static async start(d: HIDDeviceLike): Promise<WheelFfb | null> {
    try {
      if (!d.opened) await d.open();
    } catch {
      return null;
    }
    const f = new WheelFfb(d);
    hid()!.addEventListener('disconnect', (e) => {
      if (e.device === d) f.dead = true;
    });
    // Вимкнути вбудовану пружину (через неї кермо туге) і скинути слоти.
    await f.raw(STOP_ALL);
    await f.raw(AUTOCENTER_OFF);
    for (const c of INIT_SLOTS) await f.raw(c);
    return f;
  }

  private async raw(c: Uint8Array): Promise<boolean> {
    if (this.dead) return false;
    try {
      await this.device.sendReport(0, c as BufferSource);
      return true;
    } catch {
      return false;
    }
  }

  /** Поставити значення слота (відправиться, якщо змінилось). */
  private put(slot: number, c: Uint8Array): void {
    const key = c.join(',');
    if (this.sent.get(slot) === key && !this.wanted.has(slot)) return;
    this.wanted.set(slot, c);
    void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    while (this.wanted.size && !this.dead) {
      const [slot, c] = this.wanted.entries().next().value as [number, Uint8Array];
      this.wanted.delete(slot);
      const key = c.join(',');
      if (this.sent.get(slot) === key) continue;
      if (await this.raw(c)) this.sent.set(slot, key);
    }
    this.busy = false;
  }

  /** Постійна сила −1…1: плюс — повернути кермо праворуч. */
  force(level: number): void {
    this.put(0, packConstant((this.invert ? -level : level) * this.gain));
  }

  /** В'язкість 0…1. */
  damper(k: number): void {
    this.put(1, packDamper(k * this.gain));
  }

  /** Вимкнути сили (пауза, меню). Вбудовану пружину не повертаємо — кермо лишається легким. */
  idle(): void {
    this.force(0);
    this.damper(0);
  }

  /** Повернути колесу вбудовану пружину (вихід із гри) і закрити. */
  async release(autocenter = 0): Promise<void> {
    this.wanted.clear();
    await this.raw(STOP_ALL);
    for (const c of packAutocenter(autocenter, MOMO.has(this.device.productId))) await this.raw(c);
  }
}

/** Налаштування віддачі пристрою в цьому браузері: знак (з перевірки напряму в майстрі). Сила — `setFfbGain`. */
export interface FfbSettings {
  invert: boolean;
}
const FFB_KEY = 'ht2.ffb.v1';
export function loadFfbSettings(): FfbSettings {
  try {
    const s = JSON.parse(localStorage.getItem(FFB_KEY) ?? 'null') as Partial<FfbSettings> | null;
    return { invert: !!s?.invert };
  } catch {
    return { invert: false };
  }
}
export function saveFfbSettings(s: FfbSettings): void {
  try {
    localStorage.setItem(FFB_KEY, JSON.stringify(s));
  } catch {
    /* приватний режим */
  }
}

/** Загальна сила 0…1 — повзунок «віддача» (Ht2Settings.force); 0 — віддачу вимкнено. */
let gain = 0.5;
export function ffbGain(): number {
  return gain;
}
export function setFfbGain(g: number): void {
  gain = Math.max(0, Math.min(1, g));
  void shared?.then((f) => f && (f.gain = gain));
}

/** Один відкритий пристрій на сторінку (майстер і заїзд ділять його). */
let shared: Promise<WheelFfb | null> | null = null;
export function sharedFfb(request = false): Promise<WheelFfb | null> {
  if (request) shared = WheelFfb.request();
  else shared ??= WheelFfb.reconnect();
  return shared.then((f) => {
    if (f) {
      f.gain = gain;
      f.invert = loadFfbSettings().invert;
    } else shared = null;
    return f;
  });
}
