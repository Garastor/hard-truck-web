/**
 * Обмін кодами з'єднання (Docs/nfs5/multiplayer.md §1): QR на екрані й камера, або код текстом. Господар показує
 * запрошення й сканує відповідь гостя; гість сканує запрошення й показує відповідь. В оригіналі цього немає (DirectPlay:
 * список ігор, IP-адреса), тож розкладка своя, а вигляд — з ресурсів меню: підкладка екрана, кнопки, шрифти, «назад»
 * малює `ScreenPainter`.
 *
 * На екрані завжди один крок: великий квадрат (свій код чи камера; у «код текстом» — ті самі кроки з текстом), поруч —
 * кроки, підказка й кнопки (net/codesLayout.ts). Малюнок — одне полотно; кнопки — прозорі `<button>` над намальованими.
 * Поворот телефона лише переставляє елементи: камера, код і з'єднання лишаються.
 */
import { FONT_BUTTON, FONT_HEADER, wrap, type ScreenPainter } from '../fe/screen';
import type { FeFont } from '../fe/font';
import { playSfx, SFX } from '../fe/sfx';
import { codesLayout, type Box, type Insets } from './codesLayout';
import { NetPeer, type CloseReason } from './peer';
import { cameraAvailable, qrCanvas, QrScanner } from './qr';
import { decodeSignal } from './signal';

/** Скільки чекати з'єднання після обміну кодами, мс (далі — підказка про Wi-Fi). */
const CONNECT_TIMEOUT = 15000;

const CLOSE_TEXT: Record<CloseReason, string> = {
  bye: 'Друг вийшов із гри.',
  lost: 'Зв’язок із другом втрачено.',
  failed: 'Не вдалося з’єднатися: пристрої мають бути в одній Wi-Fi мережі.',
  version: 'У друга інша версія гри — оновіть обидва пристрої.',
  local: '',
};

const WORDS = {
  host: {
    title: 'запросити гравця',
    steps: ['1. покажіть свій код', '2. скануйте відповідь друга'],
    stepsText: ['1. надішліть свій код', '2. вставте відповідь друга'],
    show: 'Коли на екрані друга з’явиться відповідь, натисніть «далі».',
    showText: 'Надішліть цей код другу. Отримаєте відповідь — натисніть «далі».',
    scan: 'Наведіть камеру на код, що з’явився в друга.',
    scanText: 'Вставте код, який надіслав друг.',
  },
  join: {
    title: 'приєднатися до гри',
    steps: ['1. скануйте код господаря', '2. покажіть свій код'],
    stepsText: ['1. вставте код господаря', '2. надішліть свій код'],
    show: 'Покажіть цей код господарю. Гра з’єднається сама, щойно він його відсканує.',
    showText: 'Надішліть цей код господарю. Гра з’єднається сама, щойно він його вставить.',
    scan: 'Наведіть камеру на код того, хто створив гру.',
    scanText: 'Вставте код, який надіслав господар.',
  },
};
const T = {
  making: 'готую код...',
  connecting: 'з’єдную...',
  cameraStart: 'вмикаю камеру...',
  cameraOff: 'камеру вимкнено',
  paste: 'торкніться й вставте код',
  timeout: 'Не з’єднується. Перевірте, що обидва пристрої в одній Wi-Fi мережі, і почніть знову.',
  noCamera: 'Камера тут недоступна — обміняйтеся кодами текстом.',
  next: 'далі...',
  own: 'показати свій код',
  again: 'почати знову',
  cameraOn: 'увімкнути камеру',
  pasteButton: 'вставити',
  share: 'надіслати...',
  copy: 'копіювати',
  copied: 'Код скопійовано.',
  qr: 'код QR',
  camera: 'камера',
  text: 'код текстом',
  back: 'назад',
};

const GOLD = '#ffbb00';
const WHITE = '#ffffff';
const DIM = '#9a9a9a';
const ERROR = '#ff6a50';

const CSS = `
.nfs5-codes { position: fixed; inset: 0; z-index: 50; background: #000; overflow: hidden; touch-action: manipulation;
  user-select: none; -webkit-user-select: none; }
.nfs5-codes > * { position: absolute; margin: 0; padding: 0; border: 0; border-radius: 0; box-sizing: border-box; }
.nfs5-codes button { background: none; -webkit-tap-highlight-color: transparent; cursor: pointer; outline: none; }
.nfs5-codes video { object-fit: cover; background: none; pointer-events: none; }
.nfs5-codes textarea { resize: none; background: none; color: transparent; caret-color: ${GOLD}; outline: none;
  font: 16px monospace; -webkit-user-select: text; user-select: text; }
.nfs5-codes [hidden] { display: none; }
.nfs5-codes > .nfs5-codes-safe { inset: 0; visibility: hidden; pointer-events: none;
  padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px); }
.nfs5-codes > .nfs5-codes-live { width: 1px; height: 1px; overflow: hidden; opacity: 0; }
`;

/** Чому цей код не підходить для кроку (null — підходить): перевірка до того, як вимкнути камеру. */
export function codeError(code: string, mode: 'host' | 'join'): string | null {
  try {
    const kind = decodeSignal(code).kind;
    if (mode === 'join' && kind !== 'offer') return 'Це відповідь гравця, а потрібен код того, хто створив гру';
    if (mode === 'host' && kind !== 'answer') return 'Це запрошення, а потрібен код друга, що приєднується';
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Перенос коду (без пробілів) за шириною. */
function wrapCode(f: FeFont, code: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const ch of code) {
    if (line && f.measure(line + ch) > width) {
      out.push(line);
      line = ch;
    } else line += ch;
  }
  if (line) out.push(line);
  return out;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

interface Btn {
  el: HTMLButtonElement;
  text: string;
  /** Червона, жовта (вибрана), бліда (неактивна). */
  look: 'on' | 'hot' | 'off';
}

/**
 * Панель з'єднання: `host` — запрошення для нового гравця, `join` — приєднання до гри; `skin` — малювання екрана меню
 * під нею. Повертає з'єднання, коли друг привітався, чи null («назад»).
 */
export function connectPanel(name: string, mode: 'host' | 'join', skin: ScreenPainter): Promise<NetPeer | null> {
  return new Promise((resolve) => {
    const style = el('style');
    style.textContent = CSS;
    const root = el('div', 'nfs5-codes');
    const safe = el('div', 'nfs5-codes-safe');
    const canvas = el('canvas');
    const video = el('video');
    video.hidden = true;
    const input = el('textarea');
    input.hidden = true;
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('aria-label', T.paste);
    const live = el('div', 'nfs5-codes-live');
    live.setAttribute('role', 'status');
    root.append(safe, canvas, video, input, live);
    document.head.append(style);
    document.body.append(root);

    const words = WORDS[mode];
    const camera = cameraAvailable();
    let step: 'show' | 'scan' = mode === 'host' ? 'show' : 'scan';
    let textMode = !camera;
    let own = '';
    /** Що триває: готується код чи встановлюється з'єднання (господар після відповіді друга). */
    let busy: 'making' | 'connecting' | null = null;
    let note: { text: string; error: boolean } | null = camera ? null : { text: T.noCamera, error: false };
    let cameraFailed = false;
    /** Перший кадр камери вже показано. */
    let cameraLive = false;
    /** З'єднання затягнулося чи не почалося: кнопка «почати знову». */
    let late = false;
    let peer: NetPeer | null = null;
    let scanner: QrScanner | null = null;
    let lastBad = '';
    let timeout = 0;
    let closed = false;
    let pressed: HTMLButtonElement | null = null;
    let qr: { code: string; size: number; canvas: HTMLCanvasElement } | null = null;

    // ——— Стан → елементи ———

    const buttons = new Map<string, Btn & { run: () => void }>();
    const button = (id: string, text: string, run: () => void, look: Btn['look'] = 'on', sfx: number = SFX.press): Btn => {
      let b = buttons.get(id);
      if (!b) {
        const e = el('button');
        e.type = 'button';
        e.dataset.id = id;
        const made = { el: e, text, look, run };
        b = made;
        buttons.set(id, made);
        e.addEventListener('pointerdown', () => {
          pressed = e;
          paint();
        });
        for (const t of ['pointerup', 'pointerleave', 'pointercancel']) {
          e.addEventListener(t, () => {
            if (pressed !== e) return;
            pressed = null;
            paint();
          });
        }
        e.addEventListener('click', () => {
          playSfx(sfx);
          made.run();
        });
        root.append(e);
      }
      if (b.text !== text || !b.el.ariaLabel) b.el.setAttribute('aria-label', text);
      Object.assign(b, { text, look, run });
      return b;
    };

    const scanning = () => !closed && step === 'scan' && !busy;

    const updateScan = () => {
      const want = scanning() && !textMode && camera && !cameraFailed;
      if (want && !scanner) {
        cameraLive = false;
        const s = new QrScanner(video, (c) => void gotCode(c));
        scanner = s;
        s.start().catch((e: unknown) => {
          s.stop();
          if (scanner !== s) return;
          scanner = null;
          cameraFailed = true;
          note = { text: `${cameraError(e)}. Обміняйтеся кодами текстом.`, error: true };
          update();
        });
      } else if (!want && scanner) {
        scanner.stop();
        scanner = null;
        cameraLive = false;
      }
    };
    video.addEventListener('playing', () => {
      cameraLive = true;
      paint();
    });

    const update = () => {
      if (closed) return;
      updateScan();
      paint();
    };

    /** Кнопки цього стану: дії, пара «код QR/камера — код текстом», «назад». */
    const actions = (): { rows: Btn[]; tabs: Btn[]; back: Btn } => {
      const rows: Btn[] = [];
      const go = (to: 'show' | 'scan') => () => {
        step = to;
        note = null;
        lastBad = '';
        update();
      };
      if (busy !== 'connecting') {
        if (step === 'show') {
          const share = typeof navigator.share === 'function';
          if (textMode && own) rows.push(button('send', share ? T.share : T.copy, () => void sendCode(share)));
          if (mode === 'host') rows.push(button('next', T.next, go('scan'), own ? 'on' : 'off'));
        } else {
          if (textMode && typeof navigator.clipboard?.readText === 'function') rows.push(button('paste', T.pasteButton, () => void pasteCode()));
          if (!textMode && cameraFailed) {
            rows.push(button('camera', T.cameraOn, () => {
              cameraFailed = false;
              note = null;
              update();
            }));
          }
          if (mode === 'host') rows.push(button('own', T.own, go('show')));
        }
      }
      if (late || (mode === 'join' && step === 'show' && !busy)) rows.push(button('again', T.again, restart));
      const tabs: Btn[] = [];
      if (camera && busy !== 'connecting') {
        const pick = (text: boolean) => () => {
          if (textMode === text) return;
          textMode = text;
          cameraFailed = false;
          note = null;
          update();
        };
        tabs.push(button('pic', step === 'show' ? T.qr : T.camera, pick(false), textMode ? 'on' : 'hot'));
        tabs.push(button('text', T.text, pick(true), textMode ? 'hot' : 'on'));
      }
      return { rows, tabs, back: button('back', T.back, () => done(null), 'on', SFX.back) };
    };

    // ——— Малювання ———

    const insets = (): Insets => {
      const cs = getComputedStyle(safe);
      const v = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((x) => parseFloat(x) || 0) as Insets;
      // Бік вирізу (app/platform/notch.ts): iOS у ландшафті дає однакові відступи з обох боків.
      const notch = document.documentElement.dataset.notch;
      if (notch === 'left') v[1] = 0;
      else if (notch === 'right') v[3] = 0;
      return v;
    };
    const place = (e: HTMLElement, b: Box) =>
      Object.assign(e.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });

    const paint = () => {
      const w = root.clientWidth;
      const h = root.clientHeight;
      if (closed || !w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const lay = codesLayout(w, h, insets());
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      place(canvas, { x: 0, y: 0, w, h });
      const g = canvas.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.imageSmoothingQuality = 'high';
      skin.backdrop(g, w, h);
      // Написи мають читатися й на світлих частинах підкладки.
      g.fillStyle = 'rgba(0,0,0,0.62)';
      g.fillRect(0, 0, w, h);

      const body = skin.font(FONT_BUTTON);
      const head = skin.font(FONT_HEADER);
      const text = (f: FeFont, t: string, x: number, y: number, k: number, color: string) => {
        g.save();
        g.translate(x, y);
        g.scale(k, k);
        f.draw(g, t, 1, 1, 'rgba(0,0,0,0.8)');
        f.draw(g, t, 0, 0, color);
        g.restore();
      };

      // Квадрат кроку: камера, свій QR чи код текстом; інакше — напис посередині.
      const s = lay.square;
      const centre = (t: string, color: string) => {
        const k = Math.max(1.2, Math.min(2, s.w / 260));
        const lines = wrap(body, t, (s.w - 40) / k);
        const lh = (body.height + 3) * k;
        lines.forEach((l, i) => text(body, l, s.x + (s.w - body.measure(l) * k) / 2, s.y + (s.h - lh * lines.length) / 2 + i * lh, k, color));
      };
      const codeText = (t: string) => {
        const c = lay.code;
        let k = Math.max(1.2, Math.min(2.4, c.w / 220));
        let lines = wrapCode(body, t, (c.w - 32) / k);
        while (k > 0.8 && lines.length * (body.height + 4) * k > c.h - 32) {
          k -= 0.1;
          lines = wrapCode(body, t, (c.w - 32) / k);
        }
        lines.forEach((l, i) => text(body, l, c.x + 16, c.y + 16 + i * (body.height + 4) * k, k, WHITE));
      };
      const showQr = step === 'show' && !textMode && !!own && !busy;
      video.hidden = !scanner;
      place(video, s);
      input.hidden = !(scanning() && textMode);
      place(input, s);
      g.fillStyle = showQr ? '#fff' : '#000';
      g.fillRect(s.x, s.y, s.w, s.h);
      if (busy) centre(busy === 'making' ? T.making : T.connecting, GOLD);
      else if (showQr) {
        // Клітинка — ціле число пікселів екрана; біле поле — увесь квадрат.
        const size = Math.floor(lay.code.w * dpr);
        if (qr?.code !== own || qr.size !== size) qr = { code: own, size, canvas: qrCanvas(own, size) };
        const d = qr.canvas.width;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.imageSmoothingEnabled = false;
        g.drawImage(qr.canvas, Math.round((lay.code.x + lay.code.w / 2) * dpr - d / 2), Math.round((lay.code.y + lay.code.h / 2) * dpr - d / 2));
        g.imageSmoothingEnabled = true;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
      } else if (step === 'show') codeText(own);
      else if (textMode) {
        if (input.value) codeText(input.value);
        else centre(T.paste, DIM);
      } else if (cameraFailed) centre(T.cameraOff, DIM);
      else if (!cameraLive) centre(T.cameraStart, GOLD);

      // Кнопки — знизу вгору: «назад», пара режимів, дії.
      const p = lay.side;
      const { rows, tabs, back } = actions();
      const used = new Set<HTMLElement>([...rows, ...tabs, back].map((b) => b.el));
      for (const b of buttons.values()) b.el.hidden = !used.has(b.el);
      const bw = Math.min(p.w, 420);
      const bh = Math.round(Math.max(34, Math.min(56, p.h * 0.125)));
      const gap = Math.round(bh * 0.2);
      const bk = Math.min(1.7, bh / 28);
      const ak = bk * 1.1;
      let y = p.y + p.h - 20 * ak;
      const size = skin.backButton(g, p.x, y, ak, pressed === back.el);
      place(back.el, { x: p.x - 6, y: y - 8, w: size.w + 20, h: size.h + 16 });
      y -= gap + 4;
      const put = (b: Btn, x: number, w1: number) => {
        place(b.el, { x, y, w: w1, h: bh });
        b.el.disabled = b.look === 'off';
        skin.panelButton(g, x, y, w1, bh, b.text, pressed === b.el && b.look !== 'off' ? 'hot' : b.look, bk);
      };
      if (tabs.length) {
        y -= bh;
        const half = (bw - gap) / 2;
        tabs.forEach((b, i) => {
          put(b, p.x + i * (half + gap), half);
          b.el.setAttribute('aria-pressed', String(b.look === 'hot'));
        });
        y -= gap;
      }
      for (const b of [...rows].reverse()) {
        y -= bh;
        put(b, p.x, bw);
        y -= gap;
      }

      // Заголовок, кроки (поточний — жовтий), підказка чи помилка: найбільший розмір, що вміщається над кнопками.
      const steps = textMode ? words.stepsText : words.steps;
      const at = (step === 'show') === (mode === 'host') ? 0 : 1;
      const hint = busy ? '' : step === 'show' ? (textMode ? words.showText : words.show) : textMode ? words.scanText : words.scan;
      const blocks: { f: FeFont; t: string; color: string; gap: number; big?: number }[] = [
        { f: head, t: words.title, color: WHITE, gap: 6, big: 1.1 },
        ...steps.map((t, i) => ({ f: body, t, color: i === at ? GOLD : DIM, gap: i ? 6 : 1 })),
      ];
      if (hint && !note?.error) blocks.push({ f: body, t: hint, color: WHITE, gap: 4 });
      if (note) blocks.push({ f: body, t: note.text, color: note.error ? ERROR : WHITE, gap: 0 });
      const flow = (k: number, draw: boolean): number => {
        let ty = p.y;
        for (const b of blocks) {
          const fk = k * (b.big ?? 1);
          for (const l of wrap(b.f, b.t, p.w / fk)) {
            if (draw) text(b.f, l, p.x, ty, fk, b.color);
            ty += (b.f.height + 2) * fk;
          }
          ty += b.gap * k;
        }
        return ty;
      };
      let k = Math.max(1.2, Math.min(1.7, p.w / 250));
      while (k > 0.75 && flow(k, false) > y) k -= 0.05;
      flow(k, true);
      const said = `${steps[at]}. ${note?.text ?? hint}`;
      if (live.textContent !== said) live.textContent = said;
    };

    // ——— З'єднання ———

    const done = (v: NetPeer | null) => {
      if (closed) return;
      closed = true;
      clearTimeout(timeout);
      scanner?.stop();
      scanner = null;
      if (!v) peer?.close();
      window.removeEventListener('keydown', onKey, true);
      sizes.disconnect();
      notch.disconnect();
      root.remove();
      style.remove();
      resolve(v);
    };
    /** До першого кроку. */
    const reset = () => {
      clearTimeout(timeout);
      late = false;
      busy = null;
      own = '';
      lastBad = '';
      input.value = '';
      step = mode === 'host' ? 'show' : 'scan';
    };
    const begin = () => {
      if (mode === 'host') void startHost();
      else update();
    };
    const restart = () => {
      const p = peer;
      peer = null;
      p?.close();
      reset();
      note = null;
      begin();
    };
    const watch = (p: NetPeer) => {
      p.events = {
        onReady: () => done(p),
        onClose: (reason) => {
          if (p !== peer) return;
          peer = null;
          reset();
          note = { text: CLOSE_TEXT[reason] || 'З’єднання закрито.', error: true };
          begin();
        },
      };
    };
    const startHost = async () => {
      busy = 'making';
      update();
      try {
        const r = await NetPeer.host(name);
        if (closed) return r.peer.close();
        peer = r.peer;
        watch(peer);
        own = r.code;
      } catch (e) {
        late = true;
        note = { text: `Помилка: ${e instanceof Error ? e.message : String(e)}`, error: true };
      }
      busy = null;
      update();
    };
    /** Розпізнаний код (камера чи текст): для господаря — відповідь друга, для гостя — запрошення. */
    const gotCode = async (code: string) => {
      if (!scanning() || code === lastBad) return;
      const bad = codeError(code, mode);
      if (bad) {
        // Не той код: камера працює далі.
        lastBad = code;
        note = { text: `${bad}.`, error: true };
        paint();
        return;
      }
      if (mode === 'host' && !peer) return;
      note = null;
      busy = mode === 'host' ? 'connecting' : 'making';
      update();
      try {
        if (mode === 'host') {
          const p = peer!;
          await p.accept(code);
          if (closed || p !== peer) return;
          timeout = window.setTimeout(() => {
            late = true;
            note = { text: T.timeout, error: true };
            update();
          }, CONNECT_TIMEOUT);
        } else {
          const r = await NetPeer.join(name, code);
          if (closed) return r.peer.close();
          peer = r.peer;
          watch(peer);
          own = r.code;
          step = 'show';
          busy = null;
        }
        input.value = '';
      } catch (e) {
        if (closed) return;
        lastBad = code;
        busy = null;
        note = { text: e instanceof Error ? e.message : String(e), error: true };
      }
      update();
    };

    // ——— Код текстом ———

    const takeText = (raw: string) => {
      const v = raw.replace(/\s+/g, '').toUpperCase();
      input.value = v;
      lastBad = '';
      if (v) void gotCode(v);
      paint();
    };
    input.addEventListener('input', () => {
      // Код вставляють, а не набирають: короткий рядок — ще не код.
      if (input.value.replace(/\s+/g, '').length > 60) takeText(input.value);
      else paint();
    });
    const pasteCode = async () => {
      try {
        takeText(await navigator.clipboard.readText());
      } catch {
        input.focus();
      }
    };
    const sendCode = async (share: boolean) => {
      const code = own;
      if (share) {
        await navigator.share({ text: code }).catch(() => {});
        return;
      }
      try {
        await navigator.clipboard.writeText(code);
      } catch {
        // Без HTTPS буфера обміну немає — старий спосіб, через поле.
        const area = el('textarea');
        area.value = code;
        root.append(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      note = { text: T.copied, error: false };
      paint();
    };

    // Дотики панелі не мають доходити до меню під нею.
    for (const t of ['pointerdown', 'pointerup', 'click', 'wheel']) root.addEventListener(t, (e) => e.stopPropagation());
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') done(null);
    };
    window.addEventListener('keydown', onKey, true);
    const sizes = new ResizeObserver(() => paint());
    sizes.observe(root);
    const notch = new MutationObserver(() => paint());
    notch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-notch'] });

    begin();
  });
}

/** Помилка камери (getUserMedia) — українською. */
function cameraError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Немає дозволу на камеру';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Камеру не знайдено';
  if (name === 'NotReadableError' || name === 'AbortError') return 'Камера зайнята іншою програмою';
  return 'Камера недоступна';
}
