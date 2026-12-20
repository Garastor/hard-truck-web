/**
 * Гачки мережевої гри в чужих модулях (Docs/nfs5/multiplayer.md «Файли»): їзда (`drive.ts`, `race/race.ts`) і меню
 * (`fe/index.ts`) знають лише ці інтерфейси, уся мережева логіка — у `net/`. Тут — лише типи.
 */
import type * as THREE from 'three';
import type { Car } from '../physics/car';
import type { Race } from '../race/race';
import type { Roads } from '../race/roadTracker';
import type { Ground, Walls } from '../physics/ground';
import type { DriveOptions } from '../drive';
import type { Layout, LayItem } from '../formats/lay';
import type { Bindings, Choice, ScreenPainter } from '../fe/screen';
import type { FeView } from '../fe/view';
import type { FeFont } from '../fe/font';

/** Що їзда показує мережі, коли заїзд зібрано (`DriveNet.attach`). */
export interface DriveNetCars {
  race: Race;
  /** Машина гравця. */
  car: Car;
  /** Суперники заїзду: i-й — `race.racers[i]` (гравець — останній у `race.racers`). */
  opponents: { car: Car; root: THREE.Object3D }[];
  /** Полотно траси — машини інших гравців сідають на нього (net/roadSeat.ts). */
  ground: Ground;
  /** Стіни траси — для передбачення машин інших гравців (net/simView.ts). */
  walls: Walls | null;
  /** Дороги траси й записи машин: якою їде кожна (race/roadTracker.ts). */
  roads: Roads | null;
  /** Сцена заїзду (після виходу мережа звільняє її геометрію й текстури — заїзди йдуть один за одним на тій самій сторінці). */
  scene: THREE.Scene;
  /** Вийти із заїзду (як «вихід у меню» паузи): їзда прибирає своє й кличе `DriveOptions.onExit`. */
  exit(): void;
}

/**
 * Мережевий заїзд (`DriveOptions.net`): суперники — машини інших гравців. Їзда будує їх як звичайних суперників
 * (`opponentCars`, `opponentPaints`), а мережа позначає їх `Racer.remote` — без водія й фізики, стан щокроку з мережі.
 */
export interface DriveNet {
  /** Імена суперників (i-й — i-й суперник), для табло й результатів. */
  names: string[];
  /** Заїзд зібрано: машини, гонка, вихід. */
  attach(d: DriveNetCars): void;
  /** Відлік стоїть, поки всі гравці не завантажать трасу (господар шле `go`). */
  holding(): boolean;
  /** Щокроку фізики, перед кроком гонки: стан машин з мережі, свій стан — у мережу. */
  step(): void;
  /** Одразу після кроку гонки: удари своїх машин об машини з мережі (net/netHits.ts). */
  hits(): void;
}

/** Що меню дає мережевому лобі (`FeNet`): переходи, повідомлення, вибір швидких перегонів, вихід з меню. */
export interface FeNetApi {
  /** Відкрити екран меню (назва ScreenName: `mplocal`, `mpcreate`, `mpjoin`…). */
  show(screen: string, push?: boolean): void;
  back(): void;
  /** Поточний екран. */
  current(): string;
  /** Поточний екран відкрито з лобі (creategame/joingame лишився нижче в історії «назад»): гараж, фарбування, опції… */
  inLobby(): boolean;
  /** Повідомлення внизу екрана (тост меню). */
  say(text: string, ms?: number): void;
  /**
   * Заїзд, як його зібрали б швидкі перегони (машина, колір, фарба, коробка, ABS, антибукс; траса, напрямок,
   * пошкодження) — з того самого вибору меню (`nfs5.fe.v1`).
   */
  quickOpts(): Omit<DriveOptions, 'onExit'>;
  /** Назва машини запису `nfs5.car` і траси (`nfs5.trk`). */
  carLabel(carId: number): string;
  trackLabel(file: string): string;
  /** Траси меню (файли). */
  tracks(): string[];
  /** Прибрати меню (вікно, 3D-машини, кімнату, музику, відео) — перед заїздом на тій самій сторінці. */
  leave(): void;
  view: FeView;
  /** Малювання поточного екрана: шрифти, підкладка, кнопки — для панелі з'єднання (net/codes.ts). */
  painter(): ScreenPainter | null;
  /** Рядок `festrings.loc` українською. */
  text(id: number): string;
  fonts: { small: FeFont; tiny: FeFont; button: FeFont };
  /** Випадний список під кнопкою ComboBox (як у меню) з варіантами ch. */
  openCombo(it: LayItem, ch: Choice, pick: (i: number) => void): void;
}

/** Мережеве лобі в меню (`runFrontEnd(…, { net })`): макети protocol, local, creategame, joingame, settingsMP, locationMP. */
export interface FeNet {
  /** Екран зібрано з макета: свої кнопки (запросити гравця). */
  layout(screen: string, layout: Layout): void;
  /** Прив'язки екрана: `Comms.*`, `Track1.Laps`; решта — меню. */
  wrap(screen: string, bind: Bindings): Bindings;
  /** Натиск: true — обробила мережа. */
  press(screen: string, item: LayItem): boolean;
  /** Кнопка «гонка» нижньої смуги: true/false — показати/сховати, undefined — як вирішує меню. */
  playVisible(screen: string): boolean | undefined;
}

/** Фабрика лобі: меню створює його на старті, з api. */
export type FeNetFactory = (api: FeNetApi) => FeNet;
