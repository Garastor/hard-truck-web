"""Проєкт Ghidra re/nfs5-drive для Porsche.exe (NFS: Porsche Unleashed, MSVC, x86) з автоаналізом. Лише читає exe.

    .venv/Scripts/python -I tools/re/nfs5/setup_ghidra_nfs5.py [--force]

Шлях до exe — змінна NFS5_EXE (типово D:/Games/Need For Speed - Porsche Unleashed/Porsche.exe).
Проєкт кладеться в основну копію репозиторію (re/ не в git), навіть якщо скрипт запущено з worktree.
Запити — gq.py з GQ_GAME=nfs5:  GQ_GAME=nfs5 .venv/Scripts/python -I tools/re/gq.py strings CarData
"""
import os
import shutil
import sys
import time
import warnings
from pathlib import Path

HERE = Path(__file__).resolve().parents[3]
# з worktree (.claude/worktrees/<гілка>) — до основної копії, де лежать tools/ghidra_* і re/
MAIN = HERE.parents[2] if HERE.parent.name == "worktrees" else HERE
EXE = Path(os.environ.get("NFS5_EXE", r"D:/Games/Need For Speed - Porsche Unleashed/Porsche.exe"))
PROJECT_DIR = MAIN / "re" / "nfs5-drive"
PROJECT_NAME = "porsche"

os.environ.setdefault("GHIDRA_INSTALL_DIR", str(next((MAIN / "tools").glob("ghidra_*_PUBLIC"))))
os.environ.setdefault("JAVA_HOME", r"C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot")
sys.stdout.reconfigure(encoding="utf-8")


def main() -> int:
    proj = PROJECT_DIR / PROJECT_NAME
    if proj.exists():
        if "--force" not in sys.argv:
            print(f"Проєкт {proj} уже існує; --force щоб перестворити")
            return 1
        shutil.rmtree(proj)
    PROJECT_DIR.mkdir(parents=True, exist_ok=True)
    import pyghidra

    pyghidra.start()
    warnings.simplefilter("ignore", DeprecationWarning)
    from ghidra.util.task import ConsoleTaskMonitor

    with pyghidra.open_program(str(EXE), project_location=str(PROJECT_DIR), project_name=PROJECT_NAME, analyze=False,
                               language="x86:LE:32:default", compiler="windows") as flat_api:
        program = flat_api.getCurrentProgram()
        t = time.time()
        pyghidra.analyze(program, ConsoleTaskMonitor())
        print(f"Автоаналіз {time.time() - t:.0f} с, функцій: {program.getFunctionManager().getFunctionCount()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
