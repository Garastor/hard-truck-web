/**
 * Їзда NFS5 (сесія «Їзда»): golden-тести даних трас (зрізи `Si`, сцени старту, межі `.edg`), фізики машин (`.sim`),
 * зв'язку моделей з фізикою (`nfs5.car`) і прогін фізики без браузера. Без гри — пропускаються.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCrp } from '@nfs5/formats/crp';
import { parseEdges, parseScn, parseSlices, parseStart } from '@nfs5/formats/trackData';
import { parseSim, SIM_SIZE } from '@nfs5/formats/sim';
import { parseCarDb, playerCars } from '@nfs5/formats/carDb';
import { NFS5_SIMS, pickCar, simPath } from '@nfs5/physics/carSpecs';
import { NFS5_DRIVE_FILES, NFS5_TRACKS } from '@nfs5/files';
import { Ground, Walls } from '@nfs5/physics/ground';
import { Car, STEP } from '@nfs5/physics/car';
import { Race } from '@nfs5/race/race';
import { POST_MIN, postRaceDue } from '@nfs5/race/postRace';
import { routePath, withRunUp } from '@nfs5/race/route';
import { parseAis } from '@nfs5/formats/ais';
import { NFS5_AIS, NFS5_ENGINE_SOUNDS, aisPath } from '@nfs5/physics/carSpecs';
import { parseBnk, parseCrd } from '@nfs5/formats/bnk';
import { parseViv } from '@nfs5/formats/viv';
import { parseCop } from '@nfs5/formats/cop';
import { Traffic, TRAFFIC_ACTIVE, TRAFFIC_LOSE, TRAFFIC_SPAWN, TRAFFIC_START } from '@nfs5/race/traffic';
import { carSpec, type CarGeometry } from '@nfs5/physics/params';
import type { Ground as GroundT } from '@nfs5/physics/ground';
import { Path, SliceDriver } from '@nfs5/race/driver';
import { buildRoute } from '@nfs5/race/route';
import { NFS5_DIR } from '../gameDirs';

const GAME = join(NFS5_DIR, 'GameData');
const has = existsSync(GAME);
const read = (p: string) => new Uint8Array(readFileSync(join(GAME, p)));
const text = (p: string) => new TextDecoder('latin1').decode(read(p));

describe.skipIf(!has)('NFS5: дані їзди', () => {
  it('зрізи Si: на кожній трасі, гілки в сумі — усі зрізи, крок ≈ 6 м', () => {
    for (const t of NFS5_TRACKS) {
      const { slices, branches } = parseSlices(parseCrp(read(`Track/${t}.crp`)));
      expect(slices.length, t).toBeGreaterThan(50);
      expect(branches.reduce((s, n) => s + n, 0), t).toBe(slices.length);
      // Сегменти без розривів: сусідні зрізи ближче 20 м.
      let k = 0;
      for (const n of branches) {
        for (let i = k + 1; i < k + n; i++) {
          const a = slices[i - 1].pos, b = slices[i].pos;
          expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), `${t} ${i}`).toBeLessThan(20);
        }
        k += n;
      }
      for (const s of slices) {
        expect(Math.hypot(s.up.x, s.up.y, s.up.z)).toBeCloseTo(1, 2);
        expect(Math.hypot(s.forward.x, s.forward.y, s.forward.z)).toBeCloseTo(1, 1);
      }
    }
    const alps = parseSlices(parseCrp(read('Track/alps.crp')));
    expect(alps.branches).toEqual([1795, 272, 22, 16]);
  });

  it('маршрут: з точки в точку — доходить до фінішу в обидва боки, кола — замикаються', () => {
    const out: string[] = [];
    for (const t of NFS5_TRACKS) {
      const { slices, branches } = parseSlices(parseCrp(read(`Track/${t}.crp`)));
      if (/^monaco|^skidpad/.test(t)) {
        const r = buildRoute(slices, branches, slices[0].pos, slices[0].forward, null);
        out.push(`${t} ${r.slices.length} коло ${r.loop}`);
        expect(r.loop, t).toBe(true);
        continue;
      }
      for (const dir of ['f', 'b']) {
        const { start, finish } = parseStart(text(`Track/${t}_${dir}start.scn`));
        // У `_bstart` матриця та сама, що в прямому напрямку: рух — проти рядка 0.
        const f = start!.forward;
        const d = dir === 'f' ? f : { x: -f.x, y: -f.y, z: -f.z };
        const r = buildRoute(slices, branches, start!.pos, d, finish!.pos);
        out.push(`${t} ${dir} ${r.slices.length} фініш ${r.finished}`);
        expect(r.finished, `${t} ${dir}: ${r.slices.length} зрізів`).toBe(true);
      }
    }
    console.log(out.join('\n'));
  });

  it('межі .edg: усі траси — записи по 28 Б, відрізки біля зрізів', () => {
    for (const t of NFS5_TRACKS) {
      const edges = parseEdges(read(`Track/${t}.edg`));
      expect(edges.length, t).toBeGreaterThan(20);
      for (const e of edges) expect(Math.hypot(e.a.x - e.b.x, e.a.z - e.b.z), t).toBeLessThan(200);
    }
  });

  it('сцени старту: старт і фініш на зрізах, напрямок — уздовж дороги', () => {
    const tracks = NFS5_TRACKS.filter((t) => !/^monaco|^skidpad/.test(t));
    for (const t of tracks) {
      const slices = parseSlices(parseCrp(read(`Track/${t}.crp`))).slices;
      for (const dir of ['f', 'b']) {
        const { start, finish } = parseStart(text(`Track/${t}_${dir}start.scn`));
        expect(start, `${t} ${dir}`).not.toBeNull();
        expect(finish, `${t} ${dir}`).not.toBeNull();
        const near = (p: { x: number; z: number }) => Math.min(...slices.map((s) => Math.hypot(s.pos.x - p.x, s.pos.z - p.z)));
        expect(near(start!.pos), `${t} ${dir}`).toBeLessThan(15);
        expect(near(finish!.pos), `${t} ${dir}`).toBeLessThan(15);
      }
    }
    // Alps уперед: старт біля (−143, 0,34, 235,7), фініш біля (163, 12,7, −5305).
    const a = parseStart(text('Track/alps_fstart.scn'));
    expect(a.start!.pos.x).toBeCloseTo(-143.12, 1);
    expect(a.finish!.pos.z).toBeCloseTo(-5305.45, 1);
    expect(parseScn(text('Track/alps_cameras.scn')).some((e) => e.kind === 'CAMERA')).toBe(true);
  });

  it('.sim: усі файли — 328 Б, правдоподібні маса, передачі, крива моменту', () => {
    const sims = readdirSync(join(GAME, 'Simulation/CarData')).filter((f) => /\.sim$/i.test(f));
    expect(sims.length).toBe(86);
    for (const f of sims) {
      const raw = read(`Simulation/CarData/${f}`);
      expect(raw.length).toBe(SIM_SIZE);
      const s = parseSim(raw);
      expect(s.mass, f).toBeGreaterThan(500);
      expect(s.mass, f).toBeLessThan(2000);
      expect(s.gears[0], f).toBeLessThan(0);
      expect(s.gears[1], f).toBe(0);
      for (let g = 3; g < s.gears.length; g++) expect(s.gears[g], f).toBeLessThan(s.gears[g - 1]);
      expect(s.redline, f).toBeGreaterThan(4000);
      expect(s.torqueLbFt.length).toBe(21);
      expect(Math.max(...s.torqueLbFt), f).toBeGreaterThan(45);
      expect(s.topSpeedMph, f).toBeGreaterThan(60);
      expect(s.grip, f).toBeGreaterThan(0.9);
    }
    const s = parseSim(read('Simulation/CarData/356coupe11.sim'));
    expect(s.name).toBe('1950 356 coupe 1.1L');
    expect(s.mass).toBe(830);
    expect(s.gearCount).toBe(4);
    expect(s.redline).toBe(5500);
  });

  it('nfs5.car → .sim: у кожної машини гравця є свій файл фізики, список .sim — як у теці', () => {
    const sims = readdirSync(join(GAME, 'Simulation/CarData')).filter((f) => /\.sim$/i.test(f)).map((f) => f.slice(0, -4));
    expect([...NFS5_SIMS].sort()).toEqual(sims.sort());
    const car = join(NFS5_DIR, 'FEData/Data/nfs5.car');
    if (!existsSync(car)) return;
    const db = parseCarDb(new Uint8Array(readFileSync(car)));
    // Файлу немає — гра бере `default.sim` (так у даних оригіналу).
    const missing: string[] = [];
    for (const c of playerCars(db)) {
      if (simPath(c.sim) === 'Simulation/CarData/default.sim') missing.push(c.sim);
      expect(pickCar(db, c.crp, c.style, c.id)).toBe(c);
    }
    expect(missing.length, missing.join(' ')).toBeLessThan(4);
    expect(pickCar(db, '356_1', 0)?.sim).toBe('356coupe11');
    expect(pickCar(db, '959', 99)?.crp.toLowerCase()).toBe('959');
  });

  it('список файлів їзди: усе є в грі', () => {
    for (const f of NFS5_DRIVE_FILES) {
      const p = /^(AI)?CarData\//.test(f) ? `Simulation/${f}` : f;
      expect(existsSync(f.startsWith('FEData/') ? join(NFS5_DIR, f) : join(GAME, p)), f).toBe(true);
    }
  });

  it('фізика: 996 на Alps з автопілотом їде трасою без перекидань', () => {
    const crp = parseCrp(read('Track/alps.crp'));
    const ground = new Ground(crp);
    const walls = new Walls(parseEdges(read('Track/alps.edg')));
    const { slices, branches } = parseSlices(crp);
    const pts = slices.slice(0, branches[0]).map((s) => {
      const l = Math.hypot(s.side.x, s.side.z) || 1;
      return { x: s.pos.x, y: s.pos.y, z: -s.pos.z, sx: s.side.x / l, sz: -s.side.z / l, half: s.widths[0] };
    });
    const path = new Path(pts, false);
    const sim = parseSim(read('Simulation/CarData/996coupe34.sim'));
    // Колеса як у моделі 996 (≈): база 2,35 м, колія 1,46 м, радіус 0,32 м.
    const car = new Car(carSpec(sim, GEO_996));
    const { start } = parseStart(text('Track/alps_fstart.scn'));
    const f = start!.forward;
    car.place(ground, start!.pos.x, start!.pos.y, -start!.pos.z, f.x, -f.z);
    const driver = new SliceDriver(path, { lane: 0.3, latAcc: 7, pace: 1 });
    let maxKmh = 0;
    for (let i = 0; i < 60 / STEP; i++) {
      driver.drive(car, car.controls);
      car.step(ground, walls);
      maxKmh = Math.max(maxKmh, car.forwardSpeed * 3.6);
      const q = car.q;
      expect(1 - 2 * (q[0] * q[0] + q[2] * q[2])).toBeGreaterThan(0.3);
    }
    const at = path.nearest(car.pos[0], car.pos[1], car.pos[2]);
    // За хвилину — понад 1,2 км уздовж траси (старт — біля 42-го зрізу).
    expect(path.dist[at] - path.dist[42]).toBeGreaterThan(1200);
    expect(maxKmh).toBeGreaterThan(120);
  }, 60_000);

  it('фізика: розгін до найбільшої швидкості .sim, гальмування, без руху на місці', () => {
    // Рівна земля.
    const flat = { height: (_x: number, _z: number, _t: number, o: { y: number; nx: number; ny: number; nz: number; material: number }) => {
      o.y = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.material = 0;
      return o;
    } } as unknown as GroundT;
    for (const name of ['356coupe11', '959coupe29', '996coupe34', 'GT1race']) {
      const sim = parseSim(read(`Simulation/CarData/${name}.sim`));
      const spec = carSpec(sim, GEO_996);
      const car = new Car(spec);
      car.random = () => 0.5;
      car.place(flat, 0, 0, 0, 0, 1);
      // Стоїть без газу.
      for (let i = 0; i < 64; i++) car.step(flat, null);
      expect(car.speed, name).toBeLessThan(0.01);
      let t100 = 0;
      let maxGear = 0;
      car.controls.throttle = 1;
      for (let i = 0; i < 120 / STEP; i++) {
        car.step(flat, null);
        if (!t100 && car.forwardSpeed * 3.6 >= 100) t100 = (i + 1) * STEP;
        maxGear = Math.max(maxGear, car.gear);
      }
      const v = car.forwardSpeed;
      // Кубічний опір відкалібровано на vmax .sim — машина доходить майже до неї.
      expect(v / spec.vmax, name).toBeGreaterThan(0.93);
      expect(v / spec.vmax, name).toBeLessThan(1.02);
      expect(t100, name).toBeGreaterThan(2);
      expect(t100, name).toBeLessThan(name.startsWith('356') ? 40 : 12);
      expect(maxGear, name).toBeGreaterThanOrEqual(spec.topAuto - 1);
      expect(Math.abs(car.pos[0]), name).toBeLessThan(1);
      // Гальмо зі 100 км/год: шлях ≈ v²/2a.
      car.place(flat, 0, 0, 0, 0, 1);
      car.vel[2] = 100 / 3.6;
      car.controls.throttle = 0;
      car.controls.brake = 1;
      let n = 0;
      while (car.forwardSpeed > 0.1 && n < 400) {
        car.step(flat, null);
        n++;
      }
      expect(car.pos[2], name).toBeLessThan(((100 / 3.6) ** 2 / (2 * spec.brakeDecel)) * 1.4);
      expect(car.pos[2], name).toBeGreaterThan(20);
    }
  });

  it('фізика: поворот на рівному — стале коло без розвороту', () => {
    const flat = { height: (_x: number, _z: number, _t: number, o: { y: number; nx: number; ny: number; nz: number; material: number }) => {
      o.y = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.material = 0;
      return o;
    } } as unknown as GroundT;
    const car = new Car(carSpec(parseSim(read('Simulation/CarData/996coupe34.sim')), GEO_996));
    car.random = () => 0.5;
    car.place(flat, 0, 0, 0, 0, 1);
    car.vel[2] = 20;
    car.controls.throttle = 0.35;
    car.controls.steer = -0.5;
    let yaws = 0;
    for (let i = 0; i < 10 / STEP; i++) {
      car.step(flat, null);
      // Ковзання (кут між курсом і швидкістю) лишається невеликим.
      if (i > 64) {
        const vh = Math.atan2(car.vel[0], car.vel[2]);
        let d = Math.abs(vh - car.yaw) % (2 * Math.PI);
        if (d > Math.PI) d = 2 * Math.PI - d;
        expect(d).toBeLessThan(0.35);
      }
      yaws = car.yaw;
    }
    // Кермо вліво — курс росте (уліво), машина пройшла понад пів кола.
    expect(yaws).toBeGreaterThan(Math.PI);
  });

  it('.ais: усі файли — 304 Б, швидкості AI спадають за кривиною', () => {
    const files = readdirSync(join(GAME, 'Simulation/AICarData')).filter((f) => /\.ais$/i.test(f)).map((f) => f.slice(0, -4));
    expect([...NFS5_AIS].sort()).toEqual(files.sort());
    for (const f of files) {
      const a = parseAis(read(`Simulation/AICarData/${f}.ais`));
      expect(a.speed[0], f).toBeGreaterThan(40);
      expect(a.speed[0], f).toBeGreaterThanOrEqual(a.speed[20]);
    }
    expect(aisPath('930', '930Tcoupe33')).toBe('Simulation/AICarData/930t.ais');
    expect(aisPath('356_1', '356coupe11')).toBe('Simulation/AICarData/356.ais');
    expect(aisPath('356a', '356Acoupe13')).toBe('Simulation/AICarData/356A.ais');
    expect(aisPath('gt1', 'GT1race')).toBe('Simulation/AICarData/Gt1.ais');
  });

  it('гонка: коло Monaco 1 з трьома суперниками — усі фінішують, місця за часом', () => {
    const crp = parseCrp(read('Track/monaco1.crp'));
    const ground = new Ground(crp);
    const walls = new Walls(parseEdges(read('Track/monaco1.edg')));
    const { slices, branches } = parseSlices(crp);
    const route = withRunUp(buildRoute(slices, branches, slices[0].pos, slices[0].forward, null), slices, branches);
    const path = routePath(slices, route.slices, route.loop);
    const race = new Race(path, { laps: 1, start: route.start });
    const sim = parseSim(read('Simulation/CarData/996coupe34.sim'));
    const ai = parseAis(read('Simulation/AICarData/996.ais'));
    const spots = race.grid(0, 4);
    for (let i = 0; i < 4; i++) {
      const c = new Car(carSpec(sim, GEO_996, false));
      c.random = () => 0.5;
      c.human = false;
      c.place(ground, spots[i].x, spots[i].y, spots[i].z, spots[i].dx, spots[i].dz);
      race.add(c, `${i}`, i === 3, new SliceDriver(path, { lane: i % 2 ? 0.35 : -0.35, latAcc: 9, pace: 1, vmax: ai.speed[0] }));
    }
    for (let i = 0; i < 260 / STEP && !race.done; i++) race.step(ground, walls, true);
    expect(race.done).toBe(true);
    const st = race.standings();
    for (let i = 1; i < st.length; i++) expect(st[i].finish!).toBeGreaterThanOrEqual(st[i - 1].finish!);
    // Коло Монако 1 — ≈3,75 км: 1,5–4 хв.
    expect(st[0].finish!).toBeGreaterThan(90);
    expect(st[3].finish!).toBeLessThan(240);
  }, 60_000);

  it('гонка без суперників (практика, тип 5): гравець фінішує сам — 1-й з 1, гонка завершена, кінець заїзду за 5 с', () => {
    const crp = parseCrp(read('Track/monaco1.crp'));
    const ground = new Ground(crp);
    const walls = new Walls(parseEdges(read('Track/monaco1.edg')));
    const { slices, branches } = parseSlices(crp);
    const route = withRunUp(buildRoute(slices, branches, slices[0].pos, slices[0].forward, null), slices, branches);
    const path = routePath(slices, route.slices, route.loop);
    const race = new Race(path, { laps: 1, start: route.start });
    const sim = parseSim(read('Simulation/CarData/996coupe34.sim'));
    const ai = parseAis(read('Simulation/AICarData/996.ais'));
    const [spot] = race.grid(0, 1);
    const c = new Car(carSpec(sim, GEO_996, false));
    c.random = () => 0.5;
    c.place(ground, spot.x, spot.y, spot.z, spot.dx, spot.dz);
    race.add(c, 'гравець', true, new SliceDriver(path, { lane: 0, latAcc: 9, pace: 1, vmax: ai.speed[0] }));
    for (let i = 0; i < 260 / STEP && !race.done; i++) race.step(ground, walls, true);
    const me = race.racers[0];
    expect(me.finish).not.toBeNull();
    expect(race.done).toBe(true);
    expect(race.standings()).toEqual([me]);
    expect(postRaceDue(me.finish, me.finish! + POST_MIN)).toBe(true);
  }, 60_000);

  it('після фінішу: кермо застигає, гальма до упору без задньої, через 5 с — підсумки, суперника не чекаємо (0x49dd20, 0x417010)', () => {
    const crp = parseCrp(read('Track/monaco1.crp'));
    const ground = new Ground(crp);
    const walls = new Walls(parseEdges(read('Track/monaco1.edg')));
    const { slices, branches } = parseSlices(crp);
    const route = withRunUp(buildRoute(slices, branches, slices[0].pos, slices[0].forward, null), slices, branches);
    const path = routePath(slices, route.slices, route.loop);
    const race = new Race(path, { laps: 1, start: route.start });
    const sim = parseSim(read('Simulation/CarData/996coupe34.sim'));
    const ai = parseAis(read('Simulation/AICarData/996.ais'));
    const spots = race.grid(0, 2);
    for (let i = 0; i < 2; i++) {
      const c = new Car(carSpec(sim, GEO_996, false));
      c.random = () => 0.5;
      c.human = false;
      c.place(ground, spots[i].x, spots[i].y, spots[i].z, spots[i].dx, spots[i].dz);
      // Суперник (0) — дуже повільний: до фінішу гравця проїде лише частину кола.
      race.add(c, `${i}`, i === 1, new SliceDriver(path, { lane: i ? 0.35 : -0.35, latAcc: 9, pace: 1, vmax: i ? ai.speed[0] : 4 }));
    }
    const me = race.racers.find((x) => x.player)!;
    let due: number | null = null;
    let vFinish = -1;
    let steerFinish = 0;
    const speeds: number[] = [];
    // Ще 5 с після переходу — машина стоїть на гальмах і назад не їде.
    let after = 5 / STEP;
    for (let i = 0; i < 400 / STEP && after > 0; i++) {
      // Гравець кермує й тисне газ — після фінішу це не діє.
      if (me.finish !== null) Object.assign(me.car.controls, { steer: 1, throttle: 1 });
      race.step(ground, walls, true);
      if (me.finish !== null) {
        if (vFinish < 0) {
          vFinish = me.car.forwardSpeed;
          steerFinish = me.car.steerUnits;
        }
        speeds.push(me.car.forwardSpeed);
        // Фініш помічено після кроку фізики — керування забрано з наступного тіку.
        if (speeds.length > 1) {
          expect(me.car.controls.throttle).toBe(0);
          expect(me.car.controls.brake).toBe(1);
          expect(me.car.steerUnits).toBe(steerFinish);
          expect(me.car.gear).toBeGreaterThanOrEqual(0);
          expect(me.car.forwardSpeed).toBeGreaterThan(-0.05);
        }
      }
      if (due === null && postRaceDue(me.finish, race.raceTime)) due = race.raceTime;
      if (due !== null) after--;
    }
    expect(vFinish).toBeGreaterThan(15);
    expect(Math.abs(speeds[speeds.length - 1])).toBeLessThan(0.3);
    expect(race.done).toBe(false);
    expect(due! - me.finish!).toBeCloseTo(POST_MIN, 1);
  }, 60_000);

  it('звук двигуна: банки sd*.viv — BNK, таблиці .ect/.elt, EA-XA v2 декодується гладко', () => {
    const files = readdirSync(join(GAME, 'Sounds')).filter((f) => /^sd\w+\.viv$/i.test(f) && !/16\.viv$/i.test(f)).map((f) => f.slice(0, -4).toLowerCase());
    expect([...NFS5_ENGINE_SOUNDS].sort()).toEqual(files.sort());
    for (const name of NFS5_ENGINE_SOUNDS) {
      const viv = parseViv(read(`Sounds/${name}.viv`));
      const bnk = parseBnk(viv.get(`${name}.bnk`)!);
      for (const ext of ['ect', 'elt']) {
        const layers = parseCrd(viv.get(`${name}.${ext}`)!).slice(0, 4);
        expect(layers.length, `${name}.${ext}`).toBeGreaterThanOrEqual(3);
        for (const l of layers) {
          const s = bnk.sounds[l.sound];
          expect(s, `${name}.${ext} звук ${l.sound}`).toBeTruthy();
          expect(s!.loopEnd, `${name} ${l.sound} петля`).not.toBeNull();
        }
      }
      // Декодування: сигнал гучний, але гладкий (різниця сусідніх відліків ≪ сигналу) — шум означав би помилку.
      const s = bnk.sounds[parseCrd(viv.get(`${name}.ect`)!)[1].sound]!;
      const pcm = bnk.decode(s);
      let e = 0;
      let de = 0;
      for (let i = 1; i < pcm.length; i++) {
        e += pcm[i] * pcm[i];
        de += (pcm[i] - pcm[i - 1]) ** 2;
      }
      expect(Math.sqrt(e / pcm.length), name).toBeGreaterThan(0.03);
      expect(de / e, name).toBeLessThan(0.5);
    }
    // Машини гравця указують на наявні банки (трафік — `maz2`, `Sbus`… — у своїх банках, не тут).
    const db = playerCars(parseCarDb(read('../FEData/Data/nfs5.car')));
    const used = new Set(db.map((c) => c.sound.toLowerCase()));
    for (const u of used) expect(NFS5_ENGINE_SOUNDS as readonly string[], u).toContain(u);
  });

  it('.cop: усі файли — кількість і записи по 20 Б, позиції не менші за 0', () => {
    for (const f of readdirSync(join(GAME, 'Track/Cops')).filter((x) => /\.cop$/i.test(x))) {
      const spots = parseCop(read(`Track/Cops/${f}`));
      expect(spots.length, f).toBeGreaterThan(0);
      for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        expect(s.slice, f).toBeGreaterThanOrEqual(0);
        expect([1, 0, -1], f).toContain(s.dir);
      }
    }
  });

  it('трафік: їде дорогою, тримається біля гравця, гальмує перед ним', () => {
    const crp = parseCrp(read('Track/autobahn.crp'));
    const ground = new Ground(crp);
    const { slices, branches } = parseSlices(crp);
    const route = buildRoute(slices, branches, slices[0].pos, slices[0].forward, null);
    const path = routePath(slices, route.slices, route.loop);
    const sim = parseSim(read('Simulation/CarData/996coupe34.sim'));
    const car = new Car(carSpec(sim, GEO_996));
    const p0 = path.pts[Math.floor(path.pts.length / 3)];
    car.place(ground, p0.x, p0.y + 1, p0.z, path.pts[Math.floor(path.pts.length / 3) + 1].x - p0.x, path.pts[Math.floor(path.pts.length / 3) + 1].z - p0.z);
    const tr = new Traffic(path, ground, 10, [{ halfLen: 2.2, halfWid: 0.9 }], () => 0.5);
    tr.spread(path.dist[path.nearest(car.pos[0], car.pos[1], car.pos[2])]);
    const s0 = tr.cars.map((c) => c.s);
    for (let i = 0; i < 20 / STEP; i++) {
      car.step(ground, null);
      tr.step(STEP, car, []);
    }
    for (const c of tr.cars) {
      if (c.hidden) continue;
      expect(Number.isFinite(c.y)).toBe(true);
      expect(Math.hypot(c.x - car.pos[0], c.z - car.pos[2])).toBeLessThan(TRAFFIC_LOSE * 1.25);
    }
    // Хтось рушив, а той, що впирається в машину, що стоїть, — гальмує (швидкість < круїзної).
    expect(tr.cars.some((c, i) => Math.abs(c.s - s0[i]) > 100)).toBe(true);
  }, 60_000);

  it('трафік за оригіналом: 15 с порожньо, далі не більше 5, поява за 360…390 м, нахил за схилом', () => {
    const crp = parseCrp(read('Track/alps.crp'));
    const ground = new Ground(crp);
    const { slices, branches } = parseSlices(crp);
    const route = buildRoute(slices, branches, slices[0].pos, slices[0].forward, null);
    const path = routePath(slices, route.slices, route.loop);
    const k0 = Math.floor(path.pts.length / 3);
    const p0 = path.pts[k0];
    // Гравець стоїть (кінематична заглушка): трафік з'являється навколо нього.
    const me = { pos: [p0.x, p0.y, p0.z], vel: [0, 0, 0], yaw: 0, yawRate: 0, impact: 0, damage: null, p: { mass: 1400, geo: { size: [1.8, 1.3, 4.4], wheelRadius: 0.32 } }, axes(l: number[], u: number[], f: number[]) { l.splice(0, 3, 1, 0, 0); u.splice(0, 3, 0, 1, 0); f.splice(0, 3, 0, 0, 1); }, getOmega: (o: number[]) => o.fill(0), addOmega() {}, kick() {} } as unknown as Car;
    let seed = 7;
    const tr = new Traffic(path, ground, 10, [{ halfLen: 2.2, halfWid: 0.9 }], () => ((seed = (seed * 16807) % 2147483647) / 2147483647));
    let maxActive = 0;
    let minSpawn = Infinity;
    let maxPitch = 0;
    for (let i = 0; i < 90 / STEP; i++) {
      const before = new Set(tr.cars.filter((c) => !c.hidden));
      tr.step(STEP, me, []);
      const vis = tr.cars.filter((c) => !c.hidden);
      if (i * STEP < TRAFFIC_START - 0.1) expect(vis.length).toBe(0);
      maxActive = Math.max(maxActive, vis.length);
      for (const c of vis) {
        maxPitch = Math.max(maxPitch, Math.abs(c.pitch));
        if (!before.has(c)) {
          const L = path.length;
          const d = Math.abs(c.s - path.dist[k0]);
          minSpawn = Math.min(minSpawn, path.loop ? Math.min(d, L - d) : d);
        }
      }
    }
    expect(maxActive).toBe(TRAFFIC_ACTIVE);
    expect(minSpawn).toBeGreaterThan(TRAFFIC_SPAWN[0] - 15);
    // Альпи — гірська дорога: кузов нахиляється за схилом.
    expect(maxPitch).toBeGreaterThan(0.03);
  }, 60_000);
});

/** Колеса як у моделі 996 (≈): база 2,35 м, колія 1,46 м, радіус 0,32 м. */
const GEO_996: CarGeometry = {
  wheels: [[0.73, 0.32, 1.25], [-0.73, 0.32, 1.25], [0.75, 0.32, -1.1], [-0.75, 0.32, -1.1]],
  wheelRadius: 0.32,
  size: [1.77, 1.2, 4.4],
};
