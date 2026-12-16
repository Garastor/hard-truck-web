"""Збивані предмети NFS5 у живій грі (Porsche.exe / nfs5.exe) — окремий запис поруч із telemetry.py.

Предмети — «машини» (`car+0x52c = 0x80`): вказівники `0x5e8c24`, кількість `0x65807c` (`0x4110a0`). Пише рядок на
кожен рухомий предмет на кожному тіку (`0x606ac4` — той самий тік, що в телеметрії) і раз на старті —
усі предмети. Запуск: python -I tools/re/nfs5/smackprobe.py <out.csv> [секунд] [Гц].
"""
import csv, math, struct, sys, time
sys.path.insert(0, __file__.rsplit("nfs5", 1)[0])
import procmem  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
EXES = (b"porsche.exe", b"nfs5.exe")
ARR, COUNT, TICK = 0x5E8C24, 0x65807C, 0x606AC4
COLS = ["tick", "i", "sleep", "hooked", "mass", "hx", "hy", "hz", "x", "y", "z", "vx", "vy", "vz",
        "wx", "wy", "wz", "up_x", "up_y", "up_z", "fwd_x", "fwd_y", "fwd_z", "low", "force", "snd"]


def read_obj(p, a):
    b = p.read(a, 0x440)
    if not b or len(b) < 0x440:
        return None
    f = lambda o: struct.unpack_from("<f", b, o)[0]
    return {"sleep": b[0x7D], "hooked": b[0x7C], "mass": f(0x354), "hx": f(0x3A8), "hy": f(0x3AC), "hz": f(0x3B0),
            "x": f(0x330), "y": f(0x334), "z": f(0x338), "vx": f(0x33C), "vy": f(0x340), "vz": f(0x344),
            "wx": f(0x388), "wy": f(0x38C), "wz": f(0x390), "up_x": f(0x370), "up_y": f(0x374), "up_z": f(0x378),
            "fwd_x": f(0x37C), "fwd_y": f(0x380), "fwd_z": f(0x384), "low": f(0x428), "force": f(0x430),
            "snd": struct.unpack_from("<I", b, 0x438)[0]}


def main():
    out = sys.argv[1]
    secs = float(sys.argv[2]) if len(sys.argv) > 2 else 3600
    hz = float(sys.argv[3]) if len(sys.argv) > 3 else 64
    exe = next((e for e in EXES if procmem.find_pid(e)), EXES[0])
    p = procmem.Proc(exe, "Porsche.exe / nfs5.exe")
    t0 = time.time(); last_tick = None; last_n = -1; full = True; rows = 0
    with open(out, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, COLS)
        w.writeheader()
        while time.time() - t0 < secs:
            tick = struct.unpack("<I", p.read(TICK, 4))[0]
            if tick != last_tick:
                if last_tick is not None and tick < last_tick:
                    full = True  # рестарт гонки
                last_tick = tick
                n = struct.unpack("<i", p.read(COUNT, 4))[0]
                if n != last_n:
                    full, last_n = True, n  # предмети зʼявилися (старт гонки)
                ptrs = struct.unpack(f"<{max(0, min(n, 200))}I", p.read(ARR, 4 * max(0, min(n, 200)))) if n > 0 else ()
                for i, a in enumerate(ptrs):
                    o = read_obj(p, a) if a else None
                    if not o:
                        continue
                    moving = math.hypot(o["vx"], o["vy"], o["vz"]) > 0.01 or abs(o["wx"]) + abs(o["wy"]) + abs(o["wz"]) > 0.01
                    if full or moving:
                        w.writerow({"tick": tick, "i": i, **{k: (round(v, 5) if isinstance(v, float) else v) for k, v in o.items()}})
                        rows += 1
                if full:
                    print(f"тік {tick}: предметів {n}", flush=True)
                full = False
                fh.flush()
            time.sleep(1 / hz / 2)
    print(f"рядків {rows}", flush=True)


if __name__ == "__main__":
    main()
