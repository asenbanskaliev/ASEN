#!/usr/bin/env bash
# Exact Docker namespace handoff tested with a veth and no default route.
set -euo pipefail
s="t16d-sink-$GITHUB_RUN_ID"
temp="$(mktemp -d "$RUNNER_TEMP/t16-docker-ns.XXXXXX")"
anchor=""
cleanup() {
  local rc=$? p
  trap - EXIT
  if [[ -n "$anchor" ]]; then
    docker rm -f "$anchor" >/dev/null || rc=1
    test -z "$(docker ps -aq --no-trunc --filter "id=$anchor")" || rc=1
  fi
  while read -r p; do if [[ "$p" =~ ^[1-9][0-9]*$ ]]; then sudo -n kill "$p" 2>/dev/null || true; fi; done < <(sudo -n ip netns pids "$s" 2>/dev/null)
  sudo -n ip netns del "$s" 2>/dev/null || rc=1
  rm -rf "$temp"
  exit "$rc"
}
trap cleanup EXIT
node --input-type=module -e 'import {renderKernelPolicy} from "./scripts/t16-investigation-egress-policy.mjs";process.stdout.write(renderKernelPolicy("198.18.0.2",{fixtureOnly:true}));' > "$temp/rules"
anchor="$(docker run -d --name "t16-eg-test-$GITHUB_RUN_ID" --network=none --read-only --user 20001:20001 \
  --cap-drop=ALL --security-opt=no-new-privileges "$NODE_IMAGE" /bin/sleep 120)"
[[ "$anchor" =~ ^[a-f0-9]{64}$ ]]
pid="$(docker inspect --format '{{.State.Pid}}' "$anchor")"
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
inode="$(sudo -n stat -Lc %i "/proc/$pid/ns/net")"
test "$inode" != "$(stat -Lc %i /proc/self/ns/net)"
inside(){ sudo -n nsenter --net --target "$pid" -- "$@"; }
sudo -n ip netns add "$s"
sudo -n ip link add t16p type veth peer name t16s
sudo -n ip link set t16p netns "$pid"
sudo -n ip link set t16s netns "$s"
inside ip addr add 198.18.0.1/29 dev t16p
inside ip -6 addr add fd12:34::1/64 dev t16p nodad
inside ip link set t16p up
inside ip link set lo up
sudo -n ip -n "$s" addr add 198.18.0.2/29 dev t16s
sudo -n ip -n "$s" addr add 198.18.0.3/29 dev t16s
sudo -n ip -n "$s" -6 addr add fd12:34::2/64 dev t16s nodad
sudo -n ip -n "$s" link set t16s up
test -z "$(inside ip route show default)"
test -z "$(inside ip -6 route show default)"
test -z "$(sudo -n ip -n "$s" route show default)"
test -z "$(sudo -n ip -n "$s" -6 route show default)"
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

probe(){
  docker run --rm --network="container:$anchor" --read-only --user 20000:20000 \
    --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=64 \
    --mount "type=bind,source=$GITHUB_WORKSPACE/scripts/t16-investigation-docker-egress-probe.mjs,target=/probe.mjs,readonly" \
    "$NODE_IMAGE" /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 TZ=UTC node /probe.mjs "$1" "$inode"
}
probe open
inside nft -j list ruleset | jq -e '(.nftables|all(has("metainfo")))' >/dev/null
inside nft -c -f - < "$temp/rules"
inside nft -f - < "$temp/rules"
test "$(docker inspect --format '{{.State.Pid}}' "$anchor")" = "$pid"
test "$(sudo -n stat -Lc %i "/proc/$pid/ns/net")" = "$inode"
probe sealed
inside nft -j list table inet t16_investigation | jq -e '
 [.nftables[]|select(.chain)|.chain.policy]==["drop","drop","drop"] and
 ([.nftables[]|select(.rule.chain=="egress")|.rule.expr[]|select(.counter)|.counter.packets]
  |length==2 and .[0]>0 and .[1]>=4)
' >/dev/null
printf '{"dockerNamespaceJoin":true,"inodeVerified":true,"nftCountersVerified":true,"internetDefaultRoute":false,"providerContact":false}\n'
