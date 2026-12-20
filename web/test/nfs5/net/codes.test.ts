import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import qrcode from 'qrcode-generator';
import { codeError } from '../../../src/games/nfs5/net/codes';
import { codesLayout, type Box, type Insets } from '../../../src/games/nfs5/net/codesLayout';
import { scanSquare } from '../../../src/games/nfs5/net/qr';
import { encodeSignal, type Signal } from '../../../src/games/nfs5/net/signal';

const signal = (kind: 'offer' | 'answer'): Signal => ({
  kind, setup: kind === 'offer' ? 'actpass' : 'active', ufrag: 'Ab3D', pwd: 'x9y8z7w6v5u4t3s2r1q0p0o9',
  fingerprint: Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 255),
  candidates: [{ type: 'host', address: '192.168.1.23', port: 54322 }, { type: 'host', address: '6d3c1b2e-8f6a-4c11-9d1e-0a2b3c4d5e6f.local', port: 54321 }],
});
const OFFER = encodeSignal(signal('offer'));
const ANSWER = encodeSignal(signal('answer'));

const inside = (a: Box, x0: number, y0: number, x1: number, y1: number) =>
  a.x >= x0 && a.y >= y0 && a.x + a.w <= x1 && a.y + a.h <= y1;

describe('розкладка панелі з’єднання NFS5', () => {
  it('ландшафт — квадрат на всю висоту, портрет — на всю ширину', () => {
    for (const [w, h] of [[812, 375], [667, 375], [932, 430], [1920, 1080]] as const) {
      const l = codesLayout(w, h, [0, 0, 0, 0]);
      expect(l.portrait).toBe(false);
      expect(l.square).toEqual({ x: 0, y: 0, w: h, h });
    }
    for (const [w, h] of [[375, 812], [375, 667], [430, 932]] as const) {
      const l = codesLayout(w, h, [0, 0, 0, 0]);
      expect(l.portrait).toBe(true);
      expect(l.square).toEqual({ x: 0, y: 0, w, h: w });
    }
  });

  it('текст і код — поза вирізом і смугою «додому», без накладання на квадрат', () => {
    const cases: [number, number, Insets][] = [
      [812, 375, [0, 0, 21, 47]], [812, 375, [0, 47, 21, 0]], [375, 812, [47, 0, 34, 0]], [667, 375, [0, 0, 0, 0]],
      [375, 667, [0, 0, 0, 0]], [1000, 900, [0, 0, 0, 0]], [900, 1000, [0, 0, 0, 0]],
    ];
    for (const [w, h, ins] of cases) {
      const [t, r, b, l] = ins;
      const lay = codesLayout(w, h, ins);
      expect(inside(lay.side, l, t, w - r, h - b)).toBe(true);
      expect(inside(lay.code, l, t, w - r, h - b)).toBe(true);
      expect(lay.code.w).toBe(lay.code.h);
      if (lay.portrait) expect(lay.side.y).toBeGreaterThanOrEqual(lay.square.y + lay.square.h);
      else expect(lay.side.x).toBeGreaterThanOrEqual(lay.square.x + lay.square.w);
      expect(lay.side.w).toBeGreaterThanOrEqual(225);
      expect(lay.side.h).toBeGreaterThanOrEqual(240);
    }
  });
});

describe('перевірка коду кроку', () => {
  it('приймає код потрібної сторони, решту пояснює', () => {
    expect(codeError(OFFER, 'join')).toBeNull();
    expect(codeError(ANSWER, 'host')).toBeNull();
    expect(codeError(ANSWER, 'join')).toMatch(/відповідь гравця/);
    expect(codeError(OFFER, 'host')).toMatch(/запрошення/);
    expect(codeError('HT2:ABCDEF', 'join')).toBe('Це код іншої гри');
    expect(codeError('https://example.com', 'join')).toBe('Це не код мережевої гри');
    expect(codeError(OFFER.slice(0, -6), 'join')).toBe('Код пошкоджено');
  });
});

// ——— Розпізнавання: синтетичний кадр камери з QR різного розміру, нахилу й місця ———

const qr = (() => {
  const q = qrcode(0, 'L');
  q.addData(OFFER, 'Alphanumeric');
  q.make();
  return q;
})();

/** Яскравість кадру в точці (частки меншої сторони від центру): QR розміром size, повернутий на rot, нахилений на tilt. */
function scene(u: number, v: number, size: number, rot: number, tilt: number, dx: number): number {
  const X = u - dx;
  const c = Math.cos(rot), s = Math.sin(rot);
  const px = X * c + v * s, py0 = -X * s + v * c;
  // Площина, нахилена навколо горизонтальної осі: перспектива з відстані 2.
  const py = py0 / (Math.cos(tilt) - (py0 * Math.sin(tilt)) / 2);
  const ppx = px * (1 + (py * Math.sin(tilt)) / 2);
  const n = qr.getModuleCount() + 8;
  const mx = Math.floor((ppx / size + 0.5) * n) - 4, my = Math.floor((py / size + 0.5) * n) - 4;
  if (mx < -4 || my < -4 || mx >= n - 4 || my >= n - 4) return 70;
  const m = n - 8;
  return mx >= 0 && my >= 0 && mx < m && my < m && qr.isDark(my, mx) ? 35 : 225;
}

type Pose = [size: number, rot: number, tilt: number, dx: number];

/** Квадрат посередині кадру камери (сторона short, згладжений 2×2). */
function camera(short: number, q: Pose): Float32Array {
  const frame = new Float32Array(short * short);
  for (let y = 0; y < short; y++)
    for (let x = 0; x < short; x++) {
      let a = 0;
      for (const oy of [0.25, 0.75]) for (const ox of [0.25, 0.75]) a += scene((x + ox) / short - 0.5, (y + oy) / short - 0.5, ...q);
      frame[y * short + x] = a / 4;
    }
  return frame;
}

/** Квадрат side, зменшений до size з лінійним згладжуванням, як drawImage → jsQR. */
function reads(frame: Float32Array, { side, size }: { side: number; size: number }): boolean {
  const short = Math.sqrt(frame.length);
  const off = (short - side) / 2;
  const at = (x: number, y: number) => frame[Math.max(0, Math.min(short - 1, y)) * short + Math.max(0, Math.min(short - 1, x))];
  const px = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const fx = off + ((x + 0.5) * side) / size - 0.5, fy = off + ((y + 0.5) * side) / size - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const g = (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
      px.set([g, g, g, 255], (y * size + x) * 4);
    }
  return jsQR(px, size, size, { inversionAttempts: 'dontInvert' })?.data === OFFER;
}

describe('розпізнавання QR камерою', () => {
  it('сканується весь видимий квадрат, густина пікселів — не менша за попередню', () => {
    for (const [w, h] of [[640, 480], [480, 640], [1280, 720], [1920, 1080]] as const) {
      const s = scanSquare(w, h);
      const side = Math.min(w, h);
      expect(s).toMatchObject({ x: (w - side) / 2, y: (h - side) / 2, side });
      const before = Math.round(Math.min(400, side * 0.8)) / (side * 0.8);
      expect(s.size / s.side).toBeGreaterThanOrEqual(before - 1e-9);
    }
  });

  it('читає не менше, ніж до зміни, на кодах різного розміру, повороту й нахилу', () => {
    const before = (short: number) => ({ side: short * 0.8, size: Math.round(Math.min(400, short * 0.8)) });
    let was = 0, now = 0, all = 0;
    const lost: string[] = [];
    for (const short of [480, 720])
      for (const size of [0.25, 0.35, 0.5, 0.65, 0.78, 0.95])
        for (const rot of short === 480 ? [0, 0.15, 0.5] : [0.15])
          for (const tilt of [0, 0.35, 0.6]) {
            const frame = camera(short, [size, rot, tilt, 0]);
            const a = reads(frame, before(short)), b = reads(frame, scanSquare(1280, short));
            all++;
            was += +a;
            now += +b;
            if (a && !b) lost.push(`${short}: ${size} ${rot} ${tilt}`);
          }
    console.info(`QR: було ${was}, стало ${now} з ${all}; втрачено: ${lost.join('; ') || 'нічого'}`);
    expect(now).toBeGreaterThanOrEqual(was);
    expect(lost.length).toBeLessThanOrEqual(2);
    // Код скраю видимого квадрата: раніше — поза зоною сканування.
    const edge = camera(480, [0.5, 0, 0, 0.24]);
    expect(reads(edge, before(480))).toBe(false);
    expect(reads(edge, scanSquare(640, 480))).toBe(true);
  }, 60000);
});
