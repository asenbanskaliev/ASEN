#!/usr/bin/env python3
"""The only T17 private socket framing/peer gate. No external provider or key."""
import argparse, json, os, re, socket, stat, struct, subprocess, sys, time
from pathlib import Path

MAX = 4096
TIMEOUT = 8
ORDERS = [
    ("worker-a", "write"), ("worker-a", "settle"),
    ("worker-b", "write"), ("worker-b", "settle"), ("judge-a", "judge"), ("judge-b", "judge")
]
class Blocked(Exception):
    pass
def check(ok):
    if not ok:
        raise Blocked()
def read_n(stream, number, deadline):
    buf = bytearray()
    while len(buf) < number:
        remaining=deadline-time.monotonic()
        check(remaining>0)
        stream.settimeout(remaining)
        chunk = stream.recv(number - len(buf))
        check(bool(chunk))
        buf.extend(chunk)
    return bytes(buf)
def no_duplicates(items):
    result = {}
    for key, value in items:
        check(key not in result)
        result[key] = value
    return result
def parse(x):
    return json.loads(x, object_pairs_hook=no_duplicates, parse_constant=lambda _: check(False))
def peer(sock):
    return struct.unpack("3i", sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i")))
def receive(sock):
    deadline=time.monotonic()+TIMEOUT
    n = struct.unpack("!I", read_n(sock, 4, deadline))[0]
    check(2 <= n <= MAX)
    raw = read_n(sock, n, deadline)
    remaining=deadline-time.monotonic()
    check(remaining>0)
    sock.settimeout(remaining)
    check(sock.recv(1) == b"")
    x = parse(raw)
    check(type(x) is dict)
    return x
def send(sock,x):
    raw = json.dumps(x, separators=(",", ":"), allow_nan=False).encode()
    check(2 <= len(raw) <= MAX)
    sock.sendall(struct.pack("!I", len(raw)) + raw)
    sock.shutdown(socket.SHUT_WR)
def filesystem_identity(path, broker_uid, client_gid, mode):
    info = os.lstat(path)
    check(stat.S_ISSOCK(info.st_mode) and info.st_uid == broker_uid and info.st_gid == client_gid)
    check(stat.S_IMODE(info.st_mode) == mode)
def serve(args):
    os.umask(0o177)
    broker = subprocess.Popen([args.node, args.mock, args.handoff], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, env={"PATH":"/usr/bin:/bin","HOME":args.private,"T17_BROKER_FIXTURE_CANARY":"BROKER_CANARY_ONLY"})
    try:
        Path(args.private,"broker-child.pid").write_text(str(broker.pid),encoding="ascii")
        with socket.socket(socket.AF_UNIX) as server:
            server.settimeout(35)
            server.bind(args.socket)
            server.listen(1)
            for i,(role,phase) in enumerate(ORDERS,1):
                conn,_ = server.accept()
                with conn:
                    conn.settimeout(TIMEOUT)
                    remote_pid, remote_uid, remote_gid = peer(conn)
                    check(remote_pid > 0 and remote_uid == args.client_uid and remote_gid == args.client_gid)
                    x = receive(conn)
                    check(type(x.get("ordinal")) is int and x["ordinal"] == i and x.get("role") == role and x.get("phase") == phase)
                    # No string is interpreted as a shell command, env, path or URL.
                    broker.stdin.write(json.dumps(x,separators=(",",":")).encode()+b"\n")
                    broker.stdin.flush()
                    import select
                    check(bool(select.select([broker.stdout],[],[],TIMEOUT)[0]))
                    result = broker.stdout.readline(MAX+2)
                    check(2 <= len(result) <= MAX and result.endswith(b"\n"))
                    y=parse(result)
                    check(type(y) is dict and type(y.get("ordinal")) is int and y["ordinal"] == i)
                    send(conn,y)
            broker.stdin.close()
            check(broker.wait(timeout=TIMEOUT)==0)
    finally:
        if broker.poll() is None:
            broker.kill()
            broker.wait(timeout=TIMEOUT)
def call(args):
    raw = sys.stdin.buffer.read(MAX+1)
    check(2 <= len(raw) <= MAX)
    x=parse(raw)
    check(type(x) is dict)
    filesystem_identity(args.socket,args.broker_uid,args.client_gid,args.socket_mode)
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(TIMEOUT)
        conn.connect(args.socket)
        pid,uid,gid=peer(conn)
        check(pid>0 and uid==args.broker_uid and gid==args.broker_gid)
        send(conn,x)
        y=receive(conn)
    check(type(y.get("ordinal")) is int and y["ordinal"] == x["ordinal"])
    print(json.dumps(y,separators=(",",":")))
def main():
    parser=argparse.ArgumentParser()
    sub=parser.add_subparsers(dest="action",required=True)
    s=sub.add_parser("serve")
    for x in ("socket","node","mock","private","handoff"): s.add_argument("--"+x,required=True)
    for x in ("client-uid","client-gid"): s.add_argument("--"+x,type=int,required=True)
    c=sub.add_parser("call")
    c.add_argument("--socket",required=True)
    for x in ("broker-uid","broker-gid","client-gid"): c.add_argument("--"+x,type=int,required=True)
    c.add_argument("--socket-mode",type=lambda s:int(s,8),default=0o660)
    args=parser.parse_args()
    try:
        (serve if args.action=="serve" else call)(args)
    except Exception:
        print("T17_PRIVATE_IPC_BLOCKED",file=sys.stderr)
        return 1
    return 0
if __name__=="__main__":
    sys.exit(main())


