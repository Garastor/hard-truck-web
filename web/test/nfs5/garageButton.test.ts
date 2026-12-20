/**
 * «гараж...» у некар'єрних режимах (ID_MERGEDLISTCARSETUP, destination=garage у QuickRace/quickknockout/knockout.lay):
 * обгортка мережевої гри не чіпає його. У лобі (creategame/joingame) — завжди видно, на вільній сходинці ліворуч.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLay } from '@nfs5/formats/lay';
import { GARAGE_AT, GARAGE_BUTTON } from '@nfs5/net/lobby';
import { NFS5_DIR } from '../gameDirs';

const has = existsSync(join(NFS5_DIR, 'FEData'));

describe('NFS5 кнопка «гараж...» швидких перегонів і нокаутів', () => {
  it.skipIf(!has)('у лобі — на вільному місці: не перекриває жодної кнопки чи поля', () => {
    for (const [screen, f] of [['mpcreate', 'creategame.lay'], ['mpjoin', 'joingame.lay']]) {
      const lay = parseLay(new TextDecoder('latin1').decode(readFileSync(join(NFS5_DIR, 'FEData/Layouts', f))));
      const at = new Map(GARAGE_AT[screen]!);
      const [x, y] = at.get('pos')!.split(',').map(Number);
      const w = Number(at.get('width'));
      expect(lay.items.find((i) => i.name === GARAGE_BUTTON)!.props.get('destination')).toBe('garage');
      const boxes = lay.items.filter((i) => i.name !== GARAGE_BUTTON && /GOTOBUTTON|ComboBox|ColorBox|ListBox|GlintyRectangle/.test(i.id));
      expect(boxes.length).toBeGreaterThan(5);
      for (const i of boxes) {
        const [ix, iy] = i.props.get('pos')!.split(',').map(Number);
        const iw = Number(i.props.get('width')), ih = Number(i.props.get('height') ?? 18);
        expect(x < ix + iw && ix < x + w && y < iy + ih && iy < y + 18, `${f} ${i.name} ${i.props.get('pos')}`).toBe(false);
      }
    }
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
