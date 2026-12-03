#!/usr/bin/env bash
# Called only from the two explicitly keyless scope steps.
set +x
set -euo pipefail
umask 077
source proof/scripts/t16-investigation-egress-capsule.sh
check_live_capsule_context
test -z "${GH_TOKEN-}${GITHUB_TOKEN-}${NVIDIA_API_KEY-}"
root="$RUNNER_TEMP/t16-trusted-host-$GITHUB_RUN_ID-attempt1"
shared="$RUNNER_TEMP/t16-dynamic"
mode="${1:?missing scope operation}"
if [ "$mode" = prepare ]; then
  slot=asen-1
  timing="proof/scripts/t16-investigation-time-budget.mjs"
  window="$RUNNER_TEMP/t16-upload/investigation-live/asen-1/slot-window.json"
  node "$timing" assert "$slot" "$window"
  compute_investigation_contract
  prepare_investigation_egress
  node "$timing" assert "$slot" "$window"
  printf 'egress_capsule_sealed=true capsule_sha256=%s\n' "$(sha256sum "$root/egress-capsule/capsule.json" | cut -d' ' -f1)"
  exit
fi
test "$mode" = retire
# This path is also invoked after an earlier failure, before the receipt upload.
# Require cwd/job/ref/run above and match exact names and labels, never an arbitrary CID.
label="t16.investigation.run=$GITHUB_RUN_ID"
removed=0
for slot in asen-1 asen-2 asen-3 reference-1 reference-2 reference-3 capsule; do
  if [ "$slot" = capsule ]; then
    name="t16-egress-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
    proof="$root/egress-capsule/capsule.json"
  else
    name="t16-host-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT-$slot"
    proof="$root/container-audit/$slot.cid"
  fi
  id="$(docker ps -aq --no-trunc --filter "name=^/$name$" --filter "label=$label")"
  if [ -n "$id" ]; then
    [[ "$id" =~ ^[a-f0-9]{64}$ ]]
    if [ -f "$proof" ]; then
      if [ "$slot" = capsule ]; then expected="$(jq -er .anchorId "$proof")"; else expected="$(cat "$proof")"; fi
      test "$expected" = "$id"
    fi
    docker rm -f "$id" >/dev/null
    test -z "$(docker ps -aq --no-trunc --filter "id=$id")"
    removed=$((removed+1))
  fi
  test -z "$(docker ps -aq --no-trunc --filter "name=^/$name$")"
done
test -d "$root" || exit 0
jq -cn --arg runId "$GITHUB_RUN_ID" --arg workflowSha "$GITHUB_SHA" --argjson removed "$removed" '
 {schema:"asen.t16.investigation.egress-teardown/v1",runId:$runId,workflowSha:$workflowSha,runAttempt:1,
  remainingNamedContainers:0,removedByFinalSweep:$removed}
' | write_investigation_evidence "$root/egress-teardown.json"
