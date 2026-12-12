import { describe, expect, it } from 'vitest';
import { articleVisibility } from '../../src/games/nfs5/render/trackOcclusion';

// Відсікання статей траси оклюдерами `Vis `: статті середнього плану (гори, пагорби — `Base` & 0x6000) перевіряють лише
// стіни з A.y ≠ 0 (re/notes/nfs5/look.md §6т), інакше гори-задники Alps зникали за стінами ущелин.
describe('NFS5 відсікання оклюдерами', () => {
  // Стіна x = 5 від z = −10 до 10; камера в (0, 0); статті за стіною в (10, 0).
  const wall = new Float32Array([5, -10, 5, 10]);
  const centers = new Float32Array([10, 0, 10, 1]);

  it('звичайну статтю за стіною ховає, статтю середнього плану — ні (піднятих стін немає)', () => {
    const vis = articleVisibility(centers, wall, Uint8Array.from([0, 1]), new Float32Array(0));
    vis.update(0, 0);
    expect(vis.hidden()).toBe(1);
  });

  it('статтю середнього плану ховає піднята стіна', () => {
    const vis = articleVisibility(centers, wall, Uint8Array.from([0, 1]), wall);
    vis.update(0, 0);
    expect(vis.hidden()).toBe(2);
  });

  it('без позначок середнього плану — усі стіни для всіх', () => {
    const vis = articleVisibility(centers, wall);
    vis.update(0, 0);
    expect(vis.hidden()).toBe(2);
  });
});
