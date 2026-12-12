/**
 * Тестова вкладка без звуку (dev): `?mute` в адресі або `ht.mute` у sessionStorage (оболонка запам'ятовує `?mute` на
 * всю сесію вкладки, app/main.ts) — тоді й переходи меню ↔ заїзд без `&mute` мовчать.
 *
 * Звук NFS5 створюють кілька модулів (меню, музика, ролики, двигун, мова, сирена, удари), і не всі перевіряли `mute`.
 * Тому вимикаємо на рівні браузера: кожен AudioContext одразу призупинено, а `resume` нічого не робить; відео й
 * аудіо-елементи — з `muted`. Лише для dev — у збірці гравця нічого не змінюється.
 */
export function devMuted(): boolean {
  if (!import.meta.env.DEV || typeof location === 'undefined') return false;
  if (new URLSearchParams(location.search).has('mute')) return true;
  try {
    return sessionStorage.getItem('ht.mute') === '1';
  } catch {
    return false;
  }
}

let applied = false;

/** Вмикає беззвучність для всієї сторінки, якщо вкладка тестова. Викликати на старті гри. */
export function applyDevMute(): void {
  if (applied || !devMuted()) return;
  applied = true;
  try {
    sessionStorage.setItem('ht.mute', '1');
  } catch {
    /* приватний режим */
  }
  const Base = window.AudioContext;
  if (Base) {
    const Muted = class extends Base {
      constructor(opts?: AudioContextOptions) {
        super(opts);
        void super.suspend();
      }
      override resume(): Promise<void> {
        return Promise.resolve();
      }
    };
    window.AudioContext = Muted;
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    this.muted = true;
    return play.call(this);
  };
}
