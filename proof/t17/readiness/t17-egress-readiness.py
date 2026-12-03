#!/usr/bin/env python3
"""Read-only, no egress decisions from absent/malformed evidence; emits aggregates only."""
import json, os, re, selectors, subprocess, sys, time
from pathlib import Path
CLEAN={"PATH":"/usr/bin:/bin","LC_ALL":"C","HOME":"/nonexistent"}
LIMIT=524288
TARGET_HOOKS=("forward","prerouting","postrouting")
class Unknown(Exception):pass
def need(x):
    if not x:raise Unknown()
def read_only(argv):
    need(argv[0] in {"/usr/sbin/nft","/usr/sbin/ip","/usr/sbin/iptables-legacy-save",
                     "/usr/sbin/ip6tables-legacy-save","/usr/bin/setpriv","/usr/bin/openssl"})
    p=subprocess.Popen(argv,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                       env=CLEAN,close_fds=True)
    total=bytearray(); end=time.monotonic()+2
    try:
        with selectors.DefaultSelector() as mux:
            mux.register(p.stdout,selectors.EVENT_READ)
            while True:
                left=end-time.monotonic();need(left>0 and bool(mux.select(left)))
                b=os.read(p.stdout.fileno(),8192)
                if not b:break
                total.extend(b);need(len(total)<=LIMIT)
        need(p.wait(timeout=max(0.01,end-time.monotonic()))==0)
        return total.decode("utf-8",errors="strict")
    finally:
        if p.poll() is None:p.kill();p.wait(timeout=1)
        p.stdout.close()
def bounded_nft(data):
    need(type(data) is dict and type(data.get("nftables")) is list)
    stats={x:0 for x in TARGET_HOOKS}
    expected_prior_owned=0
    offload_objects=0
    data_items=data["nftables"];need(len(data_items)<=12000)
    for it in data_items:
        need(type(it) is dict)
        if "flowtable" in it:offload_objects+=1
        if "chain" not in it:continue
        c=it["chain"]
        need(type(c) is dict)
        hook=c.get("hook")
        if hook in TARGET_HOOKS:
            need(c.get("family") in {"ip","ip6","inet","bridge","arp","netdev"} and isinstance(c.get("table"),str))
            stats[hook]+=1
            if re.fullmatch(r"t17_[0-9]{1,8}",c["table"]):expected_prior_owned+=1
    return {"readable":True,"forwardHooks":stats["forward"],"preroutingHooks":stats["prerouting"],
            "postroutingHooks":stats["postrouting"],"preexistingT17ShapedHooks":expected_prior_owned,"flowtableObjects":offload_objects,
            "compatibleWithVirginStrictPlan":sum(stats.values())==0 and offload_objects==0}
def legacy(data):
    lines=data.splitlines()
    need(len(lines)<=12000 and all(not x or x.startswith(("#","*",":","-A ")) or x=="COMMIT" for x in lines))
    rules=sum(line.startswith("-A ") for line in lines)
    forward_reject=sum(bool(re.match(r"^:FORWARD\s+(?:DROP|REJECT)\b",line)) for line in data.splitlines())
    return {"readable":True,"rules":rules,"forwardDenyPolicies":forward_reject,
            "compatibleWithVirginStrictPlan":rules==0 and forward_reject==0}
def route_summary(v4,v6,policy):
    need(all(type(l) is list and len(l)<=128 for l in (v4,v6,policy)))
    for l in (v4,v6,policy):need(all(type(x) is dict for x in l))
    def defaults(xs):
        a=[]
        for x in xs:
            need(x.get("dst","default")=="default")
            if x.get("type","unicast")=="unicast" and isinstance(x.get("dev"),str) and x["dev"]!="lo" and "multipath" not in x:
                a.append(True)
        return len(a)
    standard={(0,"local"),(32766,"main"),(32767,"default"),(0,255),(32766,254),(32767,253)}
    no_custom=sorted(x.get("priority",0) for x in policy if type(x.get("priority",0)) is int)==[0,32766,32767] and len(policy)==3 and all((x.get("priority",0),x.get("table")) in standard and x.get("src","all")=="all" and
      not any(k in x for k in ("fwmark","iif","oif","uidrange","suppress_prefixlength")) for x in policy)
    return {"readable":True,"ipv4DefaultRows":len(v4),"ipv6DefaultRows":len(v6),
      "simpleIpv4DefaultUplinks":defaults(v4),"simpleIpv6DefaultUplinks":defaults(v6),
      "publicRouteCanBeAssessedWithoutAddress":False,
      "defaultTopologySuitableForLaterExactRouteCheck":defaults(v4)==1 and len(v4)==1 and no_custom,
      "ipv4PolicyRules":len(policy),"onlyStandardIpv4PolicyRules":no_custom}
def version(cmd):
    try:
        x=read_only(cmd)
        m=re.search(r"\b(?:v)?([0-9]{1,3})\.([0-9]{1,3})(?:\.([0-9]{1,3}))?\b",x)
        return {"available":m is not None,"release":[int(y) if y else 0 for y in m.groups()] if m else None}
    except Exception:return {"available":False,"release":None}
def gather():
    data={"schema":"asen.t17.readonly-egress-host/v1","providerCalls":0,"targetNetworkPackets":0,
          "firewallMutations":0,"exactSignedAddressChecked":False}
    data["tools"]={k:version(c) for k,c in {
      "nft":["/usr/sbin/nft","--version"],"ip":["/usr/sbin/ip","-V"],
      "setpriv":["/usr/bin/setpriv","--version"],"openssl":["/usr/bin/openssl","version"]}.items()}
    try:data["nft"]=bounded_nft(json.loads(read_only(["/usr/sbin/nft","-j","list","ruleset"])))
    except Exception:data["nft"]={"readable":False,"compatibleWithVirginStrictPlan":False}
    for key,bin in [("legacyIpv4","iptables-legacy-save"),("legacyIpv6","ip6tables-legacy-save")]:
        try:
            # Explicitly disable module loader for a truly read-only inventory.
            data[key]=legacy(read_only(["/usr/sbin/"+bin,"--modprobe","/bin/false"]))
        except Exception:data[key]={"readable":False,"compatibleWithVirginStrictPlan":False}
    try:data["routes"]=route_summary(json.loads(read_only(["/usr/sbin/ip","-j","-4","route","show","default"])),
      json.loads(read_only(["/usr/sbin/ip","-j","-6","route","show","default"])),
      json.loads(read_only(["/usr/sbin/ip","-j","-4","rule","show"])))
    except Exception:data["routes"]={"readable":False,"defaultTopologySuitableForLaterExactRouteCheck":False,
                                      "publicRouteCanBeAssessedWithoutAddress":False}
    try:
        raw=Path("/proc/sys/net/ipv4/ip_forward").read_text(encoding="ascii").strip()
        need(raw in {"0","1"});data["ipv4Forwarding"]={"readable":True,"enabled":raw=="1"}
    except Exception:data["ipv4Forwarding"]={"readable":False}
    checks=[data[k] for k in ("nft","legacyIpv4","legacyIpv6")]
    conflict=any(x["readable"] and not x["compatibleWithVirginStrictPlan"] for x in checks)
    complete=all(x["readable"] for x in checks) and data["routes"]["readable"] and data["ipv4Forwarding"]["readable"] and all(
      t["available"] for t in data["tools"].values())
    if conflict:data["result"]="CONFLICT_WITH_STRICT_ROUTE_PLAN"
    elif not complete:data["result"]="HOST_READINESS_UNVERIFIED"
    elif not data["routes"]["defaultTopologySuitableForLaterExactRouteCheck"]:data["result"]="HOST_DEFAULT_TOPOLOGY_NOT_ADMITTED"
    else:data["result"]="HOST_SHAPE_COMPATIBLE_EXACT_SIGNED_ROUTE_UNVERIFIED"
    return data
if __name__=="__main__":
    print(json.dumps(gather(),sort_keys=True,separators=(",",":")))

