#!/usr/bin/env bash
# Sourced only by the disabled trusted host slot. Host installs rules before
# the credential-trust domain joins the namespace; the anchor only sleeps.
prepare_investigation_egress(){
  local pid inode digest rules_file plan_file proof_file ip policy_sha
  rules_file="$root/container-audit/$slot.nft"
  plan_file="$root/container-audit/$slot.egress"
  proof_file="$root/container-audit/$slot.kernel"
  env -i PATH="$PATH" LANG=C.UTF-8 TZ=UTC \
    GITHUB_REPOSITORY="$GITHUB_REPOSITORY" GITHUB_EVENT_NAME="$GITHUB_EVENT_NAME" GITHUB_JOB="$GITHUB_JOB" \
    GITHUB_REF="$GITHUB_REF" GITHUB_WORKFLOW_REF="$GITHUB_WORKFLOW_REF" GITHUB_WORKFLOW_SHA="$GITHUB_WORKFLOW_SHA" \
    GITHUB_SHA="$GITHUB_SHA" GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
    GITHUB_ACTOR="$GITHUB_ACTOR" GITHUB_ACTOR_ID="$GITHUB_ACTOR_ID" GITHUB_TRIGGERING_ACTOR="$GITHUB_TRIGGERING_ACTOR" \
    T16_PINNED_ACTOR_ID="$T16_PINNED_ACTOR_ID" T16_PINNED_ACTOR="$T16_PINNED_ACTOR" \
    T16_FIRST_PUBLIC_BODY_SHA256="$first" T16_READ_CONTRACT_SHA256="$read_contract" \
    node "$root/code/t16-investigation-trusted-host.mjs" "$root/ledger" "$shared/$campaign/witness" \
      "$shared/trusted-archives" "$root/lease" "$shared/$campaign/release" "$slot" egress-plan > "$plan_file"
  ip="$(jq -er .ip "$plan_file")"
  policy_sha="$(jq -er .egressSha256 "$plan_file")"
  [[ "$ip" =~ ^[0-9.]{7,15}$ && "$policy_sha" =~ ^[a-f0-9]{64}$ ]]
  jq -jr '.rules' "$plan_file" > "$rules_file"
  digest="$(sha256sum "$rules_file" | cut -d' ' -f1)"
  local anchor_name="t16-egress-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT-$slot"
  anchor_id="$(docker run -d --name "$anchor_name" --label "$label" --network=bridge --read-only \
   --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=8 --user 20001:20001 \
   "$NODE_IMAGE" /bin/sleep 185)"
  [[ "$anchor_id" =~ ^[a-f0-9]{64}$ ]]
  trap cleanup_investigation_egress EXIT
  pid="$(docker inspect --format '{{.State.Pid}}' "$anchor_id")"
  [[ "$pid" =~ ^[1-9][0-9]{0,9}$ ]]
  inode="$(sudo -n stat -Lc %i "/proc/$pid/ns/net")"
  [[ "$inode" =~ ^[1-9][0-9]{0,19}$ ]]
  test "$inode" != "$(stat -Lc %i /proc/self/ns/net)"
  # The target is a fresh, dedicated namespace, not the runner or a Pi container.
  sudo -n nsenter --net --target "$pid" -- nft -j list ruleset |
    jq -e '(.nftables|all(has("metainfo")))' >/dev/null
  sudo -n nsenter --net --target "$pid" -- nft -c -f - < "$rules_file"
  sudo -n nsenter --net --target "$pid" -- nft -f - < "$rules_file"
  sudo -n nsenter --net --target "$pid" -- nft -j list table inet t16_investigation |
    jq -e '[.nftables[]|select(.chain)|.chain.policy]==["drop","drop","drop"] and
      ([.nftables[]|select(.rule)]|length)==5' >/dev/null
  test "$(docker inspect --format '{{.State.Pid}}' "$anchor_id")" = "$pid"
  test "$(sudo -n stat -Lc %i "/proc/$pid/ns/net")" = "$inode"
  jq -cn --arg ip "$ip" --arg egressSha256 "$policy_sha" --arg ruleSha256 "$digest" --arg namespaceInode "$inode" '
   {schema:"asen.t16.investigation.kernel-egress/v1",ip:$ip,egressSha256:$egressSha256,
    ruleSha256:$ruleSha256,namespaceInode:$namespaceInode}
  ' > "$proof_file"
  chmod 600 "$proof_file"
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
