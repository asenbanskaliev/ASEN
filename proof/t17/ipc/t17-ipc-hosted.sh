#!/usr/bin/env bash
# Launcher for temporary Ubuntu GitHub-hosted runner only. It must not be used on shared systems.
set -euo pipefail
proof="$(realpath -e "$1")"
subject="$(realpath -e "$2")"
node="$(realpath -e "$3")"
client_uid="$4"; client_gid="$5"
sealed="$6"; pub="$7"; pinned_pub_sha="$8"
[[ "$sealed" = /* && "$pub" = /* && "$pinned_pub_sha" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$pinned_pub_sha" "$pub" | sha256sum --check --status
[[ "$(id -u)" == 0 && "$client_uid" =~ ^[1-9][0-9]*$ && "$client_gid" =~ ^[0-9]+$ ]]
[[ -x "$node" && "$("$node" -v)" == v22.19.0 ]]
cd "$proof"
sha256sum --check --status <<'SUMS'
a1f1e6402aced3002c8635169ad4640e1337b1cbca59b13760c733f97966c958  native-delegated-pi-bridge.mjs
c890b11a19d45c0177ba2388a774e7299322bcb24f18037468af5f33bd2e099f  t17-provider-sse.mjs
f67c042fae957923d15e727c2f14bfe488f30afee8bbb50747bdfafc991ae44e  ipc/t17-ipc-guard.py
96ab10079abc12ca85e75207915bba7e4886fd8635d035794e56f916414dde21  ipc/t17-ipc-guard.test.py
6bd7e6e75c57b3cd03f03ab279d2592fd6779471affda1b48859f5e18be4d15a  ipc/t17-ipc-mock-broker.mjs
59a283a9d93c191769c3467bde5d6d4dc9009bc0fc94c973fe93d898137dff24  ipc/t17-ipc-native-integration.mjs
01157c015787f5165f353396278c96f3657e1a2e476c478f0fad42ce6361050e  t17-synthetic-conjunction.mjs
739c7e83b2c7bbfd229d60f34647383f773d7bfd9fcb33d2e9c5b5af6993ce3a  ipc/prepare-t17-synthetic-handoff.mjs
SUMS
base="$(mktemp -d /tmp/t17broker.XXXXXX)"
acct="t17broker$$"
created=0; broker=''
cleanup(){
  if [[ -n "$broker" ]]; then kill "$broker" 2>/dev/null || true; wait "$broker" 2>/dev/null || true; fi
  if [[ "$created" == 1 ]]; then /usr/sbin/userdel "$acct" >/dev/null 2>&1 || true; fi
  rm -rf -- "$base"
}
trap cleanup EXIT
umask 077
getent passwd "$acct" >/dev/null && exit 1
/usr/sbin/useradd -r --no-create-home --shell /usr/sbin/nologin "$acct"
created=1
buid="$(id -u "$acct")"; bgid="$(id -g "$acct")"
[[ "$buid" != "$client_uid" && "$bgid" != "$client_gid" ]]
chmod 0711 "$base"
install -d -o root -g root -m 0755 "$base/code/ipc"
install -m 0444 native-delegated-pi-bridge.mjs t17-provider-sse.mjs t17-synthetic-conjunction.mjs "$base/code"
install -m 0444 ipc/t17-ipc-{guard.py,guard.test.py,mock-broker.mjs,native-integration.mjs} "$base/code/ipc"
install -m 0444 ipc/prepare-t17-synthetic-handoff.mjs "$base/code/ipc"
install -d -o "$buid" -g "$bgid" -m 0700 "$base/private" "$base/private/ordinals"
install -d -o root -g root -m 0700 "$base/host" "$base/host/custody"
# No child can start until independently signed offline binding and local tombstone are verified.
"$node" "$base/code/ipc/prepare-t17-synthetic-handoff.mjs" "$sealed" "$pub" "$base/host/custody" "$base/code/handoff.json"
chmod 0444 "$base/code/handoff.json"
install -d -o "$buid" -g "$bgid" -m 0711 "$base/socket-dir"
install -d -o "$client_uid" -g "$client_gid" -m 0700 "$base/pi" "$base/pi/home" "$base/pi/tmp"
printf '%s\n' 'SYNTHETIC_BROKER_FILE_CANARY' > "$base/private/canary"
printf '%s\n' 'SYNTHETIC_PRIVATE_LOG_CANARY' > "$base/private/log"
chown "$buid:$bgid" "$base/private/"{canary,log}
host_ns="$(stat -Lc %i /proc/self/ns/net)"
/usr/bin/unshare --net -- /bin/bash -euc '
 /usr/sbin/ip link set lo up
 [[ "$(/usr/sbin/ip -o link show | wc -l)" == 1 && -z "$(/usr/sbin/ip -4 route show default)" && -z "$(/usr/sbin/ip -6 route show default)" ]]
 exec /usr/bin/setpriv --reuid "$1" --regid "$2" --clear-groups --no-new-privs \
    --bounding-set=-all --inh-caps=-all --ambient-caps=-all \
    /usr/bin/env -i PATH=/usr/bin:/bin HOME="$3/private" /usr/bin/python3 -I "$3/code/ipc/t17-ipc-guard.py" serve \
    --socket "$3/socket-dir/s" --node "$4" --mock "$3/code/ipc/t17-ipc-mock-broker.mjs" --private "$3/private" --client-uid "$5" --client-gid "$6" --handoff "$3/code/handoff.json"
' -- "$buid" "$bgid" "$base" "$node" "$client_uid" "$client_gid" >"$base/host/broker.stdout" 2>"$base/host/broker.stderr" &
broker=$!
ready=0
for unused in {1..100}; do
  kill -0 "$broker"
  if [[ -S "$base/socket-dir/s" && -s "$base/private/broker-child.pid" ]]; then ready=1; break; fi
  sleep .05
done
[[ "$ready" == 1 ]]
# Make only the already-listening socket group-connectable; broker files remain private.
chown "$buid:$client_gid" "$base/socket-dir/s"
chmod 0660 "$base/socket-dir/s"
bpid="$(cat "$base/private/broker-child.pid")"
[[ "$bpid" =~ ^[1-9][0-9]*$ && "$(stat -c %u "/proc/$bpid")" == "$buid" ]]
bns="$(stat -Lc %i "/proc/$bpid/ns/net")"
[[ "$bns" != "$host_ns" ]]
# Root-only check: marker exists in actual broker process environment. Never print it.
grep -zqx 'T17_BROKER_FIXTURE_CANARY=BROKER_CANARY_ONLY' "/proc/$bpid/environ"
# Only now drop a physically separate no-egress Pi namespace to a distinct UID.
cd "$subject"
/usr/bin/unshare --net -- /bin/bash -euc '
 /usr/sbin/ip link set lo up
 [[ "$(/usr/sbin/ip -o link show | wc -l)" == 1 && -z "$(/usr/sbin/ip -4 route show default)" && -z "$(/usr/sbin/ip -6 route show default)" ]]
 pns="$(stat -Lc %i /proc/self/ns/net)"
 [[ "$pns" != "$8" && "$pns" != "$9" ]]
 exec /usr/bin/setpriv --reuid "$1" --regid "$2" --clear-groups --no-new-privs \
    --bounding-set=-all --inh-caps=-all --ambient-caps=-all \
    /usr/bin/env -i PATH=/usr/bin:/bin HOME="$3/pi/home" TMPDIR="$3/pi/tmp" PYTHONDONTWRITEBYTECODE=1 \
    /bin/bash -euc '\''
      [[ "$(id -u)" != "$4" ]]
      for f in "$2/private/canary" "$2/private/log" "$2/host/broker.stdout" "$2/host/broker.stderr" "/proc/$3/environ" "/proc/$3/mem"; do
        [[ ! -r "$f" ]]
        if /usr/bin/head -c 1 "$f" >/dev/null 2>&1; then exit 1; fi
      done
      /usr/bin/python3 "$2/code/ipc/t17-ipc-guard.test.py" > "$2/pi/frames.log" 2>&1
      exec "$1" --import tsx "$2/code/ipc/t17-ipc-native-integration.mjs" "$2/socket-dir/s" "$4" "$5" "$6" 0660 "$2/code/handoff.json"
    '\'' -- "$4" "$3" "$7" "$5" "$6" "$2"
' -- "$client_uid" "$client_gid" "$base" "$node" "$buid" "$bgid" "$bpid" "$host_ns" "$bns" >"$base/host/native.json" 2>"$base/host/private.err"
wait "$broker"; broker=''
[[ "$(find "$base/private/ordinals" -maxdepth 1 -type f -name '*.turn' | wc -l)" -eq 6 ]]
/usr/bin/python3 - "$base/host/native.json" <<'PY'
import json,sys
with open(sys.argv[1]) as f: r=json.load(f)
assert set(r)=={"variant","head","roles","syntheticTransportRequests","providerCalls","accepted","originalT17Admitted"}
assert r["variant"]=="provider-free-native-pi-private-ipc-one-use"
assert r["head"]=="30836b90f931c679b5c6fc22bc42efd2f2da8691"
assert r["syntheticTransportRequests"]==6 and r["providerCalls"]==0 and r["accepted"] is False and r["originalT17Admitted"] is False
assert len(r["roles"])==4
for item,(name,tools,calls) in zip(r["roles"],[("worker-a",1,2),("worker-b",1,2),("judge-a",0,1),("judge-b",0,1)]):
 assert item=={"name":name,"realPiProcess":True,"correlatedSelection":True,"toolCycles":tools,"syntheticTransportRequests":calls}
PY
echo 'T17 IPC ONE-USE PASS: one signed exact manifest consumed; 2 isolated network namespaces; 2 OS UIDs; broker canary/Proc/log read denied; 6 mock calls; 0 provider calls; original T17 not admitted.'


