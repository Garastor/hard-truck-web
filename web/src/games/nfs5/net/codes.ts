/**
 * Обмін кодами з'єднання (Docs/nfs5/multiplayer.md §1): QR на екрані й камера, або код текстом. Господар показує
 * запрошення й сканує відповідь гостя; гість сканує запрошення й показує відповідь. Власна панель порту (в оригіналі
 * — DirectPlay: список ігор у мережі, IP-адреса) у кольорах меню NFS5: чорне скло, бурштинова рамка й текст.
 * Логіка — як у HT2 (games/ht2/ui/netScreens.ts `connectPanel`).
 */
import { NetPeer, type CloseReason } from './peer';
import { cameraAvailable, qrCanvas, QrScanner } from './qr';

/** Скільки чекати з'єднання після обміну кодами, мс (далі — підказка про Wi-Fi). */
const CONNECT_TIMEOUT = 15000;

const CLOSE_TEXT: Record<CloseReason, string> = {
  bye: 'Друг вийшов із гри.',
  lost: 'Зв’язок із другом втрачено.',
  failed: 'Не вдалося з’єднатися: пристрої мають бути в одній Wi-Fi мережі.',
  version: 'У друга інша версія гри — оновіть обидва пристрої.',
  local: '',
};

const CSS = `
.nfs5-codes { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center;
  background: #0009; font: 600 13px system-ui, sans-serif; color: #fff; }
.nfs5-codes-box { display: flex; flex-direction: column; gap: 8px; max-width: min(96vw, 620px); max-height: 96vh;
  box-sizing: border-box; padding: 10px 14px; background: linear-gradient(#000e, #101828ee); border: 1px solid #ffbb00;
  box-shadow: 0 0 0 1px #0008, 0 6px 30px #000; overflow: auto; }
.nfs5-codes-title { color: #fff; font: 700 17px system-ui, sans-serif; letter-spacing: .02em; text-transform: lowercase; }
.nfs5-codes-sub { color: #ccc; font-weight: 500; }
.nfs5-codes-body { display: flex; gap: 12px; align-items: flex-start; }
.nfs5-codes-qr { flex: none; width: 170px; height: 170px; background: #fff; cursor: zoom-in; }
.nfs5-codes-qr canvas { display: block; width: 100%; height: 100%; image-rendering: pixelated; }
.nfs5-codes-right { display: flex; flex-direction: column; gap: 4px; min-width: 220px; flex: 1; }
.nfs5-codes-right video { width: 100%; height: 130px; object-fit: cover; background: #000; border: 1px solid #ffbb0066; }
.nfs5-codes-right label { color: #ffbb00; text-transform: lowercase; }
.nfs5-codes-right textarea { height: 42px; resize: none; font: 11px monospace; color: #fff; background: #000c;
  border: 1px solid #ffbb0088; padding: 3px; word-break: break-all; }
.nfs5-codes-status { color: #ffbb00; min-height: 1.2em; }
.nfs5-codes-foot { display: flex; gap: 10px; justify-content: flex-end; }
.nfs5-codes button { font: 700 13px system-ui, sans-serif; color: #ffbb00; background: #000; border: 1px solid #ffbb00;
  padding: 5px 16px; text-transform: lowercase; cursor: pointer; }
.nfs5-codes button:active { color: #fff; border-color: #fff; }
.nfs5-codes [hidden] { display: none !important; }
.nfs5-codes-big { position: fixed; inset: 0; z-index: 60; background: #fff; display: flex; align-items: center; justify-content: center; }
.nfs5-codes-big canvas { image-rendering: pixelated; }
@media (max-height: 430px) {
  .nfs5-codes-box { padding: 6px 10px; gap: 4px; }
  .nfs5-codes-qr { width: 150px; height: 150px; }
  .nfs5-codes-right video { height: 96px; }
  .nfs5-codes-right textarea { height: 34px; }
}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(text: string, action: () => void): HTMLButtonElement {
  const b = el('button', '', text);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

/**
 * Панель з'єднання: `host` — запрошення для нового гравця, `join` — приєднання до гри. Повертає з'єднання, коли друг
 * привітався, чи null («скасувати»).
 */
export function connectPanel(name: string, mode: 'host' | 'join'): Promise<NetPeer | null> {
  return new Promise((resolve) => {
    const style = el('style');
    style.textContent = CSS;
    const root = el('div', 'nfs5-codes');
    const box = el('div', 'nfs5-codes-box');
    const title = el('div', 'nfs5-codes-title', mode === 'host' ? 'запросити гравця' : 'приєднатися до гри');
    const sub = el('div', 'nfs5-codes-sub', mode === 'host'
      ? 'Покажіть код другу, потім відскануйте його відповідь'
      : 'Відскануйте код того, хто створив гру, і покажіть йому свій');
    const body = el('div', 'nfs5-codes-body');
    const qrBox = el('div', 'nfs5-codes-qr');
    const right = el('div', 'nfs5-codes-right');
    const video = el('video');
    video.muted = true;
    video.playsInline = true;
    const codes = el('div', 'nfs5-codes-right');
    const own = el('textarea');
    own.readOnly = true;
    own.addEventListener('focus', () => own.select());
    const share = typeof navigator.share === 'function';
    const send = button(share ? 'надіслати' : 'копіювати', () => void sendCode(own, share));
    const friend = el('textarea');
    friend.placeholder = 'вставте код';
    friend.addEventListener('input', () => {
      const v = friend.value.replace(/\s+/g, '').toUpperCase();
      if (v.startsWith('NFS5:') && v.length > 60) void gotCode(v);
    });
    codes.append(el('label', '', 'ваш код:'), own, send, el('label', '', 'код друга:'), friend);
    const status = el('div', 'nfs5-codes-status');
    right.append(video, codes, status);
    body.append(qrBox, right);
    const toggle = button('', () => {
      textMode = !textMode;
      layout();
    });
    const foot = el('div', 'nfs5-codes-foot');
    foot.append(toggle, button('скасувати', () => done(null)));
    box.append(title, sub, body, foot);
    root.append(box);
    document.head.append(style);
    document.body.append(root);
    // Дотики панелі не мають доходити до меню під нею.
    for (const t of ['pointerdown', 'pointerup', 'click', 'wheel']) root.addEventListener(t, (e) => e.stopPropagation());
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') done(null);
    };
    window.addEventListener('keydown', onKey, true);

    const camera = cameraAvailable();
    let textMode = !camera;
    let peer: NetPeer | null = null;
    let scanner: QrScanner | null = null;
    let busy = false;
    let lastBad = '';
    let timeout = 0;
    let closed = false;

    const say = (text: string) => (status.textContent = text);
    const needScan = () => !closed && ((mode === 'host' && !!peer && !busy) || (mode === 'join' && !peer && !busy));
    const updateScan = () => {
      const want = needScan() && !textMode && camera;
      if (want && !scanner) {
        scanner = new QrScanner(video, (c) => void gotCode(c));
        scanner.start().catch((e: unknown) => {
          scanner?.stop();
          scanner = null;
          textMode = true;
          layout();
          say(`${cameraError(e)} — обміняйтеся кодами текстом.`);
        });
      } else if (!want && scanner) {
        scanner.stop();
        scanner = null;
      }
    };
    const layout = () => {
      qrBox.hidden = !qrBox.firstChild;
      video.hidden = textMode || !needScan();
      codes.hidden = !textMode;
      friend.disabled = !needScan();
      toggle.hidden = !camera;
      toggle.textContent = textMode ? 'камера' : 'код текстом';
      updateScan();
    };
    // Дотик до QR-коду — на весь екран (більші клітинки — камера друга читає з більшої відстані).
    qrBox.title = 'Торкніться — більше';
    qrBox.addEventListener('click', () => own.value && showBigQr(own.value));
    const showCode = (code: string) => {
      qrBox.replaceChildren(qrCanvas(code, 340));
      own.value = code;
    };
    const done = (v: NetPeer | null) => {
      if (closed) return;
      closed = true;
      clearTimeout(timeout);
      scanner?.stop();
      scanner = null;
      if (!v) peer?.close();
      window.removeEventListener('keydown', onKey, true);
      root.remove();
      style.remove();
      resolve(v);
    };
    const watch = (p: NetPeer) => {
      p.events = {
        onReady: () => done(p),
        onClose: (reason) => {
          if (p !== peer) return;
          peer = null;
          busy = false;
          if (reason !== 'local') say(CLOSE_TEXT[reason] || 'З’єднання закрито.');
          if (mode === 'host') void startHost();
          else layout();
        },
      };
    };
    const connecting = () => {
      say('З’єднуємо…');
      timeout = window.setTimeout(() => say('Не з’єднується. Перевірте, що обидва пристрої в одній Wi-Fi мережі, і спробуйте ще раз.'), CONNECT_TIMEOUT);
    };
    const startHost = async () => {
      busy = true;
      say('Готуємо запрошення…');
      layout();
      try {
        const r = await NetPeer.host(name);
        if (closed) return r.peer.close();
        peer = r.peer;
        watch(peer);
        showCode(r.code);
        busy = false;
        say(textMode ? 'Надішліть код другу й вставте його відповідь.' : 'Покажіть код другу (дотик — більше), потім наведіть камеру на його відповідь.');
      } catch (e) {
        say(`Помилка: ${e instanceof Error ? e.message : String(e)}`);
        busy = false;
      }
      layout();
    };
    /** Розпізнаний код (камера чи текст): для господаря — відповідь друга, для гостя — запрошення. */
    const gotCode = async (code: string) => {
      if (busy || code === lastBad || !needScan()) return;
      busy = true;
      layout();
      try {
        if (mode === 'host' && peer) {
          await peer.accept(code);
          if (closed) return;
          connecting();
        } else if (mode === 'join') {
          say('Готуємо відповідь…');
          const r = await NetPeer.join(name, code);
          if (closed) return r.peer.close();
          peer = r.peer;
          watch(peer);
          showCode(r.code);
          say(textMode ? 'Надішліть цей код другу.' : 'Покажіть цей код другу (дотик — більше).');
          connecting();
        }
      } catch (e) {
        if (closed) return;
        lastBad = code;
        busy = false;
        say(e instanceof Error ? e.message : String(e));
      }
      layout();
    };
    if (mode === 'host') void startHost();
    else {
      say(textMode ? 'Вставте код друга, що створив гру.' : 'Наведіть камеру на QR-код друга, що створив гру.');
      layout();
    }
  });
}

function showBigQr(code: string): void {
  const back = el('div', 'nfs5-codes-big');
  const side = Math.floor(Math.min(window.innerWidth, window.innerHeight) * 0.94);
  const c = qrCanvas(code, side * Math.min(2, window.devicePixelRatio || 1));
  c.style.width = c.style.height = `${side}px`;
  back.append(c);
  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    back.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  back.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });
  window.addEventListener('keydown', onKey, true);
  document.body.append(back);
}

/** Помилка камери (getUserMedia) — українською. */
function cameraError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Немає дозволу на камеру';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Камеру не знайдено';
  if (name === 'NotReadableError' || name === 'AbortError') return 'Камера зайнята іншою програмою';
  return 'Камера недоступна';
}

async function sendCode(area: HTMLTextAreaElement, share: boolean): Promise<void> {
  const text = area.value;
  if (!text) return;
  if (share) {
    await navigator.share({ text }).catch(() => {});
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    area.focus();
    area.select();
    document.execCommand('copy');
  }
}
