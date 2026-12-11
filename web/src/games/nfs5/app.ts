/**
 * Need for Speed: Porsche Unleashed — вхід гри (Docs/nfs5/plan.md): меню, переглядач, їзда.
 * Адреса: `/nfs5/` — оригінальні меню з FEData (fe/), `?mode=menu` — просте своє меню; `?mode=view&track=alps` / `?mode=view&car=356_1` — переглядач;
 * `?mode=drive&track=alps&car=996&style=0&color=1&opponents=3` (+ `carId`, `transmission`, `abs`, `traction`,
 *   `difficulty`, `laps`, `damage`) — одразу в їзду (налагодження);
 */
import { cachedSource } from '@shared/gameStore';
import type { GameContext } from '@shared/gameContext';
import { NFS5_FILES, nfs5DevSource } from './files';
import type { DriveOptions } from './drive';

/** Необов'язкові числові поля DriveOptions, що йдуть через адресу їзди. */
/** Порядок груп зносу в адресі (`&wear=`) — як `GROUPS` у fe/repair.ts. */
const WEAR_GROUPS = ['ENGINE', 'BRAKES', 'TRANSMISSION', 'SUSPENSION', 'SHOCKS', 'BODYWORK', 'SWAYBARS', 'TIRES', 'COSMETIC'];
const OPTIONAL = ['carId', 'transmission', 'abs', 'traction', 'difficulty', 'laps', 'damage', 'opponentCarId', 'traffic'] as const;

export async function runNfs5(ctx: GameContext): Promise<void> {
  const source = cachedSource(nfs5DevSource, NFS5_FILES);
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') ?? (params.has('track') || params.has('car') ? 'view' : 'fe');
  if (mode === 'view') return (await import('./ui/viewer')).runViewer(ctx, source);
  const toMenu = () => {
    const url = new URL(location.href);
    url.search = '';
    location.href = url.toString();
  };
  if (mode === 'drive') {
    const opts: DriveOptions = {
      track: params.get('track') ?? 'alps',
      car: params.get('car') ?? '356_1',
      style: Number(params.get('style') ?? 0),
      color: Number(params.get('color') ?? 0),
      reverse: params.get('reverse') === '1',
      opponents: Number(params.get('opponents') ?? 0),
      onExit: toMenu,
    };
    // Необов'язкові налаштування заїзду (меню FEData): лише ті, що є в адресі.
    for (const k of OPTIONAL) {
      const v = params.get(k);
      if (v !== null && Number.isFinite(Number(v))) opts[k] = Number(v);
    }
    const mission = params.get('mission');
    if (mission !== null && Number.isFinite(Number(mission))) opts.mission = { index: Number(mission) };
    // Знос кар'єри: 9 чисел через кому в порядку груп fe/repair.ts GROUPS.
    const wear = params.get('wear');
    if (wear) {
      const v = wear.split(',').map(Number);
      opts.wear = Object.fromEntries(WEAR_GROUPS.flatMap((g, i) => (Number.isFinite(v[i]) && v[i] > 0 ? [[g, v[i]]] : [])));
    }
    const list = params.get('opponentCars');
    if (list) opts.opponentCars = list.split(',').map(Number).filter(Number.isFinite);
    return (await import('./drive')).runDrive(ctx, source, opts);
  }
  if (mode === 'fe') {
    const start = (o: Omit<DriveOptions, 'onExit'>) => {
      const url = new URL(location.href);
      url.search = new URLSearchParams({
        mode: 'drive', track: o.track, car: o.car, style: String(o.style), color: String(o.color),
        reverse: o.reverse ? '1' : '0', opponents: String(o.opponents),
        ...Object.fromEntries(OPTIONAL.filter((k) => o[k] !== undefined).map((k) => [k, String(o[k])])),
        // Машини суперників кар'єри — рядком через кому (drive.ts розбирає `opponentCars` з адреси).
        ...(o.opponentCars?.length ? { opponentCars: o.opponentCars.join(',') } : {}),
        // Знос машини кар'єри — 9 чисел у порядку груп fe/repair.ts.
        ...(o.wear ? { wear: WEAR_GROUPS.map((g) => Math.round(o.wear?.[g] ?? 0)).join(',') } : {}),
        // Випробування Factory Driver — номер запису nfs5.fac (решту drive.ts бере із запису).
        ...(o.mission ? { mission: String(o.mission.index) } : {}),
      }).toString();
      location.href = url.toString();
    };
    return (await import('./fe/index')).runFrontEnd(ctx, source, start);
  }
  return (await import('./ui/menu')).runMenu(ctx, source);
}
