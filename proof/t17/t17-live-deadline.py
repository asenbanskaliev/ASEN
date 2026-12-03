"""Cross-process CLOCK_MONOTONIC envelope; do not renew or rebase a persisted cap."""
import time
class Expired(Exception):pass
NS=1_000_000
def need(ok):
    if not ok:raise Expired("T17_SIGNED_OR_ROLE_DEADLINE_UNAVAILABLE")
def anchor(payload,mono=time.monotonic_ns,wall=time.time_ns):
    a=mono();w=wall()
    # Read monotonic first so the conversion is conservative, not extended by sampling latency.
    values=[payload.get("expiresAt"),payload.get("dnsExpiresAt"),payload.get("issuedAt")]
    need(all(type(v) is int and v>0 for v in values))
    signed,dns,issued=values
    need(signed>issued and signed-issued<=120000 and dns>issued and w>=issued*NS)
    upper=min(signed,dns)*NS
    need(upper>w and upper-w<=120_000*NS)
    return {"wallExpiryMs":min(signed,dns),"anchorMonoNs":str(a),"monotonicExpiryNs":str(a+upper-w)}
def mono_limit(clock,mono=time.monotonic_ns,wall=time.time_ns):
    need(set(clock)=={"wallExpiryMs","anchorMonoNs","monotonicExpiryNs"} and type(clock["wallExpiryMs"]) is int)
    need(all(type(clock[k]) is str and clock[k].isascii() and clock[k].isdecimal() and len(clock[k])<=24 for k in ("anchorMonoNs","monotonicExpiryNs")))
    a,m=map(lambda k:int(clock[k]),("anchorMonoNs","monotonicExpiryNs"))
    n=mono();w=wall()
    need(a<=n and a<m and m-a<=120_000*NS)
    r=min(m-n,clock["wallExpiryMs"]*NS-w)
    need(r>0)
    return n+r
def bounded_deadline(clock,role_deadline,mono=time.monotonic_ns,wall=time.time_ns):
    need(type(role_deadline) is int)
    # A caller's role deadline narrows the immutable E/DNS envelope, it never renews it.
    limit=min(role_deadline,mono_limit(clock,mono,wall))
    need(limit>mono())
    return limit
def remaining_seconds(clock,role_deadline,mono=time.monotonic_ns,wall=time.time_ns):
    r=(bounded_deadline(clock,role_deadline,mono,wall)-mono())/1e9
    need(r>0)
    return r
# Root trusted immutable control, before any descriptor can get a credential.
if __name__=="__main__":
    import json,os,stat,sys
    from pathlib import Path
    def from_root(p):
        st=os.lstat(p)
        need(st.st_uid==0 and stat.S_ISREG(st.st_mode) and not st.st_mode&0o022 and st.st_size<=16384)
        return json.loads(Path(p).read_bytes())
    try:
        mode=sys.argv[1]
        if mode=="anchor":
            need(os.getuid()==0)
            s=anchor(from_root(sys.argv[2])["signed"]["payload"])
            flags=os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW
            fd=os.open(sys.argv[3],flags,0o444)
            try:
                b=(json.dumps(s,separators=(",",":"))+"\n").encode()
                need(os.write(fd,b)==len(b));os.fsync(fd)
            finally:os.close(fd)
        elif mode=="check":mono_limit(from_root(sys.argv[2]))
        else:raise Expired()
    except Exception:
        print("T17_SIGNED_OR_ROLE_DEADLINE_UNAVAILABLE",file=sys.stderr)
        sys.exit(1)

