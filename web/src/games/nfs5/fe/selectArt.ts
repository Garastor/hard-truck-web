import type { SelectArt } from '@shared/gameContext';
import { cachedSource } from '@shared/gameStore';
import { NFS5_FILES, nfs5DevSource } from '../files';
import { FeAssets } from './assets';

/**
 * Графіка Porsche Unleashed для картки на екрані вибору гри: фон — заставка сучасної ери `FEData/Art/M1.fsh`
 * (640×480 із 20 шматків, кожен на своєму місці), шрифти — меню гри `Univers11b.ffn` / `Univers17b.ffn`.
 */
export async function selectArt(): Promise<SelectArt> {
  const assets = new FeAssets(cachedSource(nfs5DevSource, NFS5_FILES));
  const background = assets
    .shapes('M1.fsh')
    .then((sh) => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 480;
      const g = c.getContext('2d')!;
      for (let k = 0; k < sh.count; k++) {
        const s = sh.get(k)!;
        g.drawImage(s.canvas, s.image.x, s.image.y);
      }
      return c;
    })
    .catch(() => null);
  const font = (name: string) => assets.font(name).catch(() => null);
  const [bg, small, large] = await Promise.all([background, font('Univers11b.ffn'), font('Univers17b.ffn')]);
  return { background: bg, small, large };
}
