import importlib.util,os,ssl,subprocess,tempfile,threading,time,unittest
from pathlib import Path
src=Path(__file__).with_name("t17-synthetic-fd-custody.py")
spec=importlib.util.spec_from_file_location("fd",src);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Proof(unittest.TestCase):
 def test_anonymous_descriptor_once_and_malformed_denial(self):
  for data in [b"T17-FD-"+b"a"*48,b"z"*56]:
   r,w=os.pipe();os.write(w,data);os.close(w)
   if len(data)==55:self.assertEqual(m.read_once(r),data)
   else:
    with self.assertRaises(RuntimeError):m.read_once(r)
   with self.assertRaises(OSError):os.fstat(r)
 def test_ordinary_file_is_denied(self):
  with tempfile.TemporaryFile() as f:
   with self.assertRaises(RuntimeError):m.read_once(f.fileno())
 def test_actual_local_pinned_tls_and_rejected_hostname(self):
  with tempfile.TemporaryDirectory() as d:
   cert,key,ready=(str(Path(d)/s) for s in ("local.crt","local.key","ready"))
   subprocess.run(["/usr/bin/openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=broker-fixture.invalid",
    "-addext","subjectAltName=DNS:broker-fixture.invalid","-keyout",key,"-out",cert],
    check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=10)
   f=threading.Thread(target=m.fixture,args=(cert,key,ready,"127.0.0.1",0),daemon=True);f.start()
   for _ in range(100):
    if Path(ready).exists() and Path(ready).stat().st_size:break
    time.sleep(.02)
   port=int(Path(ready).read_text())
   with self.assertRaises(ssl.SSLCertVerificationError):m.ssl_client(cert,"wrong-fixture.invalid","127.0.0.1",port)
   with m.ssl_client(cert,m.HOST,"127.0.0.1",port) as sock:
    sock.sendall(b"T17-FD-"+b"b"*48);self.assertEqual(m.read_to(sock,len(m.OK)),m.OK)
   f.join(2);self.assertFalse(f.is_alive())
if __name__=="__main__":unittest.main()

