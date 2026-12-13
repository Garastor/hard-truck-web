/**
 * «гараж...» у некар'єрних режимах (ID_MERGEDLISTCARSETUP, destination=garage у QuickRace/quickknockout/knockout.lay):
 * обгортка мережевої гри ховала його на всіх екранах — тепер лише в лобі.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLay } from '@nfs5/formats/lay';
import { lobbyHides } from '@nfs5/net/lobby';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData'));

describe('NFS5 кнопка «гараж...» швидких перегонів і нокаутів', () => {
  it('мережа ховає її лише в лобі', () => {
    for (const s of ['quick', 'qknockout', 'knockout']) expect(lobbyHides(s, 'ID_MERGEDLISTCARSETUP')).toBe(false);
    for (const s of ['mpcreate', 'mpjoin']) expect(lobbyHides(s, 'ID_MERGEDLISTCARSETUP')).toBe(true);
    expect(lobbyHides('mpcreate', 'ID_MERGEDLISTCOLOR')).toBe(false);
  });

  it.skipIf(!has)('в оригіналі — на місці кольору (101,71) і веде в гараж', () => {
    for (const f of ['QuickRace.lay', 'quickknockout.lay', 'knockout.lay']) {
      const lay = parseLay(new TextDecoder('latin1').decode(readFileSync(join(NFS5_DIR, 'FEData/Layouts', f))));
      const g = lay.items.find((i) => i.name === 'ID_MERGEDLISTCARSETUP')!;
      const c = lay.items.find((i) => i.name === 'ID_MERGEDLISTCOLOR')!;
      expect(g.props.get('destination')).toBe('garage');
      expect(g.props.get('pos')).toBe(c.props.get('pos'));
    }
  });
});
