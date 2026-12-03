#!/usr/bin/env bash
# Exact ephemeral hosted root orchestration, no host firewall, global routes or NAT.
set -euo pipefail
shopt -s inherit_errexit
mode="$1"; run="$2"; workflow="$3"; runner="$4"
[[ "$(id -u </dev/null)" == 0 && "$run" =~ ^[1-9][0-9]{0,16}$ && "$workflow" =~ ^[a-f0-9]{40}$ && "$runner" =~ ^[1-9][0-9]*$ ]]
state="/var/tmp/t17-fd-real-$run"; suffix="${run: -8}"
n="t17f${suffix}b"; p="t17f${suffix}w"
bn="t17fd${suffix}b"; wn="t17fd${suffix}w"; dn="t17fd${suffix}d"
ip=/usr/sbin/ip; py=/usr/bin/python3
drop=(/usr/bin/setpriv --clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all --ambient-caps=-all)
owned(){
 [[ -d "$state" && ! -L "$state" && "$(stat -c %u "$state")" == 0 && "$(cat "$state/identity")" == "$run $workflow $runner" ]]
}
cleanup(){
 exec 3<&- </dev/null
 if owned; then
  for ns in "$n" "$p"; do
   if [[ -f "$state/owns-$ns" ]]; then
    for pid in $("$ip" netns pids "$ns" 2>/dev/null || true); do kill "$pid" 2>/dev/null || true; done
    "$ip" netns del "$ns" 2>/dev/null || true
   fi
  done
  for name in "$bn" "$wn" "$dn"; do
   if [[ -f "$state/owns-$name" ]]; then /usr/sbin/userdel "$name" 2>/dev/null || true; fi
  done
  rm -rf -- "$state"
 fi
}
fingerprint(){
 # Kernel inspection, not DNS, TLS or socket calls: exact signed destination only.
 dst="$1"; duid="$2"
 route="$("$ip" -j -4 route get "$dst" uid "$duid")"
 "$py" -I -c 'import json,re,sys;x=json.load(sys.stdin);assert len(x)==1
d=x[0].get("dev","");assert x[0].get("type","unicast")=="unicast" and d!="lo" and re.fullmatch(r"[a-zA-Z0-9_.-]{1,15}",d)' <<<"$route"
 {
  printf '%s\n' "$route"
  for ns in "$n" "$p"; do
    [[ "$("$ip" -n "$ns" -o link show | wc -l)" == 1 ]]
    [[ -z "$("$ip" -n "$ns" -4 route show)$("$ip" -n "$ns" -6 route show)" ]]
    "$ip" netns exec "$ns" readlink /proc/self/ns/net
  done
 } | sha256sum | cut -d' ' -f1
}
case "$mode" in
 prepare)
  proof="$(realpath -e "$5")"; initial="$(realpath -e "$6")"
  candidate="$(realpath -e "$7")"; node="$(realpath -e "$8")"; lockpin="$9"
  [[ "$lockpin" =~ ^[a-f0-9]{64}$ && "$("$node" -v)" == v22.19.0 && ! -e "$state" && "$(stat -f -c %T /var/tmp)" != tmpfs ]]
  (cd "$proof"; printf '%s  %s\n' "$lockpin" t17-real-descriptor-bundle.sha256 | sha256sum --check --status; sha256sum --check --status t17-real-descriptor-bundle.sha256)
  [[ "$(git -c safe.directory="$candidate" -C "$candidate" rev-parse HEAD)" == 30836b90f931c679b5c6fc22bc42efd2f2da8691 ]]
  [[ "$(git -c safe.directory="$candidate" -C "$candidate" rev-parse 'HEAD^{tree}')" == 4a8fb7f7175a12b46e9e0920f0f0b4839ac4d4ec ]]
  [[ -z "$(git -c safe.directory="$candidate" -C "$candidate" status --porcelain --untracked-files=all)" ]]
  umask 077; install -d -o root -g root -m 0711 "$state"
  printf '%s %s %s\n' "$run" "$workflow" "$runner" > "$state/identity"
  trap cleanup ERR
  install -d -o root -g root -m 0755 "$state/code/ipc"
  install -d -o root -g root -m 0700 "$state/capture"
  for f in native-delegated-pi-bridge.mjs t17-provider-sse.mjs t17-synthetic-conjunction.mjs \
   t17-real-delegated-grant.mjs t17-live-descriptor-broker.mjs t17-live-host-attest.mjs t17-live-audit.py \
   t17-local-connected-fd.py t17-live-descriptor-transport.py t17-live-descriptor-supervisor.py \
   t17-live-deadline.py t17-live-deadline.mjs t17-input-bound-preflight.mjs t17-strict-json.mjs t17-no-read-runner-proc.py; do
   install -o root -g root -m 0444 "$proof/$f" "$state/code/$f"
  done
  install -o root -g root -m 0444 "$proof/live-ipc/t17-ipc-native-integration.mjs" "$state/code/ipc/t17-ipc-native-integration.mjs"
  # Worker-only bridge uses existing secret-free client with exact framed Unix IPC.
  install -o root -g root -m 0444 "$proof/live-ipc/t17-ipc-guard.py" "$state/code/ipc/t17-ipc-guard.py"
  install -o root -g root -m 0444 "$initial" "$state/seal.json"
  printf '%s\n' "$node" > "$state/node"
  dst="$("$node" "$state/code/t17-live-host-attest.mjs" ip "$state/seal.json" /dev/null "$run" "$workflow")"
  "$node" "$state/code/t17-input-bound-preflight.mjs" preflight
  "$py" -I "$state/code/t17-live-deadline.py" anchor "$state/seal.json" "$state/deadline.json"
  for name in "$bn" "$wn" "$dn"; do
   if getent passwd "$name" >/dev/null; then exit 1; fi
   /usr/sbin/useradd -r -U --no-create-home --shell /usr/sbin/nologin "$name"; : > "$state/owns-$name"
  done
  buid="$(id -u "$bn")"; bgid="$(id -g "$bn")"; wuid="$(id -u "$wn")"; wgid="$(id -g "$wn")"; duid="$(id -u "$dn")"
  [[ "$runner" != "$buid" && "$runner" != "$wuid" && "$runner" != "$duid" && "$buid" != "$wuid" && "$bgid" != "$wgid" ]]
  for ns in "$n" "$p"; do
   [[ ! -e "/run/netns/$ns" ]]
   "$ip" netns add "$ns"; : > "$state/owns-$ns"
   "$ip" -n "$ns" link set lo up
  done
  install -d -o "$buid" -g "$bgid" -m 0700 "$state/broker"
  install -d -o "$buid" -g "$bgid" -m 0711 "$state/socket-dir"
  install -d -o "$wuid" -g "$wgid" -m 0700 "$state/worker" "$state/worker/home" "$state/worker/tmp"
  cp -a -- "$candidate" "$state/subject"; chown -hR root:root "$state/subject"; chmod -R go+rX,go-w "$state/subject"
  # Read-only, command-scoped Git trust for this one immutable staged path.
  # Check under the actual lower UID before admitting any secret-bearing step.
  worker_git(){ /usr/bin/env -i PATH=/usr/bin:/bin HOME="$state/worker/home" \
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_COUNT=1 \
    GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$state/subject" \
    "$ip" netns exec "$p" "${drop[@]}" --reuid "$wuid" --regid "$wgid" \
    /usr/bin/git -C "$state/subject" "$@"; }
  [[ "$(worker_git rev-parse HEAD)" == 30836b90f931c679b5c6fc22bc42efd2f2da8691 ]]
  [[ "$(worker_git rev-parse 'HEAD^{tree}')" == 4a8fb7f7175a12b46e9e0920f0f0b4839ac4d4ec ]]
  [[ -z "$(worker_git status --porcelain --untracked-files=all)" ]]
  "$node" "$state/code/t17-live-host-attest.mjs" project "$state/seal.json" "$state/worker.json" "$run" "$workflow" "$state/deadline.json"
  "$node" "$state/code/t17-live-host-attest.mjs" transport "$state/seal.json" "$state/plan.json" "$run" "$workflow" "$state/deadline.json"
  current="$(fingerprint "$dst" "$duid")"
  ns="$("$ip" netns exec "$n" readlink /proc/self/ns/net)"
  [[ "$ns" != "$(readlink /proc/self/ns/net)" && "$ns" != "$("$ip" netns exec "$p" readlink /proc/self/ns/net)" ]]
  "$node" "$state/code/t17-live-host-attest.mjs" attest "$state/seal.json" "$state/attest.json" "$run" "$workflow" "$buid" "$bgid" "$wuid" "$runner" "$ns" "$current" "$state/deadline.json"
  "$node" "$state/code/t17-live-host-attest.mjs" ready "$state/seal.json" /dev/null "$run" "$workflow" "$state/deadline.json"
  : > "$state/admitted"
  ;;
 run)
  owned </dev/null
  local_runner_pid="$5"; [[ "$local_runner_pid" =~ ^[1-9][0-9]*$ ]]
  [[ -f "$state/admitted" && "$(readlink /proc/$$/fd/0 </dev/null)" =~ ^pipe:\[[0-9]+\]$ ]]
  trap cleanup EXIT
  phase=BEFORE_FD
  set -E
  trap 'if [[ "$phase" == BEFORE_FD ]]; then printf "%s\n" T17_HOST_BLOCKED_BEFORE_FD >&2; fi' ERR
  recheck_nonsecret(){
   node="$(cat "$state/node")"; dst="$("$node" "$state/code/t17-live-host-attest.mjs" ip "$state/seal.json" /dev/null "$run" "$workflow")"
   [[ "$(fingerprint "$dst" "$(id -u "$dn")")" == "$("$py" -c 'import json,sys;print(json.load(open(sys.argv[1]))["routeFingerprint"])' "$state/attest.json")" ]]
   [[ "$(awk '$1=="Uid:" { print $3 }' "/proc/$local_runner_pid/status")" == "$runner" ]]
   "$node" "$state/code/t17-input-bound-preflight.mjs" preflight
   "$py" -I "$state/code/t17-live-deadline.py" check "$state/deadline.json"
   (set -o noclobber; : > "$state/host-consumed")
   buid="$(id -u "$bn")"; bgid="$(id -g "$bn")"; wuid="$(id -u "$wn")"; wgid="$(id -g "$wn")"; duid="$(id -u "$dn")"; dgid="$(id -g "$dn")"
   for ug in "$buid:$bgid" "$wuid:$wgid" "$duid:$dgid"; do
    /usr/bin/env -i PATH=/usr/bin:/bin "${drop[@]}" --reuid "${ug%:*}" --regid "${ug#*:}" "$py" -I "$state/code/t17-no-read-runner-proc.py" "$local_runner_pid"
   done
   "$py" -I "$state/code/t17-live-deadline.py" check "$state/deadline.json"
  }
  recheck_nonsecret </dev/null
  phase=AFTER_FD
  exec 3<&0 </dev/null
  success=1
  if ! /usr/bin/env -i PATH=/usr/bin:/bin "$py" -I "$state/code/t17-live-descriptor-supervisor.py" \
   "$state" "$node" "$n" "$p" "$buid:$bgid" "$wuid:$wgid" "$duid:$dgid" "$runner" 3<&3 >"$state/capture/supervisor.out" 2>"$state/capture/supervisor.err"; then success=0; fi
  exec 3<&-
  "$py" "$state/code/t17-live-audit.py" "$state/broker" "$state/capture/worker.json" "$run" "$workflow" "$success" "$state/seal.json" "$state/plan.json"
  ;;
 cleanup) cleanup ;;
 *) exit 1 ;;
esac

