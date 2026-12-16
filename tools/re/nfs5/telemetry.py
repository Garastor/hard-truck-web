"""Телеметрія запущеного Porsche.exe (NFS: Porsche Unleashed, образ 2012 без ASLR): лише ЧИТАННЯ памʼяті процесу
(ReadProcessMemory), нічого не змінює. Адреси й поля — з реверсу (re/notes/nfs5/drive.md, «Пам'ять: машина гравця»).

    python -I tools/re/nfs5/telemetry.py info                     # один знімок машини гравця
    python -I tools/re/nfs5/telemetry.py record SECS OUT.csv [--hz 64]
    python -I tools/re/nfs5/telemetry.py auto [ТЕКА]              # чекає гру й заїзд, пише CSV кожного заїзду до виходу;
                                                                  # знімки вікна гри кожні 4 с — у ТЕКА/shots
    python -I tools/re/nfs5/telemetry.py analyze OUT.csv          # розгін, перемикання, гальмування, бічні прискорення

Машина гравця: car = *(u32*)(0x5e8e2c + 4·*(u32*)0x65741c). Поза заїздом вказівник нульовий чи сміття — тоді чекаємо.
Записи — за замовчуванням у re/telemetry/nfs5/ (не в git).
"""
import csv
import ctypes
import ctypes.wintypes
import math
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import procmem  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# Оригінал (Porsche.exe, 2012) і nfs5.exe сучасного патча 3.5 (config.exe, nfs5.ini) — та сама розкладка памʼяті:
# усі адреси нижче трапляються в обох образах однакову кількість разів.
EXES = (b"porsche.exe", b"nfs5.exe")


def running_exe():
    return next((e for e in EXES if procmem.find_pid(e)), None)


CARS = 0x5E8E2C
PLAYER = 0x65741C
TICK = 0x606AC4
G_THROTTLE, G_BRAKE = 0x628FB0, 0x628FAC
CAR_SIZE = 0x1130  # до черги подій ударів +0x1110…0x1120 включно
TRACK_NAME = 0x657444  # назва траси, рядок (0x416170 порівнює з "skidpad")
NCARS = 0x5E8AE8  # кількість машин гонки в масиві CARS (0x417010)
WHEELS = 0x7B8
WHEEL_STRIDE = 0xC4
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

# Поля обʼєкта машини: назва, зсув, формат struct.
FIELDS = [
    ("x", 0x330, "f"), ("y", 0x334, "f"), ("z", 0x338, "f"),
    ("vx", 0x33C, "f"), ("vy", 0x340, "f"), ("vz", 0x344, "f"),
    ("speed", 0x35C, "f"),
    # Орієнтація кузова (праворуч, вгору, вперед) — крен і тангаж рахує analyze; re/notes/nfs5/drive.md «Пам'ять».
    ("rt_x", 0x364, "f"), ("rt_y", 0x368, "f"), ("rt_z", 0x36C, "f"),
    ("up_x", 0x370, "f"), ("up_y", 0x374, "f"), ("up_z", 0x378, "f"),
    ("fwd_x", 0x37C, "f"), ("fwd_y", 0x380, "f"), ("fwd_z", 0x384, "f"),
    ("av_x", 0x388, "f"), ("yaw_rate", 0x38C, "f"), ("av_z", 0x390, "f"),
    # Точки коліс (4×vec3, опущені на f56) — стиснення підвіски; стан тангажу dc4 і крену dc8 («Вертикаль»).
    ("p0_x", 0x1DC, "f"), ("p0_y", 0x1E0, "f"), ("p0_z", 0x1E4, "f"),
    ("p1_x", 0x1E8, "f"), ("p1_y", 0x1EC, "f"), ("p1_z", 0x1F0, "f"),
    ("p2_x", 0x1F4, "f"), ("p2_y", 0x1F8, "f"), ("p2_z", 0x1FC, "f"),
    ("p3_x", 0x200, "f"), ("p3_y", 0x204, "f"), ("p3_z", 0x208, "f"),
    ("pitch_s", 0xDC4, "f"), ("roll_s", 0xDC8, "f"),
    ("boost", 0x54C, "f"),
    ("sum_lat", 0xD4C, "f"), ("sum_long", 0xD54, "f"),
    ("v_lat", 0xD58, "f"), ("v_fwd", 0xD60, "f"),
    ("throttle_b", 0xD7C, "B"), ("brake_b", 0xD7D, "B"),
    ("gear_req", 0xD7E, "b"), ("gear", 0xD82, "b"), ("shift_dir", 0xD83, "b"), ("shift_cnt", 0xD84, "b"),
    ("handbrake", 0xD85, "B"),
    ("steer_in", 0xD90, "i"), ("steer", 0xD94, "i"),
    ("rpm", 0xDB4, "f"), ("spin", 0xDB8, "i"), ("slip", 0xDC0, "f"),
    ("cut", 0x548, "i"),
    # Удари й пошкодження (re/notes/nfs5/drive.md «Пошкодження», «Удар машини», «Удари об стіни»): 10 зон 0…100,
    # сила останнього удару, ознака дотику 0x428, індекс звуку 0x438, маса (кг/128), півгабарити коробки, черга подій
    # ударів +0x1110…0x1120 (сирі u32; розкладку подій не розібрано).
    *[(f"z{i}", 0x4E4 + 4 * i, "f") for i in range(10)],
    ("force", 0x430, "f"), ("f428", 0x428, "f"), ("snd", 0x438, "I"),
    ("mass", 0x354, "f"), ("hx", 0x3A8, "f"), ("hy", 0x3AC, "f"), ("hz", 0x3B0, "f"),
    *[(f"ev{i}", 0x1110 + 4 * i, "I") for i in range(5)],
]
# Інші машини гонки (суперники) — до OPP_SLOTS у порядку масиву, без гравця: стан для ударів машина–машина.
OPP_SLOTS = 3
OPP_FIELDS = [("x", 0x330, "f"), ("y", 0x334, "f"), ("z", 0x338, "f"),
              ("vx", 0x33C, "f"), ("vy", 0x340, "f"), ("vz", 0x344, "f"),
              ("fwd_x", 0x37C, "f"), ("fwd_y", 0x380, "f"), ("fwd_z", 0x384, "f"),
              ("av_x", 0x388, "f"), ("yaw_rate", 0x38C, "f"), ("av_z", 0x390, "f"),
              ("force", 0x430, "f"), ("mass", 0x354, "f"), ("z1", 0x4E8, "f"), ("z5", 0x4F8, "f")]
WHEEL_FIELDS = [("surf", 0x8C, "B"), ("lat", 0x90, "f"), ("long", 0x98, "f"), ("req", 0xA8, "f"),
                ("lim", 0xAC, "f"), ("angle", 0xB4, "f"), ("slip", 0xB8, "f"), ("lock", 0xBC, "B")]
# Камера виду 0 (глобальна, 0x463c30/0x465790; re/notes/nfs5/drive.md «Камера»): позиція, відстаючий зсув камера −
# машина, осі (праворуч, вгору, вперед), FOV (півкут, °), режим (i16) і кут голови (i16, °).
CAM_FIELDS = [
    ("cam_x", 0x627EA4, "f"), ("cam_y", 0x627EA8, "f"), ("cam_z", 0x627EAC, "f"),
    ("cam_ox", 0x627E88, "f"), ("cam_oy", 0x627E8C, "f"), ("cam_oz", 0x627E90, "f"),
    ("cam_rt_x", 0x627EFC, "f"), ("cam_rt_y", 0x627F00, "f"), ("cam_rt_z", 0x627F04, "f"),
    ("cam_up_x", 0x627F08, "f"), ("cam_up_y", 0x627F0C, "f"), ("cam_up_z", 0x627F10, "f"),
    ("cam_fwd_x", 0x627F14, "f"), ("cam_fwd_y", 0x627F18, "f"), ("cam_fwd_z", 0x627F1C, "f"),
    ("cam_fov", 0x627ED8, "f"), ("cam_mode", 0x627F3C, "h"), ("cam_head", 0x627F46, "h"),
]
CAM_BASE = 0x627E88
CAM_SIZE = 0x627F48 - CAM_BASE
# Сирий стан клавіатури (для повтору керування в порту): біт i — клавіша KEYS[i] натиснута.
KEYS = [("up", 0x26), ("down", 0x28), ("left", 0x25), ("right", 0x27), ("space", 0x20),
        ("a", 0x41), ("z", 0x5A), ("q", 0x51), ("w", 0x57), ("s", 0x53), ("d", 0x44),
        ("shift", 0x10), ("ctrl", 0x11), ("x", 0x58), ("c", 0x43), ("e", 0x45)]


def keys_mask():
    g = ctypes.windll.user32.GetAsyncKeyState
    m = 0
    for i, (_, vk) in enumerate(KEYS):
        if g(vk) & 0x8000:
            m |= 1 << i
    return m


COLUMNS = ["t", "tick", "track", "keys", "throttle", "brake"] + [f[0] for f in FIELDS] + [
    f"w{i}_{n}" for i in range(4) for n, _, _ in WHEEL_FIELDS] + [f[0] for f in CAM_FIELDS] + ["ncars"] + [
    f"o{k}_{n}" for k in range(OPP_SLOTS) for n, _, _ in OPP_FIELDS]


class Proc(procmem.Proc):
    def __init__(self):
        super().__init__(running_exe() or EXES[0], "Porsche.exe / nfs5.exe")

    def u32(self, addr):
        b = self.read(addr, 4)
        return struct.unpack("<I", b)[0] if b and len(b) == 4 else None

    def f32(self, addr):
        b = self.read(addr, 4)
        return struct.unpack("<f", b)[0] if b and len(b) == 4 else None

    def player_car(self):
        idx = self.u32(PLAYER)
        if idx is None or idx > 16:
            return None
        car = self.u32(CARS + 4 * idx)
        if not car or car < 0x10000 or car > 0x7FFF0000:
            return None
        # Перевірка: передача −1…8, оберти 0…20000, швидкість скінченна.
        raw = self.read(car, CAR_SIZE)
        if not raw or len(raw) < CAR_SIZE:
            return None
        rpm = struct.unpack_from("<f", raw, 0xDB4)[0]
        gear = struct.unpack_from("<b", raw, 0xD82)[0]
        sp = struct.unpack_from("<f", raw, 0x35C)[0]
        if not (0 <= gear <= 8 and math.isfinite(rpm) and -1 <= rpm < 20000 and math.isfinite(sp) and abs(sp) < 200):
            return None
        return car


def sample(p, car, t0):
    raw = p.read(car, CAR_SIZE)
    if not raw or len(raw) < CAR_SIZE:
        return None
    nm = p.read(TRACK_NAME, 32) or b""
    row = {"t": round(time.perf_counter() - t0, 4), "tick": p.u32(TICK), "track": nm.split(b"\0")[0].decode("latin-1"),
           "keys": keys_mask(),
           "throttle": p.f32(G_THROTTLE), "brake": p.f32(G_BRAKE)}
    for name, off, fmt in FIELDS:
        row[name] = struct.unpack_from("<" + fmt, raw, off)[0]
    for i in range(4):
        base = WHEELS + i * WHEEL_STRIDE
        for name, off, fmt in WHEEL_FIELDS:
            row[f"w{i}_{name}"] = struct.unpack_from("<" + fmt, raw, base + off)[0]
    cam = p.read(CAM_BASE, CAM_SIZE)
    for name, addr, fmt in CAM_FIELDS:
        ok = cam and len(cam) == CAM_SIZE
        row[name] = struct.unpack_from("<" + fmt, cam, addr - CAM_BASE)[0] if ok else None
    n = p.u32(NCARS)
    row["ncars"] = n
    k = 0
    for i in range(min(n or 0, 8)):
        o = p.u32(CARS + 4 * i)
        if k >= OPP_SLOTS or not o or o == car or o < 0x10000 or o > 0x7FFF0000:
            continue
        ob = p.read(o, 0x500)
        if not ob or len(ob) < 0x500:
            continue
        for name, off, fmt in OPP_FIELDS:
            row[f"o{k}_{name}"] = struct.unpack_from("<" + fmt, ob, off)[0]
        k += 1
    return row


def cmd_info(p):
    car = p.player_car()
    if not car:
        sys.exit("Машини гравця не знайдено (меню чи інша версія exe?)")
    r = sample(p, car, time.perf_counter())
    print(f"машина 0x{car:08x}, тік {r['tick']}")
    for k in COLUMNS[1:]:
        v = r.get(k)
        print(f"  {k:12s} {v:.4f}" if isinstance(v, float) else f"  {k:12s} {v}")


class Shots:
    """Знімки вікна гри (світло, туман, ефекти) у теку запису: лише клієнтська частина вікна, якщо воно не згорнуте."""

    def __init__(self, pid, folder, every):
        self.pid, self.folder, self.every, self.next = pid, folder, every, 0.0
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            pass

    def _hwnd(self):
        u = ctypes.windll.user32
        found = []
        proto = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

        def cb(h, _):
            pid = ctypes.c_ulong()
            u.GetWindowThreadProcessId(h, ctypes.byref(pid))
            if pid.value == self.pid and u.IsWindowVisible(h) and not u.IsIconic(h):
                found.append(h)
            return True
        u.EnumWindows(proto(cb), 0)

        def area(h):
            r = ctypes.wintypes.RECT()
            u.GetClientRect(h, ctypes.byref(r))
            return r.right * r.bottom
        return max(found, key=area) if found else None  # найбільше вікно процесу — вікно гри

    def tick(self, tag):
        if self.every <= 0 or time.perf_counter() < self.next:
            return
        self.next = time.perf_counter() + self.every
        h = self._hwnd()
        u = ctypes.windll.user32
        # знімок бере пікселі екрана: якщо поверх гри інше вікно (Claude, провідник), вийде воно — пропускаємо
        if not h or u.GetForegroundWindow() != h:
            return
        r = ctypes.wintypes.RECT()
        u.GetClientRect(h, ctypes.byref(r))
        pt = ctypes.wintypes.POINT(0, 0)
        u.ClientToScreen(h, ctypes.byref(pt))
        if r.right < 64 or r.bottom < 64:
            return
        try:
            from PIL import ImageGrab
            img = ImageGrab.grab((pt.x, pt.y, pt.x + r.right, pt.y + r.bottom), all_screens=True)
            os.makedirs(self.folder, exist_ok=True)
            img.convert("RGB").save(os.path.join(self.folder, f"{time.strftime('%Y%m%d-%H%M%S')}-{tag}.jpg"), quality=88)
        except Exception as e:
            print(f"знімок не вдався: {e}")


def record(p, car, secs, out, hz, shots=None):
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    t0 = time.perf_counter()
    n = 0
    # Пауза гри (Esc чи вікно без фокуса — NFS5 тоді зупиняє тіки): рядки з тим самим тіком не пишемо, у журнал — одна
    # позначка на початок і кінець паузи (інакше запис годинами повторює той самий рядок).
    last_tick, last_change, paused = None, t0, False
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, COLUMNS)
        w.writeheader()
        next_t = t0
        while secs <= 0 or time.perf_counter() - t0 < secs:
            if p.player_car() != car:
                break  # заїзд скінчився
            r = sample(p, car, t0)
            if not r:
                break
            now = time.perf_counter()
            if r["tick"] != last_tick:
                if paused:
                    print(f"  пауза скінчилась на {now - t0:.1f} с", flush=True)
                last_tick, last_change, paused = r["tick"], now, False
            elif now - last_change > 1.0:
                if not paused:
                    print(f"  гра на паузі з {last_change - t0:.1f} с (тік {last_tick} не змінюється)", flush=True)
                    paused = True
                next_t += 1 / hz
                time.sleep(max(0, next_t - time.perf_counter()))
                continue
            w.writerow({k: (round(v, 5) if isinstance(v, float) else v) for k, v in r.items()})
            if shots:
                shots.tick(os.path.splitext(os.path.basename(out))[0])
            n += 1
            next_t += 1 / hz
            time.sleep(max(0, next_t - time.perf_counter()))
    print(f"{out}: {n} рядків, {time.perf_counter() - t0:.1f} с", flush=True)


def cmd_record(p, secs, out, hz=32):
    car = p.player_car()
    if not car:
        sys.exit("Машини гравця не знайдено — почніть заїзд")
    record(p, car, float(secs), out, hz)


def cmd_auto(folder=None, hz=64, shot_every=4.0):
    folder = folder or os.path.join(ROOT, "re", "telemetry", "nfs5")
    print("Чекаю Porsche.exe чи nfs5.exe… (Ctrl+C — стоп)", flush=True)
    shots = None
    p = None
    while True:
        if p is None:
            if not running_exe():
                time.sleep(1)
                continue
            p = Proc()
            shots = Shots(p.pid, os.path.join(folder, "shots"), shot_every)
            print(f"гра знайдена, PID {p.pid}; чекаю заїзд", flush=True)
        if not running_exe():
            print("гра закрита", flush=True)
            return
        car = p.player_car()
        if not car:
            shots.tick("menu")
            time.sleep(0.5)
            continue
        name = time.strftime("%Y%m%d-%H%M%S")
        print(f"заїзд почато: {name}", flush=True)
        record(p, car, 0, os.path.join(folder, f"{name}.csv"), hz, shots)


def load(path):
    with open(path, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        for k, v in r.items():
            try:
                r[k] = float(v)
            except (TypeError, ValueError):
                pass
    return rows


def cmd_analyze(path):
    rows = load(path)
    if not rows:
        sys.exit("порожньо")
    print(f"{path}: {len(rows)} рядків, {rows[-1]['t']:.1f} с; найбільша швидкість "
          f"{max(r['v_fwd'] for r in rows) * 3.6:.1f} км/год, оберти до {max(r['rpm'] for r in rows):.0f}")
    # Розгін: з місця (v < 1) на повному газі (≥ 250) — час до 50/100/150/200 км/год.
    marks = [50, 100, 150, 200, 250]
    i = 0
    while i < len(rows):
        if abs(rows[i]["v_fwd"]) < 1 and rows[i]["throttle_b"] >= 250:
            t0 = rows[i]["t"]
            got = {}
            j = i
            while j < len(rows) and rows[j]["throttle_b"] >= 200:
                kmh = rows[j]["v_fwd"] * 3.6
                for m in marks:
                    if m not in got and kmh >= m:
                        got[m] = rows[j]["t"] - t0
                j += 1
            if got:
                print("розгін з t=%.1f: " % t0 + ", ".join(f"0–{m} за {s:.2f} с" for m, s in got.items()))
            i = j
        i += 1
    # Перемикання: передача, швидкість, оберти до й після.
    print("перемикання (передача гри: 0 R, 1 N, 2 = 1-а):")
    for a, b in zip(rows, rows[1:]):
        if a["gear"] != b["gear"]:
            print(f"  t={b['t']:.2f} {int(a['gear'])}→{int(b['gear'])} {a['v_fwd'] * 3.6:.1f} км/год, "
                  f"оберти {a['rpm']:.0f}→{b['rpm']:.0f}, газ {int(a['throttle_b'])}, лічильник {int(b['shift_cnt'])}")
    # Гальмування: сповільнення на повному гальмі (≥ 250) зі швидкості > 10 м/с.
    dec = []
    for a, b in zip(rows, rows[1:]):
        dt = b["t"] - a["t"]
        if dt > 0 and a["brake_b"] >= 250 and a["v_fwd"] > 10:
            dec.append((a["v_fwd"] - b["v_fwd"]) / dt)
    if dec:
        dec.sort()
        print(f"гальмування: медіана {dec[len(dec) // 2]:.2f} м/с², найбільше {dec[-1]:.2f} ({len(dec)} зразків)")
    # Бічне прискорення v·ω і кут ковзання.
    lat = [abs(r["v_fwd"] * r["yaw_rate"]) for r in rows if r["v_fwd"] > 10]
    if lat:
        lat.sort()
        print(f"v·ω (ω — у одиницях гри): 95-й процентиль {lat[int(len(lat) * 0.95)]:.2f}")
    print("межі зчеплення коліс (медіана): " + ", ".join(
        f"{n} {sorted(r[f'w{i}_lim'] for r in rows)[len(rows) // 2]:.2f}" for i, n in enumerate(["ПЛ", "ПП", "ЗЛ", "ЗП"])))


def main():
    a = sys.argv[1:]
    if not a:
        sys.exit(__doc__)
    hz = 64  # удар триває 1–2 тіки оригіналу (64 Гц)
    if "--hz" in a:
        k = a.index("--hz")
        hz = float(a[k + 1])
        del a[k : k + 2]
    cmd = a[0]
    if cmd == "analyze":
        cmd_analyze(a[1])
    elif cmd == "auto":
        cmd_auto(a[1] if len(a) > 1 else None, hz)
    elif cmd == "info":
        cmd_info(Proc())
    elif cmd == "record":
        cmd_record(Proc(), a[1], a[2], hz)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
