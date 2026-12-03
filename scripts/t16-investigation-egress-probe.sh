#!/usr/bin/env bash
# No routes to the Internet, no configured provider, no credential.
set -euo pipefail
p="t16p-$GITHUB_RUN_ID" s="t16s-$GITHUB_RUN_ID"
temp="$(mktemp -d "$RUNNER_TEMP/t16-ns.XXXXXX")"
cleanup() {
  set +e
  # Only processes in these two dedicated test namespaces are stopped.
  for n in "$p" "$s"; do
    for pid in $(sudo -n ip netns pids "$n" 2>/dev/null); do sudo -n kill "$pid" 2>/dev/null; done
    sudo -n ip netns del "$n" 2>/dev/null
  done
  rm -rf "$temp"
}
trap cleanup EXIT
node --input-type=module -e 'import {renderKernelPolicy} from "./scripts/t16-investigation-egress-policy.mjs";process.stdout.write(renderKernelPolicy("198.18.0.2",{fixtureOnly:true}));' > "$temp/rules"
sudo -n ip netns add "$p"
sudo -n ip netns add "$s"
sudo -n ip link add t16p type veth peer name t16s
sudo -n ip link set t16p netns "$p"
sudo -n ip link set t16s netns "$s"
sudo -n ip -n "$p" addr add 198.18.0.1/29 dev t16p
sudo -n ip -n "$s" addr add 198.18.0.2/29 dev t16s
sudo -n ip -n "$s" addr add 198.18.0.3/29 dev t16s
sudo -n ip -n "$p" -6 addr add fd12:34::1/64 dev t16p nodad
sudo -n ip -n "$s" -6 addr add fd12:34::2/64 dev t16s nodad
for n in "$p" "$s"; do
  test -z "$(sudo -n ip -n "$n" route show default)"
  test -z "$(sudo -n ip -n "$n" -6 route show default)"
  sudo -n ip -n "$n" link set lo up
done
sudo -n ip -n "$p" link set t16p up
sudo -n ip -n "$s" link set t16s up
cat > "$temp/sink.py" <<'PY'
import os, socket, sys, threading, time
def tcp(addr, port, fam):
    x=socket.socket(fam,socket.SOCK_STREAM)
    x.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
    if fam==socket.AF_INET6: x.setsockopt(socket.IPPROTO_IPV6,socket.IPV6_V6ONLY,1)
    x.bind((addr,port));x.listen(8)
    def run():
        while True:
            c,_=x.accept();c.sendall(b"fixture");c.close()
    threading.Thread(target=run,daemon=True).start()
def udp():
    x=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);x.bind(("198.18.0.2",443))
    def run():
        while True:
            b,p=x.recvfrom(1024);x.sendto(b,p)
    threading.Thread(target=run,daemon=True).start()
tcp("198.18.0.2",443,socket.AF_INET);tcp("198.18.0.2",444,socket.AF_INET)
tcp("198.18.0.3",443,socket.AF_INET);tcp("fd12:34::2",443,socket.AF_INET6);udp()
open(sys.argv[1],"xb").close()
time.sleep(60)
PY
sudo -n ip netns exec "$s" python3 "$temp/sink.py" "$temp/ready" > "$temp/sink.log" 2>&1 &
for ((i=0;i<50;i++)); do
  if [ -f "$temp/ready" ]; then break; fi
  sleep .1
done
test -f "$temp/ready"
cat > "$temp/probe.py" <<'PY'
import errno,os,socket,sys
assert os.geteuid()!=0
locked=sys.argv[1]=="locked"
def tcp(addr,port,fam):
    with socket.socket(fam,socket.SOCK_STREAM) as s:
        s.settimeout(.75);s.connect((addr,port));assert s.recv(16)==b"fixture"
def udp():
    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:
        s.settimeout(.75);s.sendto(b"fixture",("198.18.0.2",443));assert s.recv(16)==b"fixture"
tcp("198.18.0.2",443,socket.AF_INET)
for f in [lambda:tcp("198.18.0.2",444,socket.AF_INET),lambda:tcp("198.18.0.3",443,socket.AF_INET),
          lambda:tcp("fd12:34::2",443,socket.AF_INET6),udp]:
    try: f()
    except TimeoutError:
        if not locked: raise
    except PermissionError as e:
        if not locked or e.errno not in (errno.EPERM, errno.EACCES): raise
    else:
        if locked: raise AssertionError("policy allowed a disallowed route")
PY
probe() { sudo -n ip netns exec "$p" setpriv --reuid "$(id -u)" --regid "$(id -g)" --clear-groups \
  --bounding-set=-all --inh-caps=-all --ambient-caps=-all python3 "$temp/probe.py" "$1"; }
probe open
sudo -n ip netns exec "$p" nft -c -f - < "$temp/rules"
sudo -n ip netns exec "$p" nft -f - < "$temp/rules"
probe locked
sudo -n ip netns exec "$p" nft -j list table inet t16_investigation | jq -e '
 [.nftables[]|select(.chain)|.chain.policy]==["drop","drop","drop"] and
 ([.nftables[]|select(.rule.chain=="egress")|.rule.expr[]|select(.counter)|.counter.packets]
  |length==2 and .[0]>0 and .[1]>=4)
' >/dev/null
printf '{"baselineRoutes":5,"allowedRoutes":1,"blockedRoutes":4,"internetDefaultRoute":false,"providerContact":false}\n'
