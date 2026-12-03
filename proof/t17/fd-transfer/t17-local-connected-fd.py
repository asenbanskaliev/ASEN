#!/usr/bin/env python3
"""Novel local-only proof: exact one connected FD handed to broker over Unix IPC."""
import array, json, os, re, socket, ssl, struct, subprocess, sys, time
IP="127.0.0.1"
HOST="t17-fd-fixture.invalid"
MAX=512
FMT="3i"
class Blocked(Exception):pass
def need(v):
    if not v:raise Blocked("T17_FD_TRANSFER_BLOCKED")
def live(deadline):
    remaining=(deadline-time.monotonic_ns())/1e9
    need(0<remaining<=15)
    return remaining
def strict_obj_pairs(pairs):
    out={}
    for k,v in pairs:
        need(k not in out);out[k]=v
    return out
def object_packet(raw):
    need(2<=len(raw)<=MAX)
    v=json.loads(raw,object_pairs_hook=strict_obj_pairs,parse_constant=lambda k:need(False))
    need(type(v) is dict)
    return v
def send(s,value,fd=None):
    raw=json.dumps(value,separators=(",",":")).encode()
    need(2<=len(raw)<=MAX)
    anc=[] if fd is None else [(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array("i",[fd]))]
    need(s.sendmsg([raw],anc)==len(raw))
def recv(s,expected,fd_count,deadline):
    s.settimeout(live(deadline))
    # Extra slots permit explicit multiple FD checks; any truncation poisons.
    input_size=socket.CMSG_SPACE(struct.calcsize(FMT))+socket.CMSG_SPACE(array.array("i").itemsize*4)
    raw,anc,flags,_=s.recvmsg(MAX+1,input_size,socket.MSG_CMSG_CLOEXEC)
    fds=[];cred=None
    try:
        # Collect every kernel-installed fd first so all are closed on rejection.
        for lev,kind,data in anc:
            if lev==socket.SOL_SOCKET and kind==socket.SCM_RIGHTS:
                a=array.array("i")
                need(len(data)%a.itemsize==0)
                a.frombytes(data);fds.extend(a)
        need(not (flags&(socket.MSG_TRUNC|socket.MSG_CTRUNC)))
        for lev,kind,data in anc:
            need(lev==socket.SOL_SOCKET)
            if kind==socket.SCM_CREDENTIALS:
                need(cred is None and len(data)==struct.calcsize(FMT))
                cred=struct.unpack(FMT,data)
            else:need(kind==socket.SCM_RIGHTS)
        need(cred==expected and len(fds)==fd_count)
        need(all(not os.get_inheritable(fd) for fd in fds))
        live(deadline)
        return object_packet(raw),fds
    except Exception:
        for fd in fds:os.close(fd)
        raise
def endpoint(port):
    # This file is incapable of selecting a non-local target or a resolver.
    need(type(port) is int and 1024<=port<=65535)
    return IP,port
def control_socket(fd):
    need(type(fd) is int and fd>=3)
    s=socket.socket(fileno=fd)
    need(s.family==socket.AF_UNIX and s.getsockopt(socket.SOL_SOCKET,socket.SO_TYPE)==socket.SOCK_SEQPACKET
       and s.getsockopt(socket.SOL_SOCKET,socket.SO_PASSCRED)==1)
    return s
def packet(nonce,expires,stage):
    need(type(nonce) is str and re.fullmatch(r"[a-f0-9]{64}",nonce))
    return {"schema":"asen.t17.fixture-fd-transfer/v1","ordinal":1,"nonce":nonce,"expires":expires,"stage":stage}
def exact_packet(got,expected):
    need(got==expected and type(got.get("ordinal")) is int and type(got.get("expires")) is int)
def dialer(s,broker,port,nonce,expires,on_dial=lambda:None):
    got,_=recv(s,broker,0,expires)
    exact_packet(got,packet(nonce,expires,"request"))
    # No arbitrary route from untrusted control frame.
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as downstream:
        downstream.settimeout(live(expires));on_dial();downstream.connect(endpoint(port))
        need(downstream.getpeername()==endpoint(port))
        send(s,packet(nonce,expires,"connected"),downstream.fileno())
    # One request per invocation. Close parent's copy before returning.
def broker(s,dialer_creds,port,nonce,expires,ca,host=HOST,check_no_child_inheritance=True,second_read_test=True,on_received=None):
    send(s,packet(nonce,expires,"request"))
    got,[fd]=recv(s,dialer_creds,1,expires)
    try:
        exact_packet(got,packet(nonce,expires,"connected"))
        raw=socket.socket(fileno=fd)
    except Exception:
        os.close(fd);raise
    with raw:
        need(raw.family==socket.AF_INET and raw.getsockopt(socket.SOL_SOCKET,socket.SO_TYPE)==socket.SOCK_STREAM and
          raw.getsockopt(socket.SOL_SOCKET,socket.SO_PROTOCOL)==socket.IPPROTO_TCP and raw.getpeername()==endpoint(port))
        if on_received is not None:on_received(raw.fileno())
        if check_no_child_inheritance:
            # Positive kernel check that the same currently open fd is not
            # inherited by a subprocess receiving no pass_fds.
            test="import os,sys\ntry: os.fstat(int(sys.argv[1]))\nexcept OSError: raise SystemExit(0)\nraise SystemExit(1)"
            child=subprocess.run([sys.executable,"-I","-c",test,str(fd)],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,
                  stderr=subprocess.DEVNULL,close_fds=True,env={"PATH":"/usr/bin:/bin"},timeout=1,check=False)
            need(child.returncode==0)
        ctx=ssl.create_default_context(cafile=ca)
        ctx.minimum_version=ssl.TLSVersion.TLSv1_2
        need(ctx.check_hostname and ctx.verify_mode==ssl.CERT_REQUIRED)
        raw.settimeout(live(expires))
        with ctx.wrap_socket(raw,server_hostname=host) as tls:
            need(tls.getpeername()==endpoint(port))
            tls.settimeout(live(expires));tls.sendall(b"T17-FD-LOCAL-ONLY\n")
            wanted=b"T17-FD-PONG\n"; reply=bytearray()
            while len(reply)<len(wanted):
                tls.settimeout(live(expires)); part=tls.recv(len(wanted)-len(reply));need(bool(part));reply.extend(part)
            need(reply==wanted)
    if second_read_test:
        # Data plane control closed after one fd; no extra retries or sockets.
        s.settimeout(live(expires))
        data,anc,flags,_=s.recvmsg(MAX+1,0,socket.MSG_CMSG_CLOEXEC)
        need(data==b"" and not anc and not flags&(socket.MSG_TRUNC|socket.MSG_CTRUNC))
def child_main(role,fd,ca):
    # Root/orchestrator exact synthetic instructions, not data from IPC.
    fixed=json.loads(sys.stdin.readline(1024))
    need(set(fixed)=={"peer","port","nonce","expires","host"})
    creds=tuple(fixed["peer"])
    need(len(creds)==3 and type(creds[0]) is int and creds[0]>0 and all(type(x) is int and x>=0 for x in creds))
    need(fixed["host"] in {HOST,"wrong-fd-fixture.invalid"})
    with control_socket(fd) as s:
        if role=="dialer":dialer(s,creds,fixed["port"],fixed["nonce"],fixed["expires"])
        elif role=="broker":broker(s,creds,fixed["port"],fixed["nonce"],fixed["expires"],ca,fixed["host"])
        else:raise Blocked()
if __name__=="__main__":
    try:child_main(sys.argv[1],int(sys.argv[2]),sys.argv[3])
    except Exception:
        print("T17_FD_TRANSFER_BLOCKED",file=sys.stderr)
        sys.exit(1)

