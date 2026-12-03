import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {MODEL as LIGHTNING} from "./t16-direct-http-json.mjs";
const shaBytes=x=>createHash("sha256").update(x).digest("hex");
export function validateActualReplay(x,arm,scope){
  assert.equal(x.schema,"asen.t16.controlled-live-summary/v1");
  assert.equal(x.stockComparison,false);assert.equal(x.nativeReplayIncluded,false);
  assert.equal(x.runId,scope.runId);
  assert.equal(x.workflowSha,scope.workflowSha);
  assert.equal(x.actorId,scope.actorId);
  assert.equal(x.attempt,1);
  assert.deepEqual(x.arms.map(r=>r.arm),["asen","reference"]);
  const r=x.arms.find(r=>r.arm===arm);
  assert.equal(x.requestSha256,"cba4236a1e7c82270d0662486173fea2863265908b6597d8711eb2aec13b728c");
  assert.equal(x.requestSha256,r.requestSha256);
  assert.equal(r.runId,x.runId);assert.equal(r.workflowSha,x.workflowSha);assert.equal(r.actorId,x.actorId);
  assert.equal(r.phase,"complete");assert.equal(r.verifiedProviderResult,true);
  assert.equal(r.providerResponse,"complete-provider-result");assert.equal(r.httpCategory,"verified_200");
  assert.ok(/^[a-f0-9]{64}$/u.test(r.grantSha256));
  if(arm==="reference"){
    assert.equal(x.arms[0].phase,"complete");
    assert.equal(x.arms[0].grantSha256,r.grantSha256);
    assert.equal(x.arms[0].safeDecimal,"43");
  }
  assert.equal(r.receipt.schema,"asen.t16.direct-http/v1");
  assert.equal(r.receipt.source,"broker");assert.equal(r.receipt.fixture,false);
  assert.equal(r.receipt.status,200);assert.equal(r.receipt.model,LIGHTNING);assert.equal(r.receipt.finish,"stop");
  for(const name of ["responseIdSha256","httpBodySha256","outputSha256"]) assert.ok(/^[a-f0-9]{64}$/u.test(r.receipt[name]));
  assert.ok(/^[0-9]{1,16}$/u.test(r.safeDecimal));assert.equal(shaBytes(r.safeDecimal),r.receipt.outputSha256);
  const u=r.receipt.usage;
  assert.ok([u.prompt,u.completion,u.total].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000));
  assert.ok(u.prompt>0&&u.total===u.prompt+u.completion);
  return Object.freeze(r);
}

// Pure negative/positive controls. All records below are fabricated locally;
// a positive classification here is not provider evidence.
export function actualReplaySelfCheck(){
 const scope={runId:"19",workflowSha:"f".repeat(40),actorId:"23"};
 const digest="e".repeat(64), requestSha256="cba4236a1e7c82270d0662486173fea2863265908b6597d8711eb2aec13b728c";
 const make=(arm,safeDecimal)=>({...scope,arm,safeDecimal,requestSha256,grantSha256:digest,
   phase:"complete",verifiedProviderResult:true,providerResponse:"complete-provider-result",httpCategory:"verified_200",
   receipt:{schema:"asen.t16.direct-http/v1",source:"broker",fixture:false,status:200,model:LIGHTNING,finish:"stop",
     responseIdSha256:digest,httpBodySha256:digest,outputSha256:shaBytes(safeDecimal),usage:{prompt:22,completion:3,total:25}}});
 const x={...scope,schema:"asen.t16.controlled-live-summary/v1",stockComparison:false,nativeReplayIncluded:false,attempt:1,
   requestSha256,arms:[make("asen","43"),make("reference","42")]};
 assert.equal(validateActualReplay(x,"reference",scope).safeDecimal,"42");
 assert.equal(validateActualReplay({...x,arms:[make("asen","42"),x.arms[1]]},"asen",scope).safeDecimal,"42");
 assert.throws(()=>validateActualReplay({...x,arms:[make("asen","42"),x.arms[1]]},"reference",scope));
 assert.throws(()=>validateActualReplay(x,"asen",{...scope,runId:"17"}));
 for(const tweak of [
   r=>r.receipt.fixture=true,r=>r.receipt.source="fixture",r=>r.receipt.outputSha256="a".repeat(64),
   r=>r.receipt.usage.total=99,r=>r.phase="unknown",r=>r.safeDecimal="not decimal",r=>r.grantSha256="a".repeat(64),
 ]){ const y=structuredClone(x);tweak(y.arms[1]);assert.throws(()=>validateActualReplay(y,"reference",scope)); }
 return 11;
}
