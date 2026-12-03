import dataclasses,importlib.util,json,os,signal,sys,tempfile,time,unittest
from pathlib import Path
src=Path(__file__).with_name("t17-owned-teardown-proof.py")
s=importlib.util.spec_from_file_location("t17teardown",src)
m=importlib.util.module_from_spec(s);sys.modules[s.name]=m;s.loader.exec_module(m)

class TestTeardown(unittest.TestCase):
    def setUp(self):
        self.children=[]
        self.host=m.OwnedTeardown(fixture_same_uid=True) if os.geteuid()!=0 else m.OwnedTeardown()
    def tearDown(self):
        self.host.release()
        for pid in self.children:
            try:
                info=os.waitid(os.P_PID,pid,os.WEXITED|os.WNOHANG|os.WNOWAIT)
                if info is None:
                    fd=os.pidfd_open(pid,0)
                    try:signal.pidfd_send_signal(fd,signal.SIGKILL,None,0)
                    finally:os.close(fd)
                os.waitpid(pid,0)
            except (ChildProcessError,ProcessLookupError):pass
    def child(self,uid):
        read,write=os.pipe()
        pid=os.fork()
        if not pid:
            try:
                os.close(read)
                if os.geteuid()==0:
                    os.setgroups([]);os.setgid(uid);os.setuid(uid)
                os.write(write,b"R");os.close(write);signal.pause()
            finally:os._exit(0)
        self.children.append(pid);os.close(write)
        try:self.assertEqual(os.read(read,1),b"R")
        finally:os.close(read)
        return pid
    def assert_reason(self,reason,f,*a):
        with self.assertRaises(m.Refusal) as e:f(*a)
        self.assertEqual(e.exception.reason,reason)
    def pair(self):
        uids=[os.geteuid()]*2 if os.geteuid()!=0 else [51411,51412]
        for name,uid in zip(("dummy-worker","dummy-dialer"),uids):
            pid=self.child(uid);self.host.record_spawned_child(name,pid,uid)
        return tuple(self.children)
    def stop(self,pid):
        slot=next(s for s in self.host._slots.values() if s.birth.pid==pid)
        signal.pidfd_send_signal(slot.pidfd,signal.SIGKILL,None,0)
        for _ in range(500):
            if self.host._wait(slot.pidfd,peek=True) is not None:return
            time.sleep(.002)
        self.fail("dummy stop timeout")
    def test_two_direct_children_but_not_while_one_live(self):
        a,b=self.pair()
        self.stop(a)
        self.assert_reason("STILL_LIVE",self.host.finish)
        self.stop(b)
        x=self.host.finish()
        self.assertEqual(x["stoppedAndReaped"],2)
        self.assertEqual(x["distinctLowerUidsVerified"],os.geteuid()==0)
        self.assertEqual(x["reason"],"TWO_DISTINCT_LOWER_UID_CHILDREN_CLOSED" if os.geteuid()==0 else "SAME_UID_FIXTURE_CLOSED")
        self.assert_reason("ALREADY_CONSUMED",self.host.finish)
    def test_foreign_supervisor_parent_is_not_a_child(self):
        self.assert_reason("FOREIGN_NOT_CHILD",self.host.record_spawned_child,"dummy-worker",os.getppid(),
            os.geteuid() or 51411)
        fd=os.pidfd_open(os.getppid(),0)
        try:self.assert_reason("NOT_OUR_UNREAPED_CHILD",self.host._wait,fd,True)
        finally:os.close(fd)
    def test_simulated_pid_reuse_birth_and_real_descriptor_swap(self):
        self.pair()
        a=self.host._slots["dummy-worker"];b=self.host._slots["dummy-dialer"]
        changed=dataclasses.replace(a.birth,start_ticks=a.birth.start_ticks+1)
        self.assert_reason("PID_BIRTH_MISMATCH",m.exact_birth,a.birth,changed)
        self.assert_reason("PIDFD_IDENTITY_MISMATCH",m.exact_pidfd,b.pidfd,a.birth.pid)
    def test_unprivileged_host_cannot_claim_distinct_lower_uid_path(self):
        if os.geteuid()==0:self.skipTest("non-root negative only")
        self.assert_reason("ROOT_ATTESTOR_REQUIRED",m.OwnedTeardown)
        with tempfile.TemporaryDirectory() as d:
            self.assert_reason("ROOT_ATTESTOR_REQUIRED",self.host.finish_to_host_root,d,"1","a"*40)
            self.assertEqual(list(Path(d).iterdir()),[])
    @unittest.skipUnless(os.geteuid()==0,"actual two distinct lower UIDs require root")
    def test_root_only_real_uid_attestation(self):
        a,b=self.pair();self.stop(a);self.stop(b)
        with tempfile.TemporaryDirectory() as d:
            run=os.environ.get("T17_PROOF_RUN","1")
            sha=os.environ.get("T17_PROOF_SHA","a"*40)
            x=self.host.finish_to_host_root(d,run,sha)
            self.assertTrue(x["distinctLowerUidsVerified"])
            f=Path(d)/"t17-dummy-teardown-terminal.json"
            self.assertEqual(json.loads(f.read_text()),x)
            self.assertEqual(f.lstat().st_uid,0)
            self.assertEqual(f.lstat().st_mode&0o777,0o600)
            if os.environ.get("T17_EMIT_SYNTHETIC_PROOF")=="1":
                self.assertEqual((x["reason"],x["stoppedAndReaped"]),("TWO_DISTINCT_LOWER_UID_CHILDREN_CLOSED",2))
                print(json.dumps(x,separators=(",",":")),flush=True)
if __name__=="__main__":unittest.main()
