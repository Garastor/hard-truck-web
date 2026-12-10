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
import { NFS5_CAR_SHARED, NFS5_SKY } from './files';
import { parseClr } from './formats/clr';
import { parseCarDb } from './formats/carDb';
import { parseSkyTxt } from './formats/skyTxt';
import { parseSkyBin } from './formats/skyBin';
import { trackSlices } from './formats/slices';
import { buildAtmosphere, type TrackAtmosphere } from './render/sky';
import { useScreenColors } from './render/screenColors';
import { parseCrp } from './formats/crp';
import { parseFsh, type Fsh } from './formats/fsh';
import { parseTpg } from './formats/tpg';
import { parseSim } from './formats/sim';
import { parseEdges, parseSlices, parseStart, type TrackSlice, type Vec3 } from './formats/trackData';
import { buildCar, buildTrack } from './render/crpScene';
import { Car, STEP } from './physics/car';
import { Ground, Walls } from './physics/ground';
import { carSpec, type CarGeometry } from './physics/params';
import { pickCar, simPath } from './physics/carSpecs';
import { DriveInput, type DriveCommand } from './input/controls';
import { Path, SliceDriver, type PathPoint } from './race/driver';
import { buildRoute } from './race/route';

export interface DriveOptions {
  /** Траса (NFS5_TRACKS). */
  track: string;
  /** Машина гравця (NFS5_CARS) і стиль кузова (номер з 0 у `.tpg`). */
  car: string;
  style: number;
  /** Колір фарби: номер секції `.clr` з 1 (0 — перший). */
  color: number;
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
  /** Складність суперників 0…2 і пошкодження (поки не використовуються). */
  difficulty?: number;
  damage?: number;
  /** Повернутися до меню. */
  onExit: () => void;
}

type CameraMode = 'chase' | 'far' | 'hood' | 'cockpit';
const CAMERAS: CameraMode[] = ['chase', 'far', 'hood', 'cockpit'];
const CAMERA_NAMES: Record<CameraMode, string> = { chase: 'ззаду', far: 'ззаду далеко', hood: 'з капота', cockpit: 'з кабіни' };

const HUD_CSS = `
.nfs5-dhud { position: fixed; left: 50%; transform: translateX(-50%); bottom: calc(10px + env(safe-area-inset-bottom));
  z-index: 15; pointer-events: none; color: #fff; font: 600 16px system-ui, sans-serif; text-align: center;
  text-shadow: 0 1px 3px #000; }
.nfs5-dhud .spd { font-size: 34px; line-height: 1; }
.nfs5-dhud .small { font-size: 13px; opacity: .85; }
.nfs5-msg { position: fixed; left: 50%; top: 30%; transform: translateX(-50%); z-index: 15; pointer-events: none;
  color: #fff; font: 700 28px system-ui, sans-serif; text-shadow: 0 2px 4px #000; }
.nfs5-dbg { position: fixed; left: 8px; top: calc(8px + env(safe-area-inset-top)); z-index: 15; pointer-events: none;
  color: #fff; font: 12px monospace; text-shadow: 0 1px 2px #000; white-space: pre; }
`;

/**
 * Основний шлях траси з зрізів (перші main зрізів; гілки-скорочення — після них). Коло — якщо кінець біля початку.
 * Назад — у зворотному порядку.
 */
function routePath(slices: TrackSlice[], route: number[], loop: boolean): Path {
  const pts: PathPoint[] = route.map((i, k) => {
    const s = slices[i];
    // Напрямок проїзду через зріз: до наступного (на останньому — від попереднього); «праворуч» — відносно нього.
    const a = slices[route[Math.max(0, k - 1)]], b = slices[route[Math.min(route.length - 1, k + 1)]];
    const tx = b.pos.x - a.pos.x, tz = b.pos.z - a.pos.z;
    const sign = tx * s.forward.x + tz * s.forward.z < 0 ? -1 : 1;
    const l = Math.hypot(s.side.x, s.side.z) || 1;
    return {
      x: s.pos.x, y: s.pos.y, z: -s.pos.z,
      sx: (sign * s.side.x) / l, sz: (-sign * s.side.z) / l,
      half: Math.max(s.widths[0], s.widths[1]),
    };
  });
  return new Path(pts, loop);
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

function carGeometry(group: THREE.Group): { geo: CarGeometry; wheelNodes: THREE.Object3D[]; views: CarViews } {
  const body = new THREE.Box3();
  const front: THREE.Vector3[] = [];
  const rear: THREE.Vector3[] = [];
  let radius = 0;
  const wheelNodes: THREE.Object3D[] = [];
  const steer = new THREE.Box3();
  const hood = new THREE.Box3();
  const driver: THREE.Object3D[] = [];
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
    if (node.name === 'Steer') steer.union(box);
    if (node.name === 'HoodOut') hood.union(box);
    if (/^(DriverBody|LODDriver)/.test(node.name)) driver.push(node);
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
    node.userData.front = /Front/.test(node.name);
    node.userData.left = c.x > 0;
    wheelNodes.push(node);
  }
  // Камери (ГІПОТЕЗИ, підібрано на око): з капота — над задньою кромкою капота; з кабіни — за кермом, очі на
  // 12 см вище обода й 42 см позаду.
  const views: CarViews = {
    hood: hood.isEmpty()
      ? new THREE.Vector3(0, body.max.y - 0.1, ctr.z + size.z * 0.15)
      : new THREE.Vector3(0, hood.max.y + 0.12, hood.min.z + 0.1),
    eye: steer.isEmpty()
      ? new THREE.Vector3(size.x * 0.18, body.max.y - 0.18, ctr.z)
      : new THREE.Vector3((steer.min.x + steer.max.x) / 2, steer.max.y + 0.12, (steer.min.z + steer.max.z) / 2 - 0.42),
    driver,
  };
  return { geo: { wheels, wheelRadius: radius, size: [size.x, size.y, size.z] }, wheelNodes, views };
}

export async function runDrive(ctx: GameContext, source: FileSource, opts: DriveOptions): Promise<void> {
  const { renderer } = ctx;
  // Кольори «як Direct3D» — до створення матеріалів (render/screenColors.ts).
  useScreenColors(renderer);
  const params = new URLSearchParams(location.search);
  const t = opts.track;
  ctx.setStatus(`Завантаження траси ${t}…`);
  const readText = async (p: string) => new TextDecoder('latin1').decode(await source.read(p));
  const tryText = (p: string) => readText(p).catch(() => null);
  const [crpRaw, fshRaw, edgRaw, startText] = await Promise.all([
    source.read(`Track/${t}.crp`),
    source.read(`Track/${t}.fsh`),
    source.read(`Track/${t}.edg`).catch(() => null),
    // Кола (Монако, скідпед) сцени старту не мають.
    /^(monaco|skidpad)/i.test(t) ? null : tryText(`Track/${t}_${opts.reverse ? 'b' : 'f'}start.scn`),
  ]);
  const crp = parseCrp(crpRaw);
  const trackScene = buildTrack(crp, parseFsh(fshRaw));
  // Небо й туман траси (render/sky.ts); `&sky=0` — без них.
  let atmosphere: TrackAtmosphere | null = null;
  const skyNames = NFS5_SKY[t];
  if (skyNames && params.get('sky') !== '0') {
    try {
      const [txt, skyFsh, bin] = await Promise.all([
        source.read(`Track/Sky/${skyNames.txt}`),
        source.read(`Track/Sky/${skyNames.fsh}`),
        source.read(`Track/Sky/${skyNames.bin}`),
      ]);
      atmosphere = buildAtmosphere({
        levels: parseSkyTxt(new TextDecoder('latin1').decode(txt)),
        fsh: parseFsh(skyFsh),
        bin: parseSkyBin(bin),
        slices: trackSlices(crp),
      });
    } catch (e) {
      console.warn('Небо траси не завантажено', e);
    }
  }
  const ground = new Ground(crp);
  const walls = edgRaw ? new Walls(parseEdges(edgRaw)) : null;
  const { slices, branches } = parseSlices(crp);
  const start = startText ? parseStart(startText) : { start: null, finish: null };
  // Маршрут заїзду: від старту до фінішу (у `_bstart` матриця та сама, що в прямому, — рух проти рядка 0), кола — від 0-го зрізу.
  const rev = opts.reverse ? -1 : 1;
  const startDir: Vec3 | null = start.start
    ? { x: start.start.forward.x * rev, y: start.start.forward.y * rev, z: start.start.forward.z * rev }
    : slices.length ? { x: slices[0].forward.x * rev, y: slices[0].forward.y * rev, z: slices[0].forward.z * rev } : null;
  const route = slices.length && startDir
    ? buildRoute(slices, branches, start.start?.pos ?? slices[0].pos, startDir, start.finish?.pos ?? null)
    : { slices: [], loop: false, finished: false };
  const path = routePath(slices, route.slices, route.loop);

  ctx.setStatus(`Завантаження машини ${opts.car}…`);
  // Запис машини в базі меню: файл фізики й звуку (без бази — `default.sim`).
  const db = await source.read('FEData/Data/nfs5.car').then(parseCarDb).catch(() => []);
  const record = pickCar(db, opts.car, opts.style, opts.carId);
  const [carRaw, tpgRaw, simRaw, clrRaw, ...sharedRaw] = await Promise.all([
    source.read(`CarModel/${opts.car}.crp`),
    source.read(`CarModel/${opts.car}.tpg`),
    source.read(simPath(record?.sim)),
    source.read(`CarModel/${opts.car}.clr`).catch(() => null),
    ...NFS5_CAR_SHARED.map((f) => source.read(`CarModel/${f}`)),
  ]);
  const shared = new Map<string, Fsh>(NFS5_CAR_SHARED.map((f, i) => [f.toLowerCase(), parseFsh(sharedRaw[i])]));
  const tpg = parseTpg(tpgRaw);
  // Стиль поза межами `.tpg` — перший (меню могло передати стиль іншої моделі).
  const carStyle = tpg.styles[opts.style] ?? tpg.styles[0] ?? null;
  // Фарба: секція `.clr` з 0; файла немає — без фарби.
  const colors = clrRaw ? parseClr(clrRaw) : [];
  const paint = colors.length ? colors[Math.max(0, Math.min(colors.length - 1, opts.color))] : null;
  const carScene = buildCar(parseCrp(carRaw), tpg, carStyle, shared, { paint: paint ? { section: paint } : null });
  const { geo, wheelNodes, views } = carGeometry(carScene.group);
  const sim = parseSim(simRaw);
  const car = new Car(carSpec(sim, geo));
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
  if (start.start && startDir) {
    const dir = v3(startDir).setY(0).normalize();
    placeAt(v3(start.start.pos).addScaledVector(dir, -6), dir);
  } else if (slices.length) placeOnSlice(0);
  else placeAt(new THREE.Vector3(), new THREE.Vector3(0, 0, 1));

  // Керування, HUD.
  const input = new DriveInput();
  input.mountTouch(ctx.overlay ?? document.body, params.has('touch'));
  const style = document.createElement('style');
  style.textContent = HUD_CSS;
  const hud = document.createElement('div');
  hud.className = 'nfs5-dhud';
  const dbg = document.createElement('div');
  dbg.className = 'nfs5-dbg';
  dbg.hidden = !params.has('debug');
  document.body.append(style, hud, dbg);

  let camMode: CameraMode = 'chase';
  let paused = false;
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  let camInit = false;
  const resetCar = () => {
    if (!slices.length) return;
    if (path.pts.length > 1) {
      // На найближчу точку маршруту, курсом уздовж нього.
      const k = path.nearest(car.pos[0], car.pos[1], car.pos[2], -1);
      const a = path.pts[k], b = path.pts[path.ahead(k, 1)];
      const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
      placeAt(new THREE.Vector3(a.x, a.y, a.z), dir);
    } else placeOnSlice(nearestSlice(car.pos[0], car.pos[1], car.pos[2]));
    camInit = false;
  };
  const exit = () => {
    renderer.setAnimationLoop(null);
    input.dispose();
    hud.remove();
    dbg.remove();
    style.remove();
    window.removeEventListener('resize', resize);
    opts.onExit();
  };
  input.onCommand = (c: DriveCommand) => {
    if (c === 'camera') {
      camMode = CAMERAS[(CAMERAS.indexOf(camMode) + 1) % CAMERAS.length];
      camInit = false;
    } else if (c === 'reset') resetCar();
    else if (c === 'exit') exit();
    else if (c === 'gearUp') {
      car.automatic = false;
      car.shift(car.gear + 1);
    } else if (c === 'gearDown') {
      car.automatic = false;
      car.shift(car.gear - 1);
    } else if (c === 'gearbox') car.automatic = !car.automatic;
    else if (c === 'pause') paused = !paused;
    else if (c === 'autopilot') autopilot = !autopilot;
  };

  /** Крок симуляції: керування з input (чи заданого override), фізика. */
  let simTime = 0;
  let override: Partial<{ steer: number; throttle: number; brake: number; handbrake: boolean }> | null = null;
  /** Автопілот (клавіша O, `run(с, 'auto')`) — той самий водій, що в суперників. */
  let autopilot = params.has('auto');
  const pilot = new SliceDriver(path, { lane: 0.3, latAcc: 7, pace: 1 });
  const tick = () => {
    input.update(STEP, car.speed);
    const c = car.controls;
    if (autopilot && path.pts.length) {
      pilot.drive(car, c);
      car.step(ground, walls);
      simTime += STEP;
      if (car.airTime > 2.5 || car.pos[1] < -500) resetCar();
      return;
    }
    c.steer = override?.steer ?? input.steer;
    c.throttle = override?.throttle ?? input.throttle;
    c.brake = override?.brake ?? input.brake;
    c.handbrake = override?.handbrake ?? input.handbrake;
    car.step(ground, walls);
    simTime += STEP;
    if (car.airTime > 2.5 || car.pos[1] < -500) resetCar();
  };

  const q = new THREE.Quaternion();
  const tmp = new THREE.Vector3();
  const qPrev = new THREE.Quaternion();
  /** Малювання між тіками фізики (32 Гц): a — частка кроку від попереднього стану. */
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
    }
  };

  const updateCamera = (dt: number) => {
    const fwd = tmp.set(0, 0, 1).applyQuaternion(q);
    if (camMode === 'chase' || camMode === 'far') {
      const dist = camMode === 'far' ? 9 : 5.6;
      const height = camMode === 'far' ? 3 : 1.9;
      // Камера йде за напрямком руху (на малій швидкості — за кузовом).
      const vel = new THREE.Vector3(car.vel[0], 0, car.vel[2]);
      const flat = new THREE.Vector3(fwd.x, 0, fwd.z).normalize();
      const dir = vel.length() > 3 && vel.dot(flat) > 0 ? vel.normalize().lerp(flat, 0.5).normalize() : flat;
      const want = carRoot.position.clone().addScaledVector(dir, -dist);
      want.y += height;
      const look = carRoot.position.clone().setY(carRoot.position.y + 0.8).addScaledVector(dir, 2);
      if (!camInit) {
        camPos.copy(want);
        camLook.copy(look);
        camInit = true;
      }
      const k = 1 - Math.exp(-dt * 8);
      camPos.lerp(want, k);
      camLook.lerp(look, 1 - Math.exp(-dt * 14));
      // Не під землю.
      const g = ground.height(camPos.x, camPos.z, camPos.y + 2, { y: 0, nx: 0, ny: 1, nz: 0, material: 0 });
      if (g && camPos.y < g.y + 0.6) camPos.y = g.y + 0.6;
      camera.position.copy(camPos);
      camera.up.set(0, 1, 0);
      camera.lookAt(camLook);
      camera.fov = 65;
    } else {
      // Точки з моделі (carGeometry) у систему центру мас.
      const local = (camMode === 'hood' ? views.hood : views.eye).clone().add(carScene.group.position);
      camera.position.copy(local.applyQuaternion(q)).add(carRoot.position);
      camera.quaternion.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
      camera.fov = camMode === 'hood' ? 70 : 75;
      camInit = false;
    }
    for (const n of views.driver) n.visible = camMode !== 'cockpit' && n.userData.shown !== false;
    camera.near = camMode === 'cockpit' ? 0.05 : 0.2;
    camera.updateProjectionMatrix();
  };

  const updateHud = () => {
    const kmh = Math.round(Math.abs(car.forwardSpeed) * 3.6);
    const gear = car.gear < 0 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
    hud.innerHTML = `<div class="spd">${kmh}</div><div>км/год · ${gear}${car.automatic ? '' : ' (ручна)'}</div>` +
      `<div class="small">${Math.round(car.displayRpm)} об/хв · камера ${CAMERA_NAMES[camMode]}</div>`;
    if (!dbg.hidden) {
      dbg.textContent =
        `pos ${car.pos.map((x) => x.toFixed(1)).join(' ')}\n` +
        `зріз ${slices.length ? nearestSlice(car.pos[0], car.pos[1], car.pos[2]) : '-'}\n` +
        car.wheels.map((w, i) => `к${i} ${w.contact ? 'з' : '-'} лім ${w.load.toFixed(1)} сл ${w.slip.toFixed(2)} α ${w.slipAngle.toFixed(1)}${w.locked ? ' юз' : ''}`).join('\n');
    }
  };

  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  /** Кадр: вода й анімації траси, небо (купол за камерою, туман), світ. */
  const draw = (dt: number) => {
    trackScene.update?.(camera, dt);
    if (atmosphere) {
      atmosphere.update(camera, dt);
      atmosphere.render(renderer, scene, camera);
    } else renderer.render(scene, camera);
  };
  let acc = 0;
  let last = performance.now();
  renderer.setAnimationLoop((now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!paused) {
      acc += dt;
      while (acc >= STEP) {
        tick();
        acc -= STEP;
      }
    }
    updateVisuals(paused ? 1 : acc / STEP);
    updateCamera(dt);
    updateHud();
    draw(dt);
  });

  // Налагодження.
  const api = {
    ready: true,
    car,
    ground,
    walls,
    slices,
    path,
    scene,
    camera,
    atmosphere,
    record,
    /** Прогнати симуляцію sec секунд синхронно (керування — override або з input). */
    run(sec: number, controls?: typeof override | 'auto') {
      const wasAuto = autopilot;
      if (controls === 'auto') autopilot = true;
      else override = controls ?? null;
      const n = Math.round(sec / STEP);
      for (let i = 0; i < n; i++) tick();
      override = null;
      autopilot = wasAuto;
      updateVisuals();
      updateCamera(1);
      updateHud();
      draw(0);
      return api.info();
    },
    teleport(i: number) {
      placeOnSlice(Math.max(0, Math.min(slices.length - 1, i)));
      camInit = false;
      updateVisuals();
    },
    camera_(mode: CameraMode) {
      camMode = mode;
      camInit = false;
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
