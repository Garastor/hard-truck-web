"""Телеметрія запущеного Porsche.exe (NFS: Porsche Unleashed, образ 2012 без ASLR): лише ЧИТАННЯ памʼяті процесу
(ReadProcessMemory), нічого не змінює. Адреси й поля — з реверсу (re/notes/nfs5/drive.md, «Пам'ять: машина гравця»).

    python -I tools/re/nfs5/telemetry.py info                     # один знімок машини гравця
    python -I tools/re/nfs5/telemetry.py record SECS OUT.csv [--hz 32]
    python -I tools/re/nfs5/telemetry.py auto [ТЕКА]              # чекає гру й заїзд, пише CSV кожного заїзду до виходу
    python -I tools/re/nfs5/telemetry.py analyze OUT.csv          # розгін, перемикання, гальмування, бічні прискорення

Машина гравця: car = *(u32*)(0x5e8e2c + 4·*(u32*)0x65741c). Поза заїздом вказівник нульовий чи сміття — тоді чекаємо.
Записи — за замовчуванням у re/telemetry/nfs5/ (не в git).
"""
import csv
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
CAR_SIZE = 0xE00
WHEELS = 0x7B8
WHEEL_STRIDE = 0xC4
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

# Поля обʼєкта машини: назва, зсув, формат struct.
FIELDS = [
    ("x", 0x330, "f"), ("y", 0x334, "f"), ("z", 0x338, "f"),
    ("vx", 0x33C, "f"), ("vy", 0x340, "f"), ("vz", 0x344, "f"),
    ("speed", 0x35C, "f"),
    ("up_y", 0x374, "f"),
    ("fwd_x", 0x37C, "f"), ("fwd_z", 0x384, "f"),
    ("yaw_rate", 0x38C, "f"),
    ("boost", 0x54C, "f"),
    ("sum_lat", 0xD4C, "f"), ("sum_long", 0xD54, "f"),
    ("v_lat", 0xD58, "f"), ("v_fwd", 0xD60, "f"),
    ("throttle_b", 0xD7C, "B"), ("brake_b", 0xD7D, "B"),
    ("gear_req", 0xD7E, "b"), ("gear", 0xD82, "b"), ("shift_dir", 0xD83, "b"), ("shift_cnt", 0xD84, "b"),
    ("handbrake", 0xD85, "B"),
    ("steer_in", 0xD90, "i"), ("steer", 0xD94, "i"),
    ("rpm", 0xDB4, "f"), ("spin", 0xDB8, "i"), ("slip", 0xDC0, "f"),
    ("cut", 0x548, "i"),
]
WHEEL_FIELDS = [("surf", 0x8C, "B"), ("lat", 0x90, "f"), ("long", 0x98, "f"), ("req", 0xA8, "f"),
                ("lim", 0xAC, "f"), ("angle", 0xB4, "f"), ("slip", 0xB8, "f"), ("lock", 0xBC, "B")]
COLUMNS = ["t", "tick", "throttle", "brake"] + [f[0] for f in FIELDS] + [
    f"w{i}_{n}" for i in range(4) for n, _, _ in WHEEL_FIELDS]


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
    row = {"t": round(time.perf_counter() - t0, 4), "tick": p.u32(TICK),
           "throttle": p.f32(G_THROTTLE), "brake": p.f32(G_BRAKE)}
    for name, off, fmt in FIELDS:
        row[name] = struct.unpack_from("<" + fmt, raw, off)[0]
    for i in range(4):
        base = WHEELS + i * WHEEL_STRIDE
        for name, off, fmt in WHEEL_FIELDS:
            row[f"w{i}_{name}"] = struct.unpack_from("<" + fmt, raw, base + off)[0]
    return row


def cmd_info(p):
    car = p.player_car()
    if not car:
        sys.exit("Машини гравця не знайдено (меню чи інша версія exe?)")
    r = sample(p, car, time.perf_counter())
    print(f"машина 0x{car:08x}, тік {r['tick']}")
    for k in COLUMNS[1:]:
        v = r[k]
        print(f"  {k:12s} {v:.4f}" if isinstance(v, float) else f"  {k:12s} {v}")


def record(p, car, secs, out, hz):
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    t0 = time.perf_counter()
    n = 0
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
            w.writerow({k: (round(v, 5) if isinstance(v, float) else v) for k, v in r.items()})
            n += 1
            next_t += 1 / hz
            time.sleep(max(0, next_t - time.perf_counter()))
    print(f"{out}: {n} рядків, {time.perf_counter() - t0:.1f} с")


def cmd_record(p, secs, out, hz=32):
    car = p.player_car()
    if not car:
        sys.exit("Машини гравця не знайдено — почніть заїзд")
    record(p, car, float(secs), out, hz)


def cmd_auto(folder=None, hz=32):
    folder = folder or os.path.join(ROOT, "re", "telemetry", "nfs5")
    print("Чекаю Porsche.exe… (Ctrl+C — стоп)")
    p = None
    while True:
        if p is None:
            if not running_exe():
                time.sleep(1)
                continue
            p = Proc()
            print(f"гра знайдена, PID {p.pid}; чекаю заїзд")
        if not running_exe():
            print("гра закрита")
            return
        car = p.player_car()
        if not car:
            time.sleep(0.5)
            continue
        name = time.strftime("%Y%m%d-%H%M%S")
        record(p, car, 0, os.path.join(folder, f"{name}.csv"), hz)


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
    hz = 32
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
