#!/usr/bin/env python3
"""Provider-free kernel topology proof. Endpoints are RFC 5737/4193 fixtures."""
import argparse, errno, json, os, re, selectors, socket, stat, struct, sys
from pathlib import Path
BROKER="192.0.2.1"
ALLOWED="192.0.2.2"
OTHER="192.0.2.3"
OTHER6="fd73:17::2"
WIRE=b"T17_FIXTURE_ONLY\n"
SUCCESS=b"T17_NETNS_OK\n"
FORBIDDEN=((ALLOWED,444,socket.AF_INET,socket.SOCK_STREAM),
           (OTHER,443,socket.AF_INET,socket.SOCK_STREAM),
           (ALLOWED,53,socket.AF_INET,socket.SOCK_DGRAM),
           (OTHER6,443,socket.AF_INET6,socket.SOCK_STREAM))
def need(x):
    if not x: raise RuntimeError("T17_NETWORK_TOPOLOGY_BLOCKED")
def fixed_env():
    need(not any(re.search(r"TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL|PROXY",k,re.I) for k in os.environ))
def read_fixed(sock,size):
    out=bytearray()
    while len(out)<size:
        part=sock.recv(size-len(out))
        need(bool(part));out.extend(part)
    return bytes(out)
def peer(sock):
    return struct.unpack("3i",sock.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,struct.calcsize("3i")))
def probe(ip,port,family,kind):
    with socket.socket(family,kind) as s:
        s.settimeout(.22)
        s.connect((ip,port));s.sendall(WIRE)
        return s.recv(64)
def blocked(ip,port,family,kind):
    try:
        # Receipt is required for allow path, but for denial any established
        # transport that returns a byte is an exposure, irrespective of content.
        probe(ip,port,family,kind)
    except OSError as e:
        need(isinstance(e,TimeoutError) or e.errno in {errno.ENETUNREACH,errno.EHOSTUNREACH,errno.EACCES,errno.EPERM})
        return
    raise RuntimeError("T17_NETWORK_TOPOLOGY_BLOCKED")
def fixture(ready):
    roles=[(ALLOWED,443,socket.AF_INET,socket.SOCK_STREAM),*FORBIDDEN]
    with selectors.DefaultSelector() as mux:
        for ip,port,family,kind in roles:
            sock=socket.socket(family,kind)
            if family==socket.AF_INET6:sock.setsockopt(socket.IPPROTO_IPV6,socket.IPV6_V6ONLY,1)
            sock.bind((ip,port))
            if kind==socket.SOCK_STREAM:sock.listen(8)
            mux.register(sock,selectors.EVENT_READ,kind)
        Path(ready).write_text("ready\n",encoding="ascii")
        while True:
            for hit,_ in mux.select():
                s=hit.fileobj
                if hit.data==socket.SOCK_DGRAM:
                    req,addr=s.recvfrom(64)
                    if req==WIRE:s.sendto(SUCCESS,addr)
                else:
                    conn,_=s.accept()
                    with conn:
                        conn.settimeout(.3)
                        if conn.recv(64)==WIRE:conn.sendall(SUCCESS)
def health():
    for ip,port,family,kind in [(ALLOWED,443,socket.AF_INET,socket.SOCK_STREAM),*FORBIDDEN]:
        need(probe(ip,port,family,kind)==SUCCESS)
def lineage():
    st=Path("/proc/self/status").read_text(encoding="ascii")
    need(re.search(r"^NoNewPrivs:\s+1$",st,re.M) and re.search(r"^CapEff:\s+0+$",st,re.M))
def broker(path,worker_uid,worker_gid):
    lineage();os.umask(0o177)
    need(set(n for _,n in socket.if_nameindex())=={"lo","t17b"})
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(12);s.bind(path);s.listen(1)
        conn,_=s.accept()
        with conn:
            conn.settimeout(3);pid,uid,gid=peer(conn)
            need(pid>0 and uid==worker_uid and gid==worker_gid)
            need(read_fixed(conn,len(WIRE))==WIRE and conn.recv(1)==b"")
            need(probe(ALLOWED,443,socket.AF_INET,socket.SOCK_STREAM)==SUCCESS)
            for args in FORBIDDEN:blocked(*args)
            conn.sendall(SUCCESS);conn.shutdown(socket.SHUT_WR)
def worker(path,broker_uid,broker_gid,worker_gid):
    lineage()
    need(set(n for _,n in socket.if_nameindex())=={"lo"})
    for args in [(ALLOWED,443,socket.AF_INET,socket.SOCK_STREAM),*FORBIDDEN]:
        blocked(*args)
    st=os.lstat(path)
    need(stat.S_ISSOCK(st.st_mode) and st.st_uid==broker_uid and st.st_gid==worker_gid and stat.S_IMODE(st.st_mode)==0o660)
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(5);s.connect(path);pid,uid,gid=peer(s)
        need(pid>0 and uid==broker_uid and gid==broker_gid)
        s.sendall(WIRE);s.shutdown(socket.SHUT_WR)
        need(read_fixed(s,len(SUCCESS))==SUCCESS and s.recv(1)==b"")
    print(json.dumps({"providerCalls":0,"allowedFixtureRoute":True,"otherIpDenied":True,"otherPortDenied":True,
      "udpDnsFixtureDenied":True,"ipv6Denied":True,"workerDirectIpAndDnsDenied":True,"authenticatedPrivateSocket":True}))
def main():
    fixed_env()
    args=sys.argv[1:]
    if args[0]=="fixture":fixture(args[1])
    elif args[0]=="health":health()
    elif args[0]=="broker":broker(args[1],int(args[2]),int(args[3]))
    elif args[0]=="worker":worker(args[1],int(args[2]),int(args[3]),int(args[4]))
    else: raise RuntimeError("blocked")
if __name__=="__main__":
    try:main()
    except Exception:
        print("T17_NETWORK_TOPOLOGY_BLOCKED",file=sys.stderr)
        sys.exit(1)

