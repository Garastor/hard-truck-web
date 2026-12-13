/**
 * Переглядач трас і машин NFS5 (етап 0, Docs/nfs5/plan.md). Адреса: `/nfs5/?mode=view&track=alps` чи
 * `/nfs5/?mode=view&car=356_1&style=1`; налагодження — `window.nfs5`.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import { NFS5_CARS, NFS5_CAR_SHARED, NFS5_TRACKS, readSkyFiles } from '../files';
import { parseCrp } from '../formats/crp';
import { parseFsh, type Fsh } from '../formats/fsh';
import { parseTpg, type Tpg } from '../formats/tpg';
import { parseClr } from '../formats/clr';
import { buildCar, buildTrack, sceneObjects, scratchVariant, type CarScene, type TrackObject } from '../render/crpScene';
import { parseScn } from '../formats/trackData';
import { parseFlareDat } from '../formats/flareDat';
import { parseCarLightMap } from '../formats/carLightMap';
import { sunDirection, trackCarLight, type TrackCarLight } from '../render/carLight';
import { useScreenColors } from '../render/screenColors';
import { parseSkyTxt } from '../formats/skyTxt';
import { parseSkyBin, type SkyBin } from '../formats/skyBin';
import { trackSliceAxes, trackSlices } from '../formats/slices';
import { buildCarParticles, type CarParticles } from '../render/carParticles';
import { parseParticleIni } from '../formats/particles';
import { buildCarGlares, lampIntensities, type CarGlares } from '../render/carGlares';
import { buildAtmosphere, type TrackAtmosphere } from '../render/sky';
import { parseCarDb } from '../formats/carDb';
import { parseCarGauges } from '../formats/carGauges';
import { createHud } from './hud';
import { gameUrl } from '../driveUrl';
import { parsePrt } from '../formats/prt';
import { partLooks, partsStyle } from '../render/carParts';
import { leavePage } from '../audio/unlock';

const STYLE = `
.nfs5-hud { position: fixed; left: 8px; top: calc(8px + env(safe-area-inset-top)); display: flex; flex-wrap: wrap; gap: 6px;
  align-items: center; font: 14px system-ui, sans-serif; color: #fff; z-index: 10; max-width: calc(100vw - 16px); }
.nfs5-hud select, .nfs5-hud button { font: inherit; padding: 6px 8px; border-radius: 6px; border: 1px solid #555;
  background: rgba(20,20,20,.85); color: #fff; }
.nfs5-info { position: fixed; left: 8px; bottom: calc(8px + env(safe-area-inset-bottom)); font: 12px monospace; color: #ddd;
  background: rgba(0,0,0,.5); padding: 4px 6px; border-radius: 4px; z-index: 10; pointer-events: none; }
`;

/**
 * Ділянки `RD…` у CRP ідуть не підряд (у Alps чергуються дві гілки), тож для огляду впорядковуємо їх ланцюжком:
 * від першої — щоразу до найближчої ще не відвіданої.
 */
function chainRoad(points: THREE.Vector3[]): THREE.Vector3[] {
  if (!points.length) return [];
  const left = points.slice(1);
  const out = [points[0]];
  while (left.length) {
    const last = out[out.length - 1];
    let best = 0;
    for (let i = 1; i < left.length; i++) if (left[i].distanceToSquared(last) < left[best].distanceToSquared(last)) best = i;
    out.push(left.splice(best, 1)[0]);
  }
  return out;
}

export async function runViewer(ctx: GameContext, source: FileSource): Promise<void> {
  const { renderer } = ctx;
  useScreenColors(renderer);
  renderer.setSize(window.innerWidth, window.innerHeight);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fb4d8);
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 20000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(3, 5, 2);
  scene.add(sun);

  const style = document.createElement('style');
  style.textContent = STYLE;
  const hud = document.createElement('div');
  hud.className = 'nfs5-hud';
  const info = document.createElement('div');
  info.className = 'nfs5-info';
  document.body.append(style, hud, info);

  const back = document.createElement('button');
  back.textContent = '← Вихід';
  // Вихід — у меню гри (`/nfs5/` без параметрів), як з їзди.
  back.addEventListener('click', () => {
    leavePage(gameUrl('?nointro'));
  });
  const pick = document.createElement('select');
  const tracks = document.createElement('optgroup');
  tracks.label = 'Траси';
  for (const t of NFS5_TRACKS) tracks.append(new Option(t, `track:${t}`));
  const cars = document.createElement('optgroup');
  cars.label = 'Машини';
  for (const c of NFS5_CARS) cars.append(new Option(c, `car:${c}`));
  pick.append(tracks, cars);
  const styleSel = document.createElement('select');
  const prev = document.createElement('button');
  prev.textContent = '◀';
  const next = document.createElement('button');
  next.textContent = '▶';
  hud.append(back, pick, styleSel, prev, next);

  let current: THREE.Object3D | null = null;
  /** Анімація поточної сцени (вода, небо). */
  let animate: ((camera: THREE.Camera, dt: number) => void) | null = null;
  /** Небо й туман траси (render/sky.ts); `&sky=0` — без них. */
  let atmosphere: TrackAtmosphere | null = null;
  /** Машина на трасі (`&withcar=993`): світло з `<траса>.map`, відблиски ламп. */
  type OnTrack = { car: CarScene; light: TrackCarLight | null; glares: CarGlares; lamps: () => Float32Array; fx: CarParticles | null; fxKind: string };
  let onTrack: OnTrack | null = null;
  let road: THREE.Vector3[] = [];
  let roadAt = 0;
  let tpg: Tpg | null = null;
  /** Спільні текстури машин (ключ — ім'я файлу малими літерами, як у `.tpg`). */
  let shared: Map<string, Fsh> | null = null;
  const state = { scene, camera, controls, renderer, current: null as THREE.Object3D | null, road: [] as THREE.Vector3[], atmosphere: null as TrackAtmosphere | null, onTrack: null as OnTrack | null };
  (window as unknown as { nfs5: unknown }).nfs5 = state;

  const setObject = (o: THREE.Object3D) => {
    if (current) {
      scene.remove(current);
      current.traverse((n) => {
        if (n instanceof THREE.Mesh) n.geometry.dispose();
      });
    }
    current = state.current = o;
    scene.add(o);
  };

  const lookRoad = (i: number) => {
    if (!road.length) return;
    roadAt = (i + road.length) % road.length;
    const p = road[roadAt];
    const dir = road[(roadAt + 1) % road.length].clone().sub(p).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    // Ракурс гравця за машиною (як камера погоні оригіналу): 7 м позаду, 2,5 м над дорогою, погляд уперед уздовж
    // траси; `&cam=high` — огляд згори.
    const high = new URLSearchParams(location.search).get('cam') === 'high';
    if (onTrack && current) {
      // Машина на поверхні дороги: промінь згори вниз на трасу.
      const ray = new THREE.Raycaster(p.clone().add(new THREE.Vector3(0, 20, 0)), new THREE.Vector3(0, -1, 0));
      const car = onTrack.car.group;
      car.visible = false;
      const hit = ray.intersectObject(current, true).find((h) => h.object.visible);
      car.visible = true;
      car.position.set(p.x, hit ? hit.point.y : p.y, p.z);
      car.rotation.set(0, Math.atan2(dir.x, dir.z), 0);
      onTrack.light?.update(onTrack.car.light, car.position);
    }
    controls.target.copy(p).addScaledVector(dir, high ? 0 : 30).add(new THREE.Vector3(0, high ? 0 : 1, 0));
    camera.position.copy(p).addScaledVector(dir, high ? -25 : -7).add(new THREE.Vector3(0, high ? 10 : 2.5, 0));
    controls.update();
    info.textContent = `${info.dataset.base ?? ''} · ділянка ${roadAt + 1}/${road.length}`;
  };

  /** Машина з фарбою з `.clr` (`&color=N`, з 1) у стилі кузова styleIndex. */
  const makeCar = async (name: string, styleIndex: number) => {
    const [crpRaw, tpgRaw, clrRaw] = await Promise.all([
      source.read(`CarModel/${name}.crp`),
      source.read(`CarModel/${name}.tpg`),
      source.read(`CarModel/${name}.clr`).catch(() => null),
    ]);
    const colors = clrRaw ? parseClr(clrRaw) : [];
    const colorIndex = Math.min(Number(new URLSearchParams(location.search).get('color') ?? 1), colors.length) - 1;
    const carTpg = parseTpg(tpgRaw);
    shared ??= new Map(
      await Promise.all(NFS5_CAR_SHARED.map(async (f) => [f.toLowerCase(), parseFsh(await source.read(`CarModel/${f}`))] as const)),
    );
    const carCrp = parseCrp(crpRaw);
    const paint = colors[colorIndex] ? { section: colors[colorIndex] } : null;
    const v = scratchVariant(paint);
    const scratchRaw = await source.read(`CarModel/${name}${v}.fsh`).catch(() => source.read(`CarModel/${name}${v.toLowerCase()}.fsh`)).catch(() => null);
    // `&parts=117,711` — деталі тюнінгу `nfs5.prt` (render/carParts.ts): бампери, спойлери, диски.
    const partIds = (new URLSearchParams(location.search).get('parts') ?? '').split(',').filter(Boolean).map(Number);
    const prt = partIds.length ? await source.read('FEData/Data/nfs5.prt').then(parsePrt).catch(() => []) : [];
    const look = partsStyle(carCrp, carTpg, styleIndex, partLooks(partIds, prt));
    const c = buildCar(carCrp, carTpg, look.style, shared, {
      options: look.options,
      paint,
      scratches: scratchRaw ? parseFsh(scratchRaw) : null,
    });
    // `&damage=z0,z1,…` (10 зон 0…100) чи `&damage=N` — усі зони; перевірка вигляду пошкоджень.
    const dmg = new URLSearchParams(location.search).get('damage');
    if (dmg) {
      const v = dmg.split(',').map(Number);
      c.damage.update(Array.from({ length: 10 }, (_, i) => (v.length === 1 ? v[0] : v[i] ?? 0)));
    }
    (state as Record<string, unknown>).car = c;
    return { c, crp: carCrp, tpg: carTpg, colors, colorIndex };
  };

  const load = async (what: string, styleIndex = 0) => {
    const [kind, name] = what.split(':');
    pick.value = what;
    ctx.setStatus(`Завантаження ${name}…`);
    const url = new URL(location.href);
    url.searchParams.delete('track');
    url.searchParams.delete('car');
    url.searchParams.delete('style');
    url.searchParams.set(kind, name);
    try {
      if (kind === 'track') {
        const [crpRaw, fshRaw] = await Promise.all([source.read(`Track/${name}.crp`), source.read(`Track/${name}.fsh`)]);
        const crp = parseCrp(crpRaw);
        // Об'єкти сцени: `&scene=st22` — сцена події `<траса>_st22.scn`, типово — старт/фініш `<траса>_fstart.scn`.
        const sceneName = new URLSearchParams(location.search).get('scene') ?? 'fstart';
        const scnRaw = await source.read(`Track/${name}_${sceneName}.scn`).catch(() => null);
        const objects: TrackObject[] = scnRaw ? sceneObjects(parseScn(new TextDecoder('latin1').decode(scnRaw))) : [];
        const t = buildTrack(crp, parseFsh(fshRaw), objects, { layers: new URLSearchParams(location.search).has('layers') });
        // Ліхтарі траси (render/trackFlares.ts): описи `flare.dat`, текстури `common.fsh`.
        const [flareRaw, commonRaw] = await Promise.all([source.read('Render/flare.dat').catch(() => null), source.read('Render/common.fsh').catch(() => null)]);
        if (flareRaw && commonRaw) t.flares.setArt(parseFlareDat(flareRaw), parseFsh(commonRaw));
        atmosphere = null;
        let skyBin: SkyBin | null = null;
        // Небо траси: справжнє, якщо лежить під іншою назвою (Farmland — `1Farmland – копія.*`), інакше `NFS5_SKY`.
        const sky = new URLSearchParams(location.search).get('sky') !== '0' ? await readSkyFiles(source, name) : null;
        if (sky) {
          try {
            const { txt, fsh: skyFsh, bin } = sky;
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
        state.atmosphere = atmosphere;
        setObject(t.group);
        onTrack = state.onTrack = null;
        const withCar = new URLSearchParams(location.search).get('withcar');
        if (withCar && (NFS5_CARS as readonly string[]).includes(withCar)) {
          const { c, crp: carCrp } = await makeCar(withCar, 0);
          // Відблиски ламп (`&lamps=head,brake,left,right,hazard,reverse`).
          const lampSet = new Set((new URLSearchParams(location.search).get('lamps') ?? '').split(','));
          const glares = buildCarGlares(carCrp, parseFsh(await source.read('Render/common.fsh')));
          c.group.add(glares.object);
          const lampState = () =>
            lampIntensities({
              headlights: lampSet.has('head'),
              brake: lampSet.has('brake'),
              reverse: lampSet.has('reverse'),
              left: lampSet.has('left'),
              right: lampSet.has('right'),
              hazard: lampSet.has('hazard'),
              time: performance.now() / 1000,
            });
          const [mapRaw, envRaw] = await Promise.all([
            source.read(`Track/${name}.map`).catch(() => null),
            source.read(`Track/${name}.env`).catch(() => null),
          ]);
          const slices = trackSlices(crp);
          (state as unknown as { slices: Float32Array }).slices = slices;
          // Сітка кольорів траси будується до того, як машина стане дитиною групи траси.
          const light = mapRaw
            ? trackCarLight(
                parseCarLightMap(mapRaw),
                t.group,
                slices,
                sunDirection(skyBin?.dome.sun ?? null),
                envRaw ? { env: parseFsh(envRaw), axes: trackSliceAxes(crp) } : null,
              )
            : null;
          t.group.add(c.group);
          // Частинки коліс для перевірки (`&fx=smoke|spray|dirt|grass|snow`): машина «ковзає» на місці.
          const fxKind = new URLSearchParams(location.search).get('fx') ?? '';
          const fx = fxKind
            ? buildCarParticles(
                parseParticleIni(await source.read('Render/carpart.ini')),
                parseFsh(await source.read('Render/particle.fsh')),
              )
            : null;
          if (fx) scene.add(fx.object);
          onTrack = state.onTrack = { car: c, light, glares, lamps: lampState, fx, fxKind };
        }
        road = state.road = chainRoad(t.road);
        animate = t.update;
        styleSel.hidden = true;
        prev.hidden = next.hidden = !road.length;
        scene.background = atmosphere ? null : new THREE.Color(0x8fb4d8);
        scene.fog = atmosphere?.fog ?? null;
        camera.near = 0.5;
        camera.far = atmosphere && new URLSearchParams(location.search).get('cam') !== 'high' ? atmosphere.viewDistance : 20000;
        camera.updateProjectionMatrix();
        info.dataset.base = `${name}: трикутників ${t.triangles}, сіток ${t.group.children.length}`;
        lookRoad(Number(new URLSearchParams(location.search).get('at') ?? 0));
      } else {
        const made = await makeCar(name, styleIndex);
        const { c, colors, colorIndex } = made;
        tpg = made.tpg;
        styleSel.replaceChildren(...(tpg.styles.length ? tpg.styles.map((s, i) => new Option(s.name, String(i))) : [new Option('—', '0')]));
        styleSel.value = String(styleIndex);
        styleSel.hidden = tpg.styles.length < 2;
        if (styleIndex) url.searchParams.set('style', String(styleIndex));
        setObject(c.group);
        onTrack = state.onTrack = null;
        animate = null;
        atmosphere = state.atmosphere = null;
        scene.fog = null;
        road = [];
        prev.hidden = next.hidden = true;
        scene.background = new THREE.Color(0x30343a);
        camera.near = 0.02;
        camera.far = 200;
        camera.updateProjectionMatrix();
        const box = new THREE.Box3().setFromObject(c.group);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3()).length();
        controls.target.copy(center);
        camera.position.copy(center).add(new THREE.Vector3(size * 0.6, size * 0.3, size * 0.7));
        controls.update();
        info.dataset.base = `${name}: трикутників ${c.triangles}, деталей ${c.shown.length}, фарба ${colorIndex + 1}/${colors.length}`;
        info.textContent = info.dataset.base;
      }
      history.replaceState(null, '', url);
      ctx.setStatus(null);
    } catch (e) {
      console.error(e);
      ctx.setStatus(`Не вдалося завантажити ${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  pick.addEventListener('change', () => void load(pick.value));
  styleSel.addEventListener('change', () => void load(pick.value, Number(styleSel.value)));
  prev.addEventListener('click', () => lookRoad(roadAt - 1));
  next.addEventListener('click', () => lookRoad(roadAt + 1));

  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    controls.update();
    animate?.(camera, dt);
    if (onTrack) {
      onTrack.car.group.updateMatrixWorld();
      onTrack.glares.update(camera, onTrack.lamps());
      if (onTrack.fx) {
        const g = onTrack.car.group;
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion()));
        const side = new THREE.Vector3(fwd.z, 0, -fwd.x);
        const base = g.getWorldPosition(new THREE.Vector3());
        const k = onTrack.fxKind;
        const surface = { dirt: 2, grass: 3, snow: 9 }[k] ?? 1;
        const wheels = [[1, 1.2], [-1, 1.2], [1, -1.2], [-1, -1.2]].map(([sx, sz]) => ({
          pos: base.clone().addScaledVector(side, 0.75 * sx).addScaledVector(fwd, sz),
          slip: 1,
          surface,
        }));
        const speed = 20;
        onTrack.fx.update(
          { wheels, velocity: fwd.clone().multiplyScalar(speed), forward: fwd, speed, wet: k === 'spray' },
          dt,
          camera,
          renderer.getDrawingBufferSize(new THREE.Vector2()).y,
        );
      }
    }
    if (atmosphere) {
      atmosphere.update(camera, dt);
      atmosphere.render(renderer, scene, camera);
    } else renderer.render(scene, camera);
  });

  const params = new URLSearchParams(location.search);
  const car = params.get('car');
  const track = params.get('track');
  if (car && (NFS5_CARS as readonly string[]).includes(car)) await load(`car:${car}`, Number(params.get('style') ?? 0));
  else await load(`track:${track && (NFS5_TRACKS as readonly string[]).includes(track) ? track : 'alps'}`);

  // `&hud=<crp>` — перевірка табло (ui/hud.ts): стрілки ходять по колу, мінікарти немає.
  const hudCar = params.get('hud');
  if (hudCar) {
    const raw = await source.read('FEData/Data/nfs5.car');
    const db = parseCarDb(raw);
    const i = Math.max(0, db.findIndex((c) => c.crp.toLowerCase() === hudCar.toLowerCase()));
    const hud = await createHud(source, { gauges: parseCarGauges(raw)[i], units: params.get('mph') ? 'mph' : 'kmh', redline: Number(params.get('redline') ?? 0) || undefined });
    document.body.append(hud.element);
    const t0 = performance.now();
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      const k = 0.5 - 0.5 * Math.cos(t * 0.6);
      hud.update({ speed: k * 80, rpm: 800 + k * 6500, gear: 1 + Math.floor(k * 5.99), place: 2, cars: 6, lap: 1, laps: 3, time: t, damage: [0, 15, 35, 55, 75, 95, 100, 25, 45, 0] });
      requestAnimationFrame(tick);
    };
    tick();
    (window as unknown as { nfs5: Record<string, unknown> }).nfs5.hud = hud;
  }
}
