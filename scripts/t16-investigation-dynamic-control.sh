#!/usr/bin/env bash
set -euo pipefail
mode="$1" campaign="$2" slot="$3"
readonly ALLOW_PROVIDER_CAMPAIGN=false
if [ "$campaign" = investigation-live ]; then
  test "$ALLOW_PROVIDER_CAMPAIGN" = true
  test "$GITHUB_REPOSITORY" = asenbanskaliev/ASEN
  test "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-live-20261203
  test "$GITHUB_JOB" = investigation-broker
  test "$GITHUB_RUN_ATTEMPT" = 1
else
  [[ "$campaign" =~ ^(positive|negative)$ ]]
fi
[[ "$slot" =~ ^(asen|reference)-[123]$ ]]
root="$RUNNER_TEMP/t16-dynamic"
ready="$root/$campaign/ready/$slot.json"
selected="$RUNNER_TEMP/t16-upload/$campaign/$slot"
if [ "$mode" = prepare ]; then
  for ((waited=0;waited<500;waited++)); do
    if [ -f "$root/exit" ]; then
      printf 'trusted_supervisor_exit=%s\n' "$(cat "$root/exit")"
      grep -xhE 'T16_DIAG (asen|reference|workflow) [A-Z_]+' "$root/$campaign/"*.diag || true
      exit 1
    fi
    if [ -f "$ready" ]; then break; fi
    sleep .2
  done
  test -f "$ready" && test ! -L "$ready" && test "$(wc -c < "$ready")" -lt 2048
  jq -e --arg run "$GITHUB_RUN_ID" --arg sha "$GITHUB_SHA" --arg cam "$campaign" --arg slot "$slot" '
    (keys|sort)==["campaign","reserve","runAttempt","runId","schema","slot","workflowSha"]
    and .schema=="asen.t16.fixture.dynamic-ready/v1" and .runId==$run and .workflowSha==$sha
    and .runAttempt==1 and .campaign==$cam and .slot==$slot and .reserve.fixtureOnly==($cam!="investigation-live")
    and (.reserve|keys|sort)==["arm","fixtureOnly","ordinal","priorNativeBindingSha256","requestSha256","schema"]
    and .reserve.schema=="asen.t16.dry.investigation.pair-reservation/v1"
    and (.reserve.arm+"-"+(.reserve.ordinal|tostring))==$slot
    and (.reserve.requestSha256|test("^[0-9a-f]{64}$"))
    and (if .reserve.ordinal==1 then .reserve.priorNativeBindingSha256==null
         else (.reserve.priorNativeBindingSha256|test("^[0-9a-f]{64}$")) end)
  ' "$ready" >/dev/null
  mkdir -p -m 700 "$selected"
  install -m 600 "$ready" "$selected/reservation.json"
  exit
fi
test "$mode" = authenticate
test -n "$GH_TOKEN"
[[ "$ARTIFACT_ID" =~ ^[1-9][0-9]{0,19}$ && "$DIGEST" =~ ^[0-9a-f]{64}$ ]]
artifact="t16-$campaign-$slot"
# GitHub can finalize the upload before its read-side index exposes the immutable ID.
# Retry only read-only 404s on this ID, never a provider request or an upload.
# A single control-plane window covers both metadata and ZIP; it cannot extend the signed POST window.
index_deadline=$((SECONDS+12))
read_index() {
  local where="$1" out="$2" i remaining
  for ((i=0;i<12;i++)); do
    remaining=$((index_deadline-SECONDS))
    if (( remaining <= 0 )); then break; fi
    if (( remaining > 3 )); then remaining=3; fi
    if (ulimit -f 32; timeout "${remaining}s" gh api "$where" > "$out" 2> "$selected/gh.err"); then
      printf 'github_read_available after_attempt=%s\n' "$((i+1))"
      return 0
    fi
    grep -q 'HTTP 404' "$selected/gh.err" || { echo "GITHUB_READ_REJECTED"; return 1; }
    sleep 1
  done
  echo "GITHUB_ARTIFACT_NOT_VISIBLE_WHILE_PI_LIVE"
  return 1
}
read_index "repos/$GITHUB_REPOSITORY/actions/artifacts/$ARTIFACT_ID" "$selected/meta"
jq -e --arg sha "$GITHUB_SHA" --arg digest "sha256:$DIGEST" --arg artifact "$artifact" \
  --argjson id "$ARTIFACT_ID" --argjson run "$GITHUB_RUN_ID" '
  .id==$id and .name==$artifact and .expired==false and .digest==$digest and
  .workflow_run.id==$run and .workflow_run.head_sha==$sha and .size_in_bytes<4096
' "$selected/meta" >/dev/null
read_index "repos/$GITHUB_REPOSITORY/actions/artifacts/$ARTIFACT_ID/zip" "$selected/archive"
test "$(wc -c < "$selected/archive")" -lt 4096
printf '%s  %s\n' "$DIGEST" "$selected/archive" | sha256sum --check --status
test "$(unzip -Z1 "$selected/archive")" = reservation.json
(ulimit -f 8; unzip -p "$selected/archive" reservation.json > "$selected/extracted")
cmp -- "$selected/reservation.json" "$selected/extracted"
cmp -- "$ready" "$selected/extracted"
sha="$(sha256sum "$selected/extracted" | cut -d ' ' -f1)"
target="$root/$campaign/witness/$slot.json"
test ! -e "$target"
jq -cn --arg run "$GITHUB_RUN_ID" --arg commit "$GITHUB_SHA" --arg cam "$campaign" --arg slot "$slot" \
  --arg readySha "$sha" --arg artifactId "$ARTIFACT_ID" --arg digest "$DIGEST" '
 {schema:"asen.t16.fixture.dynamic-witness/v1",runId:$run,workflowSha:$commit,runAttempt:1,campaign:$cam,slot:$slot,
 readySha256:$readySha,artifactId:$artifactId,archiveSha256:$digest}
' > "$target.tmp"
chmod 644 "$target.tmp"
if [ "$campaign" = investigation-live ] || { [ "$campaign" = positive ] &&
  [ "${T16_TRUSTED_FIXTURE-}" = 1 ] && [[ "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-trusted-wiring-20261203 || "$GITHUB_REF" = refs/heads/test/asen-t16-investigation-measured-wrong-20261203 ]]; }; then
  mkdir -p -m 700 "$root/trusted-archives"
  install -m 600 "$selected/extracted" "$root/trusted-archives/$slot.json"
fi
mv "$target.tmp" "$target"
printf 'authenticated_slot=%s/%s artifact=%s archive=%s\n' "$campaign" "$slot" "$ARTIFACT_ID" "$DIGEST"
