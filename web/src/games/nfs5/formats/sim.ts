/**
 * Параметри машини `Simulation/CarData/*.sim` (328 Б): назва 64 Б (ASCII з нулем), далі 66 полів по 4 Б (f0 = 0x40);
 * цілі — f2…f5, f9, решта f32. Значення полів — з реверсу `Porsche.exe` (читання `0x49c6c0`, доведення `0x49cb50`;
 * re/notes/nfs5/drive.md). Тут — поля як у файлі (одиниці файлу); переведення — physics/params.ts.
 */

export const SIM_SIZE = 328;

export interface SimData {
  name: string;
  /** Сирі поля від 0x40 як f32 і як i32. */
  floats: Float32Array;
  ints: Int32Array;
  /** f0 — маса, кг. */
  mass: number;
  /** f1 — колісна база, мм. */
  wheelbase: number;
  /** f2 — двигун: 0 ззаду, 1 посередині, 2 спереду (у фізиці не використовується). */
  engineLayout: number;
  /** f3 — наддув: 0 немає, 1 турбо, 2 компресор (лише показник/звук). */
  boost: number;
  /** f4 — передач уперед. */
  gearCount: number;
  /** f5 — час перемикання, тіків фізики (1/32 с). */
  shiftTicks: number;
  /** f6 — ККД трансмісії, %. */
  efficiency: number;
  /** f7 — частка тяги на передню вісь, % (0 — задній привід). */
  frontDrive: number;
  /** f8…f15 — передавальні числа: [задня, нейтраль, 1…gearCount]. */
  gears: number[];
  /** f16 — головна пара. */
  finalDrive: number;
  /** f17–f19 — шина: ширина, мм; профіль, %; диск, дюйми. */
  tireWidth: number;
  tireProfile: number;
  rimInches: number;
  /** f20 — найбільша швидкість, миль/год (калібрує опір повітря). */
  topSpeedMph: number;
  /** f21 — оберти відсічки. */
  redline: number;
  /** f22 — гальмування двигуном, %. */
  engineBrake: number;
  /** f23–f43 — крива моменту, lb·ft: 21 точка через 500 об/хв (0…10000). */
  torqueLbFt: number[];
  /** f44 — частка ваги на передню вісь, %. */
  weightFront: number;
  /** f45 — зчеплення шин μ. */
  grip: number;
  /** f46 — висота центру мас (перенесення ваги), %. */
  cgHeight: number;
  /** f47 — найбільший кут керма, 1/256 оберту. */
  steerLock: number;
  /** f48 — сходження, одиниці керма (±127). */
  toe: number;
  /** f49 — гальмівне сповільнення, м/с². */
  brakeDecel: number;
  /** f50 — гальмівний баланс (перед), %. */
  brakeFront: number;
  /** f51/f52 — притискна сила перед/зад, ×0,001. */
  downforceFront: number;
  downforceRear: number;
  /** f53/f54 — згасання тангажу/крену, %. */
  pitchDamp: number;
  rollDamp: number;
  /** f55 — жорсткість підвіски. */
  stiffness: number;
  /** f56 — заниження, мм; f57 — хід підвіски, мм. */
  lowering: number;
  travel: number;
  /** f58/f59 — тангаж від прискорення / крен від бічної сили, ×0,001. */
  pitchGain: number;
  rollGain: number;
  /** f60 — розподіл поперечного перенесення ваги; f61/f62 — межі тангажу/крену. */
  lateralSplit: number;
  pitchLimit: number;
  rollLimit: number;
  /** f63, f65 — AI: дальність погляду, кривизна → швидкість; f64 — AI (масштабується складністю, гіпотеза). */
  aiLook: number;
  aiParam: number;
  aiCurve: number;
}

const INT_FIELDS = new Set([2, 3, 4, 5, 9]);

export function parseSim(raw: Uint8Array): SimData {
  if (raw.length !== SIM_SIZE) throw new Error(`SIM: довжина ${raw.length}, очікувано ${SIM_SIZE}`);
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const end = raw.indexOf(0);
  const name = String.fromCharCode(...raw.subarray(0, Math.min(end < 0 ? 64 : end, 64))).trim();
  const n = (SIM_SIZE - 0x40) / 4;
  const floats = new Float32Array(n);
  const ints = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    floats[i] = v.getFloat32(0x40 + i * 4, true);
    ints[i] = v.getInt32(0x40 + i * 4, true);
  }
  const f = (i: number) => (INT_FIELDS.has(i) ? ints[i] : floats[i]);
  const gearCount = ints[4];
  if (gearCount < 3 || gearCount > 6) throw new Error(`SIM: передач ${gearCount}`);
  return {
    name,
    floats,
    ints,
    mass: f(0),
    wheelbase: f(1),
    engineLayout: f(2),
    boost: f(3),
    gearCount,
    shiftTicks: f(5),
    efficiency: f(6),
    frontDrive: f(7),
    gears: Array.from(floats.subarray(8, 10 + gearCount)),
    finalDrive: f(16),
    tireWidth: f(17),
    tireProfile: f(18),
    rimInches: f(19),
    topSpeedMph: f(20),
    redline: f(21),
    engineBrake: f(22),
    torqueLbFt: Array.from(floats.subarray(23, 44)),
    weightFront: f(44),
    grip: f(45),
    cgHeight: f(46),
    steerLock: f(47),
    toe: f(48),
    brakeDecel: f(49),
    brakeFront: f(50),
    downforceFront: f(51),
    downforceRear: f(52),
    pitchDamp: f(53),
    rollDamp: f(54),
    stiffness: f(55),
    lowering: f(56),
    travel: f(57),
    pitchGain: f(58),
    rollGain: f(59),
    lateralSplit: f(60),
    pitchLimit: f(61),
    rollLimit: f(62),
    aiLook: f(63),
    aiParam: f(64),
    aiCurve: f(65),
  };
}
