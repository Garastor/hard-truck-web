"""Порівняння телеметрії Porsche.exe (CSV з telemetry.py) зі стендом порту (port-<sim>.json з web/test/nfs5/driveBench.test.ts).

    python -I tools/re/nfs5/compare.py ЗАПИС.csv [ЗАПИС2.csv …] [--port port-996coupe34.json]

З кожного запису вибирає вправи (Docs/nfs5/driving.md, «Телеметрія»):
- розгін: з місця (|v| < 1 м/с) на повному газі (≥ 250) — час до 50/100/150/200 км/год, перемикання;
- гальмування: повне гальмо (≥ 250) з ≥ 90 км/год до зупинки — шлях, час, сповільнення (зведено до 100 км/год);
- ручне гальмо: від натискання на ≥ 40 км/год — поворот курсу за 2 с (град), найбільша кутова швидкість, швидкість після;
- кермо на швидкості: кермо ≥ 90 % від найбільшого в записі ≥ 1 с на ≥ 70 км/год — кутова швидкість курсу (рад/с),
  бічне прискорення v·ω, втрата швидкості.
Курс — з вектора напрямку (fwd_x, fwd_z), не з yaw_rate (одиниці гри не перевірено). Без --port — лише оригінал.
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from telemetry import load  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def heading(r):
    return math.atan2(r["fwd_x"], r["fwd_z"])


def wrap(a):
    return math.atan2(math.sin(a), math.cos(a))


def accel(rows):
    out = []
    i = 0
    while i < len(rows):
        if abs(rows[i]["v_fwd"]) < 1 and rows[i]["throttle_b"] >= 250:
            t0, got, shifts, vmax = rows[i]["t"], {}, [], 0
            j = i
            while j + 1 < len(rows) and rows[j]["throttle_b"] >= 200 and rows[j]["brake_b"] < 50:
                a, b = rows[j], rows[j + 1]
                kmh = b["v_fwd"] * 3.6
                vmax = max(vmax, kmh)
                for m in (50, 100, 150, 200):
                    if m not in got and kmh >= m:
                        got[m] = round(b["t"] - t0, 2)
                # Передача гри: 0 — R, 1 — N, 2 — перша; у порту перша — 1.
                if a["gear"] != b["gear"] and b["gear"] > a["gear"] >= 2:
                    shifts.append({"from": int(a["gear"]) - 1, "to": int(b["gear"]) - 1, "kmh": round(a["v_fwd"] * 3.6, 1), "rpm": round(a["rpm"])})
                j += 1
            if 100 in got:
                out.append({"t50": got.get(50), "t100": got.get(100), "t150": got.get(150), "t200": got.get(200), "vmaxKmh": round(vmax, 1), "shifts": shifts})
            i = j
        i += 1
    return out


def brake(rows):
    out = []
    i = 0
    while i < len(rows):
        if rows[i]["brake_b"] >= 250 and rows[i]["v_fwd"] * 3.6 >= 90 and (i == 0 or rows[i - 1]["brake_b"] < 250):
            v0, t0, dist = rows[i]["v_fwd"], rows[i]["t"], 0.0
            j = i
            while j + 1 < len(rows) and rows[j]["brake_b"] >= 200 and rows[j]["v_fwd"] > 0.3:
                dist += (rows[j]["v_fwd"] + rows[j + 1]["v_fwd"]) / 2 * (rows[j + 1]["t"] - rows[j]["t"])
                j += 1
            if rows[j]["v_fwd"] <= 1:
                time = rows[j]["t"] - t0
                decel = v0 / time
                # Зведення до 100 км/год за сталим сповільненням.
                v1 = 100 / 3.6
                out.append({"fromKmh": round(v0 * 3.6, 1), "dist": round(v1 * v1 / (2 * decel), 1), "time": round(v1 / decel, 2), "decel": round(decel, 2)})
            i = j
        i += 1
    return out


def handbrake(rows):
    out = []
    i = 1
    while i < len(rows):
        r = rows[i]
        if r["handbrake"] and not rows[i - 1]["handbrake"] and r["v_fwd"] * 3.6 >= 40:
            h0, t0, peak = heading(r), r["t"], 0.0
            j = i
            while j + 1 < len(rows) and rows[j + 1]["t"] - t0 <= 2 and rows[j + 1]["handbrake"]:
                dt = rows[j + 1]["t"] - rows[j]["t"]
                if dt > 0:
                    peak = max(peak, abs(wrap(heading(rows[j + 1]) - heading(rows[j]))) / dt)
                j += 1
            out.append({"fromKmh": round(r["v_fwd"] * 3.6, 1), "yaw2sDeg": round(abs(wrap(heading(rows[j]) - h0)) * 180 / math.pi, 1),
                        "peakRate": round(peak, 2), "kmhAfter": round(rows[j]["v_fwd"] * 3.6, 1)})
            i = j
        i += 1
    return out


def steer(rows):
    full = max((abs(r["steer"]) for r in rows), default=0)
    if not full:
        return []
    out = []
    i = 0
    while i < len(rows):
        if abs(rows[i]["steer"]) >= 0.9 * full and rows[i]["v_fwd"] * 3.6 >= 70 and not rows[i]["handbrake"]:
            j = i
            while j + 1 < len(rows) and abs(rows[j + 1]["steer"]) >= 0.9 * full and not rows[j + 1]["handbrake"]:
                j += 1
            if rows[j]["t"] - rows[i]["t"] >= 1:
                rate = lat = 0.0
                n = 0
                for a, b in zip(rows[i:j], rows[i + 1 : j + 1]):
                    dt = b["t"] - a["t"]
                    if dt > 0:
                        w = abs(wrap(heading(b) - heading(a))) / dt
                        rate += w
                        lat += w * b["v_fwd"]
                        n += 1
                out.append({"kmh": round(rows[i]["v_fwd"] * 3.6, 1), "secs": round(rows[j]["t"] - rows[i]["t"], 1), "rate": round(rate / n, 3),
                            "lat": round(lat / n, 2), "lossKmh": round((rows[i]["v_fwd"] - rows[j]["v_fwd"]) * 3.6, 1)})
            i = j
        i += 1
    return out


def row(name, orig, port, fmt="{:.2f}"):
    o = "—" if orig is None else fmt.format(orig)
    p = "—" if port is None else fmt.format(port)
    ratio = f"{port / orig:.2f}" if orig and port is not None else ""
    print(f"  {name:<28}{o:>10}{p:>10}{ratio:>8}")


def main():
    a = sys.argv[1:]
    port = None
    if "--port" in a:
        k = a.index("--port")
        with open(a[k + 1], encoding="utf-8") as f:
            port = json.load(f)
        del a[k : k + 2]
    if not a:
        sys.exit(__doc__)
    found = {"accel": [], "brake": [], "handbrake": [], "steer": []}
    for path in a:
        rows = load(path)
        for k, fn in (("accel", accel), ("brake", brake), ("handbrake", handbrake), ("steer", steer)):
            found[k] += fn(rows)
    print(f"Записи: {len(a)}; вправ — розгін {len(found['accel'])}, гальмо {len(found['brake'])}, "
          f"ручне {len(found['handbrake'])}, кермо {len(found['steer'])}" + (f"; порт — {port['car']}" if port else ""))
    print(f"  {'':<28}{'оригінал':>10}{'порт':>10}{'порт/ор':>8}")
    P = port or {}
    for x in found["accel"]:
        print("розгін:")
        for m in ("t50", "t100", "t150", "t200"):
            row(f"0–{m[1:]} км/год, с", x[m], P.get("accel", {}).get(m))
        row("найбільша, км/год", x["vmaxKmh"], None, "{:.1f}")
        for s in x["shifts"]:
            ps = next((q for q in P.get("accel", {}).get("shifts", []) if q["from"] == s["from"]), None)
            row(f"{s['from']}→{s['to']}: км/год", s["kmh"], ps and ps["kmh"], "{:.1f}")
            row(f"{s['from']}→{s['to']}: оберти", s["rpm"], ps and ps["rpm"], "{:.0f}")
    for x in found["brake"]:
        print(f"гальмо (з {x['fromKmh']} км/год, зведено до 100):")
        pb = P.get("brake", {})
        row("шлях, м", x["dist"], pb.get("dist"), "{:.1f}")
        row("час, с", x["time"], pb.get("time"))
        row("сповільнення, м/с²", x["decel"], pb.get("decel"))
    for x in found["handbrake"]:
        print(f"ручне гальмо (з {x['fromKmh']} км/год; порт — з 60, кермо до упору):")
        ph = P.get("handbrake", {})
        row("поворот за 2 с, град", x["yaw2sDeg"], ph.get("yaw2sDeg"), "{:.0f}")
        row("найбільша ω, рад/с", x["peakRate"], ph.get("peakRate"))
        row("швидкість після, км/год", x["kmhAfter"], ph.get("kmhAfter"), "{:.1f}")
    for x in found["steer"]:
        print(f"кермо до упору (з {x['kmh']} км/год, {x['secs']} с; порт — 100 км/год, газ 0,6):")
        pf = P.get("steer", {}).get("full", {})
        row("ω, рад/с", x["rate"], pf.get("rate"), "{:.3f}")
        row("v·ω, м/с²", x["lat"], pf.get("lat"))
        row("втрата швидкості, км/год", x["lossKmh"], pf.get("lossKmh"), "{:.1f}")


if __name__ == "__main__":
    main()
