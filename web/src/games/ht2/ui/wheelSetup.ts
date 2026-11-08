/**
 * Майстер налаштування керма з педалями («Керування» → пристрій «Кермо / геймпад» → «Налаштувати»): гравець повертає
 * кермо, тисне педалі й кнопки, майстер запам'ятовує осі цього пристрою (engine/input/wheel.ts, ht2.wheel.v1).
 * Наприкінці — перевірка: смужки керма, газу й гальма наживо й віддача (WebHID, лише Chrome / Edge). Копія майстра
 * першої гри у вигляді технічних вікон HT2 (engine/ui/modal.ts); сила віддачі — повзунок «віддача» (Ht2Settings.force).
 */
import { el } from '../engine/ui/modal';
import { FfbModel } from '../engine/input/ffbModel';
import { ffbGain, ffbSupported, loadFfbSettings, saveFfbSettings, setFfbGain, sharedFfb, type WheelFfb } from '../engine/input/ffb';
import { loadWheelMaps, pickPad, readPedal, readSteer, saveWheelMap, WHEEL_BUTTONS, WheelCalibrator, type CalStep, type WheelMap } from '../engine/input/wheel';

const BUTTON_NAMES = Object.fromEntries(WHEEL_BUTTONS) as Record<string, string>;
const GAIN_STEPS = [0, 0.25, 0.5, 0.75, 1];

type Stage = CalStep | 'connect' | 'check';

function stepText(s: Stage, phase: string): string {
  if (s === 'connect') return 'Підключіть кермо й натисніть на ньому будь-яку кнопку чи педаль: браузер показує пристрій лише після цього.';
  if (s === 'check') return 'Перевірка: покрутіть кермо й натисніть педалі. Кермо діє на колеса 1 : 1 — до упору на будь-якій швидкості. Усе правильно — «Зберегти».';
  if (s === 'right')
    return phase === 'hold' ? 'Тримайте кермо на упорі…' : 'Поставте кермо рівно й відпустіть педалі. Потім поверніть кермо ПРАВОРУЧ до упору й потримайте.';
  if (s === 'left') return phase === 'hold' ? 'Тримайте…' : 'Тепер ЛІВОРУЧ до упору й потримайте.';
  if (s === 'gas' || s === 'brake') {
    const name = s === 'gas' ? 'ГАЗ' : 'ГАЛЬМО';
    if (phase === 'release') return 'Відпустіть педаль.';
    return phase === 'hold' ? 'Тримайте педаль…' : `Натисніть ${name} до кінця й потримайте, потім відпустіть. Немає такої педалі — «Пропустити».`;
  }
  if (s === 'done') return 'Готово.';
  return `Натисніть на кермі кнопку для дії «${BUTTON_NAMES[s.button]}». Не потрібна — «Пропустити»; решту не призначати — «Готово».`;
}

const stepKey = (s: Stage) => (typeof s === 'object' ? `b:${s.button}` : s);

/** Смужка −1…1 (кермо) чи 0…1 (педаль). */
function bar(label: string): { el: HTMLElement; set(v: number, signed: boolean): void } {
  const row = el('div', 'ht2-wheel-bar');
  row.append(el('span', '', label));
  const track = el('div', 'ht2-wheel-track');
  const fill = el('div', 'ht2-wheel-fill');
  track.append(fill);
  row.append(track);
  return {
    el: row,
    set(v, signed) {
      if (signed) {
        const a = Math.max(-1, Math.min(1, v));
        fill.style.left = `${50 + Math.min(0, a) * 50}%`;
        fill.style.width = `${Math.abs(a) * 50}%`;
      } else {
        fill.style.left = '0';
        fill.style.width = `${Math.max(0, Math.min(1, v)) * 100}%`;
      }
    },
  };
}

export interface WheelSetupOptions {
  /** Змінено силу віддачі (кнопка «Сила») — зберегти в налаштуваннях (Ht2Settings.force). */
  onGain?(gain: number): void;
}

/** Запустити майстер. Повертає true, якщо розкладку збережено (або видалено), false — скасовано. */
export function wheelSetup(o: WheelSetupOptions = {}): Promise<boolean> {
  return new Promise((resolve) => {
    // Поверх меню й екранів LOAD.RES.
    const back = el('div', 'career-modal ht2-wheel');
    const box = el('div', 'career-box');
    const head = el('h2', '', 'Кермо / геймпад');
    const device = el('p', 'career-text ht2-wheel-device');
    const text = el('p', 'career-text');
    const progress = bar('');
    const live = el('div', 'ht2-wheel-live');
    const bSteer = bar('Кермо');
    const bGas = bar('Газ');
    const bBrake = bar('Гальмо');
    live.append(bSteer.el, bGas.el, bBrake.el);
    live.hidden = true;
    const ffbText = el('p', 'career-text ht2-wheel-ffb');
    const actions = el('div', 'career-actions');
    box.append(head, device, text, progress.el, live, ffbText, actions);
    back.append(box);
    document.body.append(back);

    let stage: 'connect' | 'cal' | 'check' = 'connect';
    let padId = '';
    let cal: WheelCalibrator | null = null;
    let map: WheelMap | null = null;
    let shown = '';
    /** Віддача (Chrome / Edge): пристрій, знак, стан перевірки напряму. */
    let ffb: WheelFfb | null = null;
    const ffbSet = loadFfbSettings();
    let gain = ffbGain();
    const demo = new FfbModel();
    let ffbNote = '';
    let testing = false;
    const ffbStatus = () => {
      if (!ffbSupported()) return 'Віддача — лише в Chrome / Edge на ПК (у цьому браузері немає WebHID).';
      if (!ffb) return ffbNote || 'Віддача: натисніть «Віддача» й виберіть кермо у вікні браузера.';
      const g = gain ? `${Math.round(gain * 100)} %` : 'вимкнено';
      return ffbNote || `Віддача: ${ffb.name}, сила ${g}. Кермо має легко повертатися й м'яко тягнутися до центру.`;
    };
    // Дозвіл уже дано раніше — одразу вимкнути вбудовану пружину (з нею кермо туге навіть під час калібрування).
    if (ffbSupported()) void sharedFfb().then((f) => ((ffb = f), (shown = '')));

    /** Перевірка напряму: коротка сила й куди зрушило кермо. */
    const testDirection = async (p: () => Gamepad | null) => {
      if (!ffb || !map) return;
      testing = true;
      ffbNote = 'Відпустіть кермо — перевіряю напрям віддачі…';
      shown = '';
      ffb.invert = false;
      ffb.gain = 1;
      await new Promise((r) => setTimeout(r, 800));
      const read = () => {
        const g = p();
        return g ? readSteer(map!.steer, g.axes[map!.steer.axis] ?? 0) : 0;
      };
      const before = read();
      const push = before > 0 ? -1 : 1;
      ffb.force(push * 0.5);
      await new Promise((r) => setTimeout(r, 350));
      const moved = read() - before;
      ffb.force(0);
      if (Math.abs(moved) < 0.03) ffbNote = 'Кермо не зрушило: віддача не відповідає (утримували кермо? спробуйте ще раз).';
      else {
        ffbSet.invert = moved * push < 0;
        ffbNote = '';
      }
      ffb.invert = ffbSet.invert;
      ffb.gain = gain;
      testing = false;
      shown = '';
    };

    const button = (label: string, primary: boolean, fn: () => void) => {
      const b = el('button', primary ? 'hud-btn primary' : 'hud-btn', label);
      b.setAttribute('aria-label', label);
      b.addEventListener('click', fn);
      actions.append(b);
    };
    const close = (saved: boolean) => {
      clearInterval(timer);
      ffb?.idle();
      window.removeEventListener('keydown', onKey, true);
      back.remove();
      resolve(saved);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close(false);
    };
    window.addEventListener('keydown', onKey, true);

    /** Перемалювати текст і кнопки, коли змінився крок чи його стан. */
    const render = (key: string, s: Stage, phase: string) => {
      if (key === shown) return;
      shown = key;
      text.textContent = stepText(s, phase);
      ffbText.textContent = stage === 'check' ? ffbStatus() : '';
      ffbText.hidden = stage !== 'check';
      actions.replaceChildren();
      progress.el.hidden = stage !== 'cal';
      live.hidden = stage !== 'check';
      if (stage === 'check') {
        button('Зберегти', true, () => {
          saveWheelMap(padId, map);
          saveFfbSettings(ffbSet);
          close(true);
        });
        button('Ще раз', false, () => start());
        if (ffbSupported() && !testing) {
          button(ffb ? 'Напрям' : 'Віддача', false, () => {
            const pick = () => (navigator.getGamepads?.() ?? []).find((g) => g?.id === padId) ?? null;
            if (ffb) return void testDirection(pick);
            // Вікно вибору пристрою — лише в жесті (цей клік).
            void sharedFfb(true).then((f) => {
              ffb = f;
              ffbNote = f ? '' : 'Кермо не вибрано або браузер не дав доступу.';
              shown = '';
              if (f) void testDirection(pick);
            });
          });
          if (ffb)
            button('Сила', false, () => {
              const i = GAIN_STEPS.findIndex((g) => g >= gain - 0.01);
              gain = GAIN_STEPS[(i + 1) % GAIN_STEPS.length];
              setFfbGain(gain);
              o.onGain?.(gain);
              shown = '';
            });
        }
      } else if (stage === 'cal' && cal) {
        if (s === 'gas' || s === 'brake' || typeof s === 'object') button('Пропустити', false, () => cal!.skip());
        if (typeof s === 'object') button('Готово', false, () => cal!.finish());
      }
      if (stage === 'cal' && s === 'right' && phase === '' && loadWheelMaps()[padId])
        button('Скинути', false, () => {
          saveWheelMap(padId, null);
          close(true);
        });
      button('Скасувати', false, () => close(false));
    };

    const start = () => {
      cal = new WheelCalibrator();
      stage = 'cal';
      shown = '';
    };

    const tick = () => {
      const pads = navigator.getGamepads?.() ?? [];
      const p = padId ? (pads.find((g) => g?.id === padId) ?? null) : pickPad(pads, {});
      if (!p) {
        stage = 'connect';
        padId = '';
        device.textContent = '';
        return render('connect', 'connect', '');
      }
      if (!padId) {
        padId = p.id;
        device.textContent = p.id;
        start();
      }
      const t = performance.now() / 1000;
      if (stage === 'cal' && cal) {
        cal.feed(p.axes, p.buttons.map((b) => b.pressed), t);
        progress.set(cal.progress, false);
        if (cal.step === 'done') {
          map = cal.result();
          stage = 'check';
        } else return render(`${stepKey(cal.step)}/${cal.phase}`, cal.step, cal.phase);
      }
      if (stage === 'check' && map) {
        const st = readSteer(map.steer, p.axes[map.steer.axis] ?? 0);
        bSteer.set(st, true);
        bGas.set(map.gas ? readPedal(map.gas, p.axes[map.gas.axis] ?? map.gas.rest) : 0, false);
        bBrake.set(map.brake ? readPedal(map.brake, p.axes[map.brake.axis] ?? map.brake.rest) : 0, false);
        render(`check/${ffbStatus()}/${testing}`, 'check', '');
        // Проба віддачі: м'яке самоцентрування, як у машини на місці з підсилювачем.
        if (ffb && !testing) {
          const f = demo.update({ steer: st, kmh: 0, engineOn: true }, 0.016);
          ffb.force(f.force);
          ffb.damper(f.damper);
        }
      }
    };
    // Таймер, а не rAF: у прихованій вкладці rAF зупиняється, а пристрій треба опитувати.
    const timer = setInterval(tick, 16);
    tick();
  });
}
