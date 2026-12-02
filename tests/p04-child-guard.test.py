import types
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch, mock_open
from pathlib import Path

WRAPPER = Path(__file__).resolve().parent.parent / "scripts" / "p04-child-guard.py"


def publish(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(value)
    os.replace(temp, path)


def read_proc_state(pid):
    # /proc puede desaparecer entre open y read: Linux devuelve ENOENT o ESRCH.
    # Otros errores (permisos, datos inválidos) deben seguir fallando la prueba.
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0]
    except (FileNotFoundError, ProcessLookupError):
        return None


class GuardTest(unittest.TestCase):
    def test_lectura_proc_distingue_desaparicion_y_errores(self):
        for error in (FileNotFoundError(), ProcessLookupError()):
            with self.subTest(error=type(error).__name__), patch.object(Path, 'read_text', side_effect=error):
                self.assertIsNone(read_proc_state(123))
        for state in ('R', 'S', 'T', 'Z'):
            with self.subTest(state=state), patch.object(Path, 'read_text', return_value=f'123 (nombre con espacios) {state} 456'):
                self.assertEqual(read_proc_state(123), state)
        with patch.object(Path, 'read_text', side_effect=PermissionError()):
            with self.assertRaises(PermissionError):
                read_proc_state(123)
        with patch.object(Path, 'read_text', return_value='datos invalidos'):
            with self.assertRaises(IndexError):
                read_proc_state(123)

    def test_acuse_validado_despues_del_plazo_no_ejecuta(self):
        module = types.ModuleType('p04_guard')
        exec(compile(WRAPPER.read_text(), str(WRAPPER), 'exec'), module.__dict__)
        record = {'pid': 123, 'owner': 456, 'agentId': 'a', 'sessionId': 's'}
        with patch.object(module, 'arm_parent_death', return_value=456), \
             patch.object(module.sys, 'argv', [str(WRAPPER), '456', 'pid', 'ack', '/bin/false']), \
             patch.object(module.os, 'getppid', return_value=456), \
             patch.object(module.os, 'getpid', return_value=123), \
             patch.object(module.time, 'monotonic', side_effect=[0, 14.99, 15.01]), \
             patch('builtins.open', mock_open(read_data=json.dumps(record))), \
             patch.object(module.os, 'execv') as execute:
            with self.assertRaisesRegex(RuntimeError, 'falta acuse'):
                module.main()
            execute.assert_not_called()

    def test_espera_acuse_y_conserva_pid(self):
        with tempfile.TemporaryDirectory() as tmp:
            receipt, ack, result = [Path(tmp) / x for x in ("pid", "ack", "result")]
            child = subprocess.Popen(
                [sys.executable, str(WRAPPER), str(os.getpid()), str(receipt), str(ack),
                 sys.executable, "-c", "import os,sys;open(sys.argv[1],'w').write(str(os.getpid()))", str(result)],
                start_new_session=True)
            try:
                record = {"pid": child.pid, "owner": os.getpid(), "agentId": "a", "sessionId": "s"}
                publish(receipt, json.dumps(record))
                time.sleep(.15)
                self.assertIsNone(child.poll())
                self.assertFalse(result.exists())
                publish(ack, json.dumps(record))
                self.assertEqual(child.wait(timeout=5), 0)
                self.assertEqual(result.read_text(), str(child.pid))
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)

    def test_rechaza_acuse_de_otro_proceso(self):
        with tempfile.TemporaryDirectory() as tmp:
            receipt, ack, result = [Path(tmp) / x for x in ("pid", "ack", "result")]
            child = subprocess.Popen(
                [sys.executable, str(WRAPPER), str(os.getpid()), str(receipt), str(ack),
                 sys.executable, "-c", "import sys;open(sys.argv[1],'w').write('mal')", str(result)],
                start_new_session=True)
            try:
                record = {"pid": child.pid, "owner": os.getpid(), "agentId": "a", "sessionId": "s"}
                publish(receipt, json.dumps(record))
                publish(ack, json.dumps({**record, "sessionId": "otra"}))
                self.assertEqual(child.wait(timeout=5), 71)
                self.assertFalse(result.exists())
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)

    def test_muerte_padre_antes_y_despues_de_acuse(self):
        for approved in (False, True):
            with self.subTest(approved=approved), tempfile.TemporaryDirectory() as tmp:
                receipt, ack, result, ready = [Path(tmp) / x for x in ("pid", "ack", "result", "ready")]
                code = """import json,os,subprocess,sys,time
from pathlib import Path
wrapper,receipt,ack,result,ready,approved=sys.argv[1:]
child=subprocess.Popen([sys.executable,wrapper,str(os.getpid()),receipt,ack,sys.executable,'-c','import os,signal,sys;open(sys.argv[1],"w").close();os.kill(os.getpid(),signal.SIGSTOP)',result],start_new_session=True)
record={"pid":child.pid,"owner":os.getpid(),"agentId":"a","sessionId":"s"}
def publish(path, value):
    p=Path(path); temp=p.with_suffix(".tmp"); temp.write_text(value); os.replace(temp,p)
publish(receipt,json.dumps(record))
if approved=="1": publish(ack,json.dumps(record))
publish(ready,str(child.pid))
time.sleep(20)
"""
                parent = subprocess.Popen([sys.executable, "-c", code, str(WRAPPER), str(receipt), str(ack), str(result), str(ready), str(int(approved))])
                pid = None
                child_gone = False
                try:
                    deadline = time.monotonic() + 5
                    while time.monotonic() < deadline and (not ready.exists() or (approved and not result.exists())):
                        time.sleep(.025)
                    self.assertTrue(ready.exists())
                    pid = int(ready.read_text())
                    self.assertEqual(result.exists(), approved)
                    parent.kill()
                    parent.wait(timeout=5)
                    deadline = time.monotonic() + 5
                    while time.monotonic() < deadline:
                        state = read_proc_state(pid)
                        if state is None or state == "Z":
                            child_gone = True
                            break
                        time.sleep(.025)
                    else:
                        self.fail("El proceso hijo sobrevivió a su propietario")
                    self.assertEqual(result.exists(), approved)
                finally:
                    if parent.poll() is None:
                        parent.kill()
                        parent.wait(timeout=5)
                    # No señalizar un PID que ya desapareció o cuyo proceso ya terminó.
                    if pid is not None and not child_gone:
                        try:
                            os.kill(pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass


if __name__ == "__main__":
    unittest.main()
