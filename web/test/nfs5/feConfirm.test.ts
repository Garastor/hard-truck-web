/** Вікно «так / ні» (fe/confirmBox.ts): діє лише кнопка, на якій натиснули й відпустили; відповідь — раз. */
import { describe, expect, it } from 'vitest';
import { ConfirmBox } from '@nfs5/fe/confirmBox';
import type { FeFont } from '@nfs5/fe/font';

const font = { height: 12, measure: (t: string) => t.length * 7, draw: () => 0 } as unknown as FeFont;

function open(scale = 1, text = 'Продати 911 Carrera за $12 000?') {
  const log: string[] = [];
  const box = new ConfirmBox({
    text, yes: 'так', no: 'ні', textFont: font, buttonFont: font, scale,
    answer: (yes) => log.push(yes ? 'так' : 'ні'), close: () => log.push('закрито'), sound: () => {},
  });
  const mid = (key: 'yes' | 'no'): [number, number] => {
    const r = box.rect(key);
    return [r.x + r.w / 2, r.y + r.h / 2];
  };
  return { box, log, mid };
}

describe('NFS5 меню: вікно підтвердження', () => {
  it.each([1, 1.6])('масштаб %d: «так» і «ні», вікно закрито до відповіді', (scale) => {
    for (const [key, word] of [['yes', 'так'], ['no', 'ні']] as const) {
      const { box, log, mid } = open(scale);
      box.down(...mid(key));
      box.up(...mid(key));
      expect(log).toEqual(['закрито', word]);
    }
  });

  it('повз кнопки, з кнопки на кнопку й відпускання без натиску — нічого; Esc — «ні», лише раз', () => {
    const { box, log, mid } = open();
    box.down(10, 10);
    box.up(10, 10);
    box.up(...mid('yes'));
    box.down(...mid('no'));
    box.up(...mid('yes'));
    box.down(10, 10);
    box.up(...mid('yes'));
    expect(log).toEqual([]);
    box.cancel();
    box.cancel();
    expect(log).toEqual(['закрито', 'ні']);
  });

  it('довгий текст: кнопки нижче, але в межах екрана', () => {
    const a = open(1.6).box.rect('no');
    const b = open(1.6, 'Продати дуже довга назва машини '.repeat(4)).box.rect('no');
    expect(b.y).toBeGreaterThan(a.y);
    expect(b.y + b.h).toBeLessThan(480);
  });
});
