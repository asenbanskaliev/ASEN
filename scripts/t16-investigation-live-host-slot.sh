#!/usr/bin/env bash
# Disabled trusted, single-slot boundary. Not a secret binding.
set -euo pipefail
umask 077
readonly SLOT_PROCESS_ENABLED=false
test "$SLOT_PROCESS_ENABLED" = true
slot="${1:?missing slot}"
[[ "$slot" =~ ^(asen|reference)-[123]$ ]]
test "$GITHUB_REPOSITORY" = asenbanskaliev/ASEN
test "$GITHUB_EVENT_NAME" = push
test "$GITHUB_JOB" = investigation-broker
test "$GITHUB_RUN_ATTEMPT" = 1
test "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-live-20261203
test "$GITHUB_ACTOR" = "$T16_PINNED_ACTOR"
test "$GITHUB_TRIGGERING_ACTOR" = "$T16_PINNED_ACTOR"
test "$GITHUB_ACTOR_ID" = "$T16_PINNED_ACTOR_ID"
test -z "${GH_TOKEN-}${GITHUB_TOKEN-}"
root="$RUNNER_TEMP/t16-trusted-host-$GITHUB_RUN_ID-attempt1"
shared="$RUNNER_TEMP/t16-dynamic"
test -f "$shared/investigation-live/witness/$slot.json"
test -f "$shared/trusted-archives/$slot.json"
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
# The separate broker/TLS/host switches and credential binding remain absent.
timeout 5s docker run --rm --platform linux/amd64 --network=bridge --read-only \
  --user "$(id -u):$(id -g)" --pids-limit=64 --cap-drop=ALL --security-opt=no-new-privileges \
  --mount "type=bind,source=$root/code,target=/trusted-code,readonly" \
  --mount "type=bind,source=$root/ledger,target=/broker-ledger" \
  --mount "type=bind,source=$root/lease,target=/lease,readonly" \
  --mount "type=bind,source=$shared/investigation-live/witness,target=/witness,readonly" \
  --mount "type=bind,source=$shared/trusted-archives,target=/archive,readonly" \
  --mount "type=bind,source=$shared/investigation-live/release,target=/release" \
  "$NODE_IMAGE" /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 TZ=UTC \
  GITHUB_REPOSITORY="$GITHUB_REPOSITORY" GITHUB_EVENT_NAME="$GITHUB_EVENT_NAME" GITHUB_JOB="$GITHUB_JOB" \
  GITHUB_REF="$GITHUB_REF" GITHUB_WORKFLOW_REF="$GITHUB_WORKFLOW_REF" GITHUB_WORKFLOW_SHA="$GITHUB_WORKFLOW_SHA" \
  GITHUB_SHA="$GITHUB_SHA" GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
  GITHUB_ACTOR="$GITHUB_ACTOR" GITHUB_ACTOR_ID="$GITHUB_ACTOR_ID" GITHUB_TRIGGERING_ACTOR="$GITHUB_TRIGGERING_ACTOR" \
  T16_PINNED_ACTOR_ID="$T16_PINNED_ACTOR_ID" T16_PINNED_ACTOR="$T16_PINNED_ACTOR" \
  T16_FIRST_PUBLIC_BODY_SHA256="$first" T16_READ_CONTRACT_SHA256="$read_contract" \
  node /trusted-code/t16-investigation-trusted-host.mjs /broker-ledger /witness /archive /lease /release "$slot"
