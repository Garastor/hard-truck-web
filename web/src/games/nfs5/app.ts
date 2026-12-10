/**
 * Need for Speed: Porsche Unleashed — вхід гри (Docs/nfs5/plan.md): меню, переглядач, їзда.
 * Адреса: `/nfs5/` — меню; `?mode=view&track=alps` / `?mode=view&car=356_1` — переглядач;
 * `?mode=drive&track=alps&car=996&style=0&color=1&opponents=3` — одразу в їзду (налагодження).
 */
import { cachedSource } from '@shared/gameStore';
import type { GameContext } from '@shared/gameContext';
import { NFS5_FILES, nfs5DevSource } from './files';
import type { DriveOptions } from './drive';

export async function runNfs5(ctx: GameContext): Promise<void> {
  const source = cachedSource(nfs5DevSource, NFS5_FILES);
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') ?? (params.has('track') || params.has('car') ? 'view' : 'menu');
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
    return (await import('./drive')).runDrive(ctx, source, opts);
  }
  return (await import('./ui/menu')).runMenu(ctx, source);
}
