"""Keyless composition only; never admissible as original or real T17."""
import argparse, hashlib, json, os, re, subprocess, sys
from pathlib import Path

PROOF = Path(__file__).with_name("t17-sender-containment.py")
CASES = ("verified-zero", "unknown-terminal")
SAFE = {"PATH": "/usr/bin:/bin", "LC_ALL": "C"}
PIN = "5d44ee7fbeb987d9dd440fa3c5b74bc2e55848657377da0b85c446d916131d49"

def need(ok):
    if not ok:
        raise ValueError("T17 composite refused")

def data(path):
    need(path.is_file() and not path.is_symlink() and path.stat().st_size < 4096)
    return path.read_bytes()

def dump(data):
    return (json.dumps(data, sort_keys=True, separators=(",",":")) + "\n").encode()

def identity(case, run, sha, attempt):
    need(case in CASES and re.fullmatch(r"[1-9][0-9]{0,20}", run))
    need(re.fullmatch(r"[a-f0-9]{40}", sha) and attempt == "1")
    return {"case":case,"run":run,"workflowSha":sha,"attempt":1,"scope":"synthetic-only"}

def write(path, value):
    with path.open("xb") as f:
        f.write(dump(value))

def verify_arm(args, arm):
    mark = data(arm/"marker.json")
    expected = {"scope":"synthetic-only","phase":"before-dummy-capability","run":args.run,"workflowSha":args.sha,"attempt":1}
    need(mark == (json.dumps(expected, separators=(",",":"))+"\n").encode())
    seal = identity(args.case,args.run,args.sha,args.attempt)
    seal["markerSHA256"] = hashlib.sha256(mark).hexdigest()
    need(data(arm/"case.json")==dump(seal))
    return seal

def terminal(args, arm, closed):
    seal=verify_arm(args,arm)
    need(hashlib.sha256(PROOF.read_bytes()).hexdigest()==PIN)
    subprocess.run([sys.executable,"-IB",str(PROOF),"verify-retained",args.run,args.sha,args.attempt,
                    str(arm/"marker.json"),str(closed/"closure.json")],env=SAFE,
                   check=True,stdout=subprocess.DEVNULL,timeout=5)
    seal["closureSHA256"]=hashlib.sha256(data(closed/"closure.json")).hexdigest()
    seal["syntheticOutcome"]="verified-zero"
    seal["providerCalls"]=0
    seal["originalT17Admitted"]=False
    return seal

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("op", choices=["arm","seal","derive"])
    parser.add_argument("case",choices=CASES)
    parser.add_argument("run")
    parser.add_argument("sha")
    parser.add_argument("attempt")
    parser.add_argument("arm",type=Path)
    parser.add_argument("closed",nargs="?",type=Path)
    a=parser.parse_args()
    ident=identity(a.case,a.run,a.sha,a.attempt)
    if a.op=="arm":
        ident["markerSHA256"]=hashlib.sha256(data(a.arm/"marker.json")).hexdigest()
        write(a.arm/"case.json",ident)
        verify_arm(a,a.arm)
    elif a.op=="seal":
        need(a.case=="verified-zero")
        write(a.closed/"terminal.json",terminal(a,a.arm,a.closed))
    else:
        verify_arm(a,a.arm)
        if a.case=="unknown-terminal":
            need(not a.closed.exists())
            print("T17_COMPOSITE case=unknown-terminal outcome=unknown providerCalls=null originalT17=false")
        else:
            need(data(a.closed/"terminal.json")==dump(terminal(a,a.arm,a.closed)))
            print("T17_COMPOSITE case=verified-zero outcome=verified-zero mockSenderClosed=true providerCalls=0 originalT17=false")

if __name__=="__main__":
    try:
        main()
    except Exception:
        print("T17_COMPOSITE_REFUSED",file=sys.stderr)
        raise SystemExit(1)
