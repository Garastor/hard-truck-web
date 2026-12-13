/**
 * Need for Speed: Porsche Unleashed — вхід гри (Docs/nfs5/plan.md): меню, переглядач, їзда.
 * Адреса: `/nfs5/` — оригінальні меню з FEData (fe/), `?mode=menu` — просте своє меню; `?mode=view&track=alps` / `?mode=view&car=356_1` — переглядач;
 * `?mode=drive&track=alps&car=996&style=0&color=1&opponents=3` (+ `carId`, `transmission`, `abs`, `traction`,
 *   `difficulty`, `laps`, `damage`) — одразу в їзду (налагодження);
 */
import { cachedSource } from '@shared/gameStore';
import type { FileSource } from '@shared/source';
import type { GameContext } from '@shared/gameContext';
import { NFS5_FILES, nfs5DevSource } from './files';
import type { DriveOptions } from './drive';
import { gameUrl, paintParam, parseIdList, parseWear, wearParam } from './driveUrl';
import { applyDevMute } from './audio/devMute';
import { installAudioUnlock } from './audio/unlock';
import { leavePage } from './audio/unlock';

/** Необов'язкові числові поля DriveOptions, що йдуть через адресу їзди. */
const OPTIONAL = ['carId', 'transmission', 'abs', 'traction', 'difficulty', 'laps', 'damage', 'opponentCarId', 'traffic', 'opponentSkill', 'era'] as const;

/**
 * Dev: файл, якого немає в наборі імпорту (`NFS5_FILES`), на ПК читається з dev-сервера, а на телефоні його немає —
 * меню без роликів, порожня хроніка, білий екран заїзду. Такі шляхи — у консоль і `window.nfs5Unlisted`.
 */
function watchUnlisted(src: FileSource): FileSource {
  if (!import.meta.env.DEV) return src;
  const seen = new Set<string>();
  (window as unknown as { nfs5Unlisted: Set<string> }).nfs5Unlisted = seen;
  return {
    read(path) {
      if (!NFS5_FILES.canonical(path) && !seen.has(path)) {
        seen.add(path);
        console.warn(`[nfs5] файл поза набором імпорту (на телефоні його не буде): ${path}`);
      }
      return src.read(path);
    },
  };
}

export async function runNfs5(ctx: GameContext): Promise<void> {
  // Спершу облік контекстів (розблокування жестом), потім dev-тиша поверх нього.
  installAudioUnlock();
  applyDevMute();
  const source = watchUnlisted(cachedSource(nfs5DevSource, NFS5_FILES));
  const params = new URLSearchParams(location.search);
  // `?import` — повторний імпорт файлів гри (напр., після оновлення набору: ролики, хроніка); далі — гра як завжди.
  if (params.has('import')) {
    await ctx.showImport(true);
    params.delete('import');
    history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
  }
  const mode = params.get('mode') ?? (params.has('track') || params.has('car') ? 'view' : 'fe');
  if (mode === 'view') return (await import('./ui/viewer')).runViewer(ctx, source);
  const toMenu = () => {
    // Вступ оригінал показує лише на старті гри — повернення з їзди чи переглядача йде без нього.
    leavePage(gameUrl('?nointro'));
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
    // Знос кар'єри (JSON) і списки суперників (через кому) — driveUrl.ts.
    const wear = parseWear(params.get('wear'));
    if (wear) opts.wear = wear;
    const cars = parseIdList(params.get('opponentCars'));
    if (cars) opts.opponentCars = cars;
    const drivers = parseIdList(params.get('opponentDrivers'));
    if (drivers) opts.opponentDrivers = drivers;
    // Екран завантаження оригіналу (ui/loading.ts): прогрес — за етапами `setStatus` їзди й прочитаними файлами.
    const { createLoadingScreen } = await import('./ui/loading');
    const loading = createLoadingScreen(source, 'ЗАВАНТАЖУЮ', {
      era: opts.era, track: opts.track, reverse: opts.reverse, trackMap: !opts.mission,
    });
    try {
      return await (await import('./drive')).runDrive({ ...ctx, setStatus: (t) => loading.status(t) }, loading.source, opts);
    } catch (e) {
      loading.remove();
      throw e;
    }
  }
  if (mode === 'fe') {
    const start = (o: Omit<DriveOptions, 'onExit'>) => {
      const search = new URLSearchParams({
        mode: 'drive', track: o.track, car: o.car, style: String(o.style), color: String(o.color),
        reverse: o.reverse ? '1' : '0', opponents: String(o.opponents),
        // Заїзд із меню — гонка й без суперників (у оригіналі «практика», тип 5, фінішує й показує табло); адреса без
        // `race=1` і з 0 суперників — вільна їзда (розробка).
        race: '1',
        ...Object.fromEntries(OPTIONAL.filter((k) => o[k] !== undefined).map((k) => [k, String(o[k])])),
        // Машини суперників кар'єри — рядком через кому (drive.ts розбирає `opponentCars` з адреси).
        ...(o.opponentCars?.length ? { opponentCars: o.opponentCars.join(',') } : {}),
        // Особистості суперників (`id` записів nfs5.per) — через кому, у парі з opponentCars.
        ...(o.opponentDrivers?.length ? { opponentDrivers: o.opponentDrivers.join(',') } : {}),
        // Нокаут: ті самі кольори суперників і місце гравця на старті (drive.ts читає з адреси)
        ...(o.opponentColors?.length ? { opponentColors: o.opponentColors.join(',') } : {}),
        // Фарба суперників кар'єри (з події) — як `paint`, через «|».
        ...(o.opponentPaints?.length ? { opponentPaints: o.opponentPaints.map((p) => paintParam(p) ?? '').join('|') } : {}),
        ...(o.grid !== undefined ? { grid: String(o.grid) } : {}),
        // Деталі nfs5.prt гравця — через кому; суперників — набори через «|» (порожній набір — чистий .sim).
        ...(o.parts?.length ? { parts: o.parts.join(',') } : {}),
        ...(o.opponentParts?.length ? { opponentParts: o.opponentParts.map((p) => p.join(',')).join('|') } : {}),
        // Налаштування гаража — JSON (drive.ts розбирає `parseTuning`).
        ...(o.tuning && Object.keys(o.tuning).length ? { tuning: JSON.stringify(o.tuning) } : {}),
        // Фарба гравця з меню (кольори, смуги, номер; driveUrl.ts).
        ...(paintParam(o.paint) ? { paint: paintParam(o.paint)! } : {}),
        // Знос машини кар'єри — JSON (driveUrl.ts).
        ...(wearParam(o.wear) ? { wear: wearParam(o.wear)! } : {}),
        // Випробування Factory Driver — номер запису nfs5.fac (решту drive.ts бере із запису).
        ...(o.mission ? { mission: String(o.mission.index) } : {}),
        // Тест-драйв із салону, вживаних чи налаштувань (drive.ts читає `testDrive`).
        ...(o.testDrive ? { testDrive: o.testDrive } : {}),
      }).toString();
      leavePage(gameUrl(search));
    };
    // Мережева гра (net/lobby.ts): лобі в меню, заїзд — на тій самій сторінці (з'єднання WebRTC живе), потім — знову меню.
    const { runFrontEnd } = await import('./fe/index');
    const { netLobby } = await import('./net/lobby');
    const fe = (screens?: string[]): Promise<void> => runFrontEnd(ctx, source, start, { net: lobby, screens });
    const lobby = netLobby(ctx, source, fe);
    return fe();
  }
  return (await import('./ui/menu')).runMenu(ctx, source);
}
