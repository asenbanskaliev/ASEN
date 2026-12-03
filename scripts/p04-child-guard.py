"""Puerta de arranque del ensayo P04 Linux. No concede autoridad de escritura."""
import ctypes
import json
import os
import signal
import sys
import time


def arm_parent_death(owner):
    owner = int(owner)
    # Si el padre muere antes de registrar el hijo, no se ejecuta Pi.
    # Si muere después (incluso con Pi detenido), el kernel mata este proceso.
    libc = ctypes.CDLL(None, use_errno=True)
    if owner <= 1 or libc.prctl(1, signal.SIGKILL, 0, 0, 0) != 0:
        raise RuntimeError("P04 no pudo armar la vigilancia del padre")
    if os.getppid() != owner or os.getpgrp() != os.getpid():
        raise RuntimeError("P04 identidad inicial del proceso incorrecta")
    return owner


def main():
    if sys.argv[1] == "--host":
        owner, executable, *args = sys.argv[2:]
        arm_parent_death(owner)
        os.execv(executable, [executable, *args])
    owner, receipt, ack, executable, *args = sys.argv[1:]
    owner = arm_parent_death(owner)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if os.getppid() != owner:
            raise RuntimeError("P04 propietario ausente")
        try:
            with open(receipt, encoding="utf-8") as f:
                registered = json.load(f)
            with open(ack, encoding="utf-8") as f:
                approved = json.load(f)
        except FileNotFoundError:
            time.sleep(0.025)
            continue
        if (registered != approved or registered.get("pid") != os.getpid()
                or registered.get("owner") != owner or not registered.get("agentId")
                or not registered.get("sessionId")):
            raise RuntimeError("P04 registro y acuse no coinciden")
        if time.monotonic() >= deadline:
            break
        # exec conserva PID, grupo y PDEATHSIG. No hay shell intermedio.
        os.execv(executable, [executable, *args])
    raise RuntimeError("P04 falta acuse del supervisor")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # No publicar rutas, argumentos, credenciales ni errores libres.
        sys.exit(71)
