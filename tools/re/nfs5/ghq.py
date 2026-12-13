"""Запити до Ghidra для Porsche.exe (NFS5) — на ВЛАСНІЙ копії проєкту, щоб сесії не блокували одна одну.

Перший запуск копіює `re/nfs5-look/porsche` у теку WORK (будь-яку свою, напр. scratchpad сесії).

    python -I tools/re/nfs5/ghq.py WORK decomp 0x4c0520 0x4e8c70   # створює функцію, якщо її немає
    python -I tools/re/nfs5/ghq.py WORK find "0x1ad]" "+ 0x4e4]"     # інструкції з таким операндом
    python -I tools/re/nfs5/ghq.py WORK disasm 0x4f07e0 0x4f0810     # дизасемблювання діапазону

Вивід — у stdout (UTF-8). Константи (float) зручніше читати прямо з exe через struct.
"""
import os
import shutil
import sys
import warnings
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
MAIN = Path(r"D:/Claude/Games/Hard Truck") if not (ROOT / "re" / "nfs5-look").exists() else ROOT
os.environ.setdefault("GHIDRA_INSTALL_DIR", str(next((MAIN / "tools").glob("ghidra_*_PUBLIC"))))
os.environ.setdefault("JAVA_HOME", r"C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot")
sys.stdout.reconfigure(encoding="utf-8")

work, cmd, args = Path(sys.argv[1]), sys.argv[2], sys.argv[3:]
if not (work / "porsche.gpr").exists():
    src = MAIN / "re" / "nfs5-look" / "porsche"
    work.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src / "porsche.gpr", work / "porsche.gpr")
    shutil.copytree(src / "porsche.rep", work / "porsche.rep", dirs_exist_ok=True)

import pyghidra  # noqa: E402

pyghidra.start()
warnings.simplefilter("ignore")
from ghidra.app.cmd.function import CreateFunctionCmd  # noqa: E402
from ghidra.app.decompiler import DecompInterface  # noqa: E402
from ghidra.base.project import GhidraProject  # noqa: E402
from ghidra.util.task import ConsoleTaskMonitor  # noqa: E402

proj = GhidraProject.openProject(str(work), "porsche", False)
prog = proj.openProgram("/", "Porsche.exe", False)
fm, listing, af, mon = prog.getFunctionManager(), prog.getListing(), prog.getAddressFactory(), ConsoleTaskMonitor()


def decomp(addr: str) -> str:
    ad = af.getAddress(addr)
    f = fm.getFunctionAt(ad) or fm.getFunctionContaining(ad)
    if f is None:
        CreateFunctionCmd(ad).applyTo(prog, mon)
        f = fm.getFunctionAt(ad) or fm.getFunctionContaining(ad)
    if f is None:
        return f"// {addr}: функцію не створено\n"
    d = DecompInterface()
    d.openProgram(prog)
    r = d.decompileFunction(f, 120, mon)
    return f"// ===== {f.getName()} @ {f.getEntryPoint()} =====\n" + (r.getDecompiledFunction().getC() if r.decompileCompleted() else "// збій\n")


tx = prog.startTransaction("ghq")
try:
    if cmd == "decomp":
        for a in args:
            print(decomp(a))
    elif cmd == "find":
        keys = [k.lower() for k in args]
        it = listing.getInstructions(True)
        while it.hasNext():
            ins = it.next()
            s = str(ins)
            if any(k in s.lower() for k in keys):
                f = fm.getFunctionContaining(ins.getAddress())
                print(ins.getAddress(), s, "в", f"{f.getName()} @ {f.getEntryPoint()}" if f else "— (функцію не визначено)")
    elif cmd == "disasm":
        start, end = int(args[0], 16), int(args[1], 16)
        it = listing.getInstructions(af.getAddress(hex(start)), True)
        while it.hasNext():
            ins = it.next()
            if ins.getAddress().getOffset() > end:
                break
            print(ins.getAddress(), ins)
    else:
        print("команди: decomp, find, disasm")
finally:
    prog.endTransaction(tx, False)  # копію не змінюємо на диску
