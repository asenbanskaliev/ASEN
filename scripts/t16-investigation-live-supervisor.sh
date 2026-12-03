#!/usr/bin/env bash
set -euo pipefail
readonly LIVE_SUPERVISOR_ENABLED=false
fixture=0
if [ "${1-}" = trusted-fixture ]; then
  [[ "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-trusted-wiring-20261203 || "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-measured-wrong-20261203 ]]
  fixture=1
else
  test "$LIVE_SUPERVISOR_ENABLED" = true
fi
proof="$RUNNER_TEMP/t16-dynamic"
mkdir -m 700 "$proof"
cleanup() {
  code=$?
  shopt -s nullglob
  local f cid
  for f in "$proof"/*/*.cid; do
    cid="$(cat "$f")"
    if [[ "$cid" =~ ^[a-f0-9]{64}$ ]]; then docker rm -f "$cid" >/dev/null 2>&1 || true; fi
  done
  local ledger
  for ledger in "$proof"/*/ledger; do
    # Only disposable fixture journal files; keep the isolation mode unchanged.
    timeout 8s docker run --rm --network=none --read-only --user 20000:20000 \
      --cap-drop=ALL --security-opt=no-new-privileges \
      --mount "type=bind,source=$ledger,target=/mock-ledger" "$NODE_IMAGE" \
      /bin/rm -rf -- /mock-ledger/journal >/dev/null 2>&1 || true
  done
  printf "%s\n" "$code" > "$proof/exit.tmp"
  mv "$proof/exit.tmp" "$proof/exit"
}
trap cleanup EXIT
test "$(stat -f -c %T "$proof")" != tmpfs
test "$(id -u)" != 20000
evidence="$RUNNER_TEMP/t16-live-broker-evidence"
mkdir -m 700 "$evidence"
worker_source="$proof/worker-code"
mkdir -m 755 "$worker_source"
for file in t16-investigation-dynamic-worker.mjs t16-investigation-trusted-release.mjs t16-investigation-inert-route.mjs t16-investigation-dynamic-gate.mjs t16-investigation-pipe-contract.mjs t16-investigation-fixture-protocol.mjs t16-direct-http-json.mjs; do
  install -m 644 "proof/scripts/$file" "$worker_source/$file"
done
run_arm() {
  local arm="$1" native_mode="$2" campaign="$3" work="$4" native_status=0
  mkdir -m 700 "$work/$arm"
  timeout 245s docker run --rm -i --platform linux/amd64 --network=none --read-only \
    --cidfile "$work/$arm.cid" --user "$(id -u):$(id -g)" --pids-limit=256 --cap-drop=ALL --security-opt=no-new-privileges \
    --mount "type=bind,source=$GITHUB_WORKSPACE,target=/work,readonly" \
    --mount "type=bind,source=$work/$arm,target=/journal" \
    --tmpfs /tmp:rw,nosuid,nodev,size=1g,mode=1777 \
    "$NODE_IMAGE" /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp LANG=C.UTF-8 TZ=UTC \
    GIT_OPTIONAL_LOCKS=0 ASEN_T16_OFFLINE_SMOKE=1 ASEN_T16_TRUSTED_PROJECTION=1 ASEN_T16_JOURNAL_DIR=/journal ASEN_T16_CAUSAL_MODE="$native_mode" \
    node /work/proof/scripts/t16-investigation-dynamic-native.mjs /work/asen /work/gentle /work/stage/pi-pinned /tmp/t16-context "$arm" \
    > "$work/requests" < "$work/replies" 2> "$work/$arm.diag" {hold_req}>&- {hold_resp}>&- || native_status=$?
  test "$(cat "$work/worker.cid")" != "$(cat "$work/$arm.cid")"
  if [ "$campaign" = positive ]; then
    if [ "$native_status" -ne 0 ]; then
      grep -xE 'T16_DIAG (asen|reference|workflow) [A-Z_]+' "$work/$arm.diag" || true
      return 1
    fi
    jq -e --argjson uid "$(id -u)" '.uid==$uid and .fixture==true' "$work/$arm/campaign.started" >/dev/null
    jq -e '.verifiedReads==2 and .prospectiveTurns==3 and (.answerCorrect|type)=="boolean" and .providerCalls==0' "$work/$arm/native-side.json" >/dev/null
  elif [ "$arm" = asen ]; then
    test "$native_status" -ne 0
    grep -x "T16_DIAG asen BROKER_CAUSAL_EXPECTED_STOP" "$work/$arm.diag" >/dev/null
    test ! -f "$work/$arm/turn-2.reserved"
    jq -e '.observedNativeRead and .gateRefused and .prospectiveTurns==1' "$work/$arm/causal-negative.json" >/dev/null
  else
    test "$native_status" -ne 0
    grep -x "T16_DIAG reference BROKER_JSON_FIXTURE" "$work/$arm.diag" >/dev/null
    test ! -f "$work/$arm/turn-1.reply-prepared"
  fi
}
run_pair() {
  local campaign="$1" work="$proof/$1" worker_status=0 hold_req hold_resp kind
  if [ "$fixture" = 1 ]; then kind=trusted-fixture; else kind=trusted-projection; fi
  mkdir -m 700 "$work"
  mkdir -m 777 "$work/ledger" "$work/ready"
  mkdir -m 755 "$work/witness" "$work/release"
  mkfifo -m 600 "$work/requests" "$work/replies"
  # Host retains strictly these anonymous streams between the two native containers.
  exec {hold_req}<>"$work/requests" {hold_resp}<>"$work/replies"
  timeout 490s docker run --rm -i --platform linux/amd64 --network=none --read-only \
    --cidfile "$work/worker.cid" --user 20000:20000 --pids-limit=64 --cap-drop=ALL --security-opt=no-new-privileges \
    --mount "type=bind,source=$worker_source,target=/worker,readonly" \
    --mount "type=bind,source=$work/ledger,target=/mock-ledger" \
    --mount "type=bind,source=$work/ready,target=/ready" \
    --mount "type=bind,source=$work/witness,target=/trusted-witness,readonly" \
    --mount "type=bind,source=$work/release,target=/trusted-release,readonly" \
    "$NODE_IMAGE" /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 TZ=UTC \
    T16_RUN_ID="$GITHUB_RUN_ID" T16_WORKFLOW_SHA="$GITHUB_SHA" node /worker/t16-investigation-dynamic-worker.mjs positive "$kind" \
    < "$work/requests" > "$work/replies" 2> "$work/worker-summary.json" {hold_req}>&- {hold_resp}>&- &
  local worker=$!
  run_arm asen positive positive "$work"
  run_arm reference positive positive "$work"
  exec {hold_req}>&- {hold_resp}>&-
  wait "$worker" || worker_status=$?
  test "$worker_status" = 0
  jq -e '.phase=="fixture-pair-complete" and .workerProviderContact==false and
    .providerEvidenceSource=="independent-host-ledger" and (.witnesses|length)==6' "$work/worker-summary.json" > /dev/null
  cp "$work/worker-summary.json" "$evidence/keyless-worker.json"
  cp "$work/asen/native-side.json" "$evidence/asen.native.json"
  cp "$work/reference/native-side.json" "$evidence/reference.native.json"
}
if [ "$fixture" = 1 ]; then run_pair positive; else run_pair investigation-live; fi
