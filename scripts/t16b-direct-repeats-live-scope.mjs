import assert from "node:assert/strict";
import {createHash} from "node:crypto";

const sha = data => createHash("sha256").update(data).digest("hex");
const hex = (x,n) => typeof x === "string" && x.length === n && /^[0-9a-f]+$/.test(x);
const id = x => typeof x === "string" && /^[1-9][0-9]{0,19}$/.test(x);
const millis = x => Number.isSafeInteger(x) && x >= 0;
const canonical = x => Buffer.from(JSON.stringify(x));
export const REQUEST_SHA = "8ba9ef2200e093437795246f0f98064fa40f8c9989cf5e8a558f64e126a6589c";
export const SLOTS = Object.freeze([
  [2,"reference"],[2,"asen"],[3,"asen"],[3,"reference"]
].map(([pair,arm],i)=>Object.freeze({ordinal:i+1,pair,arm})));

export function repeatLeaseBytes({workflowRef,workflowSha,runId,actorId,actor,triggeringActor,leaseOrigin,grantId,notBefore,expiresAt},now) {
  assert.match(workflowRef,/^asenbanskaliev\/ASEN\/\.github\/workflows\/t16b-direct-repeats\.yml@refs\/heads\/[A-Za-z0-9/_-]+$/);
  assert.equal(leaseOrigin,"refs/heads/coordination/asen-t16b-direct-repeats-once-20261203");
  assert.match(actor,/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/); assert.equal(triggeringActor,actor);
  assert.ok(hex(workflowSha,40)&&id(runId)&&runId!=="47162202449"&&id(actorId)&&hex(grantId,64));
  assert.ok([notBefore,expiresAt,now].every(millis)&&notBefore<=now&&now<expiresAt&&expiresAt-notBefore<=180);
  return canonical({schema:"asen.t16b.direct-repeats.external-grant/v1",audience:"asen.t16b.direct-repeats",
    repository:"asenbanskaliev/ASEN",workflowRef,workflowSha,headSha:workflowSha,runId,runAttempt:1,actorId,actor,triggeringActor,job:"broker",leaseOrigin,
    grantId,notBefore,expiresAt,requestSha256:REQUEST_SHA,method:"POST",endpoint:"https://integrate.api.nvidia.com/v1/chat/completions",bodyBytes:379,attemptCeiling:4,slots:SLOTS});
}

export function inspectRepeat(lease, admissions, outcomes, replays) {
  const grantSha256=sha(lease), scope=JSON.parse(lease);
  const checkCommon = (row,slot) => {
    for(const k of ["ordinal","pair","arm"]) assert.equal(row[k],slot[k]);
    for(const [k,v] of Object.entries({runId:scope.runId,workflowSha:scope.workflowSha,grantSha256,requestSha256:REQUEST_SHA})) assert.equal(row[k],v);
  };
  assert.equal(scope.schema,"asen.t16b.direct-repeats.external-grant/v1");
  assert.ok(lease.equals(repeatLeaseBytes(scope,scope.notBefore)));
  assert.equal(admissions.length,4); assert.ok(outcomes.length<=4&&replays.length<=outcomes.length);
  const ids=new Set(), admissionIds=new Set(), replayIds=new Set();
  for(const [i,x] of admissions.entries()){
    checkCommon(x,SLOTS[i]); assert.equal(x.nativeRequests,1);
    assert.ok(hex(x.sessionIdSha256,64)&&!admissionIds.has(x.sessionIdSha256));
    admissionIds.add(x.sessionIdSha256);
  }
  for(const [i,x] of outcomes.entries()) {
    checkCommon(x,SLOTS[i]); assert.ok(i===0||outcomes[i-1].state==="verified");
    if(x.state==="unknown"){assert.equal(i,outcomes.length-1); continue;}
    assert.equal(x.state,"verified"); assert.equal(x.fixture,false);
    assert.ok(hex(x.responseIdSha256,64)&&!ids.has(x.responseIdSha256)); ids.add(x.responseIdSha256);
    assert.ok(typeof x.decimal==="string"&&/^[0-9]{1,16}$/.test(x.decimal)&&sha(x.decimal)===x.outputSha256);
    assert.ok(millis(x.providerElapsedNs));
    assert.ok([x.usage.prompt,x.usage.completion,x.usage.total].every(millis)&&x.usage.prompt>0&&x.usage.total===x.usage.prompt+x.usage.completion);
  }
  const verified=outcomes.filter(x=>x.state==="verified");
  const rows=replays.map((x,i)=>{
    const y=verified[i]; assert.ok(y); checkCommon(x,SLOTS[i]); assert.equal(x.transport,"offline");
    assert.ok(hex(x.sessionIdSha256,64)&&!admissionIds.has(x.sessionIdSha256)&&!replayIds.has(x.sessionIdSha256)); replayIds.add(x.sessionIdSha256);
    assert.equal(x.decimal,y.decimal); assert.equal(x.providerReceiptSha256,sha(canonical(y)));
    assert.ok(millis(x.nativeElapsedNs));
    return Object.freeze({...SLOTS[i],correct:x.decimal==="43",tokens:y.usage.total,providerElapsedNs:y.providerElapsedNs,nativeElapsedNs:x.nativeElapsedNs});
  });
  return Object.freeze({rows:Object.freeze(rows),stockComparison:false,reviewComplete:rows.length===4});
}
