import importlib.util,socket,struct,unittest
from pathlib import Path
src=Path(__file__).with_name("t17-ipc-guard.py")
spec=importlib.util.spec_from_file_location("guard",src)
g=importlib.util.module_from_spec(spec);spec.loader.exec_module(g)
class Sim:
 def __init__(self,x):self.x=bytearray(x);self.sent=None;self.timeout=None
 def settimeout(self,t):self.timeout=t
 def recv(self,n):
  n=min(n,2)
  x=bytes(self.x[:n]);del self.x[:n];return x
 def sendall(self,x):self.sent=x
 def shutdown(self,x):self.shutdown_called=x
 def getsockopt(self,*args):return struct.pack("3i",572,1002,1004)
def wrap(x):return struct.pack("!I",len(x))+x
class Protocol(unittest.TestCase):
 def test_bounded_fragmented_object(self):
  x=Sim(wrap(b'{"ordinal":1}'))
  self.assertEqual(g.receive(x),{"ordinal":1})
  self.assertGreater(x.timeout,0)
 def test_oversize_or_truncated_or_ambiguous(self):
  for data in [struct.pack("!I",4097),wrap(b'{"ordinal":1,"ordinal":2}'),wrap(b'{"bad":NaN}'),wrap(b'{}')+b'!',wrap(b'{"x":1}')[:-1]]:
   with self.subTest(data=data),self.assertRaises(g.Blocked):g.receive(Sim(data))
 def test_peer_getsockopt_shape(self):
  self.assertEqual(g.peer(Sim(b"")),(572,1002,1004))
 def test_output_is_one_framed_half_close(self):
  x=Sim(b"");g.send(x,{"ordinal":1})
  self.assertEqual(x.sent,wrap(b'{"ordinal":1}'))
  self.assertEqual(x.shutdown_called,socket.SHUT_WR)
if __name__=="__main__":unittest.main()

