"""Provider-free kernel containment proof only. No external socket, native worker, or real sender."""
import array,json,os,re,select,signal,socket,stat,struct,subprocess,sys,time
from pathlib import Path
CLEAN={"PATH":"/usr/bin:/bin","LC_ALL":"C"}
PHASE="synthetic-only"
ID=r"[1-9][0-9]{0,20}"
def need(v):
    if not v:raise RuntimeError("T17_SENDER_CONTAINMENT_REFUSED")
def marker(run,sha,attempt):
    need(re.fullmatch(ID,run) and re.fullmatch(r"[a-f0-9]{40}",sha) and attempt=="1")
    return {"scope":PHASE,"phase":"before-dummy-capability","run":run,"workflowSha":sha,"attempt":1}
def serialize(x):return json.dumps(x,separators=(",",":"))+"\n"
def nspid(pid):
    s=Path(f"/proc/{pid}/status").read_text()
    m=re.search(r"^NSpid:\s+([0-9 \t]+)$",s,re.M)
    return [int(x) for x in m[1].split()]
def no_net():
    ip="/usr/sbin/ip"
    ip_json=lambda *a:subprocess.check_output([ip,*a],env=CLEAN,timeout=2)
    links=json.loads(ip_json("-j","link","show"))
    need(len(links)==1 and links[0]["ifname"]=="lo" and "UP" not in links[0]["flags"])
    need(not ip_json("-4","route","show","table","all") and not ip_json("-6","route","show","table","all"))
def advertise(conn,tag):
    fd=os.pidfd_open(os.getpid(),0)
    try:need(conn.sendmsg([tag],[(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array("i",[fd]))])==1)
    finally:os.close(fd)
def inner(fd,host_net,mode,ctl):
    need(os.getpid()==1 and os.readlink("/proc/self/ns/net")!=host_net and stat.S_ISFIFO(os.fstat(fd).st_mode))
    if mode=="host-root":no_net()
    else:
        need(mode=="local-user-namespace")
        devs=[x.split(":",1)[0].strip() for x in Path("/proc/net/dev").read_text().splitlines()[2:]]
        need(devs==["lo"] and len(Path("/proc/net/route").read_text().splitlines())<=1)
    conn=socket.socket(fileno=ctl)
    advertise(conn,b"I")
    p=os.fork()
    if p==0:
        q=os.fork()
        code=b"G" if q==0 else b"S"
        if q==0:os.setsid()  # Not in parent's process group.
        if mode=="host-root":
            uid=51411 if code==b"S" else 51412
            os.setgroups([]);os.setgid(uid);os.setuid(uid)
        advertise(conn,code)
        os.write(fd,code)
    else:os.close(fd)
    conn.close()
    while True:signal.pause()
def recv_pins(conn,mode):
    got={}
    try:
        conn.settimeout(4)
        for _ in range(3):
            msg,anc,flags,_=conn.recvmsg(1,socket.CMSG_SPACE(12)+socket.CMSG_SPACE(4),socket.MSG_CMSG_CLOEXEC)
            need(not(flags&(socket.MSG_CTRUNC|socket.MSG_TRUNC)) and msg in (b"I",b"S",b"G") and msg not in got)
            rights=[x for lev,kind,x in anc if lev==socket.SOL_SOCKET and kind==socket.SCM_RIGHTS]
            creds=[x for lev,kind,x in anc if lev==socket.SOL_SOCKET and kind==socket.SCM_CREDENTIALS]
            need(len(rights)==len(creds)==1 and len(rights[0])==4 and len(creds[0])==12)
            fd=struct.unpack("i",rights[0])[0]
            pid,uid,gid=struct.unpack("3i",creds[0])
            got[msg]=(pid,fd)
            need(pid>0)
            expected=({b"I":0,b"S":51411,b"G":51412}[msg] if mode=="host-root" else os.geteuid())
            need(uid==expected and gid==(expected if mode=="host-root" else os.getegid()))
        need(len({p for p,f in got.values()})==3)
        return got
    except BaseException:
        for _,f in got.values():os.close(f)
        raise
def read_ready(fd,deadline):
    seen=b""
    while len(seen)<2:
        left=deadline-time.monotonic();need(left>0 and select.select([fd],[],[],left)[0])
        x=os.read(fd,2-len(seen));need(x);seen+=x
    need(sorted(seen)==[ord("G"),ord("S")])
def exact_pidfd(fd,pid):
    info=Path(f"/proc/self/fdinfo/{fd}").read_text()
    need(int(re.search(r"^Pid:\s*(\d+)\s*$",info,re.M)[1])==pid)
def readable(fd,limit):
    p=select.poll();p.register(fd,select.POLLIN)
    return bool(p.poll(limit))
def run(run_id,sha,attempt,artifact_id,arm_path,mode):
    need(re.fullmatch(ID,artifact_id) and mode in ("host-root","local-user-namespace"))
    t=marker(run_id,sha,attempt)
    st=Path(arm_path).lstat();need(stat.S_ISREG(st.st_mode) and st.st_size<512)
    need(Path(arm_path).read_text()==serialize(t))
    need(mode!="host-root" or os.geteuid()==0)
    host_net=os.readlink("/proc/self/ns/net")
    r,w=os.pipe2(os.O_CLOEXEC)
    p=None;fds=[]
    rx,tx=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
    rx.setsockopt(socket.SOL_SOCKET,socket.SO_PASSCRED,1)
    try:
        command=["/usr/bin/unshare"]
        if mode=="local-user-namespace":command+=["--user","--map-root-user"]
        command+=["--net","--pid","--fork","--kill-child=SIGKILL","--mount-proc","--",
          "/usr/bin/python3","-IB",str(Path(__file__).resolve()),"inner",str(w),host_net,mode,str(tx.fileno())]
        p=subprocess.Popen(command,pass_fds=(w,tx.fileno()),stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env=CLEAN)
        tx.close();os.close(w);w=-1
        read_ready(r,time.monotonic()+5)
        pins=recv_pins(rx,mode)
        fds=[pins[k][1] for k in (b"I",b"S",b"G")]
        if mode=="host-root":
            for pid,fd in pins.values():exact_pidfd(fd,pid)
            init_ids=nspid(pins[b"I"][0]);need(init_ids[-1]==1 and len(init_ids)>=2)
            need(all(len(nspid(pins[k][0]))==len(init_ids) and nspid(pins[k][0])[-1]>1 for k in (b"S",b"G")))
            spaces={os.readlink(f"/proc/{pid}/ns/pid") for pid,_fd in pins.values()}
            need(len(spaces)==1 and os.readlink("/proc/self/ns/pid") not in spaces)
        need(not any(readable(f,0) for f in fds))
        need(not select.select([r],[],[],0)[0]) # no buffered write; EOF cannot have happened yet
        signal.pidfd_send_signal(fds[0],signal.SIGKILL,None,0)
        end=time.monotonic()+5
        for f in fds:
            need(readable(f,max(1,int((end-time.monotonic())*1000))))
        need(p.wait(timeout=max(.01,end-time.monotonic()))!=0)
        need(select.select([r],[],[],1)[0] and os.read(r,1)==b"")
        return {"scope":PHASE,"run":run_id,"workflowSha":sha,"attempt":1,"rootMode":mode,
          "namespaceInitStopped":True,"observedSenderDescendantsStopped":2,
          "mockCapabilityAllWritersGone":True,"privateNetworkNoRoutes":mode=="host-root",
          "archivedRealBrokerRan":False,"providerContact":False,"originalT17Admitted":False,
          "wholeRunnerLossCovered":False}
    finally:
        if p is not None and p.poll() is None:
            p.kill()   # utility's --kill-child guarantees its own isolated init exits
            p.wait(timeout=3)
        for fd in fds:os.close(fd)
        rx.close();tx.close();os.close(r)
        if w>=0:os.close(w)
def verify_pair(run_id,sha,attempt,marker_path,terminal_path):
    a=marker(run_id,sha,attempt)
    need(Path(marker_path).read_text()==serialize(a))
    raw=Path(terminal_path).read_text()
    need(len(raw)<768)
    x=json.loads(raw)
    need(raw==serialize(x))
    need(x=={"scope":PHASE,"run":run_id,"workflowSha":sha,"attempt":1,"rootMode":"host-root",
         "namespaceInitStopped":True,"observedSenderDescendantsStopped":2,
         "mockCapabilityAllWritersGone":True,"privateNetworkNoRoutes":True,
         "archivedRealBrokerRan":False,"providerContact":False,"originalT17Admitted":False,"wholeRunnerLossCovered":False})
    return {"scope":PHASE,"retainedArmAndTerminal":True,"mockSenderTreeClosed":True,
      "providerContact":False,"originalT17Admitted":False}
if __name__=="__main__":
    try:
        action,*args=sys.argv[1:]
        if action=="arm":
            run_id,sha,attempt,dest=args
            with open(dest,"x",encoding="utf-8") as o:o.write(serialize(marker(run_id,sha,attempt)))
        elif action=="inner":inner(int(args[0]),args[1],args[2],int(args[3]))
        elif action=="test-run":print(serialize(run(*args)),end="")
        elif action=="verify-retained":print(serialize(verify_pair(*args)),end="")
        else:need(False)
    except Exception:
        print("T17_SENDER_CONTAINMENT_REFUSED",file=sys.stderr);sys.exit(1)
