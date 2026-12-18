/**
 * Показ однієї машини друга: пакети (`RemoteTrack`) → місце на цей момент, без пакетів — уздовж траси (`PathGuide`) →
 * плавні стрибки (`Smoother`) → посадка на полотно (`RoadSeat`). Docs/nfs5/multiplayer.md §3 «Плавність».
 */
import type { Path } from '../race/driver';
import { PathGuide } from './deadReckon';
import { RoadSeat, type RoadUnder, type SeatGeometry } from './roadSeat';
import { Smoother } from './smooth';
import { emptyState, RemoteTrack, type CarState } from './state';

export class RemoteView {
  readonly track = new RemoteTrack();
  readonly smooth = new Smoother();
  readonly guide: PathGuide | undefined;
  readonly seat: RoadSeat | null;
  /** Стан з мережі (до згладжування) — для налагодження. */
  readonly raw: CarState = emptyState();
  private readonly shown: CarState = emptyState();
  /** Щойно був телепорт. */
  snapped = false;

  constructor(path?: Path, road?: RoadUnder, geo?: SeatGeometry) {
    this.guide = path ? new PathGuide(path) : undefined;
    this.seat = road && geo ? new RoadSeat(road, geo) : null;
  }

  /** Що показати на місцевий час clock (спільний об'єкт; null — пакетів ще не було). */
  step(clock: number, dt: number): CarState | null {
    if (!this.track.sample(clock, this.raw, this.guide)) return null;
    this.snapped = this.smooth.step(this.raw, dt, this.shown);
    this.seat?.step(this.raw, this.track.latest ?? this.raw, this.track.ahead, this.shown, dt, this.snapped);
    return this.shown;
  }

  /** Жодне колесо не торкається дороги. */
  get air(): boolean {
    return this.seat?.air ?? false;
  }
}
