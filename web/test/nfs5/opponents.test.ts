/** Кількість суперників у меню: свій вибір у вільній їзді й у швидких перегонах (fe/opponents.ts). */
import { describe, expect, it } from 'vitest';
import { enterFree, enterQuick, pickOpponents, type OpponentPrefs } from '@nfs5/fe/opponents';

describe('NFS5: вибір суперників пам\'ятається', () => {
  it('вільна їзда → 3 → назад у меню → знову вільна їзда (і після перезавантаження) — 3', () => {
    const s: OpponentPrefs = { opponents: 7 };
    enterFree(s);
    expect(s.opponents).toBe(0);
    pickOpponents(s, 3);
    // Вихід у меню нічого не змінює; повторний вхід — 3.
    enterFree(s);
    expect(s.opponents).toBe(3);
    // Перезавантаження: налаштування з localStorage (JSON).
    const r: OpponentPrefs = JSON.parse(JSON.stringify(s));
    enterFree(r);
    expect(r.opponents).toBe(3);
  });

  it('перегони й вільна їзда не затирають вибір одне одного', () => {
    const s: OpponentPrefs = { opponents: 7 };
    enterQuick(s);
    pickOpponents(s, 5);
    enterFree(s);
    pickOpponents(s, 2);
    enterQuick(s);
    expect(s.opponents).toBe(5);
    enterFree(s);
    expect(s.opponents).toBe(2);
    // «0 — вільна їзда» у перегонах: повернення в перегони — останній ненульовий.
    enterQuick(s);
    pickOpponents(s, 0);
    enterQuick(s);
    expect(s.opponents).toBe(5);
  });
});
