/** Гараж із мережевого лобі: сесія жива на екранах над лобі, закривається лише нижче; старт і стан «у гаражі». */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import type { Bindings } from '@nfs5/fe/screen';
import type { LayItem } from '@nfs5/formats/lay';
import { netLobby } from '@nfs5/net/lobby';
import type { FeNet, FeNetApi } from '@nfs5/net/hooks';
import type { NetSession } from '@nfs5/net/session';

const item = (callback: string): LayItem => ({ index: 0, id: 'NFS5.GOTOBUTTON', name: 'X', props: new Map([['callback', callback]]) });

describe('NFS5 гараж із мережевого лобі', () => {
  let stack: string[];
  let current: string;
  let carId: number;
  let said: string[];
  let net: FeNet;
  const win = {} as { nfs5net: { session: NetSession | null; create(): void; start(): void } };
  const go = (name: string, push = true) => {
    if (push && name !== current) stack.push(current);
    current = name;
    net.wrap(name, {} as Bindings);
  };
  const back = () => {
    const p = stack.pop();
    if (p) go(p, false);
  };

  beforeEach(() => {
    vi.stubGlobal('window', Object.assign(win, { setInterval, setTimeout }));
    const store = new Map<string, string>();
    const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal('sessionStorage', ls);
    stack = ['main', 'protocol'];
    current = 'mplocal';
    carId = 1;
    said = [];
    const api = {
      show: (s: string, push?: boolean) => go(s, push), back, current: () => current,
      inLobby: () => stack.some((n) => n === 'mpcreate' || n === 'mpjoin'),
      say: (t: string) => said.push(t),
      quickOpts: () => ({ track: 'alps', car: `c${carId}`, style: 0, color: 0, reverse: false, opponents: 0, carId }),
      carLabel: (id: number) => `машина ${id}`,
    } as unknown as FeNetApi;
    net = netLobby({} as GameContext, {} as FileSource, async () => {})(api);
    win.nfs5net.create();
  });

  it('гараж і екрани з нього сесії не рвуть, стан «у гаражі» — лише там; нижче лобі — закрито', () => {
    const s = win.nfs5net.session!;
    expect(current).toBe('mpcreate');
    for (const n of ['garage', 'paint']) {
      go(n);
      expect(win.nfs5net.session).toBe(s);
      expect(s.me.garage).toBe(true);
      expect(net.playVisible(n)).toBe(false);
    }
    // «Гонка» з гаража не стартує кар'єрного заїзду.
    expect(net.press('paint', item('PLAYGAME'))).toBe(true);
    back();
    back();
    expect(current).toBe('mpcreate');
    expect(s.closed).toBe(false);
    expect(s.me.garage).toBe(false);
    expect(net.playVisible('mpcreate')).toBe(true);
    // Опції нижньої смуги — не гараж, але й не вихід.
    go('options');
    expect(s.closed).toBe(false);
    expect(s.me.garage).toBe(false);
    back();
    back();
    expect(current).toBe('mplocal');
    expect(s.closed).toBe(true);
    expect(win.nfs5net.session).toBeNull();
  });

  it('поза лобі (гараж швидких перегонів) «гонку» вирішує меню', () => {
    back();
    stack = ['main', 'single', 'quick'];
    current = 'garage';
    expect(net.playVisible('garage')).toBeUndefined();
    expect(net.press('garage', item('PLAYGAME'))).toBe(false);
  });
});
