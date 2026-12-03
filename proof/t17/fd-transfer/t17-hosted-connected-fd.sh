#!/usr/bin/env bash
# Only new private loopback namespaces and temporary users, no host firewall/route edits.
set -euo pipefail
shopt -s inherit_errexit
proof="$(realpath -e "$1")"; runner="$2"; libpin="$3"; hostpin="$4"
[[ "$(id -u)" == 0 && "$runner" =~ ^[1-9][0-9]*$ && "$libpin" =~ ^[a-f0-9]{64}$ && "$hostpin" =~ ^[a-f0-9]{64}$ ]]
(
 cd "$proof"
 printf '%s  %s\n' "$libpin" t17-local-connected-fd.py "$hostpin" t17-hosted-connected-fd.py | sha256sum --check --status
)
for tool in /usr/sbin/ip /usr/bin/setpriv /usr/bin/openssl /usr/bin/python3; do [[ -x "$tool" ]]; done
base="$(mktemp -d /tmp/t17-transfer.XXXXXX)"
tag="t17f$$"; bn="${tag}b"; wn="${tag}w"
dn="${tag}d"; bu="${tag}u"; wu="${tag}v"; made=(); namespaces=()
cleanup(){
 for ns in "${namespaces[@]}"; do
  for pid in $(/usr/sbin/ip netns pids "$ns" 2>/dev/null || true); do kill "$pid" 2>/dev/null || true; done
  /usr/sbin/ip netns del "$ns" 2>/dev/null || true
 done
 for name in "${made[@]}"; do /usr/sbin/userdel "$name" >/dev/null 2>&1 || true; done
 rm -rf -- "$base"
}
trap cleanup EXIT
umask 077
chmod 0711 "$base"
install -d -o root -g root -m 0700 "$base/private"
install -d -o root -g root -m 0755 "$base/code"
install -o root -g root -m 0444 "$proof/t17-local-connected-fd.py" "$proof/t17-hosted-connected-fd.py" "$base/code"
for name in "$dn" "$bu" "$wu"; do
 if getent passwd "$name" >/dev/null; then exit 1; fi
 /usr/sbin/useradd -r -U --no-create-home --shell /usr/sbin/nologin "$name"; made+=("$name")
done
for ns in "$bn" "$wn"; do
 [[ ! -e "/run/netns/$ns" ]]
 /usr/sbin/ip netns add "$ns"; namespaces+=("$ns")
 /usr/sbin/ip -n "$ns" link set lo up
 [[ "$(/usr/sbin/ip -n "$ns" -o link show | wc -l)" == 1 ]]
 [[ -z "$(/usr/sbin/ip -n "$ns" -4 route show)$(/usr/sbin/ip -n "$ns" -6 route show)" ]]
done
/usr/bin/env -i PATH=/usr/bin:/bin LC_ALL=C HOME=/nonexistent PYTHONDONTWRITEBYTECODE=1 \
 /usr/bin/python3 -I "$base/code/t17-hosted-connected-fd.py" host "$base" "$bn" "$wn" \
 "$(id -u "$dn")" "$(id -g "$dn")" "$(id -u "$bu")" "$(id -g "$bu")" "$(id -u "$wu")" "$(id -g "$wu")" "$runner"

