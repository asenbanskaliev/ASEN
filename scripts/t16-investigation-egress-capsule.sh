#!/usr/bin/env bash
# Exact Investigation run namespace. Only the keyless step may provision it.
check_live_capsule_context(){
  test "$GITHUB_REPOSITORY" = asenbanskaliev/ASEN
  test "$GITHUB_EVENT_NAME" = push
  test "$GITHUB_JOB" = investigation-broker
  test "$GITHUB_RUN_ATTEMPT" = 1
  test "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-repeat2-20261203
  test "$GITHUB_SHA" = "$GITHUB_WORKFLOW_SHA"
  test "$GITHUB_ACTOR" = "$T16_PINNED_ACTOR"
  test "$GITHUB_TRIGGERING_ACTOR" = "$T16_PINNED_ACTOR"
  test "$GITHUB_ACTOR_ID" = "$T16_PINNED_ACTOR_ID"
  [[ "$GITHUB_RUN_ID" =~ ^[1-9][0-9]{0,19}$ && "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ ]]
}
compute_investigation_contract(){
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
}
write_investigation_evidence(){
  node -e '
   const fs=require("node:fs"), path=require("node:path"), out=process.argv[1];
   const input=fs.readFileSync(0);
   if(input.length<2||input.length>8192)process.exit(1);
   const C=fs.constants;
   const fd=fs.openSync(out,C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW|C.O_WRONLY,0o600);
   try { fs.writeFileSync(fd,input);fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
   const d=fs.openSync(path.dirname(out),C.O_DIRECTORY|C.O_NOFOLLOW|C.O_RDONLY);
   try { fs.fsyncSync(d); } finally { fs.closeSync(d); }
  ' "$1"
}
compute_investigation_egress_plan(){
  env -i PATH="$PATH" LANG=C.UTF-8 TZ=UTC \
    GITHUB_REPOSITORY="$GITHUB_REPOSITORY" GITHUB_EVENT_NAME="$GITHUB_EVENT_NAME" GITHUB_JOB="$GITHUB_JOB" \
    GITHUB_REF="$GITHUB_REF" GITHUB_WORKFLOW_REF="$GITHUB_WORKFLOW_REF" GITHUB_WORKFLOW_SHA="$GITHUB_WORKFLOW_SHA" \
    GITHUB_SHA="$GITHUB_SHA" GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
    GITHUB_ACTOR="$GITHUB_ACTOR" GITHUB_ACTOR_ID="$GITHUB_ACTOR_ID" GITHUB_TRIGGERING_ACTOR="$GITHUB_TRIGGERING_ACTOR" \
    T16_PINNED_ACTOR_ID="$T16_PINNED_ACTOR_ID" T16_PINNED_ACTOR="$T16_PINNED_ACTOR" \
    T16_FIRST_PUBLIC_BODY_SHA256="$first" T16_READ_CONTRACT_SHA256="$read_contract" \
    node "$root/code/t16-investigation-trusted-host.mjs" "$root/ledger" "$shared/investigation-live/witness" \
      "$shared/trusted-archives" "$root/lease" "$shared/investigation-live/release" "$slot" egress-plan
}
read_normalized_ruleset(){
  sudo -n nsenter --net --target "$1" -- nft -j list ruleset |
    jq -ceS '.nftables | map(select(has("metainfo")|not)) |
      walk(if type=="object" then del(.handle) |
        if has("counter") and (.counter|type=="object") then .counter|=del(.packets,.bytes) else . end
        else . end)'
}
report_capsule_identity(){
  local pid="$1" anchor="$2" label="$3" name="$4"
  test "$(docker inspect --format '{{.State.Pid}}' "$anchor")" = "$pid" || return 1
  test "$(docker ps -q --no-trunc --filter "id=$anchor" --filter "name=^/$name$" --filter "label=$label")" = "$anchor" || return 1
  sudo -n stat -Lc %i "/proc/$pid/ns/net"
}
prepare_investigation_egress(){
  check_live_capsule_context
  test -z "${GH_TOKEN-}${GITHUB_TOKEN-}${NVIDIA_API_KEY-}"
  test "$slot" = asen-1
  local rootdir="$root/egress-capsule" pid inode digest rules_file plan_file proof_file ip policy_sha expiry nft_sha
  mkdir -m 700 "$rootdir"
  rules_file="$rootdir/policy.nft"
  plan_file="$rootdir/plan.json"
  proof_file="$rootdir/kernel.json"
  compute_investigation_egress_plan | write_investigation_evidence "$plan_file"
  ip="$(jq -er .ip "$plan_file")"
  policy_sha="$(jq -er .egressSha256 "$plan_file")"
  expiry="$(jq -er .expiresAtMs "$plan_file")"
  [[ "$ip" =~ ^[0-9.]{7,15}$ && "$policy_sha" =~ ^[a-f0-9]{64}$ && "$expiry" =~ ^[0-9]{13}$ ]]
  jq -jr '.rules' "$plan_file" > "$rules_file"
  digest="$(sha256sum "$rules_file" | cut -d' ' -f1)"
  local anchor_name="t16-egress-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" label="t16.investigation.run=$GITHUB_RUN_ID"
  anchor_id="$(docker run -d --name "$anchor_name" --label "$label" --network=bridge --read-only \
   --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=8 --user 20001:20001 \
   "$NODE_IMAGE" /bin/sleep 185)"
  [[ "$anchor_id" =~ ^[a-f0-9]{64}$ ]]
  trap cleanup_investigation_egress EXIT
  pid="$(docker inspect --format '{{.State.Pid}}' "$anchor_id")"
  [[ "$pid" =~ ^[1-9][0-9]{0,9}$ ]]
  inode="$(report_capsule_identity "$pid" "$anchor_id" "$label" "$anchor_name")"
  [[ "$inode" =~ ^[1-9][0-9]{0,19}$ ]]
  test "$inode" != "$(stat -Lc %i /proc/self/ns/net)"
  # The target is a fresh, dedicated namespace, not the runner or either Pi.
  test "$(read_normalized_ruleset "$pid")" = "[]"
  sudo -n nsenter --net --target "$pid" -- nft -c -f - < "$rules_file"
  sudo -n nsenter --net --target "$pid" -- nft -f - < "$rules_file"
  read_normalized_ruleset "$pid" | write_investigation_evidence "$rootdir/ruleset.json"
  jq -e '[.[]|select(.chain)|.chain.policy]==["drop","drop","drop"] and
      ([.[]|select(.rule)]|length)==5' "$rootdir/ruleset.json" >/dev/null
  nft_sha="$(sha256sum "$rootdir/ruleset.json" | cut -d' ' -f1)"
  test "$(report_capsule_identity "$pid" "$anchor_id" "$label" "$anchor_name")" = "$inode"
  jq -cn --arg ip "$ip" --arg egressSha256 "$policy_sha" --arg ruleSha256 "$digest" --arg namespaceInode "$inode" '
   {schema:"asen.t16.investigation.kernel-egress/v1",ip:$ip,egressSha256:$egressSha256,
    ruleSha256:$ruleSha256,namespaceInode:$namespaceInode}
  ' | write_investigation_evidence "$proof_file"
  jq -cn --arg runId "$GITHUB_RUN_ID" --arg workflowSha "$GITHUB_SHA" --arg anchorId "$anchor_id" \
    --arg anchorPid "$pid" --arg namespaceInode "$inode" --arg rulesetSha256 "$nft_sha" \
    --arg kernelProofSha256 "$(sha256sum "$proof_file" | cut -d' ' -f1)" --argjson expiresAtMs "$expiry" '
   {schema:"asen.t16.investigation.egress-capsule/v1",runId:$runId,workflowSha:$workflowSha,runAttempt:1,
    anchorId:$anchorId,anchorPid:$anchorPid,namespaceInode:$namespaceInode,rulesetSha256:$rulesetSha256,
    kernelProofSha256:$kernelProofSha256,expiresAtMs:$expiresAtMs}
  ' | write_investigation_evidence "$rootdir/capsule.json"
  trap - EXIT
}
reuse_verified_investigation_egress(){
  check_live_capsule_context
  local rootdir="$root/egress-capsule" plan proof_file capsule pid inode anchor_name label recheck
  proof_file="$rootdir/kernel.json"
  capsule="$rootdir/capsule.json"
  test -d "$rootdir" && test ! -L "$rootdir" && test ! -L "$proof_file" && test ! -L "$capsule"
  local sha; sha="$(sha256sum "$proof_file" | cut -d' ' -f1)"
  jq -e --arg run "$GITHUB_RUN_ID" --arg wf "$GITHUB_SHA" --arg sha "$sha" '
    .schema=="asen.t16.investigation.egress-capsule/v1" and .runId==$run and .workflowSha==$wf and
    .runAttempt==1 and .kernelProofSha256==$sha and
    (.anchorId|test("^[a-f0-9]{64}$")) and (.anchorPid|test("^[1-9][0-9]{0,9}$")) and
    (.namespaceInode|test("^[1-9][0-9]{0,19}$"))
  ' "$capsule" >/dev/null
  # Read-only: reverify the fresh grant, this slot's remaining time, and the same exact pin.
  recheck="$(compute_investigation_egress_plan)"
  cmp -s <(printf '%s\n' "$recheck") "$rootdir/plan.json"
  test "$(jq -er .expiresAtMs <<< "$recheck")" = "$(jq -er .expiresAtMs "$capsule")"
  anchor_id="$(jq -er .anchorId "$capsule")"
  pid="$(jq -er .anchorPid "$capsule")"
  inode="$(jq -er .namespaceInode "$capsule")"
  anchor_name="t16-egress-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  label="t16.investigation.run=$GITHUB_RUN_ID"
  test "$(report_capsule_identity "$pid" "$anchor_id" "$label" "$anchor_name")" = "$inode"
  test "$(jq -er .namespaceInode "$proof_file")" = "$inode"
  test "$(read_normalized_ruleset "$pid" | sha256sum | cut -d' ' -f1)" = "$(jq -er .rulesetSha256 "$capsule")"
  test "$(report_capsule_identity "$pid" "$anchor_id" "$label" "$anchor_name")" = "$inode"
  kernel_mount=(--mount "type=bind,source=$proof_file,target=/egress-kernel.json,readonly")
  net="container:$anchor_id"
}
cleanup_investigation_egress(){
  local rc=$? remaining
  trap - EXIT
  if ! docker rm -f "$anchor_id" >/dev/null; then rc=1; fi
  if ! remaining="$(docker ps -aq --no-trunc --filter "id=$anchor_id")" || [[ -n "$remaining" ]]; then rc=1; fi
  exit "$rc"
}
