#!/usr/bin/env bash
# Run only on a temporary GitHub-hosted Ubuntu runner. No provider, DNS or external link.
set -euo pipefail
proof="$(realpath -e "$1")"
uid="$2"; gid="$3"
[[ "$(id -u)" == 0 && "$uid" =~ ^[1-9][0-9]*$ && "$gid" =~ ^[0-9]+$ ]]
[[ -x /usr/sbin/ip && -x /usr/sbin/nft && -x /usr/bin/setpriv && -x /usr/bin/python3 ]]
hashpin="$4"
[[ "$hashpin" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$hashpin" "$proof" | sha256sum --check --status
base="$(mktemp -d /tmp/t17topo.XXXXXX)"
tag="t17n$$"
worker="${tag}w"; broker="${tag}b"; fixture="${tag}f"
v1="b$$"; v2="f$$"; acct="t17nw$$"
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
"$ip" -n "$fixture" addr add 192.0.2.3/24 dev t17f
"$ip" -n "$broker" -6 addr add fd73:17::1/64 dev t17b nodad
"$ip" -n "$fixture" -6 addr add fd73:17::2/64 dev t17f nodad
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
# Only for the isolated veth: prove denied destinations share a live route.
"$ip" -n "$broker" -4 route get 192.0.2.2 | grep -qw t17b
"$ip" -n "$broker" -4 route get 192.0.2.3 | grep -qw t17b
"$ip" -n "$broker" -6 route get fd73:17::2 | grep -qw t17b
"$ip" netns exec "$broker" "$nft" -f - <<'NFT'
table inet t17_egress {
 counter allow_fixture {}
 counter deny_other_port {}
 counter deny_other_ip {}
 counter deny_dns {}
 counter deny_ipv6 {}
 counter deny_default {}
 chain output {
  type filter hook output priority filter; policy drop;
  oifname "lo" accept
  oifname "t17b" ip daddr 192.0.2.2 tcp dport 443 counter name allow_fixture accept
  oifname "t17b" ip daddr 192.0.2.2 tcp dport 444 counter name deny_other_port drop
  oifname "t17b" ip daddr 192.0.2.3 tcp dport 443 counter name deny_other_ip drop
  oifname "t17b" ip daddr 192.0.2.2 udp dport 53 counter name deny_dns drop
  oifname "t17b" ip6 daddr fd73:17::2 tcp dport 443 counter name deny_ipv6 drop
  counter name deny_default drop
 }
 chain input {
  type filter hook input priority filter; policy drop;
  iifname "lo" accept
  iifname "t17b" ip saddr 192.0.2.2 tcp sport 443 ct state established accept
  iifname "t17b" ip6 hoplimit 255 icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert } accept
 }
 chain forward { type filter hook forward priority filter; policy drop; }
}
NFT
# Fixture is fixed trusted local loop. Positively check every denied listener
# within the fixture namespace before client/broker probes, so timeouts are not absence.
"$ip" netns exec "$fixture" /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/python3 -I "$base/proof.py" fixture "$base/private/ready" >"$base/private/f.out" 2>"$base/private/f.err" &
fp=$!
for unused in {1..100}; do
 kill -0 "$fp"
 [[ ! -s "$base/private/ready" ]] || break
 sleep .03
done
[[ -s "$base/private/ready" ]]
"$ip" netns exec "$fixture" /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/python3 -I "$base/proof.py" health >"$base/private/h.out" 2>"$base/private/h.err"
drop=(/usr/bin/setpriv --clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all --ambient-caps=-all)
"$ip" netns exec "$broker" "${drop[@]}" --reuid "$buid" --regid "$bgid" /usr/bin/env -i PATH=/usr/bin:/bin HOME=/tmp \
 /usr/bin/python3 -I "$base/proof.py" broker "$base/sock/s" "$uid" "$gid" >"$base/private/b.out" 2>"$base/private/b.err" &
bp=$!
for unused in {1..100}; do
 kill -0 "$bp"
 [[ ! -S "$base/sock/s" ]] || break
 sleep .03
done
[[ -S "$base/sock/s" ]]
chown "$buid:$gid" "$base/sock/s"; chmod 0660 "$base/sock/s"
"$ip" netns exec "$worker" "${drop[@]}" --reuid "$uid" --regid "$gid" /usr/bin/env -i PATH=/usr/bin:/bin HOME=/tmp \
 /usr/bin/python3 -I "$base/proof.py" worker "$base/sock/s" "$buid" "$bgid" "$gid" >"$base/private/w.json" 2>"$base/private/w.err"
wait "$bp"; bp=''
"$ip" netns exec "$broker" "$nft" -j list table inet t17_egress >"$base/private/nft.json"
python3 - "$base/private/w.json" "$base/private/nft.json" <<'PY'
import json,sys
w=json.load(open(sys.argv[1])); nft=json.load(open(sys.argv[2]))["nftables"]
assert set(w)=={"providerCalls","allowedFixtureRoute","otherIpDenied","otherPortDenied","udpDnsFixtureDenied","ipv6Denied","workerDirectIpAndDnsDenied","authenticatedPrivateSocket"}
assert type(w["providerCalls"]) is int and w["providerCalls"]==0 and all(v is True for k,v in w.items() if k!="providerCalls")
c={x["counter"]["name"]:x["counter"]["packets"] for x in nft if "counter" in x}
for name in ["allow_fixture","deny_other_port","deny_other_ip","deny_dns","deny_ipv6"]:assert c[name]>0
chains={x["chain"]["name"]:x["chain"].get("policy") for x in nft if "chain" in x}
assert chains=={"output":"drop","input":"drop","forward":"drop"}
PY
echo 'T17 network rehearsal PASS: isolated worker socket only; broker mock IPv4/443 allowed; alternate IPv4/port/DNS/IPv6 dropped by counters; zero providers.'

