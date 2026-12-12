/**
 * «Торкніться, щоб почати» перед вступним роликом на телефоні (власний екран порту, в оригіналі його немає — на
 * прохання користувача). iOS пускає звук лише після дотику (audio/unlock.ts), тож без цього екрана логотип EA і
 * вступ ішли б без звуку. Дотик тут і є тим жестом: усі звукові контексти відновлюються, і ролик звучить.
 * На ПК (миша) — не показується.
 */
export function needsTapToStart(): boolean {
  return matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
}

export function tapToStart(text = 'торкніться, щоб почати'): Promise<void> {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;inset:0;z-index:100;background:#000;display:flex;align-items:center;justify-content:center;' +
      'color:#fec112;font:600 clamp(18px,4vmin,30px) system-ui,sans-serif;letter-spacing:.06em;' +
      'text-transform:uppercase;cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:none';
    const label = document.createElement('div');
    label.textContent = text;
    label.animate([{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }], { duration: 1600, iterations: Infinity });
    el.append(label);
    // Жест — на відпусканні (touchend/click): лише він розблоковує звук на iOS; натиск сюди ж і поглинаємо, щоб
    // він не пропустив ролик, що почнеться одразу після.
    const swallow = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    const done = (e: Event) => {
      swallow(e);
      el.removeEventListener('pointerdown', swallow);
      el.removeEventListener('touchend', done);
      el.removeEventListener('click', done);
      el.remove();
      resolve();
    };
    el.addEventListener('pointerdown', swallow);
    el.addEventListener('touchend', done);
    el.addEventListener('click', done);
    document.body.append(el);
  });
}
