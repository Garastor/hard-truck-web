/**
 * Камери повтору (`Track/<траса>_cameras.scn`, клас «Replay Camera» `0x469230`, перемикання `0x413b80`;
 * re/notes/nfs5/drive.md «Повтори»): елементи CAMERA (точка, матриця, рядок `1 1 <режим> … <FOV> 0.6`) і TRIGGER
 * («Replay Camera Trigger»: відрізок поперек дороги — два кінці; поле 11 першого рядка — номер елемента камери).
 * Машина перетинає відрізок — камера змінюється на камеру тригера.
 * ГІПОТЕЗИ: камера завжди дивиться на машину (прапорець фіксованої орієнтації не розібрано); стартова — найближча
 * до машини (в оригіналі — перша з типом напрямку траси).
 */
import { parseScn } from '../formats/trackData';

export interface ReplayCamera {
  /** Точка камери в системі порту (z дзеркально до `.scn`). */
  pos: [number, number, number];
  /** Кут огляду, ° (по вертикалі, як three.js — ГІПОТЕЗА). */
  fov: number;
  label: string;
}

export interface ReplayTrigger {
  a: [number, number];
  b: [number, number];
  /** Номер камери в `cameras`. */
  camera: number;
}

export interface ReplayCameraSet {
  cameras: ReplayCamera[];
  triggers: ReplayTrigger[];
}

export function parseReplayCameras(text: string): ReplayCameraSet {
  const els = parseScn(text);
  const cameras: ReplayCamera[] = [];
  const byElement = new Map<number, number>();
  els.forEach((e, i) => {
    if (e.kind !== 'CAMERA') return;
    const fov = e.lines[1]?.[7];
    byElement.set(i, cameras.length);
    cameras.push({ pos: [e.pos.x, e.pos.y, -e.pos.z], fov: Number.isFinite(fov) && fov! > 5 ? fov! : 45, label: e.label });
  });
  const triggers: ReplayTrigger[] = [];
  for (const e of els) {
    if (e.kind !== 'TRIGGER') continue;
    const cam = byElement.get(e.lines[0]?.[11] ?? -1);
    const ends = e.lines[1];
    if (cam === undefined || !ends || ends.length < 6) continue;
    triggers.push({ a: [ends[0], -ends[2]], b: [ends[3], -ends[5]], camera: cam });
  }
  return { cameras, triggers };
}

/** Найбільша відстань камери до машини, м (далі — найближча камера; в оригіналі такого немає). */
export const REPLAY_CAM_FAR = 150;

/** Вибір камери: стежить за перетином тригерів однією машиною (x, z порту). */
export class ReplayCameraDirector {
  current = -1;
  private side: number[] = [];
  constructor(readonly set: ReplayCameraSet) {}

  /** Найближча до точки камера (старт, перемотування). */
  nearest(x: number, y: number, z: number): number {
    let best = -1;
    let bd = Infinity;
    this.set.cameras.forEach((c, i) => {
      const d = (c.pos[0] - x) ** 2 + (c.pos[1] - y) ** 2 + (c.pos[2] - z) ** 2;
      if (d < bd) [bd, best] = [d, i];
    });
    return best;
  }

  update(x: number, y: number, z: number): ReplayCamera | null {
    if (!this.set.cameras.length) return null;
    if (this.current < 0) this.current = this.nearest(x, y, z);
    this.set.triggers.forEach((t, i) => {
      const dx = t.b[0] - t.a[0], dz = t.b[1] - t.a[1];
      const px = x - t.a[0], pz = z - t.a[1];
      const s = Math.sign(dx * pz - dz * px);
      const len2 = dx * dx + dz * dz || 1;
      const u = (px * dx + pz * dz) / len2;
      const prev = this.side[i];
      this.side[i] = s;
      // Перетин відрізка (з запасом 20 % на краях — машина може йти узбіччям).
      if (prev !== undefined && s !== 0 && prev !== 0 && s !== prev && u > -0.2 && u < 1.2) this.current = t.camera;
    });
    // Запобіжник порту: тригер пропущено (машина далі REPLAY_CAM_FAR) — найближча камера.
    const c = this.set.cameras[this.current];
    if (c && (c.pos[0] - x) ** 2 + (c.pos[2] - z) ** 2 > REPLAY_CAM_FAR ** 2) this.current = this.nearest(x, y, z);
    return this.set.cameras[this.current] ?? null;
  }

  /** Скинути стан (перемотування на початок). */
  reset(): void {
    this.current = -1;
    this.side = [];
  }
}
