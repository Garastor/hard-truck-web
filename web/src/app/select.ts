import type { TextFont } from '@shared/gameContext';
import type { GameId, GameMeta } from './registry';
import './select.css';

/**
 * Вибір гри — перший екран, коли на пристрої (чи на dev-сервері ПК) повних ігор більше однієї. Каркас — як у меню
 * оригіналу (сцена, вписана у вікно: `.menu-screen`/`.menu-stage`): у ландшафті картки рядом (сцена 860×460 — ширша за
 * меню ігор, під ландшафт телефона), у портреті — стовпчиком (440×850); після повороту екрана розкладка
 * перебудовується. Картки — зменшені фони головних меню ігор з їхніх LOAD.RES, написи — растровим шрифтом оригіналу
 * (MENU.FON / large.fon), без шрифту — звичайним текстом.
 */
export interface GameCard {
  meta: GameMeta;
  /** Фон головного меню гри (null — LOAD.RES недоступний). */
  art: HTMLCanvasElement | null;
  /** Файлів гри ще немає на пристрої — вибір відкриє імпорт. */
  missing?: boolean;
}

const CARD_W = 396;
const CARD_H = 297;
const CARD_Y = 66;
/** Під карткою — назва (+14) і підпис (+40); у портреті наступна картка — ще на 30 нижче. */
const LABELS_H = 60;
/**
 * Розмір сцени: дві картки — 860×460 / 440×850, більше — ширша (ландшафт) чи вища (портрет) сцена. Масштаб завжди
 * рахується від сцени на дві картки, тож нові картки не зменшують наявних — до них прокручують.
 */
const layout = (n: number, portrait: boolean) =>
  portrait ? { w: 440, h: Math.max(850, CARD_Y + n * (CARD_H + LABELS_H + 30) + 10) } : { w: Math.max(860, n * CARD_W + (n + 1) * 22), h: 460 };
const GOLD = 'rgb(240,220,138)';
const DIM = 'rgb(160,150,120)';

export function gameSelectScreen(cards: GameCard[], fonts: { small: TextFont | null; large: TextFont | null }, last: GameId | null): Promise<GameId> {
  return new Promise((resolve) => {
    const root = document.createElement('div');
    root.className = 'menu-screen game-select';
    const stage = document.createElement('div');
    stage.className = 'menu-stage';
    root.append(stage);

    let buttons: HTMLButtonElement[] = [];
    let focus = Math.max(0, cards.findIndex((c) => c.meta.id === last));
    let portrait: boolean | null = null;
    let W = 0;
    let H = 0;
    const pick = (i: number) => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', refit);
      window.removeEventListener('orientationchange', refit);
      root.remove();
      // in-menu лишається, поки гра вантажиться: її меню саме зніме його, закриваючись (інакше на мить видно
      // технічну панель першої гри).
      resolve(cards[i].meta.id);
    };
    /** scroll — довести картку до видимої частини (клавіатура, перший показ), не під час наведення мишею. */
    const setFocus = (i: number, scroll = false) => {
      focus = i;
      buttons.forEach((b, j) => b.classList.toggle('picked', j === i));
      if (scroll) buttons[i]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };

    /** Сцена під орієнтацію екрана: картки рядом (ландшафт) чи стовпчиком (портрет). */
    const build = () => {
      ({ w: W, h: H } = layout(cards.length, !!portrait));
      stage.replaceChildren();
      stage.style.width = `${W}px`;
      stage.style.height = `${H}px`;
      // Написи — одне полотно на всю сцену.
      const text = document.createElement('canvas');
      text.width = W;
      text.height = H;
      text.className = 'game-select-text';
      stage.append(text);
      const ctx = text.getContext('2d')!;
      const write = (s: string, y: number, big: boolean, color: string, x = W / 2) => {
        const f = big ? (fonts.large ?? fonts.small) : fonts.small;
        if (f) {
          f.draw(ctx, s, Math.round(x - f.measure(s) / 2), y, color);
          return;
        }
        ctx.font = `${big ? 'bold 18px' : '12px'} Arial, sans-serif`;
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(s, x, y);
      };
      write('Рушій "Клим"', 12, true, GOLD);
      write('Оберіть гру', 42, false, DIM);
      write('на честь мого друга Клима', H - 20, false, DIM);

      const gap = (W - cards.length * CARD_W) / (cards.length + 1);
      buttons = cards.map((card, i) => {
        const x = portrait ? Math.round((W - CARD_W) / 2) : Math.round(gap + i * (CARD_W + gap));
        const y = portrait ? CARD_Y + i * (CARD_H + LABELS_H + 30) : CARD_Y;
        const b = document.createElement('button');
        b.className = 'menu-abs game-card';
        b.style.left = `${x}px`;
        b.style.top = `${y}px`;
        b.setAttribute('aria-label', card.meta.title);
        const c = document.createElement('canvas');
        c.width = CARD_W;
        c.height = CARD_H;
        const g = c.getContext('2d')!;
        g.fillStyle = '#111';
        g.fillRect(0, 0, CARD_W, CARD_H);
        if (card.art) {
          g.imageSmoothingQuality = 'high';
          g.drawImage(card.art, 0, 0, CARD_W, CARD_H);
        }
        b.append(c);
        b.addEventListener('click', () => pick(i));
        b.addEventListener('pointerenter', () => setFocus(i));
        stage.append(b);
        write(card.meta.title, y + CARD_H + 14, true, GOLD, x + CARD_W / 2);
        write(card.missing ? 'Файли гри ще не імпортовано — натисніть' : card.meta.subtitle, y + CARD_H + 40, false, DIM, x + CARD_W / 2);
        return b;
      });
      setFocus(focus);
    };

    const onKey = (e: KeyboardEvent) => {
      const next = e.key === 'ArrowRight' || e.key === 'ArrowDown';
      if (next || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        setFocus((focus + (next ? 1 : cards.length - 1)) % cards.length, true);
        e.preventDefault();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        pick(focus);
      }
    };
    // Безпечна зона (виріз/«бровка», рядок стану, смуга жестів): сцену вписуємо всередину неї.
    const safe = document.createElement('div');
    safe.className = 'game-select-safe';
    root.append(safe);
    // Розпірка: задає прокручувану область, коли сцена ширша (вища) за екран.
    const spacer = document.createElement('div');
    spacer.className = 'game-select-spacer';
    root.append(spacer);
    const fit = () => {
      // Розміри — самого екрана вибору, не window.inner*: застосунок з головного екрана iPhone після повороту в
      // портрет віддає innerHeight, менший на висоту рядка стану (797 замість 844), і сцена зʼїжджала вгору.
      const rw = root.clientWidth || window.innerWidth;
      const rh = root.clientHeight || window.innerHeight;
      const p = rh > rw;
      if (p !== portrait) {
        portrait = p;
        build();
      }
      const cs = getComputedStyle(safe);
      const top = parseFloat(cs.paddingTop) || 0;
      const bottom = parseFloat(cs.paddingBottom) || 0;
      const left = parseFloat(cs.paddingLeft) || 0;
      const right = parseFloat(cs.paddingRight) || 0;
      const aw = Math.max(1, rw - left - right);
      const ah = Math.max(1, rh - top - bottom);
      const base = layout(2, !!portrait);
      const s = Math.min(aw / base.w, ah / base.h);
      const sw = W * s;
      const sh = H * s;
      // Вміщається — по центру; ні — від краю безпечної зони, решту видно прокручуванням.
      stage.style.left = `${sw <= aw ? left + aw / 2 : left + sw / 2}px`;
      stage.style.top = `${sh <= ah ? top + ah / 2 : top + sh / 2}px`;
      spacer.style.width = `${sw <= aw ? 1 : left + sw + right}px`;
      spacer.style.height = `${sh <= ah ? 1 : top + sh + bottom}px`;
      stage.style.transform = `translate(-50%, -50%) scale(${s})`;
    };
    // iOS повідомляє нові розміри після повороту із запізненням — перевпорядкувати ще раз трохи згодом.
    const refit = () => {
      fit();
      setTimeout(fit, 300);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', refit);
    window.addEventListener('orientationchange', refit);
    document.body.append(root);
    fit();
    setFocus(focus, true);
    document.body.classList.add('in-menu');
  });
}
