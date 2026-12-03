#!/usr/bin/env python3
"""Real descriptor-only transport. Sole credential FD, strict private IPC, no DNS."""
import argparse, base64, hashlib, select, http.client, importlib.util, ipaddress, json, os, re, selectors, signal, socket, ssl, stat, subprocess, sys, time
from pathlib import Path
src=Path(__file__).with_name("t17-local-connected-fd.py")
clock_spec=importlib.util.spec_from_file_location('deadline',Path(__file__).with_name('t17-live-deadline.py'))
cl=importlib.util.module_from_spec(clock_spec);clock_spec.loader.exec_module(cl)
sp=importlib.util.spec_from_file_location("fdlocal",src);m=importlib.util.module_from_spec(sp);sp.loader.exec_module(m)
CLEAN={"PATH":"/usr/bin:/bin","LC_ALL":"C","HOME":"/nonexistent"}
HOST="integrate.api.nvidia.com"
BODY_PATH="/v1/chat/completions"
MAX_RESPONSE=24576
http.client._MAXLINE=8192
http.client._MAXHEADERS=32
def stop(x):
    if not x:raise RuntimeError("T17_TYPED_DESCRIPTOR_TRANSPORT_BLOCKED")
def fixed_json(p,owner=0):
    st=os.lstat(p)
    stop(stat.S_ISREG(st.st_mode) and st.st_uid==owner and st.st_mode&0o022==0 and 0<st.st_size<=8192)
    return m.object_packet(Path(p).read_bytes()) if st.st_size<=m.MAX else json.loads(Path(p).read_bytes(),object_pairs_hook=m.strict_obj_pairs)
def boot(path):
    plan=fixed_json(path)
    ip=ipaddress.IPv4Address(plan["ipv4"])
    stop(set(plan)=={"binding","clock","ipv4","expected"} and ip.is_global and not ip.is_multicast and len(plan["expected"])==6)
    stop(all(type(x) is list and len(x)==2 and type(x[0]) is int and 0<x[0]<=749 and type(x[1]) is str and re.fullmatch(r"[a-f0-9]{64}",x[1]) for x in plan["expected"]))
    lease=plan["binding"]["lease"];stop(re.fullmatch(r"[a-f0-9]{64}",lease) and plan["clock"]["wallExpiryMs"]==plan["binding"]["wallExpiryMs"])
    cl.mono_limit(plan["clock"])
    print(json.dumps({"pid":os.getpid(),"uid":os.getuid(),"gid":os.getgid(),"namespace":os.readlink("/proc/self/ns/net")}),flush=True)
    spec=json.loads(sys.stdin.readline(1024));stop(set(spec)=={"peer","deadline"})
    stop(len(spec["peer"])==3 and all(type(x) is int and x>0 for x in spec["peer"]))
    stop(type(spec["deadline"]) is int and spec["deadline"]<=int(plan["clock"]["monotonicExpiryNs"]))
    cl.bounded_deadline(plan["clock"],spec["deadline"])
    return plan,lease,tuple(spec["peer"]),spec["deadline"]
def ticket(lease,n,deadline,stage):
    stop(type(n) is int and 1<=n<=6 and type(deadline) is int)
    return {"schema":"asen.t17.real.connected-fd/v1","lease":lease,"ordinal":n,"expires":deadline,"stage":stage}
def exact_peer(raw,plan):
    stop(raw.family==socket.AF_INET and raw.getsockopt(socket.SOL_SOCKET,socket.SO_TYPE)==socket.SOCK_STREAM and
      raw.getsockopt(socket.SOL_SOCKET,socket.SO_PROTOCOL)==socket.IPPROTO_TCP and raw.getpeername()==(plan["ipv4"],443))
def dialer(ctl,plan,lease,peer,session):
    for n in range(1,7):
        wait=cl.bounded_deadline(plan["clock"],min(session,time.monotonic_ns()+8_000_000_000))
        t,none=m.recv(ctl,peer,0,wait)
        deadline=t.get("expires")
        stop(type(deadline) is int and time.monotonic_ns()<deadline<=session and t==ticket(lease,n,deadline,"request"))
        cl.bounded_deadline(plan["clock"],deadline) # before descriptor allocation and numeric dial
        with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as downstream:
            downstream.settimeout(cl.remaining_seconds(plan["clock"],deadline))
            cl.bounded_deadline(plan["clock"],deadline)
            downstream.connect((plan["ipv4"],443))  # Literal numeric pin; no name resolver or provider request.
            exact_peer(downstream,plan)
            cl.bounded_deadline(plan["clock"],deadline)
            m.send(ctl,ticket(lease,n,deadline,"connected"),downstream.fileno())
def key_once(fd):
    stop(fd==3 and stat.S_ISFIFO(os.fstat(fd).st_mode) and re.fullmatch(r"pipe:\[\d+\]",os.readlink(f"/proc/self/fd/{fd}")))
    result=bytearray()
    try:
        while len(result)<=256:
            b=os.read(fd,257-len(result))
            if not b:break
            result.extend(b)
        stop(re.fullmatch(rb"[A-Za-z0-9._-]{16,256}",result))
        return result
    finally:os.close(fd)
def active_consumer(conn):
    poll=select.poll();poll.register(conn,select.POLLERR|select.POLLHUP|select.POLLNVAL)
    stop(not poll.poll(0)) # normal client write-half-close is not POLLHUP

def read_bounded_sse(res,length):
    raw=res.read(MAX_RESPONSE+1)
    stop(0<len(raw)<=MAX_RESPONSE and (not length or len(raw)==int(length[0])))
    return raw

def request_tls(ctl,plan,lease,peer,n,session,role_deadline,body,key,consumer):
    deadline=cl.bounded_deadline(plan["clock"],min(session,role_deadline))
    active_consumer(consumer)
    def alarm(*_):raise TimeoutError()
    prev=signal.signal(signal.SIGALRM,alarm)
    signal.setitimer(signal.ITIMER_REAL,cl.remaining_seconds(plan["clock"],deadline))
    try:
        active_consumer(consumer);cl.bounded_deadline(plan["clock"],deadline)
        m.send(ctl,ticket(lease,n,deadline,"request"))
        got,[fd]=m.recv(ctl,peer,1,deadline)
        try:
            stop(got==ticket(lease,n,deadline,"connected"));raw=socket.socket(fileno=fd)
        except Exception:os.close(fd);raise
        with raw:
            exact_peer(raw,plan);raw.settimeout(cl.remaining_seconds(plan["clock"],deadline))
            active_consumer(consumer)
            cx=ssl.create_default_context();cx.minimum_version=ssl.TLSVersion.TLSv1_2
            stop(cx.check_hostname and cx.verify_mode==ssl.CERT_REQUIRED)
            with cx.wrap_socket(raw,server_hostname=HOST) as tls:
                exact_peer(tls,plan)
                encoded=body.encode("utf-8")
                head=bytearray((f"POST {BODY_PATH} HTTP/1.1\r\nHost: {HOST}\r\n"
                 "Accept: text/event-stream\r\nContent-Type: application/json\r\nConnection: close\r\n"
                 f"Content-Length: {len(encoded)}\r\nAuthorization: Bearer ").encode())
                try:
                    head.extend(key);head.extend(b"\r\n\r\n");head.extend(encoded)
                    active_consumer(consumer);tls.settimeout(cl.remaining_seconds(plan["clock"],deadline))
                    tls.sendall(head) # single POST; outer monotonic role alarm remains live
                finally:head[:]=b"\0"*len(head)
                res=http.client.HTTPResponse(tls,method="POST")
                try:
                    res.begin()
                    headers=res.headers; types=headers.get_all("Content-Type") or []
                    stop(res.status==200 and len(types)==1 and types[0].lower().split(";",1)[0].strip()=="text/event-stream"
                     and not headers.get_all("Location") and (headers.get("Content-Encoding","identity").lower()=="identity"))
                    length=headers.get_all("Content-Length") or []; enc=headers.get_all("Transfer-Encoding") or []
                    stop(len(length)<=1 and len(enc)<=1 and not (length and enc) and (not length or (length[0].isdigit() and int(length[0])<=MAX_RESPONSE))
                     and (not enc or enc[0].lower()=="chunked"))
                    wire=read_bounded_sse(res,length)
                    active_consumer(consumer);cl.bounded_deadline(plan["clock"],deadline)
                    return wire
                finally:res.close()
    finally:signal.setitimer(signal.ITIMER_REAL,0);signal.signal(signal.SIGALRM,prev)
def inode_mode(p,expect_uid):
    st=os.lstat(p);stop(stat.S_ISREG(st.st_mode) and st.st_uid==expect_uid and st.st_mode&0o077==0)
def gateway(args,ctl,plan,lease,remote,session):
    stop(set(n for _,n in socket.if_nameindex())=={"lo"})
    os.umask(0o177)
    nr,nw=os.pipe(); rr,rw=os.pipe()
    # Credential fd 3 and descriptor ctl are intentionally not inherited by Node.
    proc=subprocess.Popen([args.node,args.entry,args.seal,args.attested,args.private,str(nw),str(rr)],
      stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,pass_fds=(nw,rr),env=CLEAN)
    os.close(nw);os.close(rr)
    key=None
    try:
        with socket.socket(socket.AF_UNIX) as server, os.fdopen(nr,"rb",buffering=0) as nreq, os.fdopen(rw,"wb",buffering=0) as nrep:
            server.settimeout(22);server.bind(args.socket);server.listen(1)
            for i in range(1,7):
                conn,_=server.accept()
                with conn:
                    conn.settimeout(16);pid,uid,gid=struct_unpack_peer(conn)
                    stop(pid>0 and uid==args.worker_uid and gid==args.worker_gid)
                    original=read_worker(conn)
                    stop(type(original.get("ordinal")) is int and original["ordinal"]==i and original.get("lease")==lease)
                    proc.stdin.write(json.dumps(original,separators=(",",":")).encode()+b"\n");proc.stdin.flush()
                    # Wait exclusively for the typed request from already pinned Node; no access to the key before durable reservation.
                    with selectors.DefaultSelector() as mux:
                        mux.register(nreq,selectors.EVENT_READ);stop(bool(mux.select(8)))
                    wire=nreq.readline(8193);stop(2<=len(wire)<=8192 and wire.endswith(b"\n"))
                    x=json.loads(wire,object_pairs_hook=m.strict_obj_pairs)
                    stop(set(x)=={"ordinal","lease","deadlineNs","body"} and x["ordinal"]==i and x["lease"]==lease and type(x["body"]) is str and
                      [len(x["body"].encode("utf-8")),hashlib.sha256(x["body"].encode("utf-8")).hexdigest()]==plan["expected"][i-1])
                    reserve=str(Path(args.private,f"{lease}.{i}.reserved"));inode_mode(reserve,os.getuid())
                    r=fixed_json(reserve,os.getuid());stop(r["ordinal"]==i and r["fixtureOnly"] is True)
                    stop(type(x["deadlineNs"]) is str and re.fullmatch(r"[0-9]{1,24}",x["deadlineNs"]))
                    role_deadline=int(x["deadlineNs"])
                    active_consumer(conn);cl.bounded_deadline(plan["clock"],min(role_deadline,session))
                    if key is None:
                        signal.signal(signal.SIGALRM,lambda *_:(_ for _ in ()).throw(TimeoutError()))
                        signal.setitimer(signal.ITIMER_REAL,min(2,cl.remaining_seconds(plan["clock"],min(role_deadline,session))))
                        try:key=key_once(3)
                        finally:signal.setitimer(signal.ITIMER_REAL,0)
                    active_consumer(conn);cl.bounded_deadline(plan["clock"],min(role_deadline,session))
                    raw=request_tls(ctl,plan,lease,remote,i,session,role_deadline,x["body"],key,conn)
                    response=json.dumps({"ordinal":i,"body":base64.b64encode(raw).decode()},separators=(",",":")).encode()+b"\n"
                    sent=0
                    while sent<len(response):
                        count=nrep.write(response[sent:]);stop(count is not None and count>0);sent+=count
                    with selectors.DefaultSelector() as mux:
                        mux.register(proc.stdout,selectors.EVENT_READ);stop(bool(mux.select(8)))
                    y=proc.stdout.readline(4097);stop(2<=len(y)<=4096 and y.endswith(b"\n"))
                    parsed=json.loads(y,object_pairs_hook=m.strict_obj_pairs);stop(parsed["ordinal"]==i)
                    send_worker(conn,parsed)
            proc.stdin.close();stop(proc.wait(timeout=8)==0)
    finally:
        if key is not None:key[:]=b"\0"*len(key)
        if proc.poll() is None:proc.kill();proc.wait(timeout=2)
def struct_unpack_peer(s):
    import struct
    return struct.unpack("3i",s.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,struct.calcsize("3i")))
def read_worker(s):
    import struct
    def exact(n):
        b=bytearray()
        until=time.monotonic()+3
        while len(b)<n:
            t=until-time.monotonic();stop(t>0)
            s.settimeout(t);part=s.recv(n-len(b));stop(bool(part));b.extend(part)
        return b
    n=struct.unpack("!I",exact(4))[0];stop(2<=n<=4096)
    body=exact(n);stop(s.recv(1)==b"")
    return json.loads(body,object_pairs_hook=m.strict_obj_pairs)
def send_worker(s,data):
    import struct
    b=json.dumps(data,separators=(",",":")).encode();stop(2<=len(b)<=4096)
    s.sendall(struct.pack("!I",len(b))+b);s.shutdown(socket.SHUT_WR)
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("role",choices=("dialer","gateway"));parser.add_argument("ctl",type=int);parser.add_argument("plan")
    for x in ("node","entry","seal","attested","private","socket"):parser.add_argument("--"+x)
    for x in ("worker-uid","worker-gid"):parser.add_argument("--"+x,type=int)
    args=parser.parse_args()
    stop(os.getuid()>0 and not any(re.search(r"TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL|PROXY|SSL_CERT",x,re.I) for x in os.environ))
    plan,lease,remote,session=boot(args.plan)
    with m.control_socket(args.ctl) as ctl:
        if args.role=="dialer":dialer(ctl,plan,lease,remote,session)
        else:gateway(args,ctl,plan,lease,remote,session)
if __name__=="__main__":
    try:main()
    except Exception:
        print("T17_TYPED_DESCRIPTOR_TRANSPORT_BLOCKED",file=sys.stderr)
        sys.exit(1)

