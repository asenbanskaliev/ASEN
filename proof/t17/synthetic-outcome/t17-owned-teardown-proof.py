"""Private keyless proof. Only direct children, not complete namespaces/process trees.

The same trusted supervisor must exclusively own child creation, pidfds and wait.
No caller-supplied PID or durable record can substitute for this in-memory witness.
"""
from dataclasses import dataclass
import json,os,re,stat
from pathlib import Path

class Refusal(Exception):
    def __init__(self,reason):self.reason=reason;super().__init__(reason)

@dataclass(frozen=True)
class Birth:
    pid:int
    parent:int
    start_ticks:int
    uids:tuple

@dataclass(frozen=True)
class Slot:
    name:str
    birth:Birth
    pidfd:int

def birth(pid):
    if type(pid) is not int or pid<=0:raise Refusal("IDENTITY_UNREADABLE")
    try:
        # Field 2 comm may contain ')' and spaces. First field after final ')' is state.
        raw=Path(f"/proc/{pid}/stat").read_text(encoding="utf-8")
        fields=raw.rsplit(")",1)[1].split()
        raw_uids=Path(f"/proc/{pid}/status").read_text(encoding="ascii")
        uids=tuple(map(int,re.search(r"^Uid:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$",raw_uids,re.M).groups()))
        return Birth(pid,int(fields[1]),int(fields[19]),uids)
    except (OSError,ValueError,IndexError,AttributeError):raise Refusal("IDENTITY_UNREADABLE") from None

def exact_birth(expected,actual):
    if expected.pid==actual.pid and expected.start_ticks!=actual.start_ticks:raise Refusal("PID_BIRTH_MISMATCH")
    if expected!=actual:raise Refusal("IDENTITY_MISMATCH")

def exact_pidfd(fd,pid):
    try:
        info=Path(f"/proc/self/fdinfo/{fd}").read_text(encoding="ascii")
        found=int(re.search(r"^Pid:\s*(\d+)\s*$",info,re.M).group(1))
    except (OSError,ValueError,AttributeError):raise Refusal("PIDFD_IDENTITY_MISSING") from None
    if found!=pid:raise Refusal("PIDFD_IDENTITY_MISMATCH")

class OwnedTeardown:
    """Proof mode must not replace real host UID capability with same-UID fixtures."""
    def __init__(self,fixture_same_uid=False):
        if not hasattr(os,"pidfd_open") or not hasattr(os,"P_PIDFD"):raise Refusal("PIDFD_UNSUPPORTED")
        self.fixture=fixture_same_uid is True
        if not self.fixture and os.geteuid()!=0:raise Refusal("ROOT_ATTESTOR_REQUIRED")
        self.supervisor=birth(os.getpid())
        self._slots={}
        self.spent=False

    def _active(self):
        if os.getpid()!=self.supervisor.pid:raise Refusal("FOREIGN_SUPERVISOR")
        exact_birth(self.supervisor,birth(os.getpid()))
        if self.spent:raise Refusal("ALREADY_CONSUMED")

    def record_spawned_child(self,name,pid,expected_uid):
        self._active()
        if name not in ("dummy-worker","dummy-dialer") or name in self._slots or any(x.birth.pid==pid for x in self._slots.values()):
            raise Refusal("DUPLICATE_OR_UNKNOWN_SLOT")
        if type(expected_uid) is not int or expected_uid<=0:
            raise Refusal("UID_NOT_LOWER")
        if self.fixture:
            if expected_uid!=os.geteuid():raise Refusal("FIXTURE_UID_MISMATCH")
        elif expected_uid==os.geteuid() or any(x.birth.uids[0]==expected_uid for x in self._slots.values()):
            raise Refusal("UID_NOT_DISTINCT")
        x=birth(pid)
        if x.parent!=self.supervisor.pid:raise Refusal("FOREIGN_NOT_CHILD")
        if x.uids!=(expected_uid,)*4:raise Refusal("CHILD_UID_MISMATCH")
        try:fd=os.pidfd_open(pid,0)
        except OSError:raise Refusal("PIDFD_UNSUPPORTED_OR_UNAVAILABLE") from None
        try:
            exact_pidfd(fd,pid)
            exact_birth(x,birth(pid)) # neither numeric PID nor /proc alone provides custody
            # Verify actual parent wait authority, and refuse dead-at-enrollment.
            if self._wait(fd,peek=True) is not None:raise Refusal("CHILD_ALREADY_EXITED")
            self._slots[name]=Slot(name,x,fd)
        except BaseException:os.close(fd);raise

    @staticmethod
    def _wait(fd,peek):
        try:return os.waitid(os.P_PIDFD,fd,os.WEXITED|os.WNOHANG|(os.WNOWAIT if peek else 0))
        except ChildProcessError:raise Refusal("NOT_OUR_UNREAPED_CHILD") from None
        except OSError:raise Refusal("PIDFD_WAIT_FAILED") from None

    def finish(self):
        self._active()
        if set(self._slots)!={"dummy-worker","dummy-dialer"}:raise Refusal("MISSING_CHILD_CUSTODY")
        notices=[]
        for slot in self._slots.values():
            exact_pidfd(slot.pidfd,slot.birth.pid)
            exact_birth(slot.birth,birth(slot.birth.pid))
            notice=self._wait(slot.pidfd,peek=True)
            if notice is None:raise Refusal("STILL_LIVE")
            if notice.si_pid!=slot.birth.pid:raise Refusal("WAIT_IDENTITY_MISMATCH")
            notices.append((slot,notice))
        self.spent=True # if reap race/fault occurs, no second chance at trusted closure
        for slot,notice in notices:
            observed=self._wait(slot.pidfd,peek=False)
            if observed is None or (observed.si_pid,observed.si_code,observed.si_status)!=(notice.si_pid,notice.si_code,notice.si_status):
                raise Refusal("REAP_EVIDENCE_CHANGED")
        return {"schema":"asen.t17.owned-teardown-proof/v1","scope":"synthetic-only",
                "reason":"SAME_UID_FIXTURE_CLOSED" if self.fixture else "TWO_DISTINCT_LOWER_UID_CHILDREN_CLOSED",
                "stoppedAndReaped":2,"distinctLowerUidsVerified":not self.fixture,
                "wholeRunnerLossCovered":False,"descendantClosureVerified":False}

    def finish_to_host_root(self,directory,run,workflow_sha):
        """One immutable no-pid terminal file, emitted only by original privileged supervisor."""
        self._active()
        if self.fixture or os.geteuid()!=0:raise Refusal("ROOT_ATTESTOR_REQUIRED")
        if not (isinstance(run,str) and re.fullmatch(r"[1-9][0-9]{0,20}",run)
                and isinstance(workflow_sha,str) and re.fullmatch(r"[a-f0-9]{40}",workflow_sha)):
            raise Refusal("SCOPE_INVALID")
        try:dirfd=os.open(directory,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        except OSError:raise Refusal("HOST_CUSTODY_INVALID") from None
        try:
            st=os.fstat(dirfd)
            if not (stat.S_ISDIR(st.st_mode) and st.st_uid==0 and (st.st_mode&0o777)==0o700):
                raise Refusal("HOST_CUSTODY_INVALID")
            outcome=self.finish()
            result={**outcome,"scope":"synthetic-only","run":run,"workflowSha":workflow_sha}
            raw=(json.dumps(result,separators=(",",":"))+"\n").encode()
            try:
                fd=os.open("t17-dummy-teardown-terminal.json",os.O_WRONLY|os.O_EXCL|os.O_CREAT|os.O_NOFOLLOW,0o600,dir_fd=dirfd)
                try:
                    if os.write(fd,raw)!=len(raw):raise OSError()
                    os.fsync(fd)
                finally:os.close(fd)
                os.fsync(dirfd)
            except OSError:raise Refusal("TERMINAL_PERSISTENCE_FAILED") from None
            return result
        finally:os.close(dirfd)

    def release(self):
        for slot in self._slots.values():os.close(slot.pidfd)
        self._slots.clear()
        self.spent=True
