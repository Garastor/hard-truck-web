/**
 * Пошкодження машини NFS5 (реверс `Porsche.exe`, re/notes/nfs5/drive.md «Пошкодження»). Власна реалізація.
 *
 * 10 зон 0…100: кільце 0 перед-ліво, 1 перед, 2 перед-право, 3 правий бік, 4 зад-право, 5 зад, 6 зад-ліво,
 * 7 лівий бік (7↔0 замкнено), 8 дах, 9 не вживається. Зону вибирає нормаль n (від перешкоди до машини) в осях
 * машини: r = n·праворуч, f = n·вперед (0x494df0). Удар понад 10 записує зону: d = сила·0,5 (≤ 100),
 * zone = max(zone, d), сусіди по кільцю — max(сусід, (зона + наступний за сусідом)/2) (0x494500).
 *
 * Вузли (деталі `nfs5.prt` не читаються — одна деталь на вузол якості 100 з типовими масками зон, ГІПОТЕЗА):
 * внесок = середнє зон маски. Двигун — (зона 1 + внесок)/2, маска за розташуванням двигуна (.sim f2: зад — 4–6,
 * середина — 5, перед — 1); коробка — та сама маска; гальма, шини, підвіска — кути 0, 2, 4, 6; аеро — 1 і 5.
 */
export const DAMAGE_ZONES = 10;

export class Damage {
  readonly zones = new Float32Array(DAMAGE_ZONES);
  private engineMask: number[];

  constructor(engineLayout = 0) {
    this.engineMask = engineLayout === 2 ? [1] : engineLayout === 1 ? [5] : [4, 5, 6];
  }

  /** Зона за нормаллю (nx, nz — від перешкоди до машини, світ), курсом машини yaw і вертикаллю ny (дах). */
  static zoneOf(nx: number, nz: number, yaw: number, ny = 0): number {
    if (ny < -0.5) return 8;
    const fwdX = Math.sin(yaw), fwdZ = Math.cos(yaw);
    // Праворуч від машини (локальна +x — ліво).
    const rightX = -Math.cos(yaw), rightZ = Math.sin(yaw);
    const r = nx * rightX + nz * rightZ;
    const f = nx * fwdX + nz * fwdZ;
    if (Math.abs(r) < 0.1) return f < 0 ? 1 : 5;
    if (Math.abs(f) < 0.1) return r > 0 ? 7 : 3;
    if (f < 0) return r > 0 ? 0 : 2;
    return r > 0 ? 6 : 4;
  }

  /** Удар силою force (3 × швидкість зближення, м/с) з нормаллю від перешкоди до машини. Повертає зону чи −1. */
  hit(nx: number, nz: number, yaw: number, force: number, ny = 0): number {
    if (force <= 10) return -1;
    const z = this.zones;
    const i = Damage.zoneOf(nx, nz, yaw, ny);
    z[i] = Math.max(z[i], Math.min(100, force * 0.5));
    if (i < 8) {
      for (const s of [-1, 1]) {
        const n = (i + s + 8) % 8;
        const n2 = (i + 2 * s + 8) % 8;
        z[n] = Math.max(z[n], (z[i] + z[n2]) * 0.5);
      }
    }
    return i;
  }

  private avg(mask: number[]): number {
    let s = 0;
    for (const i of mask) s += this.zones[i];
    return s / mask.length;
  }

  /**
   * Знос машини кар'єри на старті (ключі меню 0…100, `DriveOptions.wear`). Вузол = знос групи +
   * внесок зон заїзду (≤ 100) — ГІПОТЕЗА: в оригіналі деталі зберігають своє пошкодження між заїздами, як саме воно
   * складається із зонами, не з'ясовано. Підвіска — середнє suspension, shocks, swaybars; аеро — bodywork; cosmetic — лише вигляд (`visualZones`).
   */
  wear: Partial<Record<string, number>> = {};

  private worn(base: number, ...groups: string[]): number {
    const v = groups.map((g) => this.wear[g]).filter((x): x is number => typeof x === 'number');
    const w = v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
    return Math.min(100, base + Math.max(0, w));
  }

  /**
   * Зони для вигляду (вм'ятини й подряпини): зони заїзду, але кузовне кільце 0…7 — не менше `cosmetic` зносу
   * (ГІПОТЕЗА). Самі `zones` (і `damageZones` результату) — лише цей заїзд, від 0.
   */
  visualZones(): Float32Array {
    const c = Math.min(100, Math.max(0, this.wear.cosmetic ?? 0));
    if (!c) return this.zones;
    const v = this.zones.slice();
    for (let i = 0; i < 8; i++) v[i] = Math.max(v[i], c);
    return v;
  }

  /** Вузли лише від зон цього заїзду (без зносу) — для результату `damageNodes`. */
  raceNodes(): { engine: number; transmission: number; brakes: number; suspension: number; tires: number } {
    const corners = this.avg([0, 2, 4, 6]);
    return { engine: (this.zones[1] + this.avg(this.engineMask)) / 2, transmission: this.avg(this.engineMask), brakes: corners, suspension: corners, tires: corners };
  }

  /** Двигун 0…100: момент × (1 − E/300). */
  get engine(): number {
    return this.worn((this.zones[1] + this.avg(this.engineMask)) / 2, 'engine');
  }
  /** Коробка: момент × (1 − G·0,005), гальмування двигуном × min(5, 1 + G·0,02). */
  get gearbox(): number {
    return this.worn(this.avg(this.engineMask), 'transmission');
  }
  /** Гальма: сила × (1 − B·0,005). */
  get brakes(): number {
    return this.worn(this.avg([0, 2, 4, 6]), 'brakes');
  }
  /** Шини: межа зчеплення × (1 − T·0,005). */
  get tires(): number {
    return this.worn(this.avg([0, 2, 4, 6]), 'tires');
  }
  /** Аеро: притискна сила × (1 − A·0,005). */
  get aero(): number {
    return this.worn(this.avg([1, 5]), 'bodywork');
  }
  /** Підвіска: смикання керма раз на 4 тіки. */
  get suspension(): number {
    return this.worn(this.avg([0, 2, 4, 6]), 'suspension', 'shocks', 'swaybars');
  }
  /** Загальне (табло, 0x493cc0): середнє всіх 10 зон. */
  get total(): number {
    let s = 0;
    for (const v of this.zones) s += v;
    return s / DAMAGE_ZONES;
  }

  reset(): void {
    this.zones.fill(0);
  }
}
