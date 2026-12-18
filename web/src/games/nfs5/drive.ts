/**
 * Їзда NFS5: траса, машина гравця, камери, керування, суперники, звук (Docs/nfs5/plan.md, етапи 1–3).
 * Власник модуля — сесія «Їзда» (гілка nfs5-drive). Контракт для меню (app.ts) — `DriveOptions` і `runDrive`.
 *
 * Адреса для налагодження: `/nfs5/?mode=drive&track=alps&car=356_1` (`&touch` — сенсорні кнопки на ПК, `&mute`).
 * `window.nfs5drive` — `ready`, `car`, `run(с, керування?)` (синхронно, без rAF — для прихованої панелі),
 * `teleport(зріз)`, `info()`, `camera(режим)`.
 */
import * as THREE from 'three';
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import { NFS5_CAR_SHARED, NFS5_REQUIRED, readSkyFiles } from './files';
import { parseClr } from './formats/clr';
import { parseCarDb } from './formats/carDb';
import { parseTrackDb } from './formats/trackDb';
import { parseSkyTxt } from './formats/skyTxt';
import { parseSkyBin, type SkyBin } from './formats/skyBin';
import { parsePer, pickPersonalities } from './formats/per';
import { clampSkill, type DrivePaint, parseIdList, parsePaint, parseTuning, type DriveWear, testDriveKind, type TestDriveKind } from './driveUrl';
import { loadReplay, packReplay, ReplayRecorder, saveReplay, type ReplayFrame } from './race/replay';
import { parseReplayCameras, ReplayCameraDirector } from './race/replayCameras';
import { parseViewKey, viewDistanceAt, VIEW_KEY_FILES, type ViewKey } from './formats/viewKey';
import { applyParts, applyTuning, parsePartPhysics, sourcePartId, type DriveTuning, type PartPhysics } from './physics/parts';
import { trackSliceAxes, trackSlices } from './formats/slices';
import { buildAtmosphere, type TrackAtmosphere } from './render/sky';
import { useScreenColors } from './render/screenColors';
import { articleMeshes, articleTransform, parseCrp, type Crp, type CrpArticle } from './formats/crp';
import { parseAnimDefs, type AnimDef } from './formats/animdefs';
import { SMACK_CLEARANCE, SmackWorld, smackBody, type SmackHitter } from './physics/smack';
import { PropColliders, collectProps } from './physics/propColliders';
import { CollisionSound, ITEM_SLOTS } from './audio/collisionSound';
import { PropAnims, PropPeople, TRIGGER_FORCE, animPropSites, personSites, templateArticles } from './render/propAnims';
import type { DriveNet } from './net/hooks';
import { parseFsh, type Fsh } from './formats/fsh';
import { parseFlareDat } from './formats/flareDat';
import { parseTpg, type Tpg } from './formats/tpg';
import { parseSim } from './formats/sim';
import { parseEdges, parseScn, parseSlices, parseStart, type TrackSlice, type Vec3 } from './formats/trackData';
import { loadPaintKit } from './render/carPaint';
import { articleTypeCode, buildCar, buildTrack, inStyle, isTemplate, sceneObjects, scratchVariant, setCockpit, type CarScene } from './render/crpScene';
import { partLooks, partsStyle } from './render/carParts';
import { parsePrt } from './formats/prt';
import { randomDriver, type CarDriver, type DriverMode, type DriverView } from './render/carDriver';
import { buildSkidMarks, type CarSkids } from './render/skidMarks';
import type { ClrSection } from './formats/clr';
import { createHud, type Hud } from './ui/hud';
import { createPauseMenu } from './ui/pauseMenu';
import { cockpitNeedles, parseCarGauges } from './formats/carGauges';
import { currentPlayerName, currentProfile } from './fe/profiles';
import { opponentPaint, plateText, seededRandom } from './fe/paint';
import { initMusic, pauseMusic, playMusic, resumeMusic, setMusicVolume, stopMusic, volumes } from './fe/music';
import { mixLevels, raceBuses } from './audio/mixer';
import { startDirection } from './race/startDir';
import { opponentNames } from './race/opponentNames';
import { parseCarLightMap } from './formats/carLightMap';
import { sunDirection, trackCarLight, type CarLight } from './render/carLight';
import { addRecord, loadRecords } from './fe/records';
import { POST_MAX, careerStandings, loadPostRace, postBoards, postRaceDue, predictTime, savePostRace, type PostRace } from './race/postRace';
import { createBillboards, type Billboards, type Board } from './ui/billboards';
import { createReplayPanel, type ReplayPanel } from './ui/replayPanel';
import { RESULT_KEY, loadCareer, type RaceResult } from './fe/career';
import { parseTrn } from './formats/trn';
import { carName, mergeRecords, readTrackRecords } from './formats/trackRecords';
import { carLabeler } from './race/carLabel';
import { buildCarGlares, lampIntensities, type CarGlares } from './render/carGlares';
import { HEADLIGHT_JOINT, PopupLamps, SpeedWing, headlightExtent } from './render/carDoors';
import { buildCarParticles, type CarParticles } from './render/carParticles';
import { buildPrecipitation } from './render/precipitation';
import { buildTrackParticles, trackEmitterPoints } from './render/trackParticles';
import { BurstFx } from './render/burstFx';
import { SparkFx } from './render/sparkFx';
import { buildRainDrops, windshieldPoints } from './render/rainDrops';
import { buildCarShadow, shadowTexture, type CarShadow } from './render/carShadow';
import { parseNightMap, SIREN_SPIN } from './render/roadLights';
import { splitOneSided } from './render/crpScene';
import { parseParticleIni } from './formats/particles';
import { COP_POOL, Traffic } from './race/traffic';
import { parseCop } from './formats/cop';
import { Damage } from './physics/damage';
import { hudText } from './race/hudText';
import { Commentator, SPEECH_FILE, raceGap } from './audio/commentator';
import { finishStage } from './race/finishFlow';
import { SIREN_FILE, Siren } from './audio/siren';
import { MissionRun, courseRoute, isDelivery, missionMessage, missionCourse, missionDef, missionMode, spinsNeeded, type MissionCourse, type MissionDef } from './race/mission';
import { parseBnk, parseCrd } from './formats/bnk';
import { parseViv } from './formats/viv';
import { EngineSound, cabinMuffle, engineView } from './audio/engineSound';
import { NFS5_ENGINE_SOUNDS } from './physics/carSpecs';
import { Car, STEP } from './physics/car';
import { Ground, Walls, type GroundHit } from './physics/ground';
import { carSpec, type CarGeometry } from './physics/params';
import { aisPath, pickCar, simPath } from './physics/carSpecs';
import { parseAis } from './formats/ais';
import { COUNTDOWN, Race } from './race/race';
import { countdownArt, createCountdown, type Countdown } from './race/countdown';
import { OriginalReplay, origSample, parseTelemetry, portSample, type PoseSample, type ReplayMode } from './physics/original';
import { DriveInput, type DriveCommand, type InputOptions } from './input/controls';
import { Path, SliceDriver } from './race/driver';
import { buildRoute, routePath, withRunUp } from './race/route';
import { branchRoute, buildJunctions, type BranchChoice } from './race/junctions';
import { parseJnc } from './formats/jnc';
import { leavePage } from './audio/unlock';

export interface DriveOptions {
  /** Ера кар'єри «Еволюція» 1…3 (екран завантаження `era<N>.fsh`, рестарт з паузи не діє); немає — одиночна гра. */
  era?: number;
  /** Траса (NFS5_TRACKS). */
  track: string;
  /** Машина гравця (NFS5_CARS) і стиль кузова (номер з 0 у `.tpg`). */
  car: string;
  style: number;
  /** Колір фарби: номер секції `.clr` з 0 (`[section1]` — 0); з `paint` — не діє для гравця. */
  color: number;
  /** Фарба гравця з меню (кольори, пакет смуг, номер; driveUrl.ts) — замість секції `.clr`. Адреса: `&paint=`. */
  paint?: DrivePaint;
  /** Напрямок траси: false — уперед, true — назад (`*_backwards.key`). */
  reverse: boolean;
  /** Кількість суперників (0 — вільна їзда). */
  opponents: number;
  /** Номер машини в базі `nfs5.car` (точний запис: фізика, звук); без нього — за `car` і `style`. */
  carId?: number;
  /** Коробка: 0 — автомат (типово), 1 — ручна. */
  transmission?: number;
  /** ABS і антибукс: 1 — увімкнено (типово обидва ввімкнені). */
  abs?: number;
  traction?: number;
  /** Складність суперників 0…2 (1 — типово) і пошкодження (поки не використовуються). */
  difficulty?: number;
  /** Кіл на кільцевих трасах (типово 2). */
  laps?: number;
  /** Машина всіх суперників — номер запису `nfs5.car` (меню: «Машина суперників»); без нього — як у гравця. */
  opponentCarId?: number;
  /** Трафік (1 — увімкнено; меню: «Трафік»). Без поля — з `nfs5.fe.v1` чи `&traffic=1`. */
  traffic?: number;
  /** Міліція з точок `Track/Cops/<траса>.cop` (ключ `COPS` оригіналу). Без поля — `&cops=1`; доставка — завжди. */
  cops?: boolean;
  /** Машини суперників по черзі (номери записів `nfs5.car`; i-й суперник — i-й запис, по колу) — кар'єра. */
  opponentCars?: number[];
  damage?: number;
  /**
   * Знос машини кар'єри на старті, 0…100 (`engine`, `brakes`, `transmission`, `suspension`, `shocks`, `bodywork`,
   * `swaybars`, `tires`, `cosmetic`); адреса — `&wear=` JSON (driveUrl.ts). Діє лише з пошкодженнями.
   */
  wear?: DriveWear;
  /**
   * Сила суперників події кар'єри (`TrnRace.skill`, 0,5…1,0; адреса `&opponentSkill=`): множить чотири SKILL
   * особистості, як `0x4ebda0` (діапазони — ні). Без поля — 1.
   */
  opponentSkill?: number;
  /**
   * Встановлені деталі машини гравця — `id` записів `FEData/Data/nfs5.prt` (заводські й покращення, до 20; адреса
   * `&parts=13,27,…`): змінюють `.sim` як `0x49cb50` (physics/parts.ts). Без поля — чистий `.sim`.
   */
  parts?: number[];
  /**
   * Налаштування гаража гравця (physics/parts.ts `DriveTuning`: значення повзунків оригіналу; адреса `&tuning=<JSON>`).
   * Без поля — без налаштувань (в оригіналі заводські діють завжди — відступ, Docs/nfs5/driving.md).
   */
  tuning?: DriveTuning;
  /** Деталі суперників (у парі з `opponentCars[i]`; адреса `&opponentParts=13,27|40,41`). */
  opponentParts?: number[][];
  /** Особистості суперників — `id` записів `nfs5.per` для i-го суперника (у парі з `opponentCars[i]`); без поля — випадково. */
  opponentDrivers?: number[];
  /**
   * Кольори суперників — номер секції `.clr` (з 0) у парі з `opponentCars[i]` (нокаут: ті самі суперники в тих самих
   * кольорах від заїзду до заїзду); без поля чи номера — по черзі. Адреса `&opponentColors=0,2,1`.
   */
  opponentColors?: number[];
  /**
   * Фарба суперників (кар'єра: з події `nfs5.trn`, fe/index.ts) у парі з `opponentCars[i]`; без поля — випадкова з
   * палітри машини, як 0x4f4fa0 (`fe/paint.ts` `opponentPaint`; з `opponentColors[i]` — стала, зерно нокауту).
   */
  opponentPaints?: DrivePaint[];
  /**
   * Місце гравця на старті, 1…N + 1 (1 — перший ряд); без поля — останній, N + 1. Суперники займають решту місць у
   * своєму порядку. Нокаут: перший заїзд — останній (0x4ddf30), далі — місце в попередньому (0x247, ГІПОТЕЗА).
   * Адреса `&grid=3`.
   */
  grid?: number;
  /**
   * Випробування Factory Driver: номер запису `nfs5.fac` (0…33; адреса — `&mission=<номер>`). Решта береться із
   * запису (код сцени, ліміт часу, кола, суперники); `timeLimit` — заміна ліміту.
   */
  mission?: { index: number; timeLimit?: number };
  /**
   * Тест-драйв (типи гри оригіналу 6/7/8, `0x4ed5d0`, `0x4fc0b0`; re/notes/nfs5/drive.md «Тест-драйв»): `new` — нова
   * машина салону, `used` — вживана, `setup` — своя з незбереженими налаштуваннями. Один заїзд без суперників і
   * міліції, 1 коло (не кільцеві — від старту до фінішу), лише прямий напрямок, 5 машин трафіку, без підсумків і
   * результату для кар'єри (рекорд траси — пишеться, як в оригіналі); після фінішу — назад у меню. Адреса —
   * `&testDrive=new|used|setup`. Машину, деталі, знос і налаштування меню передає звичайними полями.
   */
  testDrive?: TestDriveKind;
  /**
   * Мережева гра (net/netRace.ts, Docs/nfs5/multiplayer.md): суперники — машини інших гравців (`opponentCars`,
   * `opponentPaints`, місце гравця — `grid`), їхній стан щокроку ставить мережа; відлік чекає всіх; світ не стає на паузу.
   */
  net?: DriveNet;
  /** Повернутися до меню. */
  onExit: () => void;
}

/** Результат для меню (`nfs5.result.v1`): RaceResult + поля випробування Factory Driver. */

type CameraMode = 'chase' | 'far' | 'hood' | 'cockpit' | 'tv';
/**
 * Кут огляду всіх видів гравця: 37,5° — половина ГОРИЗОНТАЛЬНОГО кута (`0x627ed8`), тобто 75° по горизонталі на будь-
 * якому екрані (кадри «Вигляду» на Alps збіглися з оригіналом). three.js задає вертикальний кут — рахуємо з пропорції.
 */
/**
 * Телефон (дотик): камера переслідування далі назад і трохи вище — на широкому екрані горизонтальний кут 75° дає
 * малий вертикальний, і низ машини обрізався (власна адаптація на прохання користувача), м.
 */
const PHONE_CAM_BACK = 1.3;
const PHONE_CAM_UP = 0.3;
const camFov = (aspect: number) => (2 * Math.atan(Math.tan((37.5 * Math.PI) / 180) / Math.max(aspect, 0.1)) * 180) / Math.PI;
/**
 * Телефон у ландшафті (дотик чи екран ширший за 1,9:1): 75° по горизонталі дають лише ≈39° по вертикалі (на 4:3 —
 * ≈60°), і салон не влазив — приладова панель знизу й стійки обрізались. Нижня межа вертикального кута за видом, °
 * (власна адаптація на прохання користувача; ззаду — трохи, «практично ідеальний»).
 */
const PHONE_MIN_FOV: Record<CameraMode, number> = { cockpit: 50, hood: 50, chase: 43, far: 43, tv: 0 };
/** Сенсорний екран (телефон, планшет). MediaQueryList створюється раз: `matchMedia` щокадру — пастка (play-on-phone.md). */
let coarseQuery: MediaQueryList | null = null;
const coarsePointer = () => (coarseQuery ??= matchMedia('(pointer: coarse)')).matches;
const isPhoneView = (aspect: number) => aspect > 1.9 || coarsePointer();

/**
 * Продуктивність на телефоні (Docs/nfs5/look.md «Продуктивність на телефоні»), як «Баланс» HT2: не частіше за
 * PHONE_FPS кадрів (екрани 120 Гц інакше малюють утричі частіше), щільність пікселів PHONE_DPR, MSAA — ні
 * (`index.ts antialias`). ПК — як було: частота екрана, щільність і згладжування оболонки. `&fps=` / `&dpr=` —
 * інші значення (налагодження).
 */
/** 60, не 40: на 40 к/с у користувача втомлювались очі (2026-12-13); на 120 Гц — рівно кожне друге оновлення. */
const PHONE_FPS = 60;
const PHONE_DPR = 1.25;
/** Дзеркало заднього виду: світ у текстуру не частіше, кадри між оновленнями — та сама картинка (як HT2). */
const MIRROR_FPS = 20;
const viewFov = (aspect: number, mode: CameraMode) =>
  isPhoneView(aspect) && aspect > 4 / 3 ? Math.max(camFov(aspect), PHONE_MIN_FOV[mode]) : camFov(aspect);

/**
 * Центр машини оригіналу (`car+0x330`) над центром коліс порту, м. Оригінал ставить центр на половині габариту моделі
 * h (`car+0x3ac`), найнижчі точки меж кузова `BndP` (блоки `Bn` у .crp: 8 байт заголовка, далі записи по 16 —
 * x, y, z, 1) лягають на дорогу; порт — центр коліс на висоті радіуса. Для 996: 0,722 − 0,16 − 0,31 ≈ 0,25 (записи
 * 225753: центр на 0,55–0,59 над точками).
 */
function originLift(crp: Crp, group: THREE.Object3D, wheelRadius: number): number {
  // Габарит — кузов без коліс, протектора й тіней (колеса в порту виходять нижче нуля моделі).
  const box = new THREE.Box3();
  for (const ch of group.children) if (!/^(Wheel|Tread)/.test(ch.name)) box.union(new THREE.Box3().setFromObject(ch));
  if (box.isEmpty()) return 0;
  const h = (box.max.y - box.min.y) / 2;
  const dv = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  let front = Infinity, rear = Infinity;
  for (const m of crp.misc) {
    if (m.tag !== 'Bn') continue;
    for (let o = 8; o + 16 <= m.length; o += 16) {
      const y = dv.getFloat32(m.offset + o + 4, true), z = dv.getFloat32(m.offset + o + 8, true);
      if (!Number.isFinite(y) || Math.abs(y) > 5) continue;
      if (z >= 0) front = Math.min(front, y);
      else rear = Math.min(rear, y);
    }
  }
  if (!Number.isFinite(front) || !Number.isFinite(rear)) return 0;
  return Math.max(0, Math.min(0.6, h - (front + rear) / 2 - wheelRadius));
}

/** Вектор `a,b,c` з `[header]` .tpg машини (стиль кузова перекриває: `<ключ>style<n>`, `0x441a10`). */
function tpgVec(tpg: Tpg, key: string, style: number): [number, number, number] | null {
  const hdr = tpg.ini.get('header');
  const raw = hdr?.get(`${key}style${style}`) ?? hdr?.get(key);
  if (!raw) return null;
  const v = String(raw).split(',').map(Number);
  return v.length === 3 && v.every(Number.isFinite) ? [v[0], v[1], v[2]] : null;
}
/** Машин трафіку в тест-драйві (0x4fc0b0). */
export const TEST_DRIVE_TRAFFIC = 5;
const CAMERAS: CameraMode[] = ['chase', 'far', 'hood', 'cockpit'];


/**
 * Стартовий проліт камери (режим 14, `0x462f30`): блоки `CmAn` траси — ім'я (0x24 Б), f32 (не читається), u32
 * кількість ключів, далі ключі по 0x34 Б: кватерніон xyzw, позиція xyz в осях машини оригіналу (x — праворуч),
 * масштаб (не застосовуємо — усюди 1). 28 ключів/с, лінійно між сусідніми, кінець — на ключі n − 2.
 */
interface Flyover {
  keys: Float32Array;
  count: number;
}
/** Окремі вузли моделі в заїзді: фари-«віка» (`HeadLight`, суглоб 0x11) — їх піднімає PopupLamps. */
const POPUP_JOINTS: ReadonlySet<number> = new Set([HEADLIGHT_JOINT]);
const FLY_KEY = 0x34;
const FLY_RATE = 28;
function readFlyovers(crp: Crp): Flyover[] {
  const d = crp.data;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out: Flyover[] = [];
  for (const m of crp.misc) {
    // Тег із чотирьох символів: «Cm» у полі тегу, «An» — у полі номера.
    if (m.tag !== 'Cm') continue;
    const o = m.offset;
    if (o + 0x2c > d.length) continue;
    const n = v.getUint32(o + 0x28, true);
    if (n < 3 || o + 0x2c + n * FLY_KEY > d.length) continue;
    const keys = new Float32Array(n * 7);
    for (let k = 0; k < n; k++) for (let j = 0; j < 7; j++) keys[k * 7 + j] = v.getFloat32(o + 0x2c + k * FLY_KEY + j * 4, true);
    out.push({ keys, count: n });
  }
  return out;
}
/** Лічильник прольотів на всю сесію (`0x62893c`): перший старт бере анімацію №1. */
let flyoverCounter = 0;
const CAMERA_NAMES: Record<CameraMode, string> = { chase: 'ззаду', far: 'ззаду далеко', hood: 'з капота', cockpit: 'з кабіни', tv: 'телекамери' };

const HUD_CSS = `
.nfs5-dhud { position: fixed; left: 50%; transform: translateX(-50%); bottom: calc(10px + env(safe-area-inset-bottom));
  z-index: 15; pointer-events: none; color: #fff; font: 600 16px system-ui, sans-serif; text-align: center;
  text-shadow: 0 1px 3px #000; }
.nfs5-dhud .spd { font-size: 34px; line-height: 1; }
.nfs5-dhud .small { font-size: 13px; opacity: .85; }
.nfs5-msg { position: fixed; left: 50%; top: 30%; transform: translateX(-50%); z-index: 15; pointer-events: none;
  color: #fff; font: 700 28px system-ui, sans-serif; text-shadow: 0 2px 4px #000; }
.nfs5-race { position: fixed; right: calc(10px + var(--sar, env(safe-area-inset-right))); top: calc(52px + env(safe-area-inset-top)); z-index: 15; pointer-events: none;
  color: #fff; font: 600 15px system-ui, sans-serif; text-align: right; text-shadow: 0 1px 3px #000; }
.nfs5-race .big { font-size: 26px; }
.nfs5-res { position: fixed; left: 50%; top: 18%; transform: translateX(-50%); z-index: 16; pointer-events: none;
  color: #fff; background: #000a; padding: 10px 16px; border-radius: 6px; font: 600 15px system-ui, sans-serif; }
.nfs5-res td { padding: 2px 8px; }
.nfs5-next { position: fixed; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 17;
  min-width: 140px; padding: 10px 24px; color: #fff; background: #b00c; border: 2px solid #fc3; border-radius: 6px;
  font: 700 18px system-ui, sans-serif; text-transform: uppercase; text-shadow: 0 1px 2px #000; cursor: pointer; }
.nfs5-next[hidden] { display: none; }
body.nfs5-replaying .nfs5-touch { display: none; }
.nfs5-res .head { font-size: 13px; opacity: .8; text-transform: uppercase; }
.nfs5-res p { max-width: min(80vw, 520px); margin: 6px auto 10px; font-size: 16px; font-weight: 500; }
.nfs5-dbg { position: fixed; left: calc(8px + var(--sal, env(safe-area-inset-left))); top: calc(8px + env(safe-area-inset-top)); z-index: 15; pointer-events: none;
  color: #fff; font: 12px monospace; text-shadow: 0 1px 2px #000; white-space: pre; }
`;

/** Опції меню, що стосуються їзди (localStorage `nfs5.fe.v1`; немає — типові). */
function readFeOptions(): InputOptions & {
  camera?: number;
  traffic?: number;
  /** Табло (display.lay оригіналу): одиниці швидкості, мапа, розкладка, схема пошкоджень. */
  speedUnits?: 'kmh' | 'mph';
  hudMap?: boolean;
  hudLayout?: 'auto' | 'phone' | 'original';
  hudDamage?: boolean;
  /** Дальність огляду, рівні 0…3 (множники 0,5 / 0,67 / 0,83 / 1,0); немає — 3. */
  viewDistance?: number;
  /** Дах кабріолета (`Car.Roof` меню, гараж): 1 — складено. */
  roof?: number;
} {
  try {
    const v = JSON.parse(localStorage.getItem('nfs5.fe.v1') ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Сцена → у координати Three.js (z дзеркально). */
const v3 = (v: Vec3) => new THREE.Vector3(v.x, v.y, -v.z);

/** Колеса з моделі: центри статей `WheelFront`/`WheelRear` (дві копії — лівий і правий бік). */
interface CarViews {
  /** Точки камер у системі моделі: капот і очі водія. */
  hood: THREE.Vector3;
  eye: THREE.Vector3;
  /** Тіло водія (ховаємо в камері з кабіни). */
  driver: THREE.Object3D[];
}

/** Стан водія машини між кадрами: остання передача (для руки до важеля) і швидкість (для нахилів від прискорень). */
interface RiderState { lastGear: number | null; prevVel: number[] }
const riderState = (c: Car): RiderState => ({ lastGear: null, prevVel: [c.vel[0], c.vel[1], c.vel[2]] });

/** Поза водія за машиною: кермо, бічне й поздовжнє прискорення (м/с²), задній хід; перемикання — рука до важеля. */
function driveRider(rig: CarDriver, c: Car, st: RiderState, dt: number, view: DriverView): void {
  if (c.gear !== st.lastGear) {
    if (st.lastGear !== null && c.gear !== 0) rig.shift(0.25);
    st.lastGear = c.gear;
  }
  let ax = 0, az = 0;
  if (dt > 1e-4) {
    ax = (c.vel[0] - st.prevVel[0]) / dt;
    az = (c.vel[2] - st.prevVel[2]) / dt;
  }
  st.prevVel[0] = c.vel[0];
  st.prevVel[2] = c.vel[2];
  const s = Math.sin(c.yaw), co = Math.cos(c.yaw);
  rig.update({ steer: c.steerUnits / 127, lateral: ax * co - az * s, accel: ax * s + az * co, reverse: c.gear === -1 }, Math.max(dt, 0), view);
}

/**
 * Нічна траса: у записах шарів `RM` (по 16 байтів) є шар фар 0x8002, 0x8003 чи 0x8011 (фабрика шарів 0x449b70).
 * На реальних трасах — лише industrial і monaco1–5.
 */
function hasHeadlightLayers(crp: Crp): boolean {
  const v = new DataView(crp.data.buffer, crp.data.byteOffset, crp.data.byteLength);
  for (const m of crp.misc) {
    if (m.tag !== 'RM') continue;
    for (let o = m.offset; o + 4 <= m.offset + m.length; o += 16) {
      const x = v.getUint32(o, true);
      if (x === 0x8002 || x === 0x8003 || x === 0x8011) return true;
    }
  }
  return false;
}

function carGeometry(group: THREE.Group): { geo: CarGeometry; wheelNodes: THREE.Object3D[]; views: CarViews } {
  const body = new THREE.Box3();
  // Габарит для фізики (`car+0x3a8/0x3ac/0x3b0`, `0x445090`: половина меж моделі) — уся модель з дзеркалами й
  // бамперами, без водія: стіни, удари машин, тінь. Записи 114308 (удари на 26 і 78 с): оригінал відскакує, коли центр
  // за 1,31/1,58 м від стіни — так і виходить з півшириною ≈1,0 м (996: модель 1,95 м, кузов — 1,73).
  const full = new THREE.Box3();
  const front: THREE.Vector3[] = [];
  const rear: THREE.Vector3[] = [];
  let radius = 0;
  const wheelNodes: THREE.Object3D[] = [];
  const steer = new THREE.Box3();
  const hood = new THREE.Box3();
  const driver: THREE.Object3D[] = [];
  const head = new THREE.Box3();
  group.updateMatrixWorld(true);
  for (const node of group.children) {
    const box = new THREE.Box3().setFromObject(node);
    if (box.isEmpty()) continue;
    if (/^Wheel(Front|Rear)$/.test(node.name)) {
      const c = box.getCenter(new THREE.Vector3());
      (node.name === 'WheelFront' ? front : rear).push(c);
      radius = Math.max(radius, (box.max.y - box.min.y) / 2);
    }
    if (/^(Body|Roof|HoodOut|TrunkOut|DoorOut|Bottom)$/.test(node.name)) body.union(box);
    if (!/^(#|DriverBody|LODDriver|Needle)/.test(node.name) && node.name) full.union(box);
    if (node.name === 'Steer') steer.union(box);
    if (node.name === 'HoodOut') hood.union(box);
    if (/^(DriverBody|LODDriver)/.test(node.name)) driver.push(node);
    if (/^DriverBody/.test(node.name)) head.union(box);
  }
  if (body.isEmpty()) body.setFromObject(group);
  const size = body.getSize(new THREE.Vector3());
  const ctr = body.getCenter(new THREE.Vector3());
  // Запасний варіант, якщо коліс у моделі немає: база 2,3 м, колія 1,4 м.
  if (front.length < 2 || rear.length < 2 || radius < 0.15) {
    radius = 0.3;
    const y = body.min.y + 0.3;
    front.splice(0, 9, new THREE.Vector3(0.7, y, ctr.z + 1.15), new THREE.Vector3(-0.7, y, ctr.z + 1.15));
    rear.splice(0, 9, new THREE.Vector3(0.7, y, ctr.z - 1.15), new THREE.Vector3(-0.7, y, ctr.z - 1.15));
  }
  const byX = (a: THREE.Vector3, b: THREE.Vector3) => b.x - a.x; // ліве (+x) першим
  front.sort(byX);
  rear.sort(byX);
  const wheels = [front[0], front[front.length - 1], rear[0], rear[rear.length - 1]].map((v) => [v.x, v.y, v.z] as [number, number, number]);
  // Колеса й протектор (`Tread…`) — у свої центри, щоб їх обертати.
  for (const node of [...group.children]) {
    if (!/^(Wheel(Front|Rear)|Tread(Front|Rear))$/.test(node.name)) continue;
    const box = new THREE.Box3().setFromObject(node);
    if (box.isEmpty()) continue;
    const c = box.getCenter(new THREE.Vector3());
    for (const m of node.children) if (m instanceof THREE.Mesh) m.geometry.translate(-c.x, -c.y, -c.z);
    node.position.copy(c);
    node.userData.baseY = c.y;
    node.userData.front = /Front/.test(node.name);
    node.userData.left = c.x > 0;
    wheelNodes.push(node);
  }
  // Камери (ГІПОТЕЗИ, підібрано на око): з капота — над задньою кромкою капота; з кабіни — у точці голови водія:
  // над віссю керма (x), 8 см нижче верху `DriverBody`, 20 см попереду його задньої межі; без водія — за кермом.
  const views: CarViews = {
    hood: hood.isEmpty()
      ? new THREE.Vector3(0, body.max.y - 0.1, ctr.z + size.z * 0.15)
      : new THREE.Vector3(0, hood.max.y + 0.12, hood.min.z + 0.1),
    eye: steer.isEmpty()
      ? new THREE.Vector3(size.x * 0.18, body.max.y - 0.18, ctr.z)
      : head.isEmpty()
        ? new THREE.Vector3((steer.min.x + steer.max.x) / 2, steer.max.y + 0.12, (steer.min.z + steer.max.z) / 2 - 0.42)
        : new THREE.Vector3((steer.min.x + steer.max.x) / 2, head.max.y - 0.08, head.min.z + 0.2),
    driver,
  };
  const fullSize = full.isEmpty() ? size : full.getSize(new THREE.Vector3());
  return { geo: { wheels, wheelRadius: radius, size: [fullSize.x, fullSize.y, fullSize.z] }, wheelNodes, views };
}

export async function runDrive(ctx: GameContext, source: FileSource, opts: DriveOptions): Promise<void> {
  const testDrive = opts.testDrive ?? testDriveKind(new URLSearchParams(location.search).get('testDrive'));
  // Тест-драйв: параметри заїзду — як у 0x4fc0b0 (суперників 0, 1 коло, прямий напрямок, трафік).
  if (testDrive) opts = { ...opts, testDrive, opponents: 0, laps: 1, reverse: false, traffic: 1, mission: undefined, opponentCars: undefined };
  const { renderer } = ctx;
  // Кольори «як Direct3D» — до створення матеріалів (render/screenColors.ts).
  useScreenColors(renderer);
  const params = new URLSearchParams(location.search);
  // Рівні деталізації машин (render/carLod.ts «Вигляду»): у їзді — завжди, CarDetail 2; `&carLod=0…2` — інший рівень
  // для перевірки (crpScene читає його сам, якщо lod не задано). Заміри — Docs/nfs5/driving.md «LOD машин».
  const carLod: true | undefined = params.has('carLod') ? undefined : true;
  const t = opts.track;
  ctx.setStatus(`Завантаження траси ${t}…`);
  const readText = async (p: string) => new TextDecoder('latin1').decode(await source.read(p));
  const tryText = (p: string) => readText(p).catch(() => null);
  // Необов'язкові файли машин (фарба .clr, подряпини .fsh є не в усіх): лише з набору гри — без запитів у порожнечу
  // (на телефоні кожен такий запит іде в IndexedDB впусту).
  const known = new Map(NFS5_REQUIRED.map((f) => [f.toLowerCase(), f]));
  const readKnown = (p: string) => {
    const f = known.get(p.toLowerCase());
    return f ? source.read(f).catch(() => null) : Promise.resolve(null);
  };
  const [crpRaw, fshRaw, edgRaw, startText, mapRaw, envRaw, jncRaw] = await Promise.all([
    source.read(`Track/${t}.crp`),
    source.read(`Track/${t}.fsh`),
    source.read(`Track/${t}.edg`).catch(() => null),
    // Кола (Монако, скідпед) сцени старту не мають.
    /^(monaco|skidpad)/i.test(t) ? null : tryText(`Track/${t}_${opts.reverse ? 'b' : 'f'}start.scn`),
    source.read(`Track/${t}.map`).catch(() => null),
    source.read(`Track/${t}.env`).catch(() => null),
    source.read(`Track/${t}.jnc`).catch(() => null),
  ]);
  const crp = parseCrp(crpRaw);
  const flyovers = readFlyovers(crp);
  // Фари (0x410730): на старті горять у всіх машин, якщо траса має шари фар 0x8002/0x8003/0x8011
  // (`Headlights::LayerVertexLight*`) — це industrial і monaco1–5; далі гравець перемикає клавішею (`lights`).
  const nightTrack = hasHeadlightLayers(crp);
  let lightsOn = nightTrack;
  // Випробування Factory Driver (race/mission.ts): запис nfs5.fac і сцена `<траса>_st<код>.scn`.
  const missionIndex = opts.mission?.index ?? (params.has('mission') ? Number(params.get('mission')) : NaN);
  let mission: MissionDef | null = null;
  let course: MissionCourse | null = null;
  let missionObjects: ReturnType<typeof sceneObjects> = [];
  if (Number.isInteger(missionIndex) && missionIndex >= 0) {
    mission = await source.read('FEData/Data/nfs5.fac').then((d) => missionDef(d, missionIndex)).catch(() => null);
    if (mission && opts.mission?.timeLimit) mission.timeLimit = opts.mission.timeLimit;
    if (mission && mission.code && missionMode(mission) === 'course') {
      const scn = await tryText(`Track/${t}_st${mission.code}.scn`);
      if (scn) {
        const els = parseScn(scn);
        course = missionCourse(els);
        // Конуси — окремими моделями (їх збивають), решта (стрілки, стіни кінця) — у сцену траси.
        missionObjects = sceneObjects(els).filter((o) => o.code !== 'CONE');
      }
    }
  }
  const missionRace = !!mission && missionMode(mission) === 'race';
  // Суперники: з меню чи (у випробуванні-перегонах) із запису nfs5.fac.
  const oppWanted = missionRace && mission!.rivals.length ? mission!.rivals.length : opts.opponents;
  // Об'єкти сцени старту (клітчаста смуга фінішу, конуси) — з того самого `_fstart`/`_bstart.scn`.
  const trackFsh = parseFsh(fshRaw);
  // Масиви текстур траси (менше викликів малювання) — лише з WebGL2; `&layers=0` — старий шлях (порівняння).
  const layers = renderer.capabilities.isWebGL2 && params.get('layers') !== '0';
  // Збивані предмети (`animdefs.txt` collideType=kSmackable, physics/smack.ts): розставлені статті з таким тегом — не в
  // злиту трасу й не в поверхню землі, а окремими тілами (не більше 125, як `0x4888b0`).
  const animDefs = parseAnimDefs((await tryText('Track/animdefs.txt')) ?? '');
  const smackArts: { a: CrpArticle; def: AnimDef; tr: Float32Array }[] = [];
  if (params.get('smack') !== '0')
    for (const a of crp.articles) {
      const code = articleTypeCode(crp, a);
      const def = code ? animDefs.get(code) : undefined;
      const tr = articleTransform(crp, a, 0);
      if (!def || def.collide !== 'smackable' || !tr || isTemplate(crp, a, new THREE.Matrix4().fromArray(tr))) continue;
      if (smackArts.length < 125) smackArts.push({ a, def, tr });
    }
  // Анімовані предмети, які запускає дотик (ящики BBOX, render/propAnims.ts), — теж окремо від злитої траси й землі.
  const animSites = params.get('anims') !== '0' ? animPropSites(crp, animDefs) : [];
  // Люди біля траси рухаються самі (render/propAnims.ts, PropPeople) — теж окремо.
  const people = params.get('anims') !== '0' ? personSites(crp, animDefs) : [];
  const smackSet = new Set([...smackArts.map((o) => o.a), ...animSites.map((o) => o.article), ...people.map((o) => o.article)]);
  const staticCrp = smackSet.size ? { ...crp, articles: crp.articles.filter((a) => !smackSet.has(a)) } : crp;
  const trackScene = buildTrack(staticCrp, trackFsh, [...(startText && !course ? sceneObjects(parseScn(startText)) : []), ...missionObjects], { layers });
  // Небо й туман траси (render/sky.ts); `&sky=0` — без них.
  let atmosphere: TrackAtmosphere | null = null;
  let skyBin: SkyBin | null = null;
  // Справжнє небо траси, якщо є (Farmland — «1Farmland – копія», files.ts), інакше звичайне.
  const skyFiles = params.get('sky') !== '0' ? await readSkyFiles(source, t) : null;
  if (skyFiles) {
    try {
      const { txt, fsh: skyFsh, bin } = skyFiles;
      atmosphere = buildAtmosphere({
        levels: parseSkyTxt(new TextDecoder('latin1').decode(txt)),
        fsh: parseFsh(skyFsh),
        bin: (skyBin = parseSkyBin(bin)),
        slices: trackSlices(crp),
      });
    } catch (e) {
      console.warn('Небо траси не завантажено', e);
    }
  }
  const ground = new Ground(staticCrp);
  // Світло машин на трасі (`.map`, відблиски `.env`; render/carLight.ts) — до того, як машини з'являться в сцені.
  const carLighting = mapRaw
    ? trackCarLight(
        parseCarLightMap(mapRaw),
        trackScene.group,
        trackSlices(crp),
        sunDirection(skyBin?.dome.sun ?? null),
        envRaw ? { env: parseFsh(envRaw), axes: trackSliceAxes(crp) } : null,
      )
    : null;
  const walls = edgRaw ? new Walls(parseEdges(edgRaw)) : null;
  const { slices, branches } = parseSlices(crp);
  const start = startText ? parseStart(startText) : { start: null, finish: null };
  // Маршрут заїзду: від старту до фінішу (у `_bstart` матриця та сама, що в прямому, — рух проти рядка 0), кола — від 0-го зрізу.
  // Напрям старту — уздовж дороги, знак з тригера (race/startDir.ts).
  const startDir: Vec3 | null = startDirection(start.start, slices, !!opts.reverse);
  const route = slices.length && startDir
    ? withRunUp(buildRoute(slices, branches, start.start?.pos ?? slices[0].pos, startDir, start.finish?.pos ?? null), slices, branches)
    : { slices: [], loop: false, finished: false, start: 0 };
  const path = routePath(slices, route.slices, route.loop);
  // Розвилки (race/junctions.ts): вузли з кінців сегментів, ваги гілок — `.jnc`; маршрут суперника — з гілками.
  const junctions = slices.length ? buildJunctions(slices, branches, jncRaw ? parseJnc(jncRaw) : null) : null;
  const branchChoices: BranchChoice[][] = [];
  const opponentPath = (i: number) => {
    if (!junctions || route.slices.length < 2) return path;
    const ch: BranchChoice[] = [];
    const r = branchRoute(route.slices, junctions, opts.difficulty ?? 1, Math.random, ch);
    branchChoices[i] = ch;
    return ch.some((c) => c.other) ? routePath(slices, r, route.loop) : path;
  };

  ctx.setStatus(`Завантаження машини ${opts.car}…`);
  // Запис машини в базі меню: файл фізики й звуку (без бази — `default.sim`).
  const dbRaw = await source.read('FEData/Data/nfs5.car').catch(() => null);
  const db = dbRaw ? parseCarDb(dbRaw) : [];
  const record = pickCar(db, opts.car, opts.style, opts.carId);
  // Прилади машини (табло й стрілки салону) — запис з тим самим номером, що в parseCarDb.
  const gauges = dbRaw && record ? parseCarGauges(dbRaw)[db.indexOf(record)] ?? null : null;
  const [carRaw, tpgRaw, simRaw, clrRaw, aisRaw, ...sharedRaw] = await Promise.all([
    source.read(`CarModel/${opts.car}.crp`),
    source.read(`CarModel/${opts.car}.tpg`),
    source.read(simPath(record?.sim)),
    readKnown(`CarModel/${opts.car}.clr`),
    oppWanted > 0 ? source.read(aisPath(opts.car, record?.sim, record?.family)).catch(() => null) : null,
    ...NFS5_CAR_SHARED.map((f) => source.read(`CarModel/${f}`)),
  ]);
  const shared = new Map<string, Fsh>(NFS5_CAR_SHARED.map((f, i) => [f.toLowerCase(), parseFsh(sharedRaw[i])]));
  const tpg = parseTpg(tpgRaw);
  // Стиль поза межами `.tpg` — перший (меню могло передати стиль іншої моделі).
  const carStyle = tpg.styles[opts.style] ?? tpg.styles[0] ?? null;
  // Фарба: секція `.clr` з 0; файла немає — без фарби.
  const colors = clrRaw ? parseClr(clrRaw) : [];
  const paint = colors.length ? colors[Math.max(0, Math.min(colors.length - 1, opts.color))] : null;
  // Фарба з меню (кузов, S1, S2, салон, смуги, номер) — замість секції `.clr`.
  const menuPaint = opts.paint ?? parsePaint(params.get('paint'));
  /** CSS-колір кузова секції `.clr` (значки мінікарти). */
  const clrCss = (c: ClrSection | null) => (c?.colors[0] ? `rgb(${c.colors[0].r},${c.colors[0].g},${c.colors[0].b})` : '#fff');
  const playerCss = menuPaint ? `rgb(${menuPaint.colors[0].r},${menuPaint.colors[0].g},${menuPaint.colors[0].b})` : clrCss(paint);
  const carCrp = parseCrp(carRaw);
  // Пошкодження (physics/damage.ts): доставка Factory Driver, `damage` > 0 (меню) чи `&damage=1`.
  const delivery = !!mission && isDelivery(mission);
  const damageOn = delivery || (opts.damage ?? (params.has('damage') ? Number(params.get('damage')) : 0)) > 0;
  /** Подряпини моделі (`CarModel/<crp>D|L.fsh` за яскравістю фарби; у 928 темний — `928d.fsh`); без пошкоджень — ні. */
  const loadScratches = async (name: string, section: ClrSection | null, colors?: DrivePaint['colors']): Promise<Fsh | null> => {
    if (!damageOn) return null;
    const v = scratchVariant(colors ? { colors } : section ? { section } : null);
    const d = await readKnown(`CarModel/${name}${v}.fsh`);
    return d ? parseFsh(d) : null;
  };
  /** Стрілки приладів `Needle1`/`Needle2` (суглоби 11, 12): у суперників і трафіку не видно, у гравця — лише з салону. */
  const showNeedles = (sc: CarScene, on: boolean) => {
    for (const j of sc.joints) if (j.joint === 11 || j.joint === 12) j.node.visible = on;
  };
  // Фарба за оригіналом (render/carPaint.ts «Вигляду»): пакети смуг, номерний знак і гоночний номер — спільні файли
  // `CarModel/packages.ini`, `license.ffn`, `RaceDecal.ffn` (раз на заїзд; buildCar бере їх з кешу модуля).
  await loadPaintKit(source);
  // Перегони (є суперники чи заїзд випробування з суперниками) — машини з гоночними номерами: гравець 1, суперники
  // 2…8 по черзі старту (ГІПОТЕЗА: як оригінал роздає номери, не знайдено). Знак гравця — ім'я профілю, як в оригіналі.
  const racing = !testDrive && (oppWanted > 0 || missionRace) && path.pts.length > 1;
  // Водій (render/carDriver.ts): варіант за портретом профілю меню (8 — не вибрано); у Factory Driver (місія) — шолом.
  const driverMode: DriverMode = mission ? 'factory' : 'normal';
  // Вигляд від деталей тюнінгу (render/carParts.ts, «Тюнінг»): бампери, спойлери, диски — гравцю `parts`, суперникам
  // `opponentParts[i]`, як фізика нижче.
  const lookIds = opts.parts ?? parseIdList(params.get('parts'));
  const lookOppIds = opts.opponentParts ?? params.get('opponentParts')?.split('|').map((s) => parseIdList(s) ?? []);
  const prtLooks = lookIds?.length || lookOppIds?.some((l) => l.length)
    ? await source.read('FEData/Data/nfs5.prt').then((d) => parsePrt(d)).catch(() => null)
    : null;
  const playerLook = partsStyle(carCrp, tpg, opts.style, prtLooks ? partLooks(lookIds, prtLooks) : []);
  const carScene = buildCar(carCrp, tpg, playerLook.style, shared, {
    options: playerLook.options,
    // З меню — кольори, смуги й номер машини (у швидких перегонах номера немає, 0x4ee3b0); без меню — секція `.clr`.
    paint: menuPaint
      ? { colors: menuPaint.colors, package: menuPaint.package, license: plateText(currentPlayerName()), raceNumber: menuPaint.raceNumber }
      : paint ? { section: paint, license: plateText(currentPlayerName()), raceNumber: racing ? 1 : null } : null,
    race: racing,
    // Дах кабріолета гравця — як складено в гаражі (`Car.Roof`, `.CABRIODOWN` оригіналу; суперники — піднятий):
    // `&roof=1|0` в адресі, інакше налаштування меню `nfs5.fe.v1.roof`.
    roofDown: params.has('roof') ? params.get('roof') === '1' : readFeOptions().roof === 1,
    // Фари-«віка» (стаття `HeadLight`, суглоб 0x11) — окремим вузлом, щоб їх піднімав PopupLamps.
    extraJoints: POPUP_JOINTS,
    scratches: await loadScratches(opts.car, paint, menuPaint?.colors),
    // Машина гравця — завжди ближня модель (рівень 1: двірники, прилади, дзеркало), на прохання користувача: в оригіналі
    // салон гравця ззовні детальний (двірники видно), правило вибору рівня для гравця не з'ясовано. Суперники й трафік —
    // за розміром на екрані (render/carLod.ts).
    lod: false,
    // Без профілю (портрет 8) оригінал садить водія в шоломі в будь-якому режимі; у порту шолом — лише в Factory Driver
    // (прохання користувача), тож поза ним — цивільний водій M01.
    driver: currentProfile()?.picture ?? (driverMode === 'factory' ? 8 : 0),
    driverMode,
  });
  const { geo, wheelNodes, views } = carGeometry(carScene.group);
  // Камери оригіналу відкладено від його центру машини (вище за центр коліс порту на lift), око кабіни — з .tpg
  // (`drivercampos`/`drivercamrot`, типово (−0,36; 0,4; −0,25) і 0°; x оригіналу — праворуч, у порту + — ліворуч).
  const lift = originLift(carCrp, carScene.group, geo.wheelRadius);
  const camEyePos = tpgVec(tpg, 'drivercampos', opts.style) ?? [-0.36, 0.4, -0.25];
  const camEyeRot = tpgVec(tpg, 'drivercamrot', opts.style) ?? [0, 0, 0];
  const sim = parseSim(simRaw);
  // Деталі (physics/parts.ts): гравцю — `parts`, суперникам — `opponentParts[i]`; ім'я AI вимикає їх для 959/928/GT2/GT3.
  const playerPartIds = opts.parts ?? parseIdList(params.get('parts'));
  const oppPartIds = opts.opponentParts ?? params.get('opponentParts')?.split('|').map((s) => parseIdList(s) ?? []);
  const partDb = playerPartIds?.length || oppPartIds?.some((l) => l.length)
    ? await source.read('FEData/Data/nfs5.prt').then(parsePartPhysics).catch(() => null)
    : null;
  const withParts = (s: typeof sim, ids: number[] | undefined, ai: string) =>
    partDb && ids?.length ? applyParts(s, ids.map((i) => partDb.get(sourcePartId(i))).filter((p): p is PartPhysics => !!p), ai) : s;
  const aiName = (p: string) => p.replace(/^.*\//, '').replace(/\.ais$/i, '');
  const tuning: DriveTuning | undefined = opts.tuning ?? (parseTuning(params.get('tuning')) as DriveTuning | undefined);
  const playerSim = withParts(sim, playerPartIds, aiName(aisPath(opts.car, record?.sim, record?.family)));
  // Ручна коробка дає +5 % тяги (`0x49cb50`); таблиця рахується раз на заїзд — перемикання клавішею її не змінює.
  const car = new Car(carSpec(tuning ? applyTuning(playerSim, tuning) : playerSim, geo, opts.transmission === 1));
  car.automatic = opts.transmission !== 1;
  car.abs = opts.abs !== 0;
  car.traction = opts.traction !== 0;
  const centerOfMass = Car.wheelCenter(geo);

  // Сцена.
  const scene = new THREE.Scene();
  scene.background = atmosphere ? null : new THREE.Color(0x9fbfdc);
  scene.fog = atmosphere?.fog ?? new THREE.Fog(0x9fbfdc, 300, 2500);
  scene.add(trackScene.group);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x556655, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(0.4, 1, 0.3);
  scene.add(sun);
  const carRoot = new THREE.Group();
  carScene.group.position.set(-centerOfMass[0], -centerOfMass[1], -centerOfMass[2]);
  carRoot.add(carScene.group);
  scene.add(carRoot);

  // Відблиски ламп і частинки з-під коліс («Вигляд»: render/carGlares.ts, render/carParticles.ts) — для кожної машини.
  const [commonRaw, carpartRaw, particleRaw, nightRaw] = await Promise.all([
    source.read('Render/common.fsh').catch(() => null),
    source.read('Render/carpart.ini').catch(() => null),
    source.read('Render/particle.fsh').catch(() => null),
    source.read('Render/night.psh').catch(() => null),
  ]);
  const commonFsh = commonRaw ? parseFsh(commonRaw) : null;
  // Сліди шин («Вигляд», render/skidMarks.ts): спільні смуги траси, на машину — свої (ширина смуги — 1,5 шини).
  const skidMarks = commonFsh ? buildSkidMarks(commonFsh) : null;
  if (skidMarks) scene.add(skidMarks.object);
  const playerSkids = skidMarks?.car(sim.tireWidth) ?? null;
  // Ліхтарі траси (`Render/flare.dat`, «Вигляд»: render/trackFlares.ts, Docs/nfs5/look.md §10г).
  const flareRaw = await source.read('Render/flare.dat').catch(() => null);
  if (flareRaw && commonFsh) trackScene.flares.setArt(parseFlareDat(flareRaw), commonFsh);
  const partSystems = carpartRaw ? parseParticleIni(carpartRaw) : null;
  const partFsh = particleRaw ? parseFsh(particleRaw) : null;
  // Світло фар на дорозі (render/roadLights.ts: карта `nght`) і опади (render/precipitation.ts) — «Вигляд».
  if (nightRaw) {
    try {
      trackScene.roadLights.setMap(parseNightMap(nightRaw));
    } catch (e) {
      console.warn('night.psh не прочитано', e);
    }
  }
  const precip = partFsh ? buildPrecipitation(partFsh) : null;
  if (precip) scene.add(precip.object);
  // Частинки траси — пара з решіток, димарі, водоспади (`ef` типу 3 + `Render/particle.ini`; render/trackParticles.ts).
  const worldIni = partFsh && (trackScene.emitters.length || animSites.length) ? await source.read('Render/particle.ini').catch(() => null) : null;
  const worldSystems = worldIni ? parseParticleIni(worldIni) : null;
  const trackFx = worldSystems && partFsh && trackScene.emitters.length ? buildTrackParticles(trackScene.emitters, worldSystems, partFsh) : null;
  if (trackFx) scene.add(trackFx.object);
  // Одноразові частинки предметів (спалах і пил ящика BBOX, render/burstFx.ts).
  const burstFx = worldSystems && partFsh && animSites.length ? new BurstFx(worldSystems, partFsh) : null;
  if (burstFx) scene.add(burstFx.root);
  // Краплі на лобовому склі (render/rainDrops.ts, лише в салоні): точки `Wn` моделі, текстура `SPLT` з common.fsh.
  const glassPts = windshieldPoints(carCrp);
  const rainDrops = glassPts ? buildRainDrops(glassPts, commonFsh?.images.find((i) => i.name.trim() === 'SPLT') ?? null) : null;
  if (rainDrops) carScene.group.add(rainDrops.object);
  interface CarFx { glares: CarGlares | null; particles: CarParticles | null; popup: PopupLamps; wing: SpeedWing }
  // Відблиски — лише статей вибраного стилю кузова (як у меню, fe/car3d.ts): інакше «турбо»-лампи `GlareReverseTurbo`
  // іншого стилю давали білі точки в ліхтарях.
  // Відблиски рухаються зі статтями-суглобами (фари-«віка» 914/928/944 — суглоб 0x11), фари-«віка» піднімаються за
  // 1 с, коли вмикається світло (`PopupLamps`, §6ю); швидкісне антикрило (морф каналу 2) — вище 80 км/год угору,
  // нижче 50 — униз за 2 с (`SpeedWing`, 0x438440). Однаково для гравця й суперників.
  const makeFx = (crpModel: typeof carCrp, look: CarScene, header: Map<string, string> | undefined, detail: number, style: typeof carStyle, raised: boolean): CarFx => {
    const glares = commonFsh ? buildCarGlares(crpModel, commonFsh, false, (a) => inStyle(a, style)) : null;
    if (glares) {
      glares.joints = look.joints;
      look.group.add(glares.object);
    }
    const particles = partSystems && partFsh ? buildCarParticles(partSystems, partFsh, detail) : null;
    if (particles) scene.add(particles.object);
    // Конус променя фар (0x43d4f0) — лише на нічній трасі ([0x628a28] > 0), як і світло на дорозі.
    if (glares) glares.beams = nightTrack;
    return { glares, particles, popup: new PopupLamps(look, headlightExtent(header), raised), wing: new SpeedWing(look) };
  };
  const playerFx = makeFx(carCrp, carScene, tpg.ini.get('header'), 1, playerLook.style ?? carStyle, lightsOn);

  // Пошкодження (physics/damage.ts): `damage` > 0 (меню) чи `&damage=1`.
  if (damageOn) {
    car.damage = new Damage(sim.engineLayout);
    if (opts.wear) car.damage.wear = { ...opts.wear };
  }

  // Суперники (етап 3): машина з меню (`opponentCarId`) чи та сама, що в гравця, різні кольори фарби; водій —
  // race/driver.ts з найбільшою швидкістю з `.ais`.
  interface Opponent { car: Car; root: THREE.Group; wheelNodes: THREE.Object3D[]; light: CarLight; fx: CarFx; look: CarScene; dmgSum: number; rider: RiderState; skids: CarSkids | null;
    /** Ім'я суперника (race/opponentNames.ts): водій `nfs5.per` → `festrings.loc`; у мережі — ім'я гравця. */
    name: string }
  const opponents: Opponent[] = [];
  /** Назви машин суперників (табло підсумків, race/postRace.ts) — без року. */
  const oppCarLabels: string[] = [];
  /** Коротка назва без року; однакові основи — з відмінністю в дужках (race/carLabel.ts). */
  const carLabel = db.length ? carLabeler(db) : (name: string) => carName(name).trim();
  // Гонка: суперники, випробування-перегони, тест-драйв або заїзд із меню (`race=1`) — і без суперників: оригінал і тоді
  // фінішує й показує підсумок (практика, тип 5). Випробування без перегонів — своя логіка (MissionRun).
  const soloRace = params.get('race') === '1' && !mission;
  const race = (oppWanted > 0 || missionRace || testDrive || soloRace) && path.pts.length > 1
    ? new Race(path, { laps: missionRace && mission!.laps ? mission!.laps : opts.laps ?? 2, start: route.start ?? 0, difficulty: opts.difficulty ?? 1 })
    : null;
  const playerAi = aisRaw ? parseAis(aisRaw) : null;
  const difficulty = opts.difficulty ?? 1;
  // Модель суперника: та сама, що в гравця (інші кольори), чи інший запис nfs5.car — свої .crp/.tpg/.clr/.sim/.ais.
  interface OppModel { name: string; crp: typeof carCrp; tpg: typeof tpg; style: typeof carStyle; colors: typeof colors; sim: typeof sim; ai: typeof playerAi; aiName: string; firstColor: number; used: number }
  const sameModel: OppModel = { name: opts.car, crp: carCrp, tpg, style: carStyle, colors, sim, ai: playerAi, aiName: aiName(aisPath(opts.car, record?.sim, record?.family)), firstColor: Math.max(0, opts.color) + 1, used: 0 };
  const models = new Map<number, Promise<OppModel>>();
  const loadModel = (id: number): Promise<OppModel> => {
    const r = db.find((c) => c.id === id);
    if (!r || (r.crp.toLowerCase() === opts.car.toLowerCase() && r.sim === record?.sim)) return Promise.resolve(sameModel);
    if (!models.has(id)) {
      const m = r.crp.toLowerCase();
      models.set(
        id,
        Promise.all([
          source.read(`CarModel/${m}.crp`),
          source.read(`CarModel/${m}.tpg`),
          source.read(simPath(r.sim)),
          readKnown(`CarModel/${m}.clr`),
          source.read(aisPath(m, r.sim, r.family)).catch(() => null),
        ])
          .then(([oCrp, oTpg, oSim, oClr, oAis]): OppModel => {
            const ot = parseTpg(oTpg);
            return {
              name: m, crp: parseCrp(oCrp), tpg: ot, style: ot.styles[r.style] ?? ot.styles[0] ?? null,
              colors: oClr ? parseClr(oClr) : [], sim: parseSim(oSim), ai: oAis ? parseAis(oAis) : null, aiName: aiName(aisPath(m, r.sim, r.family)), firstColor: 0, used: 0,
            };
          })
          .catch((e) => {
            console.warn(`Машину суперника ${id} не завантажено — як у гравця`, e);
            return sameModel;
          }),
      );
    }
    return models.get(id)!;
  };
  // Машини суперників (номери записів nfs5.car): список `opponentCars` (i-й суперник — i-й запис, по колу), одна
  // `opponentCarId`, для налагодження — `&opponentCars=1,2` / `&opponentCarId=` в адресі; без них — як у гравця.
  const urlList = (params.get('opponentCars') ?? params.get('opponentCarId') ?? '').split(',').filter(Boolean).map(Number);
  const oppIds = missionRace && mission!.rivals.length ? mission!.rivals
    : opts.opponentCars?.length ? opts.opponentCars : opts.opponentCarId !== undefined ? [opts.opponentCarId] : urlList;
  const oppCount = race ? Math.min(7, oppWanted) : 0;
  const oppModels = await Promise.all(
    Array.from({ length: oppCount }, (_, i) => (oppIds.length ? loadModel(oppIds[i % oppIds.length]) : Promise.resolve(sameModel))),
  );
  const oppAi: (typeof playerAi)[] = [];
  const oppColorIds = opts.opponentColors ?? parseIdList(params.get('opponentColors'));
  const urlPaints = params.get('opponentPaints')?.split('|').map((p) => parsePaint(p));
  /** Колір кузова суперників — для значків мінікарти (ui/hud.ts). */
  const oppHudColors: string[] = [];
  if (race) {
    for (let i = 0; i < oppCount; i++) {
      const opp = oppModels[i];
      oppAi.push(opp.ai);
      const want = oppColorIds?.[i];
      const color = !opp.colors.length ? null
        : want !== undefined && Number.isFinite(want) ? opp.colors[Math.max(0, Math.min(opp.colors.length - 1, want))]
        : opp.colors[(opp.firstColor + opp.used++) % opp.colors.length];
      // Зовнішність суперника (fe/paint.ts): з події кар'єри чи випадкова з палітри запису, як в оригіналі.
      const oppRec = oppIds.length ? db.find((c) => c.id === oppIds[i % oppIds.length]) : record;
      oppCarLabels.push(carLabel(oppRec?.name ?? opp.name));
      const look = (opts.opponentPaints ?? urlPaints)?.[i] ?? (oppRec?.palette.length
        ? opponentPaint(oppRec, want !== undefined && Number.isFinite(want) ? seededRandom(want * 7919 + i * 104729 + 1) : Math.random)
        : null);
      oppHudColors.push(look ? `rgb(${look.colors[0].r},${look.colors[0].g},${look.colors[0].b})` : clrCss(color));
      const oppLook = partsStyle(opp.crp, opp.tpg, Math.max(0, opp.tpg.styles.indexOf(opp.style!)), prtLooks ? partLooks(lookOppIds?.[i], prtLooks) : []);
      const sc = buildCar(opp.crp, opp.tpg, oppLook.style, shared, {
        options: oppLook.options,
        paint: look ? { colors: look.colors, package: look.package, raceNumber: look.raceNumber } : color ? { section: color, raceNumber: i + 2 } : null,
        race: true,
        scratches: await loadScratches(opp.name, color, look?.colors),
        driver: randomDriver(),
        driverMode,
        lod: carLod,
        extraJoints: POPUP_JOINTS,
      });
      showNeedles(sc, false);
      const g = carGeometry(sc.group);
      for (const n of g.views.driver) n.visible = n.userData.shown !== false;
      const root = new THREE.Group();
      const cm = Car.wheelCenter(g.geo);
      sc.group.position.set(-cm[0], -cm[1], -cm[2]);
      root.add(sc.group);
      scene.add(root);
      const oc = new Car(carSpec(withParts(opp.sim, oppPartIds?.[i], opp.aiName), g.geo, false));
      if (damageOn) oc.damage = new Damage(opp.sim.engineLayout);
      oc.human = false;
      // Суперники — на повній моделі гравця (опора на «липкий» елемент, вертикаль, кузов): в оригіналі щотік AI —
      // `0x40ca20` → `0x49fd30`/`0x49f160` і вертикаль `0x49bd40` → `0x499a70`, як у людини.
      opponents.push({ car: oc, root, wheelNodes: g.wheelNodes, light: sc.light, fx: makeFx(opp.crp, sc, opp.tpg.ini.get('header'), 0.5, oppLook.style ?? opp.style, nightTrack), look: sc, dmgSum: 0, rider: riderState(oc), skids: skidMarks?.car(opp.sim.tireWidth) ?? null, name: '' });
    }
  }
  // Трафік (race/traffic.ts): машини епохи гравця — до 1975 р. «Eden», далі «EAS» (ГІПОТЕЗА); не на skidpad.
  // Доставка Factory Driver — завжди з трафіком і міліцією (текст 3090: «міліція не зупиняє, але заважає»).
  // Рівень трафіку 0…3 (меню «Трафік»: немає / мало / середньо / багато; `&traffic=N`).
  const trafficLevel = opts.traffic ?? (params.has('traffic') ? Number(params.get('traffic')) : readFeOptions().traffic ?? 0);
  const trafficWanted = delivery || trafficLevel > 0;
  // Міліція з `.cop` (race/traffic.ts «Поява»): позиція запису — номер зрізу; точки — лише на маршруті заїзду,
  // записи на інших гілках і за межами зрізів (autobahn 4100, castle 3700) не спрацьовують.
  const copsOn = !testDrive && (delivery || (opts.cops ?? params.get('cops') === '1'));
  const copFile = copsOn ? await source.read(`Track/Cops/${t}.cop`).then(parseCop, () => null) : null;
  const routeIndex = new Map<number, number>();
  route.slices.forEach((sl, k) => routeIndex.has(sl) || routeIndex.set(sl, k));
  const copSpots = (copFile ?? []).flatMap((r) => (r.a === 1 && routeIndex.has(r.slice) ? [{ k: routeIndex.get(r.slice)!, ambush: r.c === 0 }] : []));
  const trafficOn = trafficWanted || copSpots.length > 0;
  let traffic: Traffic | null = null;
  // Кузови трафіку (`Car.carry`): тангаж і крен — 4-колісна вертикаль `0x499a70` з `default.sim`, як в оригіналі.
  const trafficBodies: Car[] = [];
  const trafficFresh: boolean[] = [];
  const trafficViews: { root: THREE.Group; light: CarLight }[] = [];
  if (trafficOn && path.pts.length > 1 && !/^skidpad/.test(t)) {
    const yy = Number(/^'(\d\d)/.exec(record?.name ?? '')?.[1] ?? 99);
    const year = yy < 30 ? 2000 + yy : 1900 + yy;
    // Моделі — за трасою (`nfs5.trk +0x7C`, 7 номерів `nfs5.car`, i-та машина — [i mod 7]; re/notes/nfs5/drive.md
    // «Трафік»): так, напр., снігоочисник EAS4 є лише на alps і monaco2. Без запису траси — за епохою (ГІПОТЕЗА).
    const trackRec = await source
      .read('FEData/Data/nfs5.trk')
      .then((d) => parseTrackDb(d).find((r) => r.file === t.toLowerCase()) ?? null)
      .catch(() => null);
    const byTrack = (trackRec?.traffic ?? []).flatMap((id) => {
      const crp = db.find((c) => c.id === id)?.crp;
      return id && crp ? [crp.toLowerCase()] : [];
    });
    const names = byTrack.length ? byTrack
      : year < 1975 ? ['eden1', 'eden2', 'eden3', 'eden4', 'eden5'] : ['eas1', 'eas4', 'eas5', 'eas6', 'eas7', 'eas8', 'eas9', 'eas10', 'eas11', 'eas2'];
    // Міліція — моделі траси `nfs5.trk +0x8A` (5 номерів `nfs5.car`, i-та машина — [i mod 5]; 0x4ecf00); без запису
    // траси — машина епохи (ГІПОТЕЗА): до 1975 — 356, до 1995 — 930, далі — 993.
    const copByTrack = (trackRec?.cops ?? []).flatMap((id) => {
      const crp = db.find((c) => c.id === id)?.crp;
      return id && crp ? [crp.toLowerCase()] : [];
    });
    const copNames = copByTrack.length ? copByTrack : [year < 1975 ? 'cop356' : year < 1995 ? 'cop930' : 'cop993'];
    // Є точки `.cop` — міліція в пулі (останні моделі); інакше доставка — перша модель міліції в трафіку (машини 0 і
    // 11 із 12).
    const copStart = copSpots.length ? names.length : delivery ? 0 : -1;
    if (copSpots.length) names.push(...copNames);
    else if (delivery) names.unshift(copNames[0]);
    const copCount = copSpots.length ? copNames.length : delivery ? 1 : 0;
    // Повтори в списку траси (вага моделі) читаються один раз.
    const loads = new Map<string, Promise<unknown>>();
    const once = <T,>(m: string, f: () => Promise<T>): Promise<T> => {
      if (!loads.has(m)) loads.set(m, f());
      return loads.get(m) as Promise<T>;
    };
    const models = (
      await Promise.all(
        names.map((m, i) => once(m, async () => {
          try {
            const [mc, mt, mclr] = await Promise.all([
              source.read(`CarModel/${m}.crp`),
              source.read(`CarModel/${m}.tpg`),
              readKnown(`CarModel/${m}.clr`),
            ]);
            return { name: m, crp: parseCrp(mc), tpg: parseTpg(mt), colors: mclr ? parseClr(mclr) : [] };
          } catch {
            return null;
          }
        }).then((m) => (m ? { ...m, cop: i >= copStart && i < copStart + copCount } : null))),
      )
    ).filter((m): m is NonNullable<typeof m> => !!m);
    if (models.length) {
      // Кількість (реверс 0x4fc0b0, 0x4ecf00): швидка гонка — рівень × 2,5 → 0 / 2 / 5 / 7; учасників разом ≤ 9.
      const count = !trafficWanted ? 0 : delivery ? 12 : testDrive ? TEST_DRIVE_TRAFFIC
        : Math.min(Math.floor(Math.min(3, trafficLevel) * 2.5), Math.max(0, 8 - opponents.length));
      const copIdx = models.flatMap((m, i) => (m.cop ? [i] : []));
      const pool = copSpots.length > 0 && copIdx.length > 0;
      const sizes: { halfLen: number; halfWid: number }[] = [];
      const scenes = models.map((m) => {
        const sc = buildCar(m.crp, m.tpg, m.tpg.styles[0] ?? null, shared, { paint: m.colors.length ? { section: m.colors[0] } : null, driver: null });
        const box = new THREE.Box3().setFromObject(sc.group);
        sizes.push({ halfLen: (box.max.z - box.min.z) / 2, halfWid: (box.max.x - box.min.x) / 2 });
        return { m, minY: box.min.y, cz: (box.max.z + box.min.z) / 2, cx: (box.max.x + box.min.x) / 2 };
      });
      const plain = pool ? sizes.slice(0, copIdx[0]) : sizes;
      traffic = new Traffic(path, ground, plain.length ? count : 0, plain.length ? plain : sizes);
      // Міліція (race/traffic.ts): розшук і погоня за гравцем.
      traffic.cops = new Set(pool ? [] : copIdx);
      if (pool) {
        traffic.addCopPool(COP_POOL, copIdx.map((i) => ({ model: i, size: sizes[i] })));
        traffic.setCopSpots(copSpots, copFile!.length, difficulty);
      }
      // Напрямок заїзду випробування відносно маршруту (старт сцени дивиться проти маршруту — доставка «назад»).
      if (course?.start && path.pts.length > 1) {
        const i = path.nearest(course.start.x, course.start.y, course.start.z);
        const a = path.pts[Math.max(0, i - 1)], b = path.pts[Math.min(path.pts.length - 1, i + 1)];
        traffic.direction = (b.x - a.x) * course.start.dx + (b.z - a.z) * course.start.dz < 0 ? -1 : 1;
      }
      const defaultSim = parseSim(await source.read(simPath(null)));
      for (const c of traffic.cars) {
        const { m, minY, cz, cx } = scenes[c.model];
        const k = trafficViews.length;
        const color = m.colors.length ? m.colors[k % m.colors.length] : null;
        // Трафік — без гоночного номера (`race: false`) і без знака.
        const sc = buildCar(m.crp, m.tpg, m.tpg.styles[0] ?? null, shared, { paint: color ? { section: color } : null, race: false, lod: carLod, driver: null });
        showNeedles(sc, false);
        const tg = carGeometry(sc.group);
        for (const n of tg.views.driver) n.visible = n.userData.shown !== false;
        const body = new Car(carSpec(defaultSim, tg.geo, false));
        trafficBodies.push(body);
        trafficFresh.push(true);
        sc.group.position.set(-cx, -minY, -cz);
        const root = new THREE.Group();
        root.add(sc.group);
        scene.add(root);
        trafficViews.push({ root, light: sc.light });
      }
    }
  }
  const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, atmosphere?.viewDistance ?? 5000);

  // Старт: середина лінії старту, назад на 6 м; без сцени — перший зріз.
  const sliceDir = (i: number) => {
    const s = slices[i];
    return new THREE.Vector3(s.forward.x, 0, -s.forward.z).normalize();
  };
  const nearestSlice = (x: number, y: number, z: number) => {
    let best = 0;
    let bd = Infinity;
    slices.forEach((s, i) => {
      const d = (s.pos.x - x) ** 2 + (s.pos.y - y) ** 2 * 4 + (-s.pos.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  };
  const placeAt = (p: THREE.Vector3, dir: THREE.Vector3) => {
    car.place(ground, p.x, p.y, p.z, dir.x, dir.z);
  };
  const reverseSign = opts.reverse ? -1 : 1;
  const placeOnSlice = (i: number, back = 0) => {
    const s: TrackSlice = slices[i];
    const dir = sliceDir(i).multiplyScalar(reverseSign);
    placeAt(v3(s.pos).addScaledVector(dir, -back), dir);
  };
  // Особистості суперників (`nfs5.per`, formats/per.ts): як у швидкій гонці оригіналу — випадково з групи складності.
  const perRaw = race && opponents.length ? await source.read('FEData/Data/nfs5.per').catch(() => null) : null;
  const perAll = perRaw ? parsePer(perRaw) : [];
  const perGroup = perAll.filter((p) => p.group === Math.max(0, Math.min(2, difficulty)));
  const perNorm = perGroup.length ? perGroup.reduce((s, p) => s + p.skill[3], 0) / perGroup.length : 1;
  // Задані меню (`opponentDrivers`, події кар'єри) — за `id`; невідомий id чи без поля — випадково з групи.
  const randomPers = pickPersonalities(perAll, Math.max(0, Math.min(2, difficulty)), opponents.length);
  const personalities = opponents.map((_, i) => {
    const id = opts.opponentDrivers?.[i];
    return (id !== undefined ? perAll.find((p) => p.id === id) : undefined) ?? randomPers[i];
  });
  const oppNames = await opponentNames(source, personalities);
  opponents.forEach((o, i) => (o.name = opts.net?.names[i] || oppNames[i]));
  const perChosen = personalities.filter(Boolean);
  // Задані особистості — ділене за ними самими (група може бути будь-яка).
  const perNormUsed = opts.opponentDrivers?.length && perChosen.length ? perChosen.reduce((s, p) => s + p.skill[3], 0) / perChosen.length : perNorm;
  const oppSkill = clampSkill(opts.opponentSkill) ?? 1;
  if (race) {
    // Решітка: гравець — на місці `grid` (без нього — останній), суперники — на решті місць по черзі.
    const all = race.grid(route.start ?? 0, opponents.length + 1);
    const gridWant = opts.grid ?? (params.has('grid') ? Number(params.get('grid')) : NaN);
    const mine = Number.isFinite(gridWant) ? Math.max(0, Math.min(opponents.length, Math.round(gridWant) - 1)) : opponents.length;
    const spots = [...all.slice(0, mine), ...all.slice(mine + 1), all[mine]];
    opponents.forEach((o, i) => {
      const sp = spots[i];
      o.car.place(ground, sp.x, sp.y, sp.z, sp.dx, sp.dz);
      const style = { lane: i % 2 ? 0.35 : -0.35, latAcc: o.car.p.grip * 9.8 * (0.5 + 0.08 * difficulty), pace: 0.92 + 0.04 * difficulty, vmax: oppAi[i]?.speed[0],
        // Сила події множить SKILL (не ділене): слабша подія — повільніші суперники.
        personality: personalities[i] && { skill: personalities[i].skill.map((v) => v * oppSkill), range: personalities[i].range, norm: perNormUsed } };
      race.add(o.car, o.name, false, new SliceDriver(opponentPath(i), style));
    });
    const sp = spots[opponents.length];
    car.place(ground, sp.x, sp.y, sp.z, sp.dx, sp.dz);
    race.add(car, 'Ви', true, new SliceDriver(path, { lane: 0.3, latAcc: 7, pace: 1 }));
    // Коло — нова зустріч з розвилками: оригінал обирає гілку щоразу (`0x40b650`).
    race.onLap = (r) => {
      if (!r.player && route.loop) r.driver.setPath(opponentPath(race!.racers.indexOf(r)));
    };
  } else if (start.start && startDir) {
    const dir = v3(startDir).setY(0).normalize();
    placeAt(v3(start.start.pos).addScaledVector(dir, -6), dir);
  } else if (slices.length) placeOnSlice(0);
  else placeAt(new THREE.Vector3(), new THREE.Vector3(0, 0, 1));
  // Випробування: старт зі сцени завдання.
  if (course?.start) placeAt(new THREE.Vector3(course.start.x, course.start.y, course.start.z), new THREE.Vector3(course.start.dx, 0, course.start.dz));
  const missionRun = course && mission ? new MissionRun(course, mission.timeLimit, spinsNeeded(mission), delivery) : null;
  // Конуси завдання: модель шаблону CONE (окрема збірка траси лише з ним) — по копії на конус.
  const coneViews: { root: THREE.Group; vy: number; vx: number; vz: number; spin: number; flying: boolean }[] = [];
  if (course?.cones.length) {
    const tpl = crp.articles.filter((a) => articleTypeCode(crp, a) === 'CONE');
    const one = tpl.length
      ? buildTrack({ ...crp, articles: tpl }, trackFsh, [{ code: 'CONE', scale: [1, 1, 1], pos: { x: 0, y: 0, z: 0 }, rows: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }] }]).group
      : null;
    for (const c of course.cones) {
      const root = new THREE.Group();
      if (one) root.add(one.clone());
      else root.add(new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.6, 8).translate(0, 0.3, 0), new THREE.MeshBasicMaterial({ color: 0xff6600 })));
      const h = ground.height(c.x, c.z, c.y + 5, { y: 0, nx: 0, ny: 1, nz: 0, material: 0 });
      root.position.set(c.x, h ? h.y : c.y, c.z);
      scene.add(root);
      coneViews.push({ root, vy: 0, vx: 0, vz: 0, spin: 0, flying: false });
    }
  }

  // Збивані предмети: тіло на статтю (physics/smack.ts) і модель — сітки статті в світі, зсунуті до центру коробки.
  const smack = new SmackWorld(ground);
  const smackViews: { root: THREE.Group; r: number }[] = [];
  if (smackArts.length) {
    // Матеріали — з окремої збірки цих статей (ті самі налаштування, що в трасі); її злиті сітки не потрібні.
    const lib = buildTrack({ ...crp, articles: smackArts.map((o) => o.a) }, trackFsh);
    const mats = new Map<string, THREE.Material>();
    lib.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if ((o as THREE.Mesh).isMesh && m && !Array.isArray(m) && !mats.has(m.name)) mats.set(m.name, m);
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
    // Знаки: лице й окремий зворот (той самий квад навпаки) у двобічному матеріалі билися глибиною — знак мерехтів;
    // такі трикутники — однобічною копією матеріалу (render/crpScene.ts splitOneSided).
    const doubleSided = (mi: number) => { const mat = crp.materials[mi]; return !!mat && mats.get(`${mat.name} ${mat.texture}`)?.side === THREE.DoubleSide; };
    const frontCopies = new Map<THREE.Material, THREE.Material>();
    for (const { a, def, tr } of smackArts) {
      const oneSided = new Set<ReturnType<typeof articleMeshes>[number]>();
      const meshes = splitOneSided(articleMeshes(crp, a, 0), doubleSided, oneSided);
      const body = smackBody(meshes, tr);
      if (!body) continue;
      const M = new THREE.Matrix4().fromArray(tr);
      const center = body.center;
      const v = new THREE.Vector3();
      const it = smack.add(def.tag, def.audio, def.mass, center, body.quat, body.half);
      // Сітки — у світі порту відносно центру: модель = позиція·(обертання відносно старту).
      const byMat = new Map<number, typeof meshes>();
      for (const m of meshes) { const key = oneSided.has(m) ? -1 - m.material : m.material; byMat.set(key, [...(byMat.get(key) ?? []), m]); }
      const root = new THREE.Group();
      root.position.copy(it.pos);
      for (const [key, list] of byMat) {
        const mat = crp.materials[key < 0 ? -1 - key : key];
        let material = mat ? mats.get(`${mat.name} ${mat.texture}`) : undefined;
        if (!material) continue;
        if (key < 0) {
          const base = material;
          material = frontCopies.get(base) ?? base.clone();
          material.side = THREE.FrontSide;
          frontCopies.set(base, material);
        }
        const n = list.reduce((k, m) => k + m.positions.length / 3, 0);
        const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2);
        const withN = list.every((m) => m.normals), withC = list.every((m) => m.colors);
        const nor = withN ? new Float32Array(n * 3) : null;
        const col = withC ? new Uint8Array(n * 4) : null;
        const nm = new THREE.Matrix3().getNormalMatrix(M);
        let k = 0;
        for (const m of list)
          for (let i = 0; i < m.positions.length / 3; i++, k++) {
            v.fromArray(m.positions, i * 3).applyMatrix4(M);
            pos.set([v.x - center.x, v.y - center.y, -v.z - center.z], k * 3);
            uv.set([m.uvs[i * 2], m.uvs[i * 2 + 1]], k * 2);
            if (nor && m.normals) {
              v.fromArray(m.normals, i * 3).applyMatrix3(nm).normalize();
              nor.set([v.x, v.y, -v.z], k * 3);
            }
            if (col && m.colors) col.set(m.colors.subarray(i * 4, i * 4 + 4), k * 4);
          }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        if (nor) g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, material);
        if ((material as THREE.MeshBasicMaterial).transparent) mesh.renderOrder = 1;
        root.add(mesh);
      }
      scene.add(root);
      smackViews.push({ root, r: body.half.length() });
    }
  }
  const smackQ0inv = smack.items.map((it) => it.quat0.clone().invert());
  // Анімовані предмети: матеріали — зі збірки їхніх статей і шаблонів шматків (розставлених через objects).
  let propAnims: PropAnims | null = null;
  let propPeople: PropPeople | null = null;
  if (animSites.length || people.length) {
    const codes = new Set(animSites.flatMap((s) => s.def.pieces.map((p) => p.base)).filter((c): c is string => !!c));
    const templates = templateArticles(crp);
    const lib = buildTrack(
      { ...crp, articles: [...animSites.map((s) => s.article), ...people.map((s) => s.article), ...[...codes].map((c) => templates.get(c)).filter((a): a is CrpArticle => !!a)] },
      trackFsh,
      [...codes].map((code) => ({ code, scale: [1, 1, 1] as [number, number, number], pos: { x: 0, y: -1e4, z: 0 }, rows: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }] as [{ x: number; y: number; z: number }, { x: number; y: number; z: number }, { x: number; y: number; z: number }] })),
    );
    const mats = new Map<string, THREE.Material>();
    lib.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if ((o as THREE.Mesh).isMesh && m && !Array.isArray(m) && !mats.has(m.name)) mats.set(m.name, m);
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
    const material = (mi: number) => {
      const mat = crp.materials[mi];
      return mat ? mats.get(`${mat.name} ${mat.texture}`) ?? mats.get(`${mat.name} ${mat.texture} (1 бік)`) : undefined;
    };
    if (animSites.length) scene.add((propAnims = new PropAnims(crp, animSites, material)).root);
    if (people.length) scene.add((propPeople = new PropPeople(crp, people, material)).root);
  }
  /** Дотики анімованих предметів за крок: машини гонки (не мережеві) — запуск і звук (клас кузова, ГІПОТЕЗА). */
  const stepAnims = () => {
    if (!propAnims) return;
    const cars = race ? race.racers.filter((r) => !r.remote).map((r) => r.car) : [car];
    const hits = propAnims.step(STEP, cars.map((c) => ({ pos: c.pos, vel: c.vel, yaw: c.yaw, halfW: c.p.geo.size[0] / 2, halfL: c.p.geo.size[2] / 2, player: c === car })));
    for (const h of hits) burstFx?.burst(trackEmitterPoints(crp, [h.prop.site.article], () => h.prop.matrix));
    for (const h of hits) if (h.car.player || Math.hypot(h.prop.x - car.pos[0], h.prop.z - car.pos[2]) < 60) collSound?.hit(ITEM_SLOTS[7], h.car.player ? TRIGGER_FORCE : TRIGGER_FORCE * 0.5);
  };
  /** Удари предметів за крок: машини гонки (гравець — перший) і трафік (кінематичні, без віддачі). */
  const smackHitters = (): SmackHitter[] => {
    const list: SmackHitter[] = [];
    const add = (c: Car, dynamic: boolean) => {
      const [w, h, l] = c.p.geo.size;
      list.push({ pos: c.pos, vel: c.vel, yaw: c.yaw, half: [w / 2, h / 2, l / 2], bottom: c.p.geo.wheelRadius - SMACK_CLEARANCE, mass: c.p.mass, dynamic });
    };
    add(car, true);
    for (const o of opponents) add(o.car, true);
    traffic?.cars.forEach((t, i) => {
      if (!t.hidden && trafficBodies[i]) add(trafficBodies[i], false);
    });
    return list;
  };
  let collSound: CollisionSound | null = null;
  const stepSmack = () => {
    if (!smack.items.length) return;
    for (const h of smack.step(STEP, smackHitters())) {
      const it = smack.items[h.item];
      if (h.player) {
        car.impact = Math.max(car.impact, h.force / 3);
        car.damage?.hit(h.nx, h.nz, car.yaw, h.force);
      }
      // Звук — з черги машини гравця й найближчих (тут — гравця й суперників у 60 м; ГІПОТЕЗА).
      const hc = h.player ? car : null;
      if (hc || Math.hypot(it.pos.x - car.pos[0], it.pos.z - car.pos[2]) < 60) collSound?.hit(ITEM_SLOTS[it.audio] ?? 112, h.player ? h.force : h.force * 0.5);
    }
  };
  // Тверді предмети (`animdefs` kCylinder/kBox: дерева, колони, камені) — нерухомі перешкоди (physics/propColliders.ts).
  const props = params.get('props') !== '0' ? new PropColliders(collectProps(crp, animDefs)) : null;
  const stepProps = () => {
    for (const c of race ? race.racers.filter((r) => !r.remote).map((r) => r.car) : [car])
      for (const h of props!.collide(c)) if (c === car || Math.hypot(h.prop.x - car.pos[0], h.prop.z - car.pos[2]) < 60) collSound?.hit(ITEM_SLOTS[h.prop.audio] ?? 112, c === car ? h.force : h.force * 0.5);
  };
  const smackCam = new THREE.Vector3();
  /** Щокадру: модель за тілом; далі за дальність огляду (як предмети траси) — не малюється. */
  const updateSmack = (viewDistance = Infinity) => {
    camera.getWorldPosition(smackCam);
    smack.items.forEach((it, i) => {
      const v = smackViews[i];
      if (!v) return;
      v.root.visible = smackCam.distanceTo(it.pos) - v.r < viewDistance;
      if (!v.root.visible) return;
      v.root.position.copy(it.pos);
      v.root.quaternion.copy(it.quat).multiply(smackQ0inv[i]);
    });
    propAnims?.update(camera, viewDistance);
    propPeople?.update(camera, viewDistance);
    collSound?.flush();
  };

  // Керування, HUD.
  // Опції керування з меню (`nfs5.fe.v1`, fe/index.ts): педалі, кермо нахилом, чутливість, розмір кнопок, камера.
  const fe = readFeOptions();
  const input = new DriveInput(fe);
  input.mountTouch(ctx.overlay ?? document.body, params.has('touch'));
  input.setOn('lights', lightsOn);
  const style = document.createElement('style');
  style.textContent = HUD_CSS;
  const hud = document.createElement('div');
  hud.className = 'nfs5-dhud';
  const raceHud = document.createElement('div');
  raceHud.className = 'nfs5-race';
  raceHud.hidden = !race;
  const msg = document.createElement('div');
  msg.className = 'nfs5-msg';
  const results = document.createElement('div');
  results.className = 'nfs5-res';
  results.hidden = true;
  // «Далі» після фінішу чи кінця випробування — вихід у меню з результатом (Enter/пробіл на ПК).
  const nextBtn = document.createElement('button');
  nextBtn.className = 'nfs5-next';
  nextBtn.textContent = 'далі';
  nextBtn.hidden = true;
  nextBtn.addEventListener('click', () => exit());
  const nextKey = (e: KeyboardEvent) => {
    if (!nextBtn.hidden && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space')) {
      e.preventDefault();
      exit();
    }
  };
  const showNext = () => {
    if (!nextBtn.hidden) return;
    nextBtn.hidden = false;
    window.addEventListener('keydown', nextKey);
  };
  const dbg = document.createElement('div');
  dbg.className = 'nfs5-dbg';
  dbg.hidden = !params.has('debug');
  document.body.append(style, hud, raceHud, msg, results, nextBtn, dbg);
  // Табло «Вигляду» (ui/hud.ts, DashHud): шкали, передача, місце, коло, час, мінікарта. Не вдалося — HTML-табло.
  let lookHud: Hud | null = null;
  /** Схема пошкоджень на табло (`nfs5.fe.v1.hudDamage`). */
  let hudDamage = true;
  if (gauges) {
    try {
      // Опції табло з меню (`nfs5.fe.v1`): одиниці, мапа, розкладка ('auto' — поле не задаємо).
      lookHud = await createHud(source, {
        gauges,
        units: fe.speedUnits === 'mph' ? 'mph' : 'kmh',
        slices: fe.hudMap === false ? null : trackSlices(crp),
        redline: sim.redline,
        ...(fe.hudLayout === 'phone' || fe.hudLayout === 'original' ? { layout: fe.hudLayout } : {}),
      });
      hudDamage = fe.hudDamage !== false;
      (ctx.overlay ?? document.body).append(lookHud.element);
      hud.hidden = true;
      raceHud.hidden = true;
    } catch (e) {
      console.warn('NFS5: табло DashHud не завантажилось', e);
    }
  }

  // Відлік старту за оригіналом (race/countdown.ts): коло, цифри 3-2-1, «приціл» — графіка DashHud.
  let countdown: Countdown | null = null;
  {
    const fsh = (f: string) => source.read(`DashHud/${f}.fsh`).then(parseFsh).catch(() => null);
    const [fill, outline, go, go2] = await Promise.all([fsh('circlefull'), fsh('circleoutline'), fsh('321go'), fsh('321go2')]);
    if (go && go2) {
      countdown = createCountdown(countdownArt(fill, outline, go, go2));
      (ctx.overlay ?? document.body).append(countdown.element);
    }
  }

  let camMode: CameraMode = CAMERAS[fe.camera ?? 0] ?? 'chase';
  /** Телекамери повтору (є лише в повторі). */
  let tvCams: ReplayCameraDirector | null = null;
  let paused = false;
  const camPos = new THREE.Vector3();
  /** Стан водія гравця (перемикання, прискорення для нахилів). */
  const playerRider = riderState(car);
  /** Відстаючий зсув камера − машина у світі (`0x627e88`) і тіки після зміни виду (усталення 50 тіків). */
  const camOff = new THREE.Vector3();
  const camWant = new THREE.Vector3();
  const camOrigin = new THREE.Vector3();
  const camEye = new THREE.Vector3();
  let camSettle = 0;
  let camInit = false;
  /** Машину — на найближчу точку маршруту, курсом уздовж нього (вилетіла, перекинулась, R). */
  const resetOnPath = (c: Car) => {
    const k = path.nearest(c.pos[0], c.pos[1], c.pos[2], -1);
    const a = path.pts[k], b = path.pts[path.ahead(k, 1)];
    const dx = b.x - a.x, dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    c.place(ground, a.x, a.y, a.z, dx / l, dz / l);
  };
  const resetCar = () => {
    if (!slices.length) return;
    if (path.pts.length > 1) resetOnPath(car);
    else placeOnSlice(nearestSlice(car.pos[0], car.pos[1], car.pos[2]));
    camInit = false;
    playerSkids?.reset();
  };
  const exit = () => {
    if ((race || missionRun) && !resultWritten && !testDrive && !replay) writeResult(false);
    renderer.setAnimationLoop(null);
    pauseMenu.dispose();
    boards?.dispose();
    replayPanel?.dispose();
    window.removeEventListener('keydown', postKey, true);
    document.body.classList.remove('nfs5-replaying');
    playerFx.particles?.dispose();
    trackFx?.dispose();
    burstFx?.dispose();
    sparkFx?.dispose();
    for (const o of opponents) o.fx.particles?.dispose();
    skidMarks?.dispose();
    countdown?.dispose();
    stopSound();
    if (musicOn) stopMusic();
    input.dispose();
    hud.remove();
    lookHud?.dispose();
    lookHud?.element.remove();
    raceHud.remove();
    msg.remove();
    results.remove();
    nextBtn.remove();
    window.removeEventListener('keydown', nextKey);
    dbg.remove();
    style.remove();
    window.removeEventListener('resize', resize);
    mirrorRt.dispose();
    renderer.setPixelRatio(shellDpr);
    opts.onExit();
  };
  // Меню паузи оригіналу (ui/pauseMenu.ts): Esc/P і кнопка ⏸ на телефоні. Пауза зупиняє фізику, таймер, звук
  // двигуна й сирену (AudioContext), музику; рестарт — той самий заїзд заново (адреса їзди та сама).
  const pauseMenu = createPauseMenu(source, {
    resume: () => setPaused(false),
    // В «Еволюції» й нокауті кнопка є, але не діє (як в оригіналі).
    restart: opts.era || opts.grid !== undefined ? null : () => leavePage(),
    // «Перегляд повтору»: заїзд закінчується (як вихід), запис зберігається, далі — та сама адреса з `&replay=`.
    // У мережі — ні: перехід на іншу адресу рве з'єднання.
    replay: race && !missionRun && !opts.net ? () => void viewReplay() : null,
    exit: () => exit(),
    quit: ctx.exit
      ? () => {
          if ((race || missionRun) && !resultWritten && !testDrive) writeResult(false);
          ctx.exit?.();
        }
      : null,
  }, volumes().sound);
  // Мережа: заїзд зібрано — машини інших гравців стають машинами з мережі (net/netRace.ts).
  if (opts.net && race) opts.net.attach({ race, car, opponents, scene, exit });
  const viewReplay = async () => {
    if (!recorder || replay) return exit();
    if ((race || missionRun) && !resultWritten && !testDrive) writeResult(false);
    saveRecorded();
    // Збереження асинхронне (стиснення); короткий запис (< 32 кроків) не зберігається — тоді просто вихід.
    for (let i = 0; i < 50 && !replaySaved; i++) await new Promise((r) => setTimeout(r, 100));
    if (!replaySaved) return exit();
    const u = new URL(location.href);
    u.searchParams.set('replay', replaySaved);
    leavePage(u.toString());
  };
  const setPaused = (p: boolean) => {
    if (p === paused) return;
    paused = p;
    if (musicOn) (paused ? pauseMusic : resumeMusic)();
    if (audio) void (paused ? audio.suspend() : audio.resume());
    // Табло й дзеркало на паузі сховані (знімок оригіналу).
    for (const el of [hud, raceHud, msg, lookHud?.element]) if (el) el.style.visibility = paused ? 'hidden' : '';
    if (paused) pauseMenu.open();
    else pauseMenu.close();
  };
  const nextCamera = () => {
    // У повторі — ще телекамери траси (першими, як режим 20 оригіналу).
    const list: CameraMode[] = tvCams && (replay || postLive) ? ['tv', ...CAMERAS] : CAMERAS;
    camMode = list[(list.indexOf(camMode) + 1) % list.length];
    camInit = false;
  };
  input.onCommand = (c: DriveCommand) => {
    // Повтор після гонки: Esc/P — вихід у меню (`0x415110`, підказка 18100), не пауза.
    if (c === 'pause' && (post || postLive || netTable)) return exit();
    if (c === 'camera') {
      // Під час стартового прольоту клавіша камери не діє (`0x465a60`).
      if (flyover) return;
      nextCamera();
    } else if (c === 'reset') resetCar();
    else if (c === 'exit') exit();
    else if (c === 'gearUp') {
      car.automatic = false;
      car.shift(car.gear + 1);
    } else if (c === 'gearDown') {
      car.automatic = false;
      car.shift(car.gear - 1);
    } else if (c === 'gearbox') car.automatic = !car.automatic;
    else if (c === 'pause') setPaused(!paused);
    else if (c === 'autopilot') autopilot = !autopilot;
    else if (c === 'lights') {
      lightsOn = !lightsOn;
      input.setOn('lights', lightsOn);
    }
  };

  /** Крок симуляції: керування з input (чи заданого override), фізика. */
  let simTime = 0;
  let origReplay: OriginalReplay | null = null;
  /**
   * Старт без гонки (вільна їзда — тип 0 без суперників, випробування Factory Driver): як в оригіналі — проліт, відлік і
   * до тіку 448 машина стоїть (`0x49dd20` типу заїзду не перевіряє); газ крутить оберти, кермо повертає колеса.
   */
  const holdStart = () => !race && !origReplay && simTime < COUNTDOWN;
  const originalTrace: { orig: PoseSample; port: PoseSample }[] = [];
  let override: Partial<{ steer: number; throttle: number; brake: number; handbrake: boolean }> | null = null;
  /** Автопілот (клавіша O, `run(с, 'auto')`) — той самий водій, що в суперників. */
  let autopilot = params.has('auto');
  const pilot = new SliceDriver(path, { lane: 0.3, latAcc: 7, pace: 1 });
  // Автопілот випробування (не гонки) — через ворота, а не лінією траси (race/mission.ts courseRoute).
  const missionRoute = missionRun && !race ? courseRoute(missionRun.course, 6, 6.5, path) : [];
  /**
   * Об'їзд трафіку автопілотом випробування (власне, для перевірок). Коридори — у системі маршруту: +2,5 м (своя
   * смуга праворуч), 0, −2,5 м. Машина трафіку займає коридор, якщо до неї ≤ 2,5 с з урахуванням зустрічної
   * швидкості (чи ближче 12 м) і її бік ближче 2,4 м до осі коридору. Перший вільний — смуга; вільного нема —
   * не швидше за найближчу перешкоду − 2 м/с.
   */
  const avoidTraffic = (d: SliceDriver) => {
    d.speedCap = Infinity;
    if (!traffic || d.at < 0) return;
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    const v = Math.max(0, car.forwardSpeed);
    const p = d.path.pts[d.at];
    const half = Math.max(1, p.half);
    const routeLat = (x: number, z: number) => d.path.project(d.at, x, z).lat;
    const lanes = [2.5, 0, -2.5].map((o) => Math.max(-half + 1.2, Math.min(half - 1.2, o)));
    const block = lanes.map(() => ({ along: Infinity, tv: 0 }));
    for (const t of traffic.cars) {
      if (t.hidden) continue;
      const rx = t.x - car.pos[0], rz = t.z - car.pos[2];
      const along = rx * fx + rz * fz;
      if (along <= 0 || along > 150) continue;
      const tv = t.speed * (Math.sin(t.yaw) * fx + Math.cos(t.yaw) * fz);
      if (along / Math.max(0.5, v - tv) > 2.5 && along > 12) continue;
      const lat = routeLat(t.x, t.z);
      lanes.forEach((o, k) => {
        if (Math.abs(lat - o) < 2.4 && along < block[k].along) block[k] = { along, tv };
      });
    }
    const k = block.findIndex((b) => b.along === Infinity);
    if (k >= 0) d.style.lane = lanes[k] / (half * 0.6);
    else d.speedCap = Math.max(0, Math.min(...block.map((b) => b.tv)) - 2);
  };
  const missionPilot = missionRoute.length > 1 ? new SliceDriver(new Path(missionRoute, false), { lane: 0, latAcc: 9.5, pace: 1 }) : null;
  const stuck = new Map<unknown, number>();
  /**
   * Результат заїзду для кар'єри (`nfs5.result.v1`, fe/career.ts): на фініші гравця й під час виходу з гонки.
   * `order` — порядок за місцями: 0 — гравець, 1…N — суперники в порядку старту.
   */
  let resultWritten = false;
  let missionNote = '';
  /** Музика меню (fe/music.ts): у заїзді — `race`, після фінішу — `win`/`lose`; з `&mute` — без музики. */
  const musicOn = !params.has('mute');
  if (musicOn) {
    initMusic(source);
    // Музика в гонці — свій рівень (audio/mixer.ts), на виході — знову рівень меню.
    setMusicVolume(mixLevels().raceMusic);
    // Сторінка повтору після фінішу — музика перемоги чи поразки (як у живому заїзді на фініші).
    const pp = params.has('post') && params.get('replay') ? loadPostRace(params.get('replay')!) : null;
    void playMusic(pp ? (pp.place === 1 ? 'win' : 'lose') : 'race');
  }
  const endMusic = (won: boolean) => {
    if (musicOn) void playMusic(won ? 'win' : 'lose');
    // Підсумкова репліка випробування (`hud.loc`, слоти nfs5.fac 0x58) — у табличці результату.
    const id = mission ? missionMessage(mission, won) : 0;
    if (id) {
      missionNote = `<div class="head">${hudText(18135)}</div>${won ? `<div>${hudText(18143)}</div>` : ''}<p>${hudText(id)}</p>`;
      results.innerHTML = missionNote;
      results.hidden = false;
    }
  };
  /** Пошкодження гравця в результат (для зносу й ремонту в меню). */
  const withDamage = (res: RaceResult): RaceResult => {
    const d = car.damage;
    if (!d) return res;
    const r = (v: number) => Math.round(v * 10) / 10;
    res.damageZones = Array.from(d.zones, r);
    // Лише цей заїзд (без зносу зі старту): меню додає його до збереженого.
    const n = d.raceNodes();
    res.damageNodes = { engine: r(n.engine), transmission: r(n.transmission), brakes: r(n.brakes), suspension: r(n.suspension), tires: r(n.tires) };
    return res;
  };
  const writeResult = (finished: boolean) => {
    if (missionRun) {
      // Випробування без суперників: час зі штрафами, кількість збитих конусів, провал.
      const res: RaceResult = {
        ts: Date.now(), track: t, reverse: opts.reverse, finished: finished && missionRun.finished, place: 1,
        time: missionRun.total, penalties: missionRun.penalties, failed: !finished || missionRun.failed, mission: mission!.index,
      };
      if (finished) endMusic(!res.failed);
      try {
        localStorage.setItem(RESULT_KEY, JSON.stringify(withDamage(res)));
      } catch {
        /* приватний режим */
      }
      resultWritten = true;
      return;
    }
    if (!race) return;
    const st = race.standings();
    const me = race.racers.find((r) => r.player)!;
    const res: RaceResult = {
      ts: Date.now(),
      track: t,
      reverse: opts.reverse,
      finished,
      place: finished ? st.indexOf(me) + 1 : st.length,
      time: finished && me.finish !== null ? me.finish : undefined,
      order: st.map((r) => (r.player ? 0 : race.racers.filter((x) => !x.player).indexOf(r) + 1)),
      // Час кожного (0 — гравець, далі суперники за стартом) для заліку кар'єри; хто не доїхав — за середньою швидкістю
      // (*гіпотеза*, fe/career.ts).
      times: [me, ...race.racers.filter((x) => !x.player)].map((r) => r.finish ?? race.raceTime * (race.laps * race.length) / Math.max(1, r.progress)),
    };
    if (mission) {
      // Перегони Factory Driver: перемога — 1-е місце (з суперниками) і час у межах ліміту.
      res.mission = mission.index;
      res.failed = !finished || (mission.rivals.length > 0 && res.place !== 1) || (mission.timeLimit > 0 && (res.time ?? Infinity) > mission.timeLimit);
    }
    if (finished) endMusic(mission ? !res.failed : res.place === 1);
    try {
      localStorage.setItem(RESULT_KEY, JSON.stringify(withDamage(res)));
    } catch {
      /* приватний режим */
    }
    resultWritten = true;
  };
  // Повтори (race/replay.ts): запис стану машин заїзду щокроку (гравець — 0, далі суперники); `&replay=<id>` —
  // програвання тієї самої адреси без фізики й керування.
  const replayId = params.get('replay');
  const replay = replayId ? await loadReplay(replayId).catch((e) => (console.warn('Повтор не завантажено', e), null)) : null;
  const replayCars = () => [car, ...opponents.map((o) => o.car)];
  // Телекамери повтору (race/replayCameras.ts) — `Track/<траса>_cameras.scn`; у повторі — типова камера.
  // Живий заїзд — теж: після фінішу оригінал перемикає на них (режим 0x14, `0x416310`).
  const camText = replay || (race && !opts.net && !missionRun && !testDrive) ? await tryText(`Track/${t}_cameras.scn`) : null;
  tvCams = camText ? new ReplayCameraDirector(parseReplayCameras(camText)) : null;
  if (tvCams && !tvCams.set.cameras.length) tvCams = null;
  if (tvCams && replay) camMode = 'tv';
  const recorder = race && !replay && !missionRun ? new ReplayRecorder(1 + opponents.length) : null;
  let replayTick = 0;
  // Після фінішу як в оригіналі (race/postRace.ts, ui/billboards.ts, ui/replayPanel.ts): живий заїзд ще 5 с
  // телекамерою, далі — повтор (`&post=1`), поверх нього табло підсумків, потім панель повтору.
  const postFlow = !!recorder && !opts.net && !testDrive && !mission;
  /** Живий заїзд після фінішу гравця (телекамера); перехід у повтор уже почато. */
  let postLive = false;
  let postGone = false;
  const post: PostRace | null = replay && params.has('post') ? loadPostRace(replayId!) : null;
  let postShown = false;
  /** Програвання: швидкість і пауза (панель повтору). */
  let replaySpeed = 1;
  let replayHold = false;
  let boards: Billboards | null = null;
  /** Мережа: табло підсумку в черзі (оновлюється на місці). */
  let netTable: Board | null = null;
  let replayPanel: ReplayPanel | null = null;
  const postKey = (e: KeyboardEvent) => {
    if ((e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') && boards?.active) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) boards.skip();
    }
  };
  if (post) {
    document.body.classList.add('nfs5-replaying');
    const touchUi = coarsePointer() || params.has('touch');
    boards = createBillboards(source, {
      touch: () => touchUi,
      hints: touchUi ? { exit: 'меню', next: 'далі' } : { exit: 'Esc — вихід', next: 'пробіл — продовжити' },
      onEmpty: () => replayPanel?.show(),
      onExit: () => exit(),
      sfxVolume: volumes().sound,
    });
    replayPanel = createReplayPanel(source, {
      camera: nextCamera,
      restart: () => {
        replayTick = 0;
        tvCams?.reset();
        camInit = false;
      },
      pause: () => (replayHold = !replayHold),
      speed: (v) => (replaySpeed = v),
      summary: () => {
        replayPanel?.hide();
        boards?.show(postBoards(post, false));
      },
      // Повтор уже в «повторах заїздів» (race/replay.ts) — кнопка лише повідомляє.
      save: () => undefined,
      exit: () => exit(),
    }, () => touchUi);
    window.addEventListener('keydown', postKey, true);
    // У повторі табло HUD не малюються (`0x425950`).
    for (const el of [hud, raceHud, msg, lookHud?.element]) if (el) el.style.display = 'none';
  }
  /** Живий заїзд скінчився (`0x417010`): дані табло — у sessionStorage, далі сторінка повтору з `&post=1`. */
  const trkDefaults = postFlow
    ? await source.read('FEData/Data/nfs5.trk').then(readTrackRecords).catch(() => null)
    : null;
  // Події кар'єри (`nfs5.trn`) — для табло заліку після заїзду.
  const careerEvents = opts.era && postFlow
    ? await source.read('FEData/Data/nfs5.trn').then(parseTrn).catch(() => null)
    : null;
  /** Рядки табло підсумку за поточним станом заїзду (недоїхалим — прогноз часу). */
  const postRows = (r: Race) => {
    const total = r.laps * r.length;
    const player = currentPlayerName() || 'Ви';
    return r.standings().map((x) => {
      const oi = opponents.findIndex((o) => o.car === x.car);
      const time = x.finish ?? predictTime(r.raceTime, x.progress, total);
      return {
        name: x.player ? player : x.name,
        car: x.player ? carLabel(record?.name ?? opts.car) : (oppCarLabels[oi] ?? ''),
        best: r.path.loop ? x.best : null,
        time,
        ...(x.finish === null ? { predicted: true } : {}),
      };
    });
  };
  const goPostReplay = () => {
    const r = race!;
    const st = r.standings();
    const me = r.racers.find((x) => x.player)!;
    const total = r.laps * r.length;
    const player = currentPlayerName() || 'Ви';
    const rows = postRows(r);
    // Рекорди: порту + заводські оригіналу (`FEData/Data/nfs5.trk`) — 8 найкращих, як список траси в оригіналі.
    const records = mergeRecords(loadRecords(t, !!opts.reverse), trkDefaults?.get(t.toLowerCase()) ?? [])
      .map((e) => ({ ...e, car: carLabel(e.car) }));
    const mine = r.path.loop ? me.best : me.finish;
    const recordRow = mine === null || usedAutopilot ? -1 : records.findIndex((e) => Math.abs(e.time - mine) < 1e-6 && e.player === currentPlayerName());
    const p: PostRace = {
      replay: replaySaved!, loop: r.path.loop, place: st.indexOf(me) + 1, rows,
      mode: opts.grid !== undefined && !opts.era ? 'Виліт' : 'Одиночна гра', records, recordRow,
    };
    // Кар'єра: залік події з урахуванням цього заїзду (меню застосує результат само, fe/career.ts applyResult).
    const active = opts.era ? loadCareer()?.active : null;
    const ev = active ? careerEvents?.[active.event] : undefined;
    if (active && ev) {
      const others = r.racers.filter((x) => !x.player);
      const order = st.map((x) => (x.player ? 0 : others.indexOf(x) + 1));
      const times = [me, ...others].map((x) => x.finish ?? predictTime(r.raceTime, x.progress, total) ?? r.raceTime);
      const names = [player, ...others.map((x) => x.name)];
      p.career = careerStandings(ev, active, order, times, names);
      p.mode = 'Кар\'єра';
    }
    savePostRace(p);
    const u = new URL(location.href);
    u.searchParams.set('replay', replaySaved!);
    u.searchParams.set('post', '1');
    leavePage(u.toString());
  };
  /** Кроків запису після фінішу гравця (−1 — ще не фінішував). */
  let replayTail = -1;
  let replaySaved: string | null = null;
  const carFrame = (c: Car): ReplayFrame => ({
    x: c.pos[0], y: c.pos[1], z: c.pos[2], qx: c.q[0], qy: c.q[1], qz: c.q[2], qw: c.q[3],
    vx: c.vel[0], vy: c.vel[1], vz: c.vel[2], yaw: c.yaw, steer: c.steerAngle, throttle: c.controls.throttle,
    spinF: c.wheels[0].spin, spinR: c.wheels[2].spin, rpm: c.rpm, gear: c.gear,
    flags: (c.controls.brake > 0.1 ? 1 : 0) | (c.controls.handbrake ? 2 : 0),
  });
  const applyFrame = (c: Car, f: ReplayFrame) => {
    c.prevPos.splice(0, 3, ...c.pos);
    c.prevQ = c.q;
    c.pos.splice(0, 3, f.x, f.y, f.z);
    const n = Math.hypot(f.qx, f.qy, f.qz, f.qw) || 1;
    c.q = [f.qx / n, f.qy / n, f.qz / n, f.qw / n];
    c.vel.splice(0, 3, f.vx, f.vy, f.vz);
    c.yaw = f.yaw;
    c.steerAngle = f.steer;
    c.wheels.forEach((w, i) => (w.spin = i < 2 ? f.spinF : f.spinR));
    c.rpm = f.rpm;
    c.gear = f.gear;
    c.controls.throttle = f.throttle;
    c.controls.brake = f.flags & 1 ? 1 : 0;
    c.controls.handbrake = !!(f.flags & 2);
  };
  const saveRecorded = () => {
    if (!recorder || replaySaved !== null || recorder.ticks < 32) return;
    replaySaved = '';
    const me = race?.racers.find((r) => r.player);
    const header = {
      version: 1 as const,
      params: Object.fromEntries([...params].filter(([k]) => !['replay', 'auto', 'debug', 'touch'].includes(k))),
      cars: recorder.cars,
      ticks: recorder.ticks,
      finish: me?.finish ?? null,
    };
    // Усе для списку — зараз: стиснення асинхронне, а гонка йде далі.
    const place = me && race ? race.standings().indexOf(me) + 1 : undefined;
    void packReplay(header, recorder.encode())
      .then((b) =>
        saveReplay(
          {
            date: Date.now(), track: t, car: record?.name.replace(/^'/, '') ?? opts.car, reverse: !!opts.reverse,
            duration: header.ticks * STEP, finish: header.finish, params: header.params,
            player: currentPlayerName() || undefined, place,
          },
          b,
        ),
      )
      .then((m) => (replaySaved = m.id))
      .catch((e) => console.warn('Повтор не збережено', e));
  };
  /** Крок програвання: стан машин з кадру; кінець запису — з початку. */
  const playReplay = () => {
    const cs = replayCars();
    for (let i = 0; i < Math.min(cs.length, replay!.header.cars); i++) applyFrame(cs[i], replay!.frame(i, replayTick));
    simTime += STEP;
    // Табло: час гонки з кроку запису (запис починається зі старту), відлік — пропущено.
    if (race) race.time = COUNTDOWN + replayTick * STEP;
    replayTick = (replayTick + 1) % replay!.ticks;
    if (replayTick === 0) tvCams?.reset();
  };
  let recorded = false;
  let usedAutopilot = params.has('auto');
  // Іскри від стін і землі (`CSPK`, render/sparkFx.ts) — гравець і суперники, один меш; контакти — `car.spark`.
  const sparkSys = partSystems?.find((s) => s.tag === 'CSPK');
  const sparkFx = sparkSys && !replay ? new SparkFx(sparkSys, [car, ...opponents.map((o) => o.car)], [carRoot, ...opponents.map((o) => o.root)]) : null;
  if (sparkFx) scene.add(sparkFx.object);
  const tick = () => {
    tickCore();
    sparkFx?.step();
    if (!replay) stepSmack();
    if (!replay && props?.props.length) stepProps();
    if (!replay) stepAnims();
    propPeople?.step(STEP);
  };
  const tickCore = () => {
    if (replay) {
      playReplay();
      return;
    }
    input.update(STEP, car.speed);
    traffic?.step(STEP, car, opponents.map((o) => o.car));
    traffic?.cars.forEach((t, i) => {
      const b = trafficBodies[i];
      if (!b) return;
      if (t.hidden) {
        trafficFresh[i] = true;
        return;
      }
      b.carry(ground, t.x, t.y, t.z, t.yaw, t.speed, trafficFresh[i]);
      trafficFresh[i] = false;
      t.pitch = b.pitch;
      t.roll = b.roll;
    });
    const c = car.controls;
    if (race) {
      if (!autopilot) {
        c.steer = override?.steer ?? input.steer;
        c.throttle = override?.throttle ?? input.throttle;
        c.brake = override?.brake ?? input.brake;
        c.handbrake = override?.handbrake ?? input.handbrake;
      }
      if (autopilot) usedAutopilot = true;
      // Мережа (net/netRace.ts): машини гравців з мережі, своя — у мережу; відлік чекає, поки всі завантажаться.
      if (opts.net) {
        opts.net.step();
        if (opts.net.holding()) return;
      }
      race.step(ground, walls, autopilot);
      simTime += STEP;
      if (recorder && race.started && replaySaved === null) recorder.push(replayCars().map(carFrame));
      const me = race.racers.find((r) => r.player)!;
      // Запис — ще 4 с після фінішу гравця (проїзд за лінію), потім у сховище; задовгий — одразу.
      if (me.finish !== null && replayTail < 0) replayTail = 32 * 4;
      if (replayTail > 0 && --replayTail === 0) saveRecorded();
      if (recorder?.full) saveRecorded();
      if (me.finish !== null && !recorded) {
        recorded = true;
        // Рекорд траси (fe/records.ts) — лише якщо гравець їхав сам, без автопілота.
        if (!testDrive) writeResult(true);
        // Кільце — найкраще коло (рекорд кола оригіналу, 18158), спринт — час заїзду (formats/trackRecords.ts).
        const recTime = race.path.loop ? me.best : me.finish;
        if (!usedAutopilot && recTime !== null) addRecord(t, opts.reverse, { player: currentPlayerName(), car: record?.name.replace(/^'/, '') ?? opts.car, time: recTime, date: Date.now() });
      }
      for (const r of race.racers) {
        if (r.remote) continue;
        // Вилетіла чи застрягла (стоїть 5 с після старту; гравець — лише на автопілоті) — назад на маршрут.
        const stuckable = race.started && r.finish === null && (!r.player || autopilot);
        const t = stuckable && Math.abs(r.car.forwardSpeed) < 1 ? (stuck.get(r) ?? 0) + STEP : 0;
        stuck.set(r, t);
        if (r.car.airTime > 2.5 || r.car.pos[1] < -500 || t > 5 || r.car.needsReset) {
          resetOnPath(r.car);
          stuck.set(r, 0);
        }
      }
      return;
    }
    if (autopilot && (missionPilot || path.pts.length)) {
      if (missionPilot && missionRun && (missionRun.finished || missionRun.failed)) {
        c.steer = 0;
        c.throttle = 0;
        c.brake = 1;
        c.handbrake = false;
      } else {
        if (missionPilot) avoidTraffic(missionPilot);
        (missionPilot ?? pilot).drive(car, c);
      }
      car.held = holdStart();
      car.step(ground, walls);
      simTime += STEP;
      // Перекинулась і не встала сама (`0x40f740`) — на дорогу.
      if (car.airTime > 2.5 || car.pos[1] < -500 || car.needsReset) resetCar();
      if (missionRun) stepMission();
      return;
    }
    if (origReplay) {
      // Повтор входів із запису оригіналу (physics/original.ts): ряд оригінал/порт — у `originalTrace`.
      origReplay.apply(car);
      car.step(ground, walls);
      origReplay.k++;
      simTime += STEP;
      if (origReplay.done) origReplay = null;
      else originalTrace.push({ orig: origSample(origReplay.row(), origReplay.k * STEP), port: portSample(car, origReplay.k * STEP) });
      return;
    }
    c.steer = override?.steer ?? input.steer;
    c.throttle = override?.throttle ?? input.throttle;
    c.brake = override?.brake ?? input.brake;
    c.handbrake = override?.handbrake ?? input.handbrake;
    car.held = holdStart();
    car.step(ground, walls);
    simTime += STEP;
    if (car.airTime > 2.5 || car.pos[1] < -500 || car.needsReset) resetCar();
    if (missionRun) stepMission();
  };
  /** Крок випробування: ворота, конуси, розвороти, ліміт часу; результат — на кінці чи провалі. */
  let missionMsg = '';
  let missionMsgTime = 0;
  const say = (text: string) => {
    missionMsg = text;
    missionMsgTime = 2.5;
  };
  const stepMission = () => {
    const r = missionRun!;
    if (r.finished || r.failed) return;
    const zones = car.damage ? Math.max(...car.damage.zones) : 0;
    const ev = r.step(STEP, car.pos[0], car.pos[2], car.yaw, car.vel[0], car.vel[2], car.p.geo.size[0], car.p.geo.size[2], zones);
    if (ev.includes('cone')) {
      r.knocked.forEach((k, i) => {
        const v = coneViews[i];
        if (k && v && !v.flying && v.vy === 0 && v.spin === 0) {
          // Збитий конус відлітає з машиною (ГІПОТЕЗА: просте падіння).
          v.flying = true;
          v.vx = car.vel[0] * 1.1;
          v.vz = car.vel[2] * 1.1;
          v.vy = 2 + Math.abs(car.forwardSpeed) * 0.15;
          v.spin = 4 + Math.random() * 6;
        }
      });
      say(`${hudText(18124)} +${r.penalties * 2} с`);
    }
    if (ev.includes('gate')) say(`Ворота ${r.next}/${r.course.gates.length - 1}`);
    if (ev.includes('spin')) say(`Розворот ${r.spins}${r.spinsRequired ? `/${r.spinsRequired}` : ''}`);
    if (ev.includes('done')) say(r.failed ? `Не встигли: ${fmt(r.total)}` : `Пройдено: ${fmt(r.total)}`);
    if (ev.includes('timeout')) say('Час вийшов');
    if (ev.includes('damaged')) say('Машину пошкоджено');
    if (r.finished || r.failed) {
      writeResult(true);
      showNext();
    }
  };
  const updateCones = (dt: number) => {
    for (const v of coneViews) {
      if (!v.flying) continue;
      v.root.position.x += v.vx * dt;
      v.root.position.z += v.vz * dt;
      v.root.position.y += v.vy * dt;
      v.vy -= 9.8 * dt;
      v.vx *= 1 - Math.min(1, dt * 1.5);
      v.vz *= 1 - Math.min(1, dt * 1.5);
      v.root.rotation.x += v.spin * dt;
      const h = ground.height(v.root.position.x, v.root.position.z, v.root.position.y + 2, { y: 0, nx: 0, ny: 1, nz: 0, material: 0 });
      if (h && v.root.position.y < h.y && v.vy < 0) {
        v.root.position.y = h.y + 0.12;
        v.root.rotation.x = Math.PI / 2;
        v.flying = false;
      }
    }
  };

  const q = new THREE.Quaternion();
  const qPrev = new THREE.Quaternion();
  /** Малювання між тіками фізики (32 Гц): a — частка кроку від попереднього стану. */
  // −1 — намалювати косметичний знос (`visualZones`) уже в першому кадрі.
  let playerDmgSum = car.damage?.wear.cosmetic ? -1 : 0;
  const updateVisuals = (a = 1) => {
    const pp = car.prevPos, cp = car.pos;
    carRoot.position.set(pp[0] + (cp[0] - pp[0]) * a, pp[1] + (cp[1] - pp[1]) * a, pp[2] + (cp[2] - pp[2]) * a);
    qPrev.set(car.prevQ[0], car.prevQ[1], car.prevQ[2], car.prevQ[3]);
    q.set(car.q[0], car.q[1], car.q[2], car.q[3]);
    q.copy(qPrev.slerp(q, a));
    carRoot.quaternion.copy(q);
    for (const n of wheelNodes) {
      const w = car.wheels[(n.userData.front ? 0 : 2) + (n.userData.left ? 0 : 1)];
      n.rotation.set(w.spin, n.userData.front ? car.steerAngle : 0, 0, 'YXZ');
      n.position.y = n.userData.baseY + w.compression;
    }
    for (const o of opponents) {
      const c = o.car, pp = c.prevPos, cp = c.pos;
      o.root.position.set(pp[0] + (cp[0] - pp[0]) * a, pp[1] + (cp[1] - pp[1]) * a, pp[2] + (cp[2] - pp[2]) * a);
      qPrev.set(c.prevQ[0], c.prevQ[1], c.prevQ[2], c.prevQ[3]);
      o.root.quaternion.set(c.q[0], c.q[1], c.q[2], c.q[3]);
      o.root.quaternion.copy(qPrev.slerp(o.root.quaternion, a));
      for (const n of o.wheelNodes) {
        const w = c.wheels[(n.userData.front ? 0 : 2) + (n.userData.left ? 0 : 1)];
        n.rotation.set(w.spin, n.userData.front ? c.steerAngle : 0, 0, 'YXZ');
      }
      carLighting?.update(o.light, o.root.position);
    }
    carLighting?.update(carScene.light, carRoot.position);
    // Пошкодження на вигляд (вм'ятини й подряпини) — лише коли зони змінились: перемальовування сторінок дороге.
    const dmgSum = (c: Car) => (c.damage ? c.damage.zones.reduce((x, y) => x + y, 0) : 0);
    const pd = dmgSum(car);
    if (pd !== playerDmgSum) {
      playerDmgSum = pd;
      carScene.damage.update(car.damage!.visualZones());
    }
    for (const o of opponents) {
      const od = dmgSum(o.car);
      if (od !== o.dmgSum) {
        o.dmgSum = od;
        o.look.damage.update(o.car.damage!.zones);
      }
    }
    if (traffic)
      traffic.cars.forEach((c, i) => {
        const v = trafficViews[i];
        v.root.visible = !c.hidden;
        if (c.hidden) return;
        const p = c.prev;
        v.root.position.set(p.x + (c.x - p.x) * a, p.y + (c.y - p.y) * a, p.z + (c.z - p.z) * a);
        let dy = c.yaw - p.yaw;
        dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
        // Нахил за дорогою (race/traffic.ts: тангаж і крен рамки дороги).
        v.root.rotation.set(c.pitch, p.yaw + dy * a, c.roll, 'YXZ');
        carLighting?.update(v.light, v.root.position);
      });
  };

  // Стартовий проліт (`0x4640b0` ставить режим 14 на кожен старт; по колу між заїздами).
  let flyover: { anim: Flyover; t: number } | null = flyovers.length ? { anim: flyovers[++flyoverCounter % flyovers.length], t: 0 } : null;
  const flyM = new THREE.Matrix4();
  const flyQ = new THREE.Quaternion();
  const flyX = new THREE.Vector3(), flyY = new THREE.Vector3(), flyZ = new THREE.Vector3();
  /** Кадр прольоту; false — проліт скінчився (далі звичайна камера). */
  const flyCamera = (dt: number): boolean => {
    const f = flyover!;
    const u = f.t * FLY_RATE;
    f.t += dt;
    const i = Math.floor(u);
    if (i >= f.anim.count - 2) {
      flyover = null;
      camInit = false;
      return false;
    }
    const a = u - i, K = f.anim.keys, o = i * 7;
    const L = (j: number) => K[o + j] + (K[o + 7 + j] - K[o + j]) * a;
    // Кватерніони інтерполюються лінійно (без slerp); оригінал потім ортонормує матрицю — тут нормуємо кватерніон.
    let x = L(0), y = L(1), z = L(2), w = L(3);
    const n = Math.hypot(x, y, z, w) || 1;
    x /= n; y /= n; z /= n; w /= n;
    // Рядки матриці ключа (осі, Direct3D): камера праворуч = рядок 0, вгору = рядок 2, уперед = −рядок 1 (`Rx(90°)`).
    // У порту x машини — ліворуч: x кожної осі з протилежним знаком; three.js дивиться вздовж −Z.
    flyX.set(-(1 - 2 * (y * y + z * z)), 2 * x * y + 2 * z * w, 2 * x * z - 2 * y * w);
    flyZ.set(-(2 * x * y - 2 * z * w), 1 - 2 * (x * x + z * z), 2 * y * z + 2 * x * w);
    flyY.set(-(2 * x * z + 2 * y * w), 2 * y * z - 2 * x * w, 1 - 2 * (x * x + y * y));
    flyQ.setFromRotationMatrix(flyM.makeBasis(flyX, flyY, flyZ));
    camera.quaternion.copy(q).multiply(flyQ);
    camera.position.set(-L(4), lift + L(5), L(6)).applyQuaternion(q).add(carRoot.position);
    camera.fov = camFov(camera.aspect);
    return true;
  };
  const updateCamera = (dt: number) => {
    const fly = !!flyover && flyCamera(dt);
    const tv = !fly && camMode === 'tv' ? tvCams?.update(carRoot.position.x, carRoot.position.y, carRoot.position.z) : null;
    if (fly) {
      // Камеру вже поставив проліт.
    } else if (tv) {
      // Телекамера траси: стоїть у своїй точці й дивиться на машину.
      camera.position.set(tv.pos[0], tv.pos[1], tv.pos[2]);
      camera.up.set(0, 1, 0);
      camera.lookAt(carRoot.position.x, carRoot.position.y + 0.8, carRoot.position.z);
      camera.fov = tv.fov;
      camInit = false;
    } else if (camMode === 'chase' || camMode === 'far' || camMode === 'tv') {
      // Переслідування (`0x461e80` — близько, режим 2; `0x4623d0` — далеко, режим 5; варіант 0): ціль — зсув із
      // таблиці `0x5cf610`, повернутий ПОВНОЮ орієнтацією кузова (з тангажем і креном); відстаючий світовий зсув іде
      // до цілі на 0,1 (xz) і 0,05 (y) за тік ~64 Гц (ГІПОТЕЗА частоти), перші 50 тіків — 0,1 на всіх осях.
      // Курс — кузова, не вектора швидкості; запізнення на поворотах дає саме згладжування.
      const far = camMode === 'far';
      const vf = Math.abs(car.forwardSpeed), vl = Math.abs(car.speed ** 2 - car.forwardSpeed ** 2) ** 0.5;
      const sv = Math.max(vf, vl) + 0.25 * Math.min(vf, vl);
      // Близько — режим 2 (0; 1,15; −3,3), далеко — режим 3 (0; 1,35 + 0,25; −4,5), обидва мінус пів довжини машини.
      // Режим 3 — варіант 1: схил траси піднімає камеру на Δ/3 у межах [0,25; 1] (тут — нижня межа, ГІПОТЕЗА),
      // горизонтальне згладжування clamp(s/900; 0,02; 0,1). Записи 225753 (режим 2) і 230117 (режим 3) — до 4 см.
      const phoneCam = coarsePointer();
      const z = (far ? -4.5 : -3.3) - geo.size[2] / 2 - (phoneCam ? PHONE_CAM_BACK : 0);
      camWant.set(0, (far ? 1.35 + 0.25 : 1.15) + (phoneCam ? PHONE_CAM_UP : 0), z).applyQuaternion(q);
      const ticks = dt * 64;
      if (!camInit) {
        camOff.copy(camWant);
        camSettle = 0;
        camInit = true;
      }
      const kxz = 1 - (1 - (far && camSettle >= 50 ? Math.min(0.1, Math.max(0.02, sv / 900)) : 0.1)) ** ticks;
      const ky = 1 - (1 - (camSettle < 50 ? 0.1 : 0.05)) ** ticks;
      camSettle += ticks;
      camOff.x += (camWant.x - camOff.x) * kxz;
      camOff.z += (camWant.z - camOff.z) * kxz;
      camOff.y += (camWant.y - camOff.y) * ky;
      // Після усталення зсув не коротший за 4,94 м (режими 2–4).
      const minLen = 4.94;
      const len = camOff.length();
      if (camSettle >= 50 && len > 1e-3 && len < minLen) camOff.multiplyScalar(minLen / len);
      camOrigin.set(0, lift, 0).applyQuaternion(q).add(carRoot.position);
      camPos.copy(camOrigin).add(camOff);
      // Земля під камерою — не нижче +1 м (`0x464330`, лише для кадру; стан відставання не змінюється).
      const g = ground.height(camPos.x, camPos.z, camPos.y + 2, { y: 0, nx: 0, ny: 1, nz: 0, material: 0 });
      if (g && camPos.y < g.y + 1) camPos.y = g.y + 1;
      camera.position.copy(camPos);
      camera.up.set(0, 1, 0);
      // Погляд (`0x464bf0`): уперед = (машина − камера)·0,25, y += 0,325 (режими 2–4); «верх» світовий.
      camEye.copy(camOrigin).sub(camPos).multiplyScalar(0.25);
      camEye.y += 0.325;
      camera.lookAt(camEye.add(camPos));
      camera.fov = viewFov(camera.aspect, camMode);
    } else {
      // Від центру оригіналу; матриця — повна копія кузова (з креном і тангажем). Капот (режим 0, `0x461d50`) —
      // (0; 0,4; 0,9), жорстко; кабіна (режим 1, `0x461a30`) — око з .tpg, відстає: зсув += (R·око − зсув)·
      // {0,2; 0,2; 0,5} за тік (x, y, z світу). Записи 225753: обидві точки збігаються до 1 см.
      if (camMode === 'hood') camWant.set(0, lift + 0.4, 0.9);
      else camWant.set(-camEyePos[0], lift + camEyePos[1], camEyePos[2]);
      camWant.applyQuaternion(q);
      if (camMode === 'cockpit' && camInit) {
        const t = dt * 64;
        camOff.x += (camWant.x - camOff.x) * (1 - 0.8 ** t);
        camOff.y += (camWant.y - camOff.y) * (1 - 0.8 ** t);
        camOff.z += (camWant.z - camOff.z) * (1 - 0.5 ** t);
      } else camOff.copy(camWant);
      camInit = camMode === 'cockpit';
      camera.position.copy(camOff).add(carRoot.position);
      camera.quaternion.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
      // drivercamrot.x — нахил униз, ° (996: 2,35°; запис 2,2°). Решту компонент (усі 0) не застосовуємо.
      if (camMode === 'cockpit' && camEyeRot[0]) camera.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (-camEyeRot[0] * Math.PI) / 180));
      camera.fov = viewFov(camera.aspect, camMode);
    }
    // Водій «Вигляду» (render/carDriver.ts): з кабіни — кисті, з капота — нікого, ззовні — тіло з нахилами.
    const view = fly ? 'outside' : camMode;
    if (carScene.driverRig) driveRider(carScene.driverRig, car, playerRider, dt, view === 'cockpit' ? 'cockpit' : view === 'hood' ? 'none' : 'outside');
    else for (const n of new Set([...views.driver, ...carScene.driver])) n.visible = view !== 'cockpit' && n.userData.shown !== false;
    for (const o of opponents) if (o.look.driverRig) driveRider(o.look.driverRig, o.car, o.rider, dt, 'outside');
    // Стрілки приладів (суглоби 11, 12) видно лише з салону: інакше — 2 зайві виклики малювання.
    showNeedles(carScene, view === 'cockpit');
    camera.near = view === 'cockpit' ? 0.02 : 0.2;
    // Кермо й стрілки салону (суглоби 5, 11, 12). Кермо — від положення керма гри (±127 од.): кут повного повороту
    // з кадрів кистей водія («Вигляд», CarScene.steerTurn), додатний — ліворуч, як і steerUnits.
    setCockpit(carScene, {
      steerInput: car.steerUnits / 127,
      needles: gauges ? cockpitNeedles(gauges, car.displayRpm, Math.abs(car.forwardSpeed)) : undefined,
    });
    camera.updateProjectionMatrix();
  };

  // Дзеркало заднього виду (HRearview, ui/hud.ts `mirrorRect`): другий прохід у прямокутник табло, камера над
  // машиною дивиться назад; власна машина на цей прохід схована.
  // Світ малюється в текстуру MIRROR_FPS разів на секунду (повний прохід неба й світу — 0,9–1,6 мс процесора й половина
  // викликів малювання кадру), у кадрі — лише квадрат з цією текстурою.
  const mirrorCam = new THREE.PerspectiveCamera(40, 240 / 84, 1, camera.far);
  const mirrorRt = new THREE.WebGLRenderTarget(1, 1, { samples: renderer.getContext().getContextAttributes()?.antialias ? 4 : 0 });
  const mirrorQuad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.MeshBasicMaterial({ map: mirrorRt.texture, depthTest: false, depthWrite: false, toneMapped: false }),
  );
  const mirrorScene = new THREE.Scene();
  mirrorScene.add(mirrorQuad);
  const mirrorOrtho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let mirrorAt = -Infinity;
  const drawMirror = (force = false) => {
    const mr = lookHud?.mirrorRect();
    // До старту (проліт і відлік) дзеркала, як і табла, немає.
    if (!mr || replay || paused || (race && !race.started) || holdStart()) {
      mirrorAt = -Infinity;
      return;
    }
    const H = renderer.domElement.clientHeight;
    const ratio = renderer.getPixelRatio();
    const w = Math.max(1, Math.round(mr.w * ratio)), h = Math.max(1, Math.round(mr.h * ratio));
    const now = performance.now();
    let fresh = force || now - mirrorAt >= 1000 / MIRROR_FPS - 2;
    if (mirrorRt.width !== w || mirrorRt.height !== h) {
      mirrorRt.setSize(w, h);
      fresh = true;
    }
    if (fresh) {
      mirrorAt = now;
      const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
      mirrorCam.aspect = mr.w / mr.h;
      mirrorCam.far = camera.far;
      mirrorCam.updateProjectionMatrix();
      mirrorCam.position.set(car.pos[0] - fx * 0.3, car.pos[1] + 1.2, car.pos[2] - fz * 0.3);
      mirrorCam.lookAt(car.pos[0] - fx * 30, car.pos[1] + 0.4, car.pos[2] - fz * 30);
      const shown = carRoot.visible;
      carRoot.visible = false;
      renderer.setRenderTarget(mirrorRt);
      if (atmosphere) atmosphere.render(renderer, scene, mirrorCam);
      else renderer.render(scene, mirrorCam);
      renderer.setRenderTarget(null);
      carRoot.visible = shown;
    }
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setScissorTest(true);
    renderer.setScissor(mr.x, H - mr.y - mr.h, mr.w, mr.h);
    renderer.setViewport(mr.x, H - mr.y - mr.h, mr.w, mr.h);
    renderer.render(mirrorScene, mirrorOrtho);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, renderer.domElement.clientWidth, H);
    renderer.autoClear = auto;
  };

  const NO_DAMAGE = new Array<number>(10).fill(0);
  // innerHTML щокадру — розбір і перекомпонування DOM 40–120 разів на секунду; пишемо лише зміну.
  const shownHtml = new WeakMap<HTMLElement, string>();
  const setHtml = (el: HTMLElement, html: string) => {
    if (shownHtml.get(el) === html) return;
    shownHtml.set(el, html);
    el.innerHTML = html;
  };
  const updateHud = () => {
    // До старту (тік 448) табла немає — лише проліт і відлік (`0x425950`).
    const beforeGo = (race ? !race.started : holdStart()) && !replay;
    // Тест-драйви (типи 6/7/8) — без картинки й голосу відліку, хоч машина так само стоїть до тіку 448 (`0x4184f0`).
    countdown?.update(testDrive || replay ? Infinity : race ? race.time : holdStart() ? simTime : Infinity);
    if (!race && commentator) {
      const cd = holdStart() ? Math.ceil(COUNTDOWN - simTime) : 0;
      if (cd !== said.count && cd <= 3 && simTime < COUNTDOWN + 1) commentator.countdown(cd);
      said.count = cd;
    }
    // Пауза теж ховає табло (setPaused) — не відкривати його тут поверх меню паузи.
    for (const el of [hud, raceHud, lookHud?.element]) if (el) el.style.visibility = beforeGo || paused ? 'hidden' : '';
    if (lookHud) {
      const me = race?.racers.find((x) => x.player);
      const st = race?.standings();
      lookHud.update({
        speed: Math.abs(car.forwardSpeed),
        rpm: car.displayRpm,
        rpmWheel: car.gear >= 1 ? Math.abs(car.forwardSpeed) * (car.p.rpmPerMs[car.gear + 1] ?? 0) : undefined,
        gear: car.gear,
        place: me && st ? st.indexOf(me) + 1 : undefined,
        cars: st?.length,
        lap: race && me && race.path.loop ? race.lapOf(me) : undefined,
        laps: race && race.path.loop ? race.laps : undefined,
        time: missionRun ? missionRun.total : race && me ? me.finish ?? race.raceTime : simTime,
        // Мінікарта (ui/hud.ts): значки кольору кузова розміром машини; міліція — блимає, трафіку немає.
        player: { x: car.pos[0], z: car.pos[2], heading: car.yaw, color: playerCss, length: car.p.geo.size[2], width: car.p.geo.size[0] },
        others: [
          ...opponents.map((o, i) => ({ x: o.car.pos[0], z: o.car.pos[2], heading: o.car.yaw, color: oppHudColors[i], length: o.car.p.geo.size[2], width: o.car.p.geo.size[0] })),
          ...(traffic?.cars ?? []).filter((c) => !c.hidden && traffic!.cops.has(c.model))
            .map((c) => ({ x: c.x, z: c.z, heading: c.yaw, cop: true, length: 2 * c.halfLen, width: 2 * c.halfWid })),
        ],
        // Наступні ворота випробування — ціль на мінікарті (ромб, поза картою — стрілка).
        target: missionRun && !missionRun.finished && missionRun.course.gates[missionRun.next]
          ? ((g) => ({ x: (g.ax + g.bx) / 2, z: (g.az + g.bz) / 2 }))(missionRun.course.gates[missionRun.next])
          : undefined,
        banner: wrongWay > 1.5 ? hudText(18159) : undefined,
        // Схема пошкоджень є завжди (в оригіналі — і без пошкоджень, зеленою).
        damage: hudDamage ? car.damage?.zones ?? NO_DAMAGE : undefined,
      });
    }
    const kmh = Math.round(Math.abs(car.forwardSpeed) * 3.6);
    const gear = car.gear < 0 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
    setHtml(hud, `<div class="spd">${kmh}</div><div>км/год · ${gear}${car.automatic ? '' : ' (ручна)'}</div>` +
      `<div class="small">${Math.round(car.displayRpm)} об/хв · камера ${CAMERA_NAMES[camMode]}${car.damage ? ` · пошкодження ${Math.round(car.damage.total)}%` : ''}</div>`);
    if (race) updateRaceHud(race);
    if (lookHud) raceHud.hidden = true;
    if (missionRun) {
      // Табло випробування: ворота, збиті конуси, розвороти, час зі штрафами й ліміт.
      const r = missionRun;
      const left = r.timeLimit > 0 ? ` · ${hudText(18172)} ${fmt(r.timeLimit)}` : '';
      msg.textContent = missionMsgTime > 0 ? missionMsg : '';
      raceHud.hidden = false;
      // Нижче за час табла DashHud (угорі праворуч).
      if (lookHud) raceHud.style.top = 'calc(100px + env(safe-area-inset-top))';
      const end = r.course.gates[r.course.gates.length - 1];
      const toEnd = end ? Math.hypot((end.ax + end.bx) / 2 - car.pos[0], (end.az + end.bz) / 2 - car.pos[2]) : 0;
      setHtml(raceHud, (r.course.gates.length > 1
        ? `<div>ворота ${Math.min(r.next, r.course.gates.length - 1)}/${r.course.gates.length - 1}</div>`
        : `<div>до мети ${Math.round(toEnd)} м</div>`) +
        (r.delivery && car.damage ? `<div>пошкодження ${Math.round(Math.max(...car.damage.zones))}/${25}</div>` : '') +
        (r.penalties ? `<div>конусів ${r.penalties}</div>` : '') +
        (r.spinsRequired ? `<div>розвороти ${r.spins}/${r.spinsRequired}</div>` : '') + `<div>${fmt(r.total)}${left}</div>`);
    }
    if (!dbg.hidden) {
      dbg.textContent =
        `pos ${car.pos.map((x) => x.toFixed(1)).join(' ')}\n` +
        `зріз ${slices.length ? nearestSlice(car.pos[0], car.pos[1], car.pos[2]) : '-'}\n` +
        car.wheels.map((w, i) => `к${i} ${w.contact ? 'з' : '-'} лім ${w.load.toFixed(1)} сл ${w.slip.toFixed(2)} α ${w.slipAngle.toFixed(1)}${w.locked ? ' юз' : ''}`).join('\n');
    }
  };

  /** Табло гонки: місце, коло, час; відлік; таблиця після фінішу гравця. */
  const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
  let shownResults = false;
  let wrongWay = 0;
  const said = { count: 99, lap: 0, best: null as number | null, finished: false };
  const updateRaceHud = (r: Race) => {
    const st = r.standings();
    const me = r.racers.find((x) => x.player)!;
    const place = st.indexOf(me) + 1;
    setHtml(raceHud, `<div class="big">${place}/${st.length}</div>` +
      (r.path.loop ? `<div>коло ${r.lapOf(me)}/${r.laps}</div>` : '') +
      `<div>${fmt(me.finish ?? r.raceTime)}</div>` + (me.best !== null ? `<div>найкраще ${fmt(me.best)}</div>` : ''));
    // Коментатор (як оригінал): відлік; на перетині лінії кола (кільце, не фініш) — коло, місце/відрив, найкраще
    // коло, останнє коло; посеред кола — мовчить; після фінішу — підсумок місця.
    if (commentator && !replay) {
      const cd = r.started ? 0 : Math.ceil(COUNTDOWN - r.time);
      if (cd !== said.count && cd <= 3 && !testDrive) commentator.countdown(cd);
      said.count = cd;
      if (r.path.loop && r.started && me.finish === null && me.lapsDone > said.lap) {
        said.lap = me.lapsDone;
        const best = me.best !== null && (said.best === null || me.best < said.best);
        said.best = me.best;
        commentator.lapLine({ done: me.lapsDone, laps: r.laps, cars: st.length, place, gap: raceGap(me, r.racers.filter((x) => x !== me)), speed: me.car.speed, bestLap: best });
      }
      // Після фінішу як в оригіналі підсумок місця звучить на сторінці повтору разом із медаллю.
      if (me.finish !== null && !said.finished && !postFlow) {
        said.finished = true;
        commentator.finish(place, st.length);
      }
    }
    // Невірний шлях: рух проти маршруту понад 1,5 с (власна умова, ГІПОТЕЗА).
    const k = r.path.nearest(car.pos[0], car.pos[1], car.pos[2]);
    const a0 = r.path.pts[k], a1 = r.path.pts[r.path.ahead(k, 1)];
    const along = (car.vel[0] * (a1.x - a0.x) + car.vel[2] * (a1.z - a0.z)) / (Math.hypot(a1.x - a0.x, a1.z - a0.z) || 1);
    wrongWay = r.started && me.finish === null && along < -3 ? wrongWay + 1 / 30 : 0;
    // «Невірний шлях» — напис табла в кутиках (ui/hud.ts `banner`); без табла — повідомленням.
    if (wrongWay > 1.5 && !lookHud) msg.textContent = hudText(18159);
    else if (wrongWay > 1.5) msg.textContent = '';
    else if (!r.started) msg.textContent = countdown ? '' : String(Math.ceil(COUNTDOWN - r.time));
    else if (r.raceTime < 1) msg.textContent = 'Старт!';
    else if (me.finish !== null && r.raceTime - me.finish < 3) msg.textContent = testDrive ? `Фініш: ${fmt(me.finish)}` : `Фініш: ${place}-е місце`;
    else msg.textContent = '';
    // Після фінішу як в оригіналі: телекамера, через 5 с — повтор із табло підсумків (goPostReplay). Повтор не
    // збережено (за 3 с після межі) — запасний шлях: таблиця й «далі».
    if (postFlow && me.finish !== null && !(r.raceTime - me.finish > POST_MAX + 3 && !replaySaved)) {
      if (!postLive) {
        postLive = true;
        if (tvCams) {
          camMode = 'tv';
          tvCams.reset();
          camInit = false;
        }
      }
      if (!postGone && replaySaved && postRaceDue(me.finish, r.raceTime)) {
        postGone = true;
        goPostReplay();
      }
      return;
    }
    // Тест-драйв: підсумків немає (0x426c90) — через 3 с після фінішу назад у меню (ГІПОТЕЗА: оригінал на фініші не розібрано).
    // Мережа й запасний шлях (race/finishFlow.ts): таблиця й кнопка «далі» в меню; тест-драйв — вихід.
    const stage = finishStage({ testDrive: !!testDrive, finish: me.finish, raceTime: r.raceTime, allDone: r.done });
    if (stage === 'exit' && !shownResults) {
      shownResults = true;
      exit();
      return;
    }
    // Мережа (тип 3 оригіналу): медаль і підсумок над живою гонкою, без повтору; підсумок не зникає й оновлюється,
    // поки доїжджають інші. Вихід — Esc (кнопка «меню» на телефоні).
    if (opts.net && me.finish !== null && race) {
      const p: PostRace = { replay: '', loop: r.path.loop, place, rows: postRows(r), mode: 'Мережева гра', records: [], recordRow: -1 };
      const table = postBoards(p, false)[0];
      if (table.kind === 'table') table.sticky = true;
      if (!boards) {
        const touchUi = coarsePointer() || params.has('touch');
        boards = createBillboards(source, {
          touch: () => touchUi,
          hints: touchUi ? { exit: 'меню', next: '' } : { exit: 'Esc — вихід', next: '' },
          onEmpty: () => undefined,
          onExit: () => exit(),
          sfxVolume: volumes().sound,
        });
        netTable = table;
        boards.show([...(place <= 3 ? [{ kind: 'medal' as const, place }] : []), table]);
        raceHud.style.display = 'none';
        msg.style.display = 'none';
      } else if (netTable) Object.assign(netTable, table);
      return;
    }
    if (stage === 'results' && (!shownResults || r.done)) {
      results.innerHTML = missionNote + '<table>' + st.map((x, i) =>
        `<tr><td>${i + 1}</td><td>${x.name}</td><td>${x.finish !== null ? fmt(x.finish) : '—'}</td></tr>`).join('') + '</table>';
      results.hidden = false;
      shownResults = true;
      showNext();
    }
  };

  // Телефон — щільність PHONE_DPR (оболонка дає 1,5 «Балансу», меню FEData лишається з нею — повертаємо на виході).
  const shellDpr = renderer.getPixelRatio();
  const phone = coarsePointer();
  const wantDpr = Number(params.get('dpr')) || (phone ? PHONE_DPR : 0);
  if (wantDpr > 0) renderer.setPixelRatio(Math.min(window.devicePixelRatio, wantDpr));
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  // Звук двигуна (audio/engineSound.ts): банк машини з `Sounds/<sound>.viv`; AudioContext — з першого жесту.
  let engineSound: EngineSound | null = null;
  /** Фільтр ефектів: у кабіні 3000 Гц, інакше вимкнено (`cabinMuffle`). */
  let effectsMuffle: BiquadFilterNode | null = null;
  const engineLook = new THREE.Vector3();
  const engineFwd = new THREE.Vector3();
  let siren: Siren | null = null;
  const sirenRaw = traffic?.cops.size && !params.has('mute') ? source.read(SIREN_FILE).catch(() => null) : null;
  let audio: AudioContext | null = null;
  const soundName = NFS5_ENGINE_SOUNDS.find((n) => n === (record?.sound ?? '').toLowerCase()) ?? null;
  const soundRaw = soundName && !params.has('mute') ? source.read(`Sounds/${soundName}.viv`).catch(() => null) : null;
  let commentator: Commentator | null = null;
  const speechRaw = !params.has('mute') ? source.read(SPEECH_FILE).catch(() => null) : null;
  const startSound = async () => {
    window.removeEventListener('pointerdown', startSound);
    window.removeEventListener('keydown', startSound);
    const raw = await soundRaw;
    if (!raw || audio) return;
    try {
      const viv = parseViv(raw);
      const find = (ext: string) => viv.entries.find((e) => e.name.toLowerCase().endsWith(ext));
      const bnk = find('.bnk');
      const ect = find('.ect');
      const elt = find('.elt');
      const cct = find('.cct');
      const clt = find('.clt');
      if (!bnk || !ect || !elt) return;
      audio = new AudioContext();
      // Шини гучності (audio/mixer.ts): мотор, ефекти (удари, сирена), коментатор — рівні з налаштувань меню.
      const buses = raceBuses(audio);
      (window as unknown as { nfs5mix?: unknown }).nfs5mix = buses;
      // `.ect` — без газу, `.elt` — під газом (0x4ac290), усі 8 шарів: звуки < 64 — ззаду, ≥ 64 — спереду; у кабіні —
      // `.cct`/`.clt`. Решта звуків (удари, сирена) у кабіні — крізь фільтр 3000 Гц (`0x4a98e0`, `cabinMuffle`).
      buses.effects.disconnect();
      effectsMuffle = audio.createBiquadFilter();
      effectsMuffle.type = 'lowpass';
      effectsMuffle.frequency.value = audio.sampleRate / 2;
      effectsMuffle.Q.value = 0.7071;
      buses.effects.connect(effectsMuffle).connect(audio.destination);
      // Коментатор (audio/commentator.ts): гонка; у вільній їзді — лише відлік.
      if (speechRaw) {
        const sp = await speechRaw;
        if (sp) commentator = new Commentator(audio, buses.speech, parseViv(sp));
      }
      // Сирена міліції (audio/siren.ts) — лише якщо в трафіку є міліція.
      if (sirenRaw) {
        const sr = await sirenRaw;
        if (sr) siren = new Siren(audio, buses.effects, parseBnk(sr));
      }
      engineSound = new EngineSound(
        audio,
        buses.engine,
        parseBnk(viv.get(bnk.name)!),
        parseCrd(viv.get(ect.name)!),
        parseCrd(viv.get(elt.name)!),
        car.p.redline,
        () => car.automatic,
        undefined,
        cct ? parseCrd(viv.get(cct.name)!) : [],
        clt ? parseCrd(viv.get(clt.name)!) : [],
      );
      // Удари (audio/collisionSound.ts) — банк SND_coll.
      const coll = await source.read('Sounds/SND_coll.bnk').catch(() => null);
      if (coll) collSound = new CollisionSound(audio, buses.effects, parseBnk(coll));
      await audio.resume();
    } catch (e) {
      console.warn('Звук двигуна не запущено', e);
    }
  };
  const stopSound = () => {
    window.removeEventListener('pointerdown', startSound);
    window.removeEventListener('keydown', startSound);
    document.removeEventListener('visibilitychange', onVisibility);
    engineSound?.dispose();
    setMusicVolume(mixLevels().menuMusic);
    siren?.stop();
    siren = null;
    void audio?.close();
  };
  if (soundRaw) {
    window.addEventListener('pointerdown', startSound);
    window.addEventListener('keydown', startSound);
  }
  const onVisibility = () => {
    if (!audio) return;
    if (document.hidden) void audio.suspend();
    else if (!paused) void audio.resume();
  };
  document.addEventListener('visibilitychange', onVisibility);

  // Поверхня під колесом для частинок — за назвою текстури матеріалу траси (ГІПОТЕЗА: код поверхні гри (+0x8c) не
  // розібрано): трава 3, бруд/гравій 2, сніг 9, вода 6, решта — асфальт 1.
  const surfaceOf = (material: number): number => {
    const tx = (crp.materials[material]?.texture ?? '').toLowerCase();
    if (/gr(s|a)|ugrs|gras/.test(tx)) return 3;
    if (/snw|sno|icy|ice/.test(tx)) return 9;
    if (/drt|dirt|grv|mud|sand/.test(tx)) return 2;
    if (/wtr|wat/.test(tx)) return 6;
    return 1;
  };
  const fxFwd = new THREE.Vector3();
  const fxVel = new THREE.Vector3();
  const fxWheels = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), slip: 0, surface: 1 }));
  const skidWheels = [0, 1, 2, 3].map((i) => ({ pos: new THREE.Vector3(), slip: 0, surface: 1, front: i < 2 }));
  const skidDir = new THREE.Vector3();
  const skidHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
  const updateFx = (c: Car, fx: CarFx, root: THREE.Object3D, wheels: THREE.Object3D[], dt: number, heightPx: number, night: boolean, wet: boolean, skids: CarSkids | null) => {
    const raise = fx.popup.update(night, dt);
    fx.wing.update(Math.hypot(c.vel[0], c.vel[2]), simTime * 1000);
    // Лише корінь і батьки: відблиски оновлюють свою матрицю самі (carGlares), колеса — getWorldPosition (ланцюжок
    // батьків); усе дерево моделі (сотні вузлів) рендерер однаково перерахує. Було updateMatrixWorld() — 0,54 мс на
    // 8 машин щокадру.
    root.updateWorldMatrix(true, false);
    if (fx.glares) {
      const lamps = lampIntensities({
        headlights: raise > 0, brake: c.controls.brake > 0.1, reverse: c.gear === -1,
        left: false, right: false, hazard: false, time: simTime,
      });
      lamps[0] = lamps[1] = raise;
      fx.glares.update(camera, lamps, simTime);
    }
    if (!fx.particles && !skids) return;
    fxFwd.set(0, 0, 1).applyQuaternion(root.quaternion);
    fxVel.set(c.vel[0], c.vel[1], c.vel[2]);
    for (const n of wheels) {
      const i = (n.userData.front ? 0 : 2) + (n.userData.left ? 0 : 1);
      const w = c.wheels[i];
      n.getWorldPosition(fxWheels[i].pos);
      // Сліди — точка на дорозі під колесом (не центр колеса).
      const sw = skidWheels[i];
      sw.pos.copy(fxWheels[i].pos);
      const g = skids ? ground.height(sw.pos.x, sw.pos.z, sw.pos.y + 0.5, skidHit) : null;
      sw.pos.y = g ? g.y : sw.pos.y - 0.3;
      fxWheels[i].pos.y -= 0.3;
      fxWheels[i].slip = w.contact ? w.slip : 0;
      // Тип поверхні з даних траси; суперники без нього — за назвою текстури.
      fxWheels[i].surface = w.surface > 1 ? w.surface : surfaceOf(w.material);
      sw.slip = fxWheels[i].slip;
      sw.surface = fxWheels[i].surface;
    }
    if (skids) skids.update(skidWheels, skidDir.set(c.vel[0], 0, c.vel[2]), dt);
    if (!fx.particles) return;
    fx.particles.update({ wheels: fxWheels, velocity: fxVel, forward: fxFwd, speed: c.forwardSpeed, wet }, dt, camera, heightPx);
  };
  const drawSize = new THREE.Vector2();
  const lightOrigin = new THREE.Vector3();
  const lightFwd = new THREE.Vector3();
  const lightUp = new THREE.Vector3();
  const sirenOrigin = new THREE.Vector3();
  const sirenFwd = new THREE.Vector3(0, 0, 1);
  const UP = new THREE.Vector3(0, 1, 0);
  const updateAllFx = (dt: number) => {
    const st = atmosphere?.state;
    // Мокро — «опади 1» доріжки атмосфери > 0,1 (look.md §6д).
    const wet = (st?.atmosphere.precip1 ?? 0) > 0.1;
    // Мокра таблиця зчеплення (`0x4a1900`) — за тими самими опадами (ГІПОТЕЗА: прапорець дощу `0x606ae0`).
    car.wet = wet;
    for (const o of opponents) o.car.wet = wet;
    const h = renderer.getDrawingBufferSize(drawSize).y;
    updateFx(car, playerFx, carRoot, wheelNodes, dt, h, lightsOn, wet, playerSkids);
    // Фари гравця на дорозі — лише на нічній трасі (0x4526c0/0x452590: без прапорця 0x628a28 немає ні карти
    // `night.psh`, ні світла; re/notes/nfs5/look.md §6г). Удень клавіша вмикає лише лампи й відблиски.
    lightOrigin.copy(carRoot.position);
    lightFwd.set(0, 0, 1).applyQuaternion(carRoot.quaternion);
    lightUp.set(0, 1, 0).applyQuaternion(carRoot.quaternion);
    trackScene.roadLights.update(lightOrigin, lightFwd, lightUp, lightsOn && nightTrack);
    precip?.update(camera, dt, st?.atmosphere.precip1 ?? 0, st?.atmosphere.precip2 ?? 0);
    trackFx?.update(camera, dt, viewDistanceAt(viewKey, cameraSlice(), viewLevel), h);
    burstFx?.update(camera, dt, h);
    sparkFx?.update();
    rainDrops?.update(dt, st?.atmosphere.precip1 ?? 0, st?.atmosphere.precip2 ?? 0, Math.max(0, car.forwardSpeed), camMode === 'cockpit' && !flyover);
    // Мигалка на дорозі: найближча до камери машина в погоні ближче 180 м.
    let cop: { x: number; y: number; z: number; yaw: number } | null = null;
    let best = 180;
    for (const c of traffic?.cars ?? []) {
      if (c.chase < 0) continue;
      const d = Math.hypot(c.x - camera.position.x, c.y - camera.position.y, c.z - camera.position.z);
      if (d < best) {
        best = d;
        cop = c;
      }
    }
    if (cop) {
      sirenOrigin.set(cop.x, cop.y, cop.z);
      sirenFwd.set(Math.sin(cop.yaw), 0, Math.cos(cop.yaw));
    }
    trackScene.roadLights.siren(cop ? sirenOrigin : null, sirenFwd, UP, SIREN_SPIN * simTime);
    for (const o of opponents) updateFx(o.car, o.fx, o.root, o.wheelNodes, dt, h, nightTrack, wet, o.skids);
  };

  // Дальність огляду (formats/viewKey.ts): ключі `Track/<траса>_forward|backwards.key`, східчасті за зрізом камери;
  // рівень — опція `nfs5.fe.v1.viewDistance` (0…3, типово 3). Зріз камери — пошук біля попереднього, повний — зрідка.
  const keyFile = VIEW_KEY_FILES.find((f) => f.toLowerCase() === `track/${t}_${opts.reverse ? 'backwards' : 'forward'}.key`.toLowerCase());
  const viewKey: ViewKey | null = keyFile ? await source.read(keyFile).then(parseViewKey).catch(() => null) : null;
  // Рівень 0…3 (`ADJUSTABLEVIEWDISTANCE` оригіналу; меню пише так само, `fe/index.ts`); немає — 3 (повна).
  const viewLevel = Number.isInteger(fe.viewDistance) ? Math.max(0, Math.min(3, fe.viewDistance!)) : 3;
  let camSlice = -1;
  const cameraSlice = () => {
    if (!slices.length) return 0;
    const p = camera.position;
    const d = (i: number) => (slices[i].pos.x - p.x) ** 2 + (slices[i].pos.y - p.y) ** 2 * 4 + (-slices[i].pos.z - p.z) ** 2;
    if (camSlice < 0 || Math.random() < 0.02) camSlice = nearestSlice(p.x, p.y, p.z);
    else {
      const n = slices.length;
      let best = camSlice;
      let bd = d(camSlice);
      for (let k = -24; k <= 24; k++) {
        const i = (((camSlice + k) % n) + n) % n;
        const v = d(i);
        if (v < bd) [bd, best] = [v, i];
      }
      camSlice = best;
    }
    return camSlice;
  };
  /** Кадр: вода й анімації траси, небо (купол за камерою, туман), світ. */
  // Тіні машин на дорозі (render/carShadow.ts, рецепт «Вигляду»): гравець, суперники, трафік; не для машини камери
  // з кабіни. `floor` — низ моделі в осях кореня (модель — y = 0 на землі, корінь — центр мас/коліс; ГІПОТЕЗА для
  // машин гонки), трафік — 0 (модель зсунута низом на корінь). Вимкнути — `&shadows=0` чи `nfs5drive.shadows = false`.
  const shadowTex = commonFsh ? shadowTexture(commonFsh, 'SHAD') : null;
  let shadowsOn = params.get('shadows') !== '0';
  interface ShadowSlot { shadow: CarShadow; root: THREE.Object3D; hw: number; hl: number; floor: number; player: boolean }
  const shadowSlots: ShadowSlot[] = [];
  const addShadow = (root: THREE.Object3D, hw: number, hl: number, floor: number, player = false) => {
    const shadow = buildCarShadow(shadowTex);
    scene.add(shadow.object);
    shadowSlots.push({ shadow, root, hw, hl, floor, player });
  };
  addShadow(carRoot, car.p.geo.size[0] / 2, car.p.geo.size[2] / 2, carScene.group.position.y, true);
  for (const o of opponents) addShadow(o.root, o.car.p.geo.size[0] / 2, o.car.p.geo.size[2] / 2, (o.root.children[0]?.position.y ?? 0));
  if (traffic) traffic.cars.forEach((c, i) => addShadow(trafficViews[i].root, c.halfWid, c.halfLen, 0));
  const shadowHit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, material: 0 };
  const shadowGround = (x: number, z: number, y: number) => ground.height(x, z, y, shadowHit)?.y ?? null;
  const updateShadows = () => {
    const inside = !flyover && (camMode === 'cockpit' || camMode === 'hood');
    for (const sl of shadowSlots) {
      const show = shadowsOn && sl.root.visible && !(sl.player && inside);
      sl.shadow.object.visible = show;
      if (!show) continue;
      sl.root.updateMatrix();
      sl.shadow.update({
        matrix: sl.root.matrix,
        halfWidth: sl.hw,
        halfLength: sl.hl,
        floor: sl.floor,
        cameraDistance: replay ? 0 : camera.position.distanceTo(sl.root.position),
        ground: shadowGround,
      });
    }
  };
  const draw = (dt: number) => {
    updateShadows();
    skidMarks?.cull(camera);
    trackScene.update?.(camera, dt, viewDistanceAt(viewKey, cameraSlice(), viewLevel));
    if (atmosphere) {
      atmosphere.update(camera, dt);
      atmosphere.render(renderer, scene, camera);
    } else renderer.render(scene, camera);
    drawMirror();
  };
  let acc = 0;
  let last = performance.now();
  // Частота кадрів: на телефоні PHONE_FPS. Розклад (nextFrame += інтервал), а не «від попереднього»: частота, що не ділить
  // частоту екрана (напр. `&fps=40` на 60 Гц), — кадри через 2 і 1 оновлення по черзі (у середньому 40), а не 30; допуск 2 мс — тремтіння таймера (HT2).
  const fpsCap = Number(params.get('fps')) || (phone ? PHONE_FPS : 0);
  let nextFrame = 0;
  // Пауза (не мережева): світ стоїть — кадр той самий, полотно зберігає зображення; малюємо раз після входу в паузу
  // і після зміни розміру полотна (воно тоді очищається).
  let pausedShown = '';
  renderer.setAnimationLoop((now: number) => {
    if (fpsCap > 0) {
      if (now < nextFrame - 2) return;
      nextFrame = Math.max(nextFrame + 1000 / fpsCap, now);
    }
    if (paused && !opts.net) {
      const key = `${renderer.domElement.width}x${renderer.domElement.height}`;
      if (pausedShown === key) {
        last = now;
        return;
      }
      pausedShown = key;
    } else pausedShown = '';
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // Мережевий заїзд пауза не зупиняє: інакше своя машина перестала б іти в мережу (як HT2).
    if (post && !postShown) {
      postShown = true;
      boards?.show(postBoards(post, true));
    }
    // Підсумок місця диктора — з медаллю (коментатор вантажиться асинхронно — коли буде готовий, у перші 3 с).
    if (post && !said.finished && commentator && postShown) {
      said.finished = true;
      commentator.finish(post.place, post.rows.length);
    }
    boards?.update(dt);
    if (!paused || opts.net) {
      acc += dt * (replay ? (replayHold ? 0 : replaySpeed) : 1);
      while (acc >= STEP) {
        tick();
        acc -= STEP;
      }
    }
    updateVisuals(paused ? 1 : acc / STEP);
    updateCamera(dt);
    updateHud();
    if (engineSound) {
      // Слухач — камера: у кабіні режим 0, інакше відстань і cos θ (вперед машини · напрям камера → машина).
      engineLook.copy(carRoot.position).sub(camera.position);
      const dist = engineLook.length();
      engineFwd.set(0, 0, 1).applyQuaternion(carRoot.quaternion);
      const view = engineView(camMode, !!flyover);
      engineSound.update(car.displayRpm, car.controls.throttle, car.limiterCut,
        { view, distance: dist, cos: dist > 1e-3 ? engineFwd.dot(engineLook) / dist : 1 }, dt);
      if (effectsMuffle) effectsMuffle.frequency.setTargetAtTime(Math.min(cabinMuffle(view), effectsMuffle.context.sampleRate / 2), effectsMuffle.context.currentTime, 0.02);
    }
    if (siren && traffic)
      siren.update(traffic.cars.filter((c) => c.chase >= 0).map((c) => Math.hypot(c.x - car.pos[0], c.y - car.pos[1], c.z - car.pos[2])).sort((a, b) => a - b));
    updateAllFx(paused ? 0 : dt);
    updateCones(paused ? 0 : dt);
    updateSmack(viewDistanceAt(viewKey, cameraSlice(), viewLevel));
    missionMsgTime = Math.max(0, missionMsgTime - dt);
    draw(dt);
  });

  // Налагодження.
  const api = {
    ready: true,
    /** Повтори: запис (кроків), id збереженого, програвання. */
    replay: { get ticks() { return recorder?.ticks ?? 0; }, get saved() { return replaySaved; }, save: saveRecorded, playing: !!replay, get tick() { return replayTick; } },
    car,
    ground,
    walls,
    /** Тверді предмети траси (physics/propColliders.ts). */
    props,
    /** Збивані предмети (physics/smack.ts) і їхні моделі. */
    smack,
    smackViews,
    /** Анімовані предмети (render/propAnims.ts): ящики BBOX і люди. */
    propAnims,
    propPeople,
    burstFx,
    sparkFx,
    slices,
    path,
    race,
    opponents,
    scene,
    camera,
    atmosphere,
    carLighting,
    traffic,
    get damage() {
      return car.damage;
    },
    carScene,
    missionPilot,
    // Розвилки: вузли й вибір гілок суперників (race/junctions.ts).
    junctions,
    branchChoices,
    precip,
    rainDrops,
    trackScene,
    trackFx,
    /** Поточна дальність огляду, м (зріз камери, рівень опції). */
    viewDistance: () => viewDistanceAt(viewKey, cameraSlice(), viewLevel),
    renderer,
    layers,
    mission,
    missionRun,
    get hud() {
      return lookHud;
    },
    record,
    get sound() {
      return engineSound;
    },
    startSound,
    /**
     * Повтор керування з запису оригіналу (CSV `tools/re/nfs5/telemetry.py`; текст чи адреса): машина стає як у
     * першому рядку після старту, далі входи — із запису (`keys` — клавіші через обробку порту, `game` — значення гри).
     * Лише вільна їзда (без заїзду); ряд порівняння — `originalTrace`. Повертає тривалість, с.
     */
    async original(csv: string, mode: ReplayMode = 'game') {
      const text = /^[\w./:-]+\.csv$/i.test(csv.trim()) ? await (await fetch(csv)).text() : csv;
      origReplay = new OriginalReplay(parseTelemetry(text), mode);
      // ×1,05 тяги ручної коробки — зі специфікації машини (`&transmission=1` у адресі), повтор її не міняє.
      origReplay.start(car, ground);
      originalTrace.length = 0;
      autopilot = false;
      return origReplay.duration;
    },
    originalTrace,
    /** Прогнати симуляцію sec секунд синхронно (керування — override або з input). */
    run(sec: number, controls?: typeof override | 'auto') {
      const wasAuto = autopilot;
      if (controls === 'auto') autopilot = true;
      else override = controls ?? null;
      const n = Math.round(sec / STEP);
      // Ефекти (сліди, частинки) — на кожен тік, як у кадрі гри.
      for (let i = 0; i < n; i++) {
        tick();
        updateVisuals();
        updateAllFx(STEP);
      }
      override = null;
      autopilot = wasAuto;
      updateVisuals();
      // Камера відстає за часом: прогін малими кроками (run(1/32) у циклі) показує її запізнення.
      updateCamera(n * STEP);
      updateHud();
      draw(0);
      return api.info();
    },
    /**
     * Час частин кадру, мс (медіана й 95-й перцентиль за n кадрів; крок фізики — один на кадр, з автопілотом).
     * `render` — лише CPU (без очікування GPU); `gpu` — рендер із readPixels (з очікуванням).
     */
    profile(n = 60) {
      const parts: Record<string, number[]> = { tick: [], visuals: [], camera: [], hud: [], fx: [], shadows: [], track: [], render: [], mirror: [], gpu: [] };
      const time = (k: string, f: () => void) => {
        const t0 = performance.now();
        f();
        parts[k].push(performance.now() - t0);
      };
      const wasAuto = autopilot;
      autopilot = true;
      const gl = renderer.getContext();
      const px = new Uint8Array(4);
      for (let i = 0; i < n; i++) {
        time('tick', tick);
        time('visuals', () => updateVisuals(1));
        time('camera', () => updateCamera(1 / 60));
        time('hud', updateHud);
        time('fx', () => {
          updateAllFx(1 / 60);
          updateCones(1 / 60);
          updateSmack(viewDistanceAt(viewKey, cameraSlice(), viewLevel));
        });
        time('shadows', updateShadows);
        time('track', () => trackScene.update?.(camera, 1 / 60, viewDistanceAt(viewKey, cameraSlice(), viewLevel)));
        time('render', () => (atmosphere ? (atmosphere.update(camera, 1 / 60), atmosphere.render(renderer, scene, camera)) : renderer.render(scene, camera)));
        // Повний прохід дзеркала (у грі — MIRROR_FPS разів на секунду, між ними — лише квадрат).
        time('mirror', () => drawMirror(true));
        time('gpu', () => {
          renderer.render(scene, camera);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        });
      }
      autopilot = wasAuto;
      const out: Record<string, [number, number]> = {};
      for (const [k, v] of Object.entries(parts)) {
        v.sort((x, y) => x - y);
        out[k] = [+v[v.length >> 1].toFixed(3), +v[Math.floor(v.length * 0.95)].toFixed(3)];
      }
      return { ...out, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, pixelRatio: renderer.getPixelRatio() };
    },
    /** Пауза (меню паузи): на паузі світ не перемальовується (налагодження: замір кадрів). */
    get paused(): boolean {
      return paused;
    },
    set paused(p: boolean) {
      setPaused(p);
    },
    /** Камера: 'chase' | 'far' | 'hood' | 'cockpit' | 'tv' (для замірів і знімків). */
    get cameraMode(): string {
      return camMode;
    },
    set cameraMode(m: string) {
      if ((CAMERAS as string[]).includes(m) || m === 'tv') {
        camMode = m as CameraMode;
        camInit = false;
      }
    },
    /** Тіні машин (render/carShadow.ts): увімкнено чи ні. */
    get shadows() {
      return shadowsOn;
    },
    set shadows(v: boolean) {
      shadowsOn = v;
    },
    teleport(i: number) {
      placeOnSlice(Math.max(0, Math.min(slices.length - 1, i)));
      camInit = false;
      playerSkids?.reset();
      updateVisuals();
    },
    camera_(mode: CameraMode) {
      camMode = mode;
      camInit = false;
      flyover = null;
    },
    info() {
      return {
        t: +simTime.toFixed(2),
        kmh: +(car.forwardSpeed * 3.6).toFixed(1),
        gear: car.gear,
        rpm: Math.round(car.rpm),
        pos: car.pos.map((x) => +x.toFixed(2)),
        slice: slices.length ? nearestSlice(car.pos[0], car.pos[1], car.pos[2]) : -1,
        target: +(pilot.target * 3.6).toFixed(0),
        wheels: car.wheels.map((w) => (w.contact ? 1 : 0)).join(''),
      };
    },
  };
  (window as unknown as { nfs5drive: unknown }).nfs5drive = api;
  ctx.setStatus(null);
}
