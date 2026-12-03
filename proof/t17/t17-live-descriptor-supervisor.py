#!/usr/bin/env python3
"""Root trusted supervisor; never reads credential bytes. Passes fd3 only to TLS gateway."""
import json,os,re,selectors,socket,stat,subprocess,sys,time
from pathlib import Path
import importlib.util
dpath=Path(__file__).with_name("t17-live-deadline.py")
spec=importlib.util.spec_from_file_location("t17clock",dpath);cl=importlib.util.module_from_spec(spec);spec.loader.exec_module(cl)
CLEAN={"PATH":"/usr/bin:/bin","LC_ALL":"C","HOME":"/nonexistent"}
IP="/usr/sbin/ip"; PRIV="/usr/bin/setpriv"; PY="/usr/bin/python3"
def need(x):
    if not x:raise RuntimeError("T17_DESCRIPTOR_SUPERVISOR_BLOCKED")
def rd(p,seconds=4):
    end=time.monotonic()+seconds;buf=bytearray()
    with selectors.DefaultSelector() as mux:
        mux.register(p.stdout,selectors.EVENT_READ)
        while len(buf)<512:
            left=end-time.monotonic();need(left>0 and bool(mux.select(left)))
            b=os.read(p.stdout.fileno(),1);need(bool(b));buf.extend(b)
            if b==b"\n":return json.loads(buf)
    raise RuntimeError("blocked")
def send(p,data):
    p.stdin.write((json.dumps(data,separators=(",",":"))+"\n").encode());p.stdin.flush();p.stdin.close()
def identity(observed,p,uid,gid,ns):
    need(observed=={"pid":p.pid,"uid":uid,"gid":gid,"namespace":ns})
    data=Path(f"/proc/{p.pid}/status").read_text(encoding="ascii")
    for title,expected in (("Uid",uid),("Gid",gid)):
        line=re.search(r"^"+title+r":\s+(\d+)\s+(\d+)\s+\d+\s+\d+$",data,re.M)
        need(line is not None and tuple(map(int,line.groups()))==(expected,expected))
    need(os.readlink(f"/proc/{p.pid}/ns/net")==ns)
    need(re.search(r"^NoNewPrivs:\s+1$",data,re.M) and re.search(r"^CapEff:\s+0+$",data,re.M))
def drop(uid,gid):
    return [PRIV,"--reuid",str(uid),"--regid",str(gid),"--clear-groups","--no-new-privs",
      "--bounding-set=-all","--inh-caps=-all","--ambient-caps=-all"]
def main():
    root,node,bn,wn,bs,ws,ds,runner=sys.argv[1:]
    root=Path(root); b_uid,b_gid=map(int,bs.split(":")); w_uid,w_gid=map(int,ws.split(":")); d_uid,d_gid=map(int,ds.split(":"))
    need(os.getuid()==0 and len({0,b_uid,w_uid,d_uid,int(runner)})==5 and len({b_gid,w_gid,d_gid})==3)
    need(stat.S_ISFIFO(os.fstat(3).st_mode) and re.fullmatch(r"pipe:\[\d+\]",os.readlink("/proc/self/fd/3")))
    names=[]
    for n in (bn,wn):
        x=subprocess.run([IP,"netns","exec",n,"/usr/bin/readlink","/proc/self/ns/net"],env=CLEAN,
          stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=3,check=True)
        names.append(x.stdout.decode().strip())
    r=os.readlink("/proc/self/ns/net");need(len(set([r,*names]))==3)
    a,b=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
    for s in (a,b):s.setsockopt(socket.SOL_SOCKET,socket.SO_PASSCRED,1)
    args=str(root/"code/t17-live-descriptor-transport.py");plan=str(root/"plan.json")
    pri=str(root/"broker")
    children=[]
    try:
        def spawn(prefix,pass_fds=(),stdout=subprocess.PIPE):
            pr=subprocess.Popen(prefix,pass_fds=pass_fds,env=CLEAN,stdin=subprocess.PIPE,
              stdout=stdout,stderr=subprocess.DEVNULL,cwd=root/"subject")
            if pr.stdin is not None and len(children)>1:pr.stdin.close()
            children.append(pr);return pr
        d=spawn(drop(d_uid,d_gid)+[PY,"-I",args,"dialer",str(a.fileno()),plan],(a.fileno(),))
        gateway=spawn([IP,"netns","exec",bn]+drop(b_uid,b_gid)+[PY,"-I",args,"gateway",str(b.fileno()),plan,
          "--node",node,"--entry",str(root/"code/t17-live-descriptor-broker.mjs"),"--seal",str(root/"seal.json"),
          "--attested",str(root/"attest.json"),"--private",pri,"--socket",str(root/"socket-dir/s"),
          "--worker-uid",str(w_uid),"--worker-gid",str(w_gid)],(3,b.fileno()))
        a.close();b.close();os.close(3)
        identity(rd(d),d,d_uid,d_gid,r);identity(rd(gateway),gateway,b_uid,b_gid,names[0])
        plan=json.loads((root/"plan.json").read_text(encoding="utf-8"))
        session=cl.mono_limit(plan["clock"]) # immutable anchored minimum, never fresh relative 95s
        send(d,{"peer":[gateway.pid,b_uid,b_gid],"deadline":session})
        send(gateway,{"peer":[d.pid,d_uid,d_gid],"deadline":session})
        available=False
        for _ in range(100):
            if gateway.poll() is not None:break
            if (root/"socket-dir/s").is_socket():available=True;break
            time.sleep(.04)
        need(available)
        os.chown(root/"socket-dir/s",b_uid,w_gid);os.chmod(root/"socket-dir/s",0o660)
        with open(root/"capture/worker.json","xb") as out:
            w=spawn([IP,"netns","exec",wn]+drop(w_uid,w_gid)+[
               "/usr/bin/env","-i","PATH=/usr/bin:/bin",f"HOME={root}/worker/home",f"TMPDIR={root}/worker/tmp",
               "GIT_CONFIG_NOSYSTEM=1","GIT_CONFIG_GLOBAL=/dev/null","GIT_CONFIG_COUNT=1",
               "GIT_CONFIG_KEY_0=safe.directory",f"GIT_CONFIG_VALUE_0={root}/subject",
               node,"--import","tsx",str(root/"code/ipc/t17-ipc-native-integration.mjs"),str(root/"socket-dir/s"),
               str(b_uid),str(b_gid),str(w_gid),"0660",str(root/"worker.json")],stdout=out)
            ok=w.wait(timeout=cl.remaining_seconds(plan["clock"],session))==0
        if not ok and gateway.poll() is None:gateway.kill()
        g_ok=gateway.wait(timeout=5)==0
        if not (ok and g_ok) and d.poll() is None:d.kill()
        d_ok=d.wait(timeout=5)==0
        return ok and g_ok and d_ok
    finally:
        a.close();b.close()
        for pr in children:
            if pr.poll() is None:pr.kill();pr.wait(timeout=2)
            if pr.stdin is not None:pr.stdin.close()
            if pr.stdout is not None:pr.stdout.close()
if __name__=="__main__":
    try:sys.exit(0 if main() else 1)
    except Exception:
        print("T17_DESCRIPTOR_SUPERVISOR_BLOCKED",file=sys.stderr)
        sys.exit(1)

