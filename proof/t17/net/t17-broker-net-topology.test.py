import errno,importlib.util,socket,threading,unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("net",Path(__file__).with_name("t17-broker-net-topology.py"))
net=importlib.util.module_from_spec(spec);spec.loader.exec_module(net)
class Proof(unittest.TestCase):
 def test_allow_then_false_denial_on_actual_local_tcp(self):
  with socket.socket() as s:
   s.bind(("127.0.0.1",0));s.listen(2);port=s.getsockname()[1]
   def serve():
    for _ in range(2):
     c,_=s.accept()
     with c:
      self.assertEqual(net.read_fixed(c,len(net.WIRE)),net.WIRE);c.sendall(net.SUCCESS)
   task=threading.Thread(target=serve,daemon=True);task.start()
   self.assertEqual(net.probe("127.0.0.1",port,socket.AF_INET,socket.SOCK_STREAM),net.SUCCESS)
   with self.assertRaises(RuntimeError):net.blocked("127.0.0.1",port,socket.AF_INET,socket.SOCK_STREAM)
   task.join(2);self.assertFalse(task.is_alive())
 def test_denial_requires_expected_os_reason(self):
  route=("192.0.2.2",443,socket.AF_INET,socket.SOCK_STREAM)
  with patch.object(net,"probe",side_effect=OSError(errno.ENETUNREACH,"mock")):net.blocked(*route)
  with patch.object(net,"probe",side_effect=OSError(errno.ECONNREFUSED,"fixture absent")),self.assertRaises(RuntimeError):net.blocked(*route)
 def test_credential_names_rejected_without_value_access(self):
  with patch.dict(net.os.environ,{"DUMMY_API_KEY":"fixture"},clear=True),self.assertRaises(RuntimeError):net.fixed_env()
  with patch.dict(net.os.environ,{"HOME":"/tmp"},clear=True):net.fixed_env()
if __name__=="__main__":unittest.main()

