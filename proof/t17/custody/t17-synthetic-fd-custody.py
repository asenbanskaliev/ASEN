#!/usr/bin/env python3
"""Synthetic FD custody and TLS route rehearsal; no live endpoint or credential."""
import argparse, ctypes, errno, json, os, re, secrets, socket, ssl, stat, struct, sys
from pathlib import Path
HOST="broker-fixture.invalid"
ADDRESS="192.0.2.2"
MARK=b"T17_NATIVE_FIXTURE\n"
OK=b"T17_CUSTODY_OK\n"
def need(x):
    if not x: raise RuntimeError("T17_FD_CUSTODY_BLOCKED")
def fixed_env():
    need(not any(re.search(r"TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL|PROXY",k,re.I) for k in os.environ))
def peer(sock):
    return struct.unpack("3i",sock.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,struct.calcsize("3i")))
def read_to(sock,n):
    out=bytearray()
    while len(out)<n:
        v=sock.recv(n-len(out));need(bool(v));out.extend(v)
    return bytes(out)
def lineage():
    s=Path("/proc/self/status").read_text(encoding="ascii")
    need(re.search(r"^NoNewPrivs:\s+1$",s,re.M) and re.search(r"^CapEff:\s+0+$",s,re.M))
def inject():
    # Trusted throwaway seeder. Only anonymous pipe stdout; no temp secret file.
    sys.stdout.buffer.write(b"T17-FD-"+secrets.token_hex(24).encode("ascii"))
def read_once(fd=0):
    # The descriptor must be an anonymous pipe, not a file, socket or inherited env.
    need(stat.S_ISFIFO(os.fstat(fd).st_mode) and re.fullmatch(r"pipe:\[\d+\]",os.readlink(f"/proc/self/fd/{fd}")))
    out=bytearray()
    try:
        while len(out)<=55:
            x=os.read(fd,56-len(out))
            if not x:break
            out.extend(x)
        need(re.fullmatch(rb"T17-FD-[a-f0-9]{48}",out))
        return out
    finally:
        os.close(fd)
def ssl_client(ca,hostname,ip=ADDRESS,port=443):
    need(ip in {ADDRESS,"127.0.0.1"}) # Python unit can exercise Linux sockets, never Internet.
    context=ssl.create_default_context(cafile=ca)
    context.minimum_version=ssl.TLSVersion.TLSv1_2
    need(context.check_hostname and context.verify_mode==ssl.CERT_REQUIRED)
    s=socket.socket(socket.AF_INET,socket.SOCK_STREAM);s.settimeout(1.5)
    try:
        s.connect((ip,port))
        tls=context.wrap_socket(s,server_hostname=hostname)
        need(tls.getpeername()[0]==ip)
        return tls
    except Exception:
        s.close();raise
def fixture(crt,key,ready,ip=ADDRESS,port=443):
    need(ip in {ADDRESS,"127.0.0.1"})
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.minimum_version=ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(crt,key)
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as listener:
        listener.settimeout(12);listener.bind((ip,port));listener.listen(2)
        Path(ready).write_text(str(listener.getsockname()[1]),encoding="ascii")
        bad=0
        while True:
            raw,_=listener.accept()
            with raw:
                raw.settimeout(3)
                try: conn=ctx.wrap_socket(raw,server_side=True)
                except ssl.SSLError:
                    bad+=1;need(bad==1);continue
                with conn:
                    value=read_to(conn,55)
                    need(bad==1 and re.fullmatch(rb"T17-FD-[a-f0-9]{48}",value))
                    conn.sendall(OK);return   # exactly one successful presentation, then closes
def broker(sockpath,worker_uid,worker_gid,ca,ready):
    lineage();os.umask(0o177)
    need(set(n for _,n in socket.if_nameindex())=={"lo","t17b"})
    libc=ctypes.CDLL(None,use_errno=True)
    need(libc.prctl(4,0,0,0,0)==0) # PR_SET_DUMPABLE=0, plus differing UID.
    token=read_once()
    try:
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(10);s.bind(sockpath);s.listen(1)
            Path(ready).write_text(str(os.getpid()),encoding="ascii")
            conn,_=s.accept()
            with conn:
                conn.settimeout(3);pid,uid,gid=peer(conn)
                need(pid>0 and uid==worker_uid and gid==worker_gid)
                need(read_to(conn,len(MARK))==MARK and conn.recv(1)==b"")
                try:
                    denied=ssl_client(ca,"untrusted-fixture.invalid")
                except ssl.SSLCertVerificationError:pass
                else:
                    denied.close();raise RuntimeError("T17_FD_CUSTODY_BLOCKED")
                with ssl_client(ca,HOST) as tls:
                    tls.sendall(token);need(read_to(tls,len(OK))==OK)
                conn.sendall(OK);conn.shutdown(socket.SHUT_WR)
    finally:
        token[:]=b"\0"*len(token)
def worker(path,broker_uid,broker_gid,worker_gid,broker_pid,private_log):
    lineage();need(set(n for _,n in socket.if_nameindex())=={"lo"})
    for p in (private_log,f"/proc/{broker_pid}/fd",f"/proc/{broker_pid}/fd/0",f"/proc/{broker_pid}/environ",f"/proc/{broker_pid}/mem"):
        need(not os.access(p,os.R_OK))
        try:
            fd=os.open(p,os.O_RDONLY)
        except OSError as e:need(e.errno in {errno.EACCES,errno.EPERM,errno.ENOENT})
        else:os.close(fd);raise RuntimeError("T17_FD_CUSTODY_BLOCKED")
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as n:
        n.settimeout(.22)
        try:n.connect((ADDRESS,443))
        except OSError as e:need(e.errno in {errno.ENETUNREACH,errno.EHOSTUNREACH,errno.EACCES,errno.EPERM})
        else:raise RuntimeError("T17_FD_CUSTODY_BLOCKED")
    st=os.lstat(path)
    need(stat.S_ISSOCK(st.st_mode) and st.st_uid==broker_uid and st.st_gid==worker_gid and stat.S_IMODE(st.st_mode)==0o660)
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(5);s.connect(path);pid,uid,gid=peer(s)
        need(pid==broker_pid and uid==broker_uid and gid==broker_gid)
        s.sendall(MARK);s.shutdown(socket.SHUT_WR)
        need(read_to(s,len(OK))==OK and s.recv(1)==b"")
    print(json.dumps({"syntheticFdOnce":True,"workerDeniedProcAndEgress":True,"localTlsIdentityVerified":True,
      "wrongTlsHostDenied":True,"externalProviderCalls":0,"originalT17Admitted":False}))
def main():
    fixed_env();a=sys.argv[1:]
    if a[0]=="seed":inject()
    elif a[0]=="fixture":fixture(*a[1:])
    elif a[0]=="broker":broker(a[1],int(a[2]),int(a[3]),a[4],a[5])
    elif a[0]=="worker":worker(a[1],int(a[2]),int(a[3]),int(a[4]),int(a[5]),a[6])
    else:raise RuntimeError("blocked")
if __name__=="__main__":
    try:main()
    except Exception:
        print("T17_FD_CUSTODY_BLOCKED",file=sys.stderr)
        sys.exit(1)

