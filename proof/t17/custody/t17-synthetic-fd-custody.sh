#!/usr/bin/env bash
# Run only on a temporary GitHub-hosted Ubuntu runner. No provider, DNS or external link.
set -euo pipefail
proof="$(realpath -e "$1")"
uid="$2"; gid="$3"
[[ "$(id -u)" == 0 && "$uid" =~ ^[1-9][0-9]*$ && "$gid" =~ ^[0-9]+$ ]]
[[ -x /usr/sbin/ip && -x /usr/sbin/nft && -x /usr/bin/setpriv && -x /usr/bin/python3 && -x /usr/bin/openssl ]]
hashpin="$4"
[[ "$hashpin" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$hashpin" "$proof" | sha256sum --check --status
base="$(mktemp -d /tmp/t17topo.XXXXXX)"
tag="t17d$"
worker="${tag}w"; broker="${tag}b"; fixture="${tag}f"
v1="b$$"; v2="f$$"; acct="t17fd$"
bp=''; fp=''; user=0
cleanup(){
 if [[ -n "$bp" ]]; then kill "$bp" 2>/dev/null || true; wait "$bp" 2>/dev/null || true; fi
 if [[ -n "$fp" ]]; then kill "$fp" 2>/dev/null || true; wait "$fp" 2>/dev/null || true; fi
 for ns in "$worker" "$broker" "$fixture"; do /usr/sbin/ip netns del "$ns" 2>/dev/null || true; done
 for v in "$v1" "$v2"; do /usr/sbin/ip link del "$v" 2>/dev/null || true; done
 if [[ "$user" == 1 ]]; then /usr/sbin/userdel "$acct" >/dev/null 2>&1 || true; fi
 rm -rf -- "$base"
}
trap cleanup EXIT
umask 077
getent passwd "$acct" >/dev/null && exit 1
/usr/sbin/useradd -r -U --no-create-home --shell /usr/sbin/nologin "$acct"
user=1
buid="$(id -u "$acct")"; bgid="$(id -g "$acct")"
[[ "$buid" != "$uid" && "$bgid" != "$gid" ]]
chmod 0711 "$base"
install -d -o root -g root -m 0700 "$base/private"
install -d -o "$buid" -g "$bgid" -m 0711 "$base/sock"
install -o root -g root -m 0444 "$proof" "$base/proof.py"
ip=/usr/sbin/ip
nft=/usr/sbin/nft
for ns in "$worker" "$broker" "$fixture"; do
 "$ip" netns add "$ns"; "$ip" -n "$ns" link set lo up
done
"$ip" link add "$v1" type veth peer name "$v2"
"$ip" link set "$v1" netns "$broker"; "$ip" link set "$v2" netns "$fixture"
"$ip" -n "$broker" link set "$v1" name t17b
"$ip" -n "$fixture" link set "$v2" name t17f
"$ip" -n "$broker" addr add 192.0.2.1/24 dev t17b
"$ip" -n "$fixture" addr add 192.0.2.2/24 dev t17f
"$ip" -n "$broker" link set t17b up; "$ip" -n "$fixture" link set t17f up
inodes=("$(stat -Lc %i /proc/self/ns/net)")
for ns in "$worker" "$broker" "$fixture"; do
 i="$("$ip" netns exec "$ns" stat -Lc %i /proc/self/ns/net)"
 for previous in "${inodes[@]}"; do [[ "$i" != "$previous" ]]; done
 inodes+=("$i")
 [[ -z "$("$ip" -n "$ns" -4 route show default)" && -z "$("$ip" -n "$ns" -6 route show default)" ]]
done
[[ "$("$ip" -n "$worker" -o link show | wc -l)" == 1 ]]
[[ -z "$("$ip" -o link show "$v1" 2>/dev/null || true)$("$ip" -o link show "$v2" 2>/dev/null || true)" ]]
"$ip" -n "$broker" -4 route get 192.0.2.2 | grep -qw t17b
"$ip" netns exec "$broker" "$nft" -f - <<'NFT'
table inet t17_custody {
 counter allow_local_tls {}
 chain output {
  type filter hook output priority filter; policy drop;
  oifname "lo" accept
  oifname "t17b" ip daddr 192.0.2.2 tcp dport 443 counter name allow_local_tls accept
 }
 chain input {
  type filter hook input priority filter; policy drop;
  iifname "lo" accept
  iifname "t17b" ip saddr 192.0.2.2 tcp sport 443 ct state established accept
 }
 chain forward { type filter hook forward priority filter; policy drop; }
}
NFT
# Fresh, throwaway local TLS key trust. It is not the synthetic FD value and
# exists only in root-private scratch until cleaned.
env -i PATH=/usr/bin:/bin /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
 -subj '/CN=broker-fixture.invalid' -addext 'subjectAltName=DNS:broker-fixture.invalid' \
 -keyout "$base/private/tls.key" -out "$base/private/tls.crt" >/dev/null 2>&1
install -m 0444 "$base/private/tls.crt" "$base/only-local-ca.crt"
"$ip" netns exec "$fixture" /usr/bin/env -i PATH=/usr/bin:/bin \
 /usr/bin/python3 -I "$base/proof.py" fixture "$base/private/tls.crt" "$base/private/tls.key" "$base/private/tls-ready" \
 >"$base/private/f.out" 2>"$base/private/f.err" &
fp=$!
for unused in {1..100}; do
 kill -0 "$fp"
 [[ ! -s "$base/private/tls-ready" ]] || break
 sleep .03
done
[[ "$(cat "$base/private/tls-ready")" == 443 ]]
drop=(/usr/bin/setpriv --clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all --ambient-caps=-all)
# Data exists only in the short-lived trusted generator, anonymous stdin pipe,
# broker memory and intended local TLS peer. It never becomes an env or file.
env -i PATH=/usr/bin:/bin /usr/bin/python3 -I "$base/proof.py" seed |
 "$ip" netns exec "$broker" "${drop[@]}" --reuid "$buid" --regid "$bgid" /usr/bin/env -i PATH=/usr/bin:/bin HOME=/tmp \
 /usr/bin/python3 -I "$base/proof.py" broker "$base/sock/s" "$uid" "$gid" "$base/only-local-ca.crt" "$base/sock/ready" \
 >"$base/private/b.out" 2>"$base/private/b.err" &
bp=$!
for unused in {1..100}; do
 kill -0 "$bp"
 [[ ! -S "$base/sock/s" || ! -s "$base/sock/ready" ]] || break
 sleep .03
done
[[ -S "$base/sock/s" && -s "$base/sock/ready" ]]
brokerpid="$(cat "$base/sock/ready")"
[[ "$brokerpid" =~ ^[1-9][0-9]*$ ]]
[[ "$(awk '$1=="Uid:" { print $3 }' "/proc/$brokerpid/status")" == "$buid" ]]
chown "$buid:$gid" "$base/sock/s"; chmod 0660 "$base/sock/s"
"$ip" netns exec "$worker" "${drop[@]}" --reuid "$uid" --regid "$gid" /usr/bin/env -i PATH=/usr/bin:/bin HOME=/tmp \
 /usr/bin/python3 -I "$base/proof.py" worker "$base/sock/s" "$buid" "$bgid" "$gid" "$brokerpid" "$base/private/b.out" \
 >"$base/private/w.json" 2>"$base/private/w.err"
wait "$bp"; bp=''; wait "$fp"; fp=''
"$ip" netns exec "$broker" "$nft" -j list table inet t17_custody >"$base/private/nft.json"
python3 - "$base/private/w.json" "$base/private/nft.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))=={"syntheticFdOnce":True,"workerDeniedProcAndEgress":True,"localTlsIdentityVerified":True,
 "wrongTlsHostDenied":True,"externalProviderCalls":0,"originalT17Admitted":False}
nft=json.load(open(sys.argv[2]))["nftables"]
assert {x["chain"]["name"]:x["chain"].get("policy") for x in nft if "chain" in x}=={"output":"drop","input":"drop","forward":"drop"}
assert any(x["counter"]["name"]=="allow_local_tls" and x["counter"]["packets"]>0 for x in nft if "counter" in x)
PY
echo 'T17 custody rehearsal PASS: synthetic pipe one-use, worker proc/files/direct route denied, local pinned TLS host verified and wrong host rejected, zero provider calls.'

