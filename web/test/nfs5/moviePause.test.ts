/** Ролик меню стоїть на паузі, поки його не показують (render/movie.ts `resumeStart`): без «наздоганяння». */
import { describe, expect, it } from 'vitest';
import { PAUSE_GAP, resumeStart } from '@nfs5/render/movie';

describe('NFS5: пауза ролика меню', () => {
  it('звичайні кадри (кожні ~16 мс) не зсувають відлік', () => {
    expect(resumeStart(1000, 5000, 4, 5016)).toBe(1000);
    expect(resumeStart(1000, 5000, 4, 5000 + PAUSE_GAP)).toBe(1000);
  });

  it('після виходу з меню (вільна їзда, «Еволюція») ролик іде далі з того самого місця', () => {
    // Ролик був на 4 с; повернулися через 60 с — годинник має показати ті самі 4 с, а не 64.
    const start = resumeStart(1000, 5000, 4, 65000);
    expect((65000 - start) / 1000).toBe(4);
    expect((65016 - start) / 1000).toBeCloseTo(4.016);
  });

  it('перший виклик (ще не показували) — без зсуву', () => {
    expect(resumeStart(7000, 0, 0, 7000)).toBe(7000);
  });
});
