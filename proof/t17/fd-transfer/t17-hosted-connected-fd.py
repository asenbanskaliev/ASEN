#!/usr/bin/env python3
"""Hosted-only novel conjunction; network mutations limited to new lo-only netns."""
import errno,importlib.util,json,os,re,selectors,socket,ssl,stat,subprocess,sys,tempfile,threading,time
from pathlib import Path
src=Path(__file__).with_name("t17-local-connected-fd.py")
sp=importlib.util.spec_from_file_location("fdlocal",src);m=importlib.util.module_from_spec(sp);sp.loader.exec_module(m)
CLEAN={"PATH":"/usr/bin:/bin","LC_ALL":"C","HOME":"/nonexistent","PYTHONDONTWRITEBYTECODE":"1"}
IP="/usr/sbin/ip"; PRIV="/usr/bin/setpriv"; PY="/usr/bin/python3"
def need(x):
    if not x:raise RuntimeError("T17_HOSTED_CONNECTED_FD_BLOCKED")
def cmd(args,capture=False):
    x=subprocess.run(args,timeout=4,env=CLEAN,check=True,stdin=subprocess.DEVNULL,
      stdout=subprocess.PIPE if capture else subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    return x.stdout
def exact(sock,n):
    out=bytearray()
    while len(out)<n:
        part=sock.recv(n-len(out));need(bool(part));out.extend(part)
    return bytes(out)
def send_line(pr,v):
    pr.stdin.write((json.dumps(v,separators=(",",":"))+"\n").encode());pr.stdin.flush()
def read_line(pr,seconds=4):
    end=time.monotonic()+seconds;buf=bytearray()
    with selectors.DefaultSelector() as mux:
        mux.register(pr.stdout,selectors.EVENT_READ)
        while len(buf)<512:
            left=end-time.monotonic();need(left>0 and bool(mux.select(left)))
            b=os.read(pr.stdout.fileno(),1);need(bool(b));buf.extend(b)
            if b==b"\n":return json.loads(buf)
    raise RuntimeError("blocked")
def state():
    data=Path("/proc/self/status").read_text(encoding="ascii")
    need(re.search(r"^NoNewPrivs:\s+1$",data,re.M) and re.search(r"^CapEff:\s+0+$",data,re.M))
    return {"pid":os.getpid(),"uid":os.getuid(),"gid":os.getgid(),"namespace":os.readlink("/proc/self/ns/net")}
def cross(fdrole,fd,ca):
    live=state()
    if fdrole=="broker":need(set(n for _,n in socket.if_nameindex())=={"lo"})
    print(json.dumps(live),flush=True)
    spec=json.loads(sys.stdin.readline(1024))
    need(set(spec)=={"peer","port","nonce","expires"})
    with m.control_socket(fd) as s:
        if fdrole=="dialer":m.dialer(s,tuple(spec["peer"]),spec["port"],spec["nonce"],spec["expires"])
        elif fdrole=="broker":
            def ready(sockfd):
                print(json.dumps({"fd":sockfd}),flush=True)
                m.live(spec["expires"])
                need(json.loads(sys.stdin.readline(256))=={"continue":True})
            m.broker(s,tuple(spec["peer"]),spec["port"],spec["nonce"],spec["expires"],ca,on_received=ready)
        else:raise RuntimeError("blocked")
    if fdrole=="dialer":need(json.loads(sys.stdin.readline(256))=={"continue":True})
def worker(cap):
    live=state()
    need(set(n for _,n in socket.if_nameindex())=={"lo"})
    spec=json.loads(sys.stdin.readline(1024))
    need(set(spec)=={"broker","dialer","fd","port"} and all(type(v) is int and v>0 for v in spec.values()))
    for role in ("broker","dialer"):
        for target in ("fd",f"fd/{spec['fd']}","environ","mem"):
            path=f"/proc/{spec[role]}/{target}"
            need(not os.access(path,os.R_OK))
            try: x=os.open(path,os.O_RDONLY)
            except OSError as e:need(e.errno in {errno.EACCES,errno.EPERM,errno.ENOENT})
            else:os.close(x);raise RuntimeError("blocked")
    # Only three stdio descriptors are inherited; scanning fd directory itself
    # can open and immediately close an extra fd, so F_GETFD decides membership.
    for fd in (int(x) for x in os.listdir("/proc/self/fd") if x.isdecimal() and int(x)>=3):
        try:os.fstat(fd)
        except OSError as e:need(e.errno==errno.EBADF)
        else:raise RuntimeError("blocked")
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as s:
        s.settimeout(.3)
        try:s.connect((m.IP,spec["port"]))
        except OSError as e:need(e.errno in {errno.ECONNREFUSED,errno.ENETUNREACH,errno.EHOSTUNREACH,errno.EACCES,errno.EPERM})
        else:raise RuntimeError("blocked")
    print(json.dumps({"state":live,"processResourcesDenied":True,"noDescriptorsInherited":True,"directFixtureDenied":True}),flush=True)
def exact_identity(record,process,uid,gid,namespace):
    need(record=={"pid":process.pid,"uid":uid,"gid":gid,"namespace":namespace})
    data=Path(f"/proc/{process.pid}/status").read_text(encoding="ascii")
    u=re.search(r"^Uid:\s+(\d+)\s+(\d+)\s+\d+\s+\d+$",data,re.M)
    g=re.search(r"^Gid:\s+(\d+)\s+(\d+)\s+\d+\s+\d+$",data,re.M)
    need(u is not None and g is not None and tuple(map(int,u.groups()))==(uid,uid) and tuple(map(int,g.groups()))==(gid,gid))
    need(os.readlink(f"/proc/{process.pid}/ns/net")==namespace)
def drop(uid,gid):
    return [PRIV,"--reuid",str(uid),"--regid",str(gid),"--clear-groups","--no-new-privs",
      "--bounding-set=-all","--inh-caps=-all","--ambient-caps=-all"]
def host(state_dir,broker_ns,worker_ns,duid,dgid,buid,bgid,wuid,wgid,runner):
    need(os.getuid()==0 and len({0,duid,buid,wuid,runner})==5 and len({dgid,bgid,wgid})==3)
    path=Path(state_dir)
    cert,key=(str(path/n) for n in ("crt.pem","private/tls.pem"))
    cmd(["/usr/bin/openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN="+m.HOST,
      "-addext","subjectAltName=DNS:"+m.HOST,"-keyout",key,"-out",cert]);os.chmod(cert,0o444)
    root_ns=os.readlink("/proc/self/ns/net")
    bn=cmd([IP,"netns","exec",broker_ns,"/usr/bin/readlink","/proc/self/ns/net"],True).decode().strip()
    wn=cmd([IP,"netns","exec",worker_ns,"/usr/bin/readlink","/proc/self/ns/net"],True).decode().strip()
    need(len({root_ns,bn,wn})==3)
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.load_cert_chain(cert,key)
    children=[];trace=[]
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as listener:
      listener.bind((m.IP,0));listener.listen(2);listener.settimeout(8);port=listener.getsockname()[1]
      def fixture():
        try:
          r,_=listener.accept()
          with r:
            r.settimeout(4)
            with ctx.wrap_socket(r,server_side=True) as tls:
              trace.append(exact(tls,len(b"T17-FD-LOCAL-ONLY\n"))==b"T17-FD-LOCAL-ONLY\n")
              tls.sendall(b"T17-FD-PONG\n")
          listener.settimeout(.12)
          try:
            unwanted,_=listener.accept();unwanted.close();trace.append(False)
          except TimeoutError:pass
        except Exception:trace.append(False)
      ft=threading.Thread(target=fixture,daemon=True);ft.start()
      a,b=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
      for s in (a,b):s.setsockopt(socket.SOL_SOCKET,socket.SO_PASSCRED,1)
      def spawn(ns,uid,gid,role,fd=None):
        prefix=[IP,"netns","exec",ns] if ns else []
        extra=[] if fd is None else [str(fd),cert]
        out=subprocess.Popen(prefix+drop(uid,gid)+[PY,"-I",__file__,role]+extra,env=CLEAN,
          pass_fds=() if fd is None else (fd,),stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        children.append(out);return out
      try:
        d=spawn(None,duid,dgid,"dialer",a.fileno());br=spawn(broker_ns,buid,bgid,"broker",b.fileno())
        a.close();b.close()
        exact_identity(read_line(d),d,duid,dgid,root_ns);exact_identity(read_line(br),br,buid,bgid,bn)
        expires=time.monotonic_ns()+9_000_000_000
        nonce=os.urandom(32).hex()
        send_line(d,{"peer":[br.pid,buid,bgid],"port":port,"nonce":nonce,"expires":expires})
        send_line(br,{"peer":[d.pid,duid,dgid],"port":port,"nonce":nonce,"expires":expires})
        f=read_line(br);need(set(f)=={"fd"} and type(f["fd"]) is int and 3<=f["fd"]<256)
        need(br.poll() is None and d.poll() is None) # broker holds the live received descriptor while worker proves denial
        w=spawn(worker_ns,wuid,wgid,"worker")
        send_line(w,{"broker":br.pid,"dialer":d.pid,"fd":f["fd"],"port":port})
        proof=read_line(w)
        need(set(proof)=={"state","processResourcesDenied","noDescriptorsInherited","directFixtureDenied"})
        # Worker stays alive until independently registered, including namespace.
        exact_identity(proof["state"],w,wuid,wgid,wn)
        need(all(proof[k] is True for k in ("processResourcesDenied","noDescriptorsInherited","directFixtureDenied")))
        send_line(w,{"continue":True});need(w.wait(timeout=2)==0)
        send_line(d,{"continue":True});send_line(br,{"continue":True})
        need(br.wait(timeout=5)==0 and d.wait(timeout=2)==0)
        ft.join(2)
        need(trace==[True] and not ft.is_alive())
      finally:
        a.close();b.close()
        for pr in children:
          if pr.poll() is None:pr.kill();pr.wait(timeout=2)
          pr.stdin.close();pr.stdout.close()
    print("T17 SCM_RIGHTS PASS: distinct UIDs and lo-only broker/worker namespaces, one transferred FD, worker read/direct-route denied, local pinned TLS, zero providers.")
if __name__=="__main__":
    try:
        a=sys.argv[1:]
        if a[0] in ("broker","dialer"):cross(a[0],int(a[1]),a[2])
        elif a[0]=="worker":
            worker(None)
            need(json.loads(sys.stdin.readline(256))=={"continue":True})
        elif a[0]=="host":host(*a[1:4],*(int(x) for x in a[4:]))
        else:raise RuntimeError("blocked")
    except Exception:
        print("T17_HOSTED_CONNECTED_FD_BLOCKED",file=sys.stderr)
        sys.exit(1)

