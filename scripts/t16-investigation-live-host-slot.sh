#!/usr/bin/env bash
# Single-slot host; never puts the provider token in argv, Docker env, files, or logs.
set -euo pipefail
umask 077
readonly SLOT_PROCESS_ENABLED=true
fixture=0
if [ "${T16_TRUSTED_FIXTURE-}" = 1 ]; then
  test "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-trusted-wiring-20261203
  fixture=1
else
  test "$SLOT_PROCESS_ENABLED" = true
fi
slot="${1:?missing slot}"
net='' campaign=investigation-live command=trusted-host expect=success wall=10s
if [ "$fixture" = 1 ]; then
  net=none campaign=positive command=trusted-fixture-host
  if [ "$slot" = probe-teardown ]; then expect=timeout; wall=4s; else [[ "$slot" =~ ^(asen|reference)-[123]$ ]]; fi
else
  [[ "$slot" =~ ^(asen|reference)-[123]$ ]]
  test "$GITHUB_JOB" = investigation-broker
  test "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-live-20261203
  test "$GITHUB_ACTOR" = "$T16_PINNED_ACTOR"
  test "$GITHUB_TRIGGERING_ACTOR" = "$T16_PINNED_ACTOR"
  test "$GITHUB_ACTOR_ID" = "$T16_PINNED_ACTOR_ID"
fi
test "$GITHUB_REPOSITORY" = asenbanskaliev/ASEN
test "$GITHUB_EVENT_NAME" = push
test "$GITHUB_RUN_ATTEMPT" = 1
test -z "${GH_TOKEN-}${GITHUB_TOKEN-}"
unset provider_token
if [ "$fixture" = 0 ]; then
  provider_token="${NVIDIA_API_KEY-}"
  unset NVIDIA_API_KEY
  [[ "$provider_token" =~ ^[A-Za-z0-9._~+/-]{16,512}={0,2}$ ]]
  ulimit -c 0
else
  test -z "${NVIDIA_API_KEY-}"
fi
root="$RUNNER_TEMP/t16-trusted-host-$GITHUB_RUN_ID-attempt1"
shared="$RUNNER_TEMP/t16-dynamic"
if [ "$expect" = success ]; then
  test -f "$shared/$campaign/witness/$slot.json"
  test -f "$shared/trusted-archives/$slot.json"
fi
test ! -L "$root/ledger"
test "$(stat -f -c %T "$root/ledger")" != tmpfs
read -r first read_contract < <(
  cd "$root/code"
  node --input-type=module -e '
    import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
    import {sha} from "./t16-investigation-pipe-contract.mjs";
    console.log(sha(makeInvestigationFixtureArm("asen").beginTurn().body),
      sha(Buffer.from(JSON.stringify(FILES)+"\n")));
  '
)
[[ "$first" =~ ^[a-f0-9]{64}$ && "$read_contract" =~ ^[a-f0-9]{64}$ ]]
# Trust domain: no project/native mounts or Actions credential. All env is explicit.
# The credential variable is not exported and is never passed to preflight.
name="t16-host-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT-$slot"
label="t16.investigation.run=$GITHUB_RUN_ID"
mkdir -p -m 700 "$root/container-audit"
cidfile="$root/container-audit/$slot.cid"
test ! -e "$cidfile"
kernel_mount=()
if [ "$fixture" = 0 ]; then
  # Scope provisioning only, no credential is available before the kernel policy.
  source proof/scripts/t16-investigation-egress-capsule.sh
  prepare_investigation_egress
fi
status=0
started=$SECONDS
if [ "$fixture" = 1 ]; then
  if [ "$expect" = timeout ]; then
    arg=(hang)
  else
    arg=(run-fixture /broker-ledger /witness /archive /lease /release "$slot")
  fi
else
  arg=(/broker-ledger /witness /archive /lease /release "$slot" slot /egress-kernel.json)
fi
stdin_mode=()
if [ "$fixture" = 0 ]; then stdin_mode=(-i --ulimit core=0); fi
run_isolated_slot(){
 timeout --kill-after=2s "$wall" docker run --rm "${stdin_mode[@]}" --name "$name" --label "$label" --cidfile "$cidfile" --platform linux/amd64 --network="$net" --read-only \
  --user "$(id -u):$(id -g)" --pids-limit=64 --cap-drop=ALL --security-opt=no-new-privileges \
  --mount "type=bind,source=$root/code,target=/trusted-code,readonly" \
  --mount "type=bind,source=$root/ledger,target=/broker-ledger" \
  --mount "type=bind,source=$root/lease,target=/lease,readonly" \
  --mount "type=bind,source=$shared/$campaign/witness,target=/witness,readonly" \
  --mount "type=bind,source=$shared/trusted-archives,target=/archive,readonly" \
  --mount "type=bind,source=$shared/$campaign/release,target=/release" "${kernel_mount[@]}" \
  "$NODE_IMAGE" /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 TZ=UTC \
  GITHUB_REPOSITORY="$GITHUB_REPOSITORY" GITHUB_EVENT_NAME="$GITHUB_EVENT_NAME" GITHUB_JOB="$GITHUB_JOB" \
  GITHUB_REF="$GITHUB_REF" GITHUB_WORKFLOW_REF="$GITHUB_WORKFLOW_REF" GITHUB_WORKFLOW_SHA="$GITHUB_WORKFLOW_SHA" \
  GITHUB_SHA="$GITHUB_SHA" GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
  GITHUB_ACTOR="$GITHUB_ACTOR" GITHUB_ACTOR_ID="$GITHUB_ACTOR_ID" GITHUB_TRIGGERING_ACTOR="$GITHUB_TRIGGERING_ACTOR" \
  T16_PINNED_ACTOR_ID="$T16_PINNED_ACTOR_ID" T16_PINNED_ACTOR="$T16_PINNED_ACTOR" \
  T16_FIRST_PUBLIC_BODY_SHA256="$first" T16_READ_CONTRACT_SHA256="$read_contract" \
  node "/trusted-code/t16-investigation-$command.mjs" "${arg[@]}"
}
if [ "$fixture" = 0 ]; then
  run_isolated_slot < <(printf '%s' "$provider_token") || status=$?
  unset provider_token
else
  run_isolated_slot || status=$?
fi

# Timeout is not proof of teardown. Remove only the exact labeled CID, then
# independently prove that the name and CID are absent from this Docker daemon.
cid="$(cat "$cidfile")"
[[ "$cid" =~ ^[a-f0-9]{64}$ ]]
remaining="$(docker ps -aq --no-trunc --filter "name=^/$name$" --filter "label=$label")"
if [ -n "$remaining" ]; then
  test "$remaining" = "$cid"
  docker rm -f "$cid" > /dev/null
fi
test -z "$(docker ps -aq --no-trunc --filter "id=$cid")"
test -z "$(docker ps -aq --no-trunc --filter "name=^/$name$")"
elapsed=$((SECONDS-started))
jq -n --argjson wallSeconds "$elapsed" --arg slot "$slot" --arg cid "$cid" --arg network "$net" --argjson exit "$status" \
  '{slot:$slot,cid:$cid,network:$network,dockerExit:$exit,wallSeconds:$wallSeconds,containerAbsent:true}' > "$root/container-audit/$slot.json"
if [ "$expect" = timeout ]; then
  (( elapsed >= 4 ))
  [[ "$status" = 124 || "$status" = 137 ]] # GNU timeout may kill the wrapper after its grace period
else
  test "$status" = 0
fi
