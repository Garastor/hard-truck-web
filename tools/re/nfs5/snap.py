"""Знімок вікна запущеної NFS5 на вимогу — навіть коли воно під іншими вікнами (PrintWindow).

Використання: python -I tools/re/nfs5/snap.py [файл.png]
Друкує шлях до знімка. Гру не чіпає: лише читає зображення вікна (без кліків і клавіш).
Для камери меню/гаража — `telemetry.py` (поля cam_*) читає ту саму пам'ять, що й у заїзді.
"""
import ctypes
import ctypes.wintypes as W
import os
import sys
import time

EXES = ("porsche.exe", "nfs5.exe")
u, g = ctypes.windll.user32, ctypes.windll.gdi32
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    pass


def game_pids():
    import subprocess
    out = subprocess.run(["tasklist", "/fo", "csv", "/nh"], capture_output=True, text=True, errors="replace").stdout
    pids = []
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) > 1 and parts[0].lower() in EXES:
            pids.append(int(parts[1]))
    return pids


def game_window(pids):
    found = []
    proto = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

    def cb(h, _):
        pid = ctypes.c_ulong()
        u.GetWindowThreadProcessId(h, ctypes.byref(pid))
        if pid.value in pids and u.IsWindowVisible(h):
            r = W.RECT()
            u.GetClientRect(h, ctypes.byref(r))
            found.append((r.right * r.bottom, h, r.right, r.bottom))
        return True
    u.EnumWindows(proto(cb), 0)
    return max(found) if found else None


def snap(path):
    pids = game_pids()
    if not pids:
        sys.exit("гра не запущена")
    win = game_window(pids)
    if not win or win[0] == 0:
        sys.exit("вікна гри не знайдено (згорнуте?)")
    _, h, w, hh = win
    from PIL import Image, ImageGrab
    if u.GetForegroundWindow() == h:
        # Гра попереду — знімаємо пікселі екрана (надійно для OpenGL).
        pt = W.POINT(0, 0)
        u.ClientToScreen(h, ctypes.byref(pt))
        img = ImageGrab.grab((pt.x, pt.y, pt.x + w, pt.y + hh), all_screens=True).convert("RGB")
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        img.save(path)
        print(path)
        return
    hdc = u.GetDC(h)
    mem = g.CreateCompatibleDC(hdc)
    bmp = g.CreateCompatibleBitmap(hdc, w, hh)
    g.SelectObject(mem, bmp)
    ok = u.PrintWindow(h, mem, 3)  # PW_CLIENTONLY | PW_RENDERFULLCONTENT — і для вікон DirectX/OpenGL під іншими
    buf = ctypes.create_string_buffer(w * hh * 4)
    hdr = (ctypes.c_uint32 * 10)(40, w, ctypes.c_uint32(-hh).value, 1 | (32 << 16), 0, 0, 0, 0, 0, 0)
    g.GetDIBits(mem, bmp, 0, hh, buf, hdr, 0)
    g.DeleteObject(bmp)
    g.DeleteDC(mem)
    u.ReleaseDC(h, hdc)
    if not ok:
        sys.exit("PrintWindow не вдався")
    img = Image.frombuffer("RGBA", (w, hh), buf, "raw", "BGRA", 0, 1).convert("RGB")
    if not img.getbbox():
        # Вікно OpenGL під іншими PrintWindow віддає чорним — без переднього плану знімка не буде.
        sys.exit("вікно гри не на передньому плані: знімок чорний (OpenGL); попросіть вивести гру наперед")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    img.save(path)
    print(path)


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    default = os.path.join(here, "..", "..", "..", "re", "telemetry", "nfs5", "shots", f"{time.strftime('%Y%m%d-%H%M%S')}-snap.png")
    snap(os.path.normpath(sys.argv[1] if len(sys.argv) > 1 else default))
