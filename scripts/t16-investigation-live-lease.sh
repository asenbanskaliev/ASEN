#!/usr/bin/env bash
# Read-only external grant envelope. Does not read a provider credential.
set -euo pipefail
umask 077
readonly LEASE_READER_ENABLED=true
test "$LEASE_READER_ENABLED" = true
test "$GITHUB_REPOSITORY" = asenbanskaliev/ASEN
test "$GITHUB_RUN_ATTEMPT" = 1
test "$GITHUB_EVENT_NAME" = push
test "$GITHUB_JOB" = investigation-broker
test "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-repeat1-20261203
test "$GITHUB_ACTOR" = "$GITHUB_TRIGGERING_ACTOR"
test "$GITHUB_ACTOR" = "$T16_PINNED_ACTOR"
test "$GITHUB_ACTOR_ID" = "$T16_PINNED_ACTOR_ID"
[[ "$T16_LEASE_BASE_SHA" =~ ^[a-f0-9]{40}$ ]]
root="$RUNNER_TEMP/t16-trusted-host-$GITHUB_RUN_ID-attempt1"
d="$root/lease"
mkdir -m 700 "$d"
origin=refs/heads/coordination/asen-t16-investigation-repeat1-once-20261203
deadline=$((SECONDS+75))
head=""
while ((SECONDS<deadline)); do
  metadata="$(timeout 4s gh api "repos/$GITHUB_REPOSITORY/git/ref/${origin#refs/}")"
  head="$(jq -er --arg ref "$origin" 'select(.ref==$ref and .object.type=="commit")|.object.sha' <<< "$metadata")"
  [[ "$head" =~ ^[a-f0-9]{40}$ ]]
  if [ "$head" != "$T16_LEASE_BASE_SHA" ]; then break; fi
  sleep 2
done
test -n "$head"
test "$head" != "$T16_LEASE_BASE_SHA"
timeout 5s gh api "repos/$GITHUB_REPOSITORY/git/commits/$head" > "$d/commit.json"
jq -e --arg b "$T16_LEASE_BASE_SHA" --arg h "$head" '
  .sha==$h and (.parents|map(.sha))==[$b] and (.tree.sha|test("^[a-f0-9]{40}$"))
' "$d/commit.json" >/dev/null
tree="$(jq -er .tree.sha "$d/commit.json")"
timeout 5s gh api "repos/$GITHUB_REPOSITORY/git/trees/$tree" > "$d/tree.json"
jq -e '.truncated==false and (.tree|map(.path)|sort)==["egress.json","egress.sig","grant.json","grant.sig","state.json"] and
 (.tree|all(.mode=="100644" and .type=="blob" and .size>0 and .size<=4096))' "$d/tree.json" >/dev/null
for name in state.json grant.json grant.sig egress.json egress.sig; do
  (ulimit -f 8; timeout 5s gh api -H 'Accept: application/vnd.github.raw+json' \
   "repos/$GITHUB_REPOSITORY/contents/$name?ref=$head" > "$d/$name")
  test -s "$d/$name"
done
jq -e --arg run "$GITHUB_RUN_ID" --arg sha "$GITHUB_SHA" --arg origin "$origin" '
 .=={schema:"asen.t16.investigation.lease-state/v1",state:"issued",origin:$origin,runId:$run,runAttempt:1,workflowSha:$sha}
' "$d/state.json" >/dev/null
# Bind the issuer's independent artifact review back to the exact local bytes uploaded before this read.
obs="$root/dns-observation/observation.json"
sha="$(sha256sum "$obs" | cut -d' ' -f1)"
jq -e --arg run "$GITHUB_RUN_ID" --arg commit "$GITHUB_SHA" --arg actor "$T16_PINNED_ACTOR_ID" '
 .schema=="asen.t16.investigation.doh-observation/v1" and .runId==$run and .workflowSha==$commit and
 .runAttempt==1 and .actorId==$actor and .providerContact==false and
 (.nonce|test("^[a-f0-9]{32}$")) and .selected.ip!=null
' "$obs" >/dev/null
jq -e --arg sha "$sha" --slurpfile o "$obs" '
 .dnsObservationSha256==$sha and .observedAt==$o[0].observedAt and
 .ipv4==$o[0].selected.ip and .dnsExpiresAt==$o[0].selected.dnsExpiresAt
' "$d/egress.json" >/dev/null
jq -e --slurpfile o "$obs" '.firstPublicBodySha256==$o[0].firstPublicBodySha256' "$d/grant.json" >/dev/null
# The broker independently verifies the signature, exact raw bytes, audience and absolute expiry.
printf 'investigation_lease_origin_sha=%s run=%s\n' "$head" "$GITHUB_RUN_ID"
