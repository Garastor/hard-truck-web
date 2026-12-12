/** Мікшер гучностей NFS5 (audio/mixer.ts): збереження рівнів, старі налаштування, шини заїзду. */
import { beforeEach, describe, expect, it } from 'vitest';
import { MIX_KEY, mixLevels, mixRows, raceBuses, setRaceLevel } from '@nfs5/audio/mixer';

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Pick<Storage, 'getItem' | 'setItem'> }).localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, v),
};

class FakeGain {
  gain = { value: 1 };
  to: unknown = null;
  connect(n: unknown) {
    this.to = n;
  }
}
const fakeCtx = () => ({ destination: { dest: true }, createGain: () => new FakeGain() }) as unknown as AudioContext;

describe('NFS5: мікшер гучностей', () => {
  beforeEach(() => store.clear());

  it('без нових налаштувань — як старі загальні «музика» й «звуки»', () => {
    store.set('nfs5.fe.v1', JSON.stringify({ musicVolume: 0.4, soundVolume: 0.7 }));
    expect(mixLevels()).toEqual({ menuMusic: 0.4, menuSfx: 0.7, raceMusic: 0.4, engine: 0.7, effects: 0.7, speech: 0.7 });
    store.clear();
    expect(mixLevels()).toEqual({ menuMusic: 0.6, menuSfx: 1, raceMusic: 0.6, engine: 1, effects: 1, speech: 1 });
  });

  it('рівні гонки зберігаються окремо й не чіпають меню', () => {
    store.set('nfs5.fe.v1', JSON.stringify({ musicVolume: 0.5, soundVolume: 0.9 }));
    setRaceLevel('raceMusic', 0.2);
    setRaceLevel('engine', 0.3);
    setRaceLevel('speech', 1.7);
    expect(JSON.parse(store.get(MIX_KEY)!)).toEqual({ raceMusic: 0.2, engine: 0.3, speech: 1 });
    const l = mixLevels();
    expect([l.menuMusic, l.raceMusic, l.menuSfx, l.engine, l.effects, l.speech]).toEqual([0.5, 0.2, 0.9, 0.3, 0.9, 1]);
    expect(mixRows('music', l).map((r) => r.text)).toEqual(['у меню: 50%', 'у гонці: 20%']);
    expect(mixRows('sound', l).map((r) => r.channel)).toEqual(['menuSfx', 'engine', 'effects', 'speech']);
  });

  it('шини заїзду — по GainNode на групу з рівнями налаштувань, у destination', () => {
    setRaceLevel('engine', 0.25);
    setRaceLevel('effects', 0.5);
    setRaceLevel('speech', 0);
    const ctx = fakeCtx();
    const b = raceBuses(ctx);
    expect([b.engine.gain.value, b.effects.gain.value, b.speech.gain.value]).toEqual([0.25, 0.5, 0]);
    for (const g of [b.engine, b.effects, b.speech]) expect((g as unknown as FakeGain).to).toBe(ctx.destination);
  });
});
