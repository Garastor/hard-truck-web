/**
 * Просте меню NFS5 (своє, українською; Docs/nfs5/plan.md, етап 4): режим, траса й напрямок, машина, кузов, колір,
 * суперники → `?mode=drive&…` (їзда — drive.ts) чи переглядач. Оригінальні меню з FEData — окремий модуль (`fe/`).
 * Останній вибір — localStorage `nfs5.menu.v1`.
 */
import type { GameContext } from '@shared/gameContext';
import type { FileSource } from '@shared/source';
import { NFS5_CARS, NFS5_TRACKS } from '../files';
import { parseIni } from '../formats/ini';
import { parseTpg } from '../formats/tpg';
import { leavePage } from '../audio/unlock';

const KEY = 'nfs5.menu.v1';

/** Назви трас для меню (коди — з files.ts). */
const TRACK_NAMES: Record<string, string> = {
  alps: 'Альпи', autobahn: 'Автобан', canyon: 'Каньйон', castle: 'Замок', coastal: 'Узбережжя',
  farmland: 'Ферми', foothills: 'Передгірʼя', forest: 'Ліс', industrial: 'Промзона',
  monaco1: 'Монако 1', monaco2: 'Монако 2', monaco3: 'Монако 3', monaco4: 'Монако 4', monaco5: 'Монако 5',
  skidpad: 'Майданчик',
};

/** Машини гравця (решта моделей — міліція, трафік, заводські — в окремій групі). */
const PLAYER_CARS = [
  '356_1', '356a', '356b', '550', '901', '914', '928', '930', '935', '944', '959', '964', '993', '996', 'boxster',
  'gt1', 'gt2', 'gt3',
];

interface Choice {
  mode: 'free' | 'race';
  track: string;
  reverse: boolean;
  car: string;
  style: number;
  color: number;
  opponents: number;
}

const DEFAULT: Choice = { mode: 'free', track: 'alps', reverse: false, car: '356_1', style: 0, color: 0, opponents: 3 };

function load(): Choice {
  try {
    return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT };
  }
}

const STYLE = `
.nfs5-menu { position: fixed; inset: 0; z-index: 20; overflow: auto; background: radial-gradient(ellipse at 50% 30%, #3a2a1a 0%, #0b0b0b 70%);
  color: #eee; font: 15px system-ui, sans-serif; display: flex; justify-content: center;
  padding: max(10px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left)); }
.nfs5-menu-box { width: min(760px, 100%); display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; align-content: start; }
.nfs5-menu h1 { grid-column: 1 / -1; margin: 4px 0; font: 600 22px system-ui, sans-serif; color: #f0c060; letter-spacing: .04em; }
.nfs5-menu .col { display: flex; flex-direction: column; gap: 10px; }
.nfs5-menu label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #bbb; text-transform: uppercase; letter-spacing: .06em; }
.nfs5-menu select, .nfs5-menu button { font: 15px system-ui, sans-serif; padding: 9px 10px; border-radius: 8px; border: 1px solid #555;
  background: rgba(30,30,30,.9); color: #fff; text-transform: none; }
.nfs5-menu .seg { display: flex; gap: 6px; }
.nfs5-menu .seg button { flex: 1; }
.nfs5-menu .seg button.on { background: #b8860b; border-color: #f0c060; color: #111; font-weight: 600; }
.nfs5-menu .swatches { display: flex; flex-wrap: wrap; gap: 6px; min-height: 34px; align-items: center; }
.nfs5-menu .swatches button { flex: none; width: 34px; height: 34px; padding: 0; border-radius: 50%; border: 2px solid #444; }
.nfs5-menu .swatches button.on { border-color: #f0c060; box-shadow: 0 0 8px #f0c060; }
.nfs5-menu .actions { grid-column: 1 / -1; display: flex; gap: 10px; margin-top: 6px; position: sticky; bottom: 0; padding: 6px 0;
  background: linear-gradient(transparent, #0b0b0b 40%); }
.nfs5-menu .actions button { flex: 1; padding: 12px; font-size: 17px; }
.nfs5-menu .actions .go { background: #b8860b; border-color: #f0c060; color: #111; font-weight: 700; flex: 2; }
@media (max-height: 420px) { .nfs5-menu h1 { font-size: 18px; margin: 0; } .nfs5-menu-box { gap: 6px 14px; } .nfs5-menu .col { gap: 6px; }
  .nfs5-menu select, .nfs5-menu button { padding: 6px 8px; } .nfs5-menu .actions button { padding: 9px; }
  .nfs5-menu .swatches button { width: 26px; height: 26px; } .nfs5-menu .swatches { gap: 4px; } }
`;

/** Кольори фарби з `.clr`: color1 кожної секції (основний), color2 — смуги. */
async function carColors(source: FileSource, car: string): Promise<{ main: string; stripe: string }[]> {
  try {
    const ini = parseIni(await source.read(`CarModel/${car}.clr`));
    const out: { main: string; stripe: string }[] = [];
    for (let i = 1; ini.has(`section${i}`); i++) {
      const s = ini.get(`section${i}`)!;
      const rgb = (k: number) => `rgb(${s.get(`color${k}.r`) ?? 0},${s.get(`color${k}.g`) ?? 0},${s.get(`color${k}.b`) ?? 0})`;
      out.push({ main: rgb(1), stripe: rgb(2) });
    }
    return out;
  } catch {
    return [];
  }
}

async function carStyles(source: FileSource, car: string): Promise<string[]> {
  try {
    return parseTpg(await source.read(`CarModel/${car}.tpg`)).styles.map((s) => s.name);
  } catch {
    return [];
  }
}

export async function runMenu(ctx: GameContext, source: FileSource): Promise<void> {
  ctx.setStatus(null);
  const c = load();
  if (!(NFS5_TRACKS as readonly string[]).includes(c.track)) c.track = DEFAULT.track;
  if (!(NFS5_CARS as readonly string[]).includes(c.car)) c.car = DEFAULT.car;

  const style = document.createElement('style');
  style.textContent = STYLE;
  const root = document.createElement('div');
  root.className = 'nfs5-menu';
  const box = document.createElement('div');
  box.className = 'nfs5-menu-box';
  root.append(box);
  document.head.append(style);
  document.body.append(root);

  const h1 = document.createElement('h1');
  h1.textContent = 'Porsche Unleashed';
  box.append(h1);

  // Дві колонки: ліва — режим, траса, напрямок, суперники; права — машина, кузов, колір.
  const cols = [document.createElement('div'), document.createElement('div')];
  cols.forEach((d) => (d.className = 'col'));
  box.append(...cols);
  const field = (title: string, el: HTMLElement, col = 0) => {
    const l = document.createElement('label');
    l.append(title, el);
    cols[col].append(l);
    return l;
  };
  const seg = (items: [string, string][], value: () => string, set: (v: string) => void) => {
    const d = document.createElement('div');
    d.className = 'seg';
    const mark = () => bs.forEach((x, i) => x.classList.toggle('on', items[i][0] === value()));
    const bs = items.map(([v, t]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = t;
      b.addEventListener('click', () => {
        set(v);
        mark();
        refresh();
      });
      return b;
    });
    mark();
    d.append(...bs);
    return d;
  };
  const select = (opts: (string | [string, string[]])[], label: (v: string) => string, value: string, set: (v: string) => void) => {
    const s = document.createElement('select');
    for (const o of opts) {
      if (typeof o === 'string') s.add(new Option(label(o), o));
      else {
        const g = document.createElement('optgroup');
        g.label = o[0];
        for (const v of o[1]) g.append(new Option(label(v), v));
        s.append(g);
      }
    }
    s.value = value;
    s.addEventListener('change', () => set(s.value));
    return s;
  };

  field('Режим', seg([['free', 'Вільна їзда'], ['race', 'Перегони']], () => c.mode, (v) => (c.mode = v as Choice['mode'])));
  field('Машина', select(
    [['Porsche', PLAYER_CARS], ['Інші моделі', NFS5_CARS.filter((x) => !PLAYER_CARS.includes(x))]],
    (v) => v.replace('_', ' ').toUpperCase(), c.car, (v) => {
      c.car = v;
      c.style = 0;
      c.color = 0;
      void carChanged();
    }), 1);
  field('Траса', select([...NFS5_TRACKS], (v) => TRACK_NAMES[v] ?? v, c.track, (v) => (c.track = v)));
  const styleSel = document.createElement('select');
  styleSel.addEventListener('change', () => (c.style = Number(styleSel.value)));
  const styleField = field('Кузов', styleSel, 1);
  field('Напрямок', seg([['0', 'Уперед'], ['1', 'Назад']], () => (c.reverse ? '1' : '0'), (v) => (c.reverse = v === '1')));
  const swatches = document.createElement('div');
  swatches.className = 'swatches';
  field('Колір', swatches, 1);
  const opp = select(['1', '2', '3', '4', '5', '6', '7'], (v) => v, String(c.opponents || 3), (v) => (c.opponents = Number(v)));
  const oppField = field('Суперників', opp);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const button = (text: string, cls: string, on: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    if (cls) b.className = cls;
    b.addEventListener('click', on);
    actions.append(b);
    return b;
  };
  const exit = ctx.exit;
  if (exit) button('← Вихід', '', () => {
    root.remove();
    style.remove();
    exit();
  });
  button('Переглядач', '', () => go({ mode: 'view', car: c.car, style: String(c.style) }));
  button('Їхати', 'go', () =>
    go({
      mode: 'drive', track: c.track, car: c.car, style: String(c.style), color: String(c.color),
      reverse: c.reverse ? '1' : '0', opponents: String(c.mode === 'race' ? c.opponents : 0),
    }),
  );
  box.append(actions);

  function refresh() {
    oppField.style.display = c.mode === 'race' ? '' : 'none';
  }
  function go(params: Record<string, string>) {
    localStorage.setItem(KEY, JSON.stringify(c));
    const url = new URL(location.href);
    url.search = new URLSearchParams(params).toString();
    leavePage(url.toString());
  }
  async function carChanged() {
    const car = c.car;
    const [styles, colors] = await Promise.all([carStyles(source, car), carColors(source, car)]);
    if (car !== c.car) return;
    styleSel.replaceChildren(...(styles.length ? styles : ['Стандартний']).map((n, i) => new Option(n, String(i))));
    if (c.style >= Math.max(1, styles.length)) c.style = 0;
    styleSel.value = String(c.style);
    styleField.style.display = styles.length > 1 ? '' : 'none';
    swatches.replaceChildren(
      ...colors.map((col, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = `Колір ${i + 1}`;
        b.style.background = `linear-gradient(135deg, ${col.main} 0 62%, ${col.stripe} 62% 100%)`;
        b.classList.toggle('on', i === c.color);
        b.addEventListener('click', () => {
          c.color = i;
          swatches.querySelectorAll('button').forEach((x, j) => x.classList.toggle('on', j === i));
        });
        return b;
      }),
    );
    if (!colors.length) swatches.textContent = '—';
  }
  refresh();
  await carChanged();
}
