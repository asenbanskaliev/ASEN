import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {MODEL as LIGHTNING} from "./t16-direct-http-json.mjs";
import {repeatLeaseBytes,inspectRepeat,REQUEST_SHA,SLOTS,DIRECT_ROUTE,DIRECT_WORKFLOW_REF,DIRECT_BUDGET,minimumRemainingSeconds,fitsRemainingBudget} from "./t16b-direct-repeats-live-scope.mjs";
import {trustedDirectRepeat} from "./t16b-direct-repeats-live-replay-contract.mjs";
const sha=data=>createHash("sha256").update(data).digest("hex");
const canonical=x=>Buffer.from(JSON.stringify(x));

const lease=repeatLeaseBytes({workflowRef:DIRECT_WORKFLOW_REF,workflowSha:"f".repeat(40),runId:"19",actorId:"23",actor:"sample",triggeringActor:"sample",leaseOrigin:DIRECT_ROUTE.leaseOrigin,grantId:"a".repeat(64),notBefore:100,expiresAt:200},100);
const scope=JSON.parse(lease);
const rows=SLOTS.map(x=>({...x,workflowSha:scope.workflowSha,runId:scope.runId,grantSha256:sha(lease),requestSha256:REQUEST_SHA}));
const a=rows.map((x,i)=>({...x,nativeRequests:1,sessionIdSha256:sha("p"+i)}));
const o=rows.map((x,i)=>({...x,state:"verified",fixture:false,responseIdSha256:sha("q"+i),decimal:i===0?"42":"43",outputSha256:sha(i===0?"42":"43"),providerElapsedNs:10,usage:{prompt:55,completion:3,total:58}}));
const r=rows.map((x,i)=>({...x,transport:"offline",sessionIdSha256:sha("r"+i),decimal:o[i].decimal,providerReceiptSha256:sha(canonical(o[i])),nativeElapsedNs:20}));
assert.equal(inspectRepeat(lease,a,o,r).reviewComplete,true);
assert.equal(inspectRepeat(lease,a,o,r).rows[0].correct,false);
assert.equal(inspectRepeat(lease,a,[o[0],{...rows[1],state:"unknown"}],[r[0]]).reviewComplete,false);
for(const mutate of [(a,o,r)=>a.reverse(),(a,o,r)=>a[1].sessionIdSha256=a[0].sessionIdSha256,(a,o,r)=>o[1].responseIdSha256=o[0].responseIdSha256,(a,o,r)=>o[0].state="unknown",(a,o,r)=>r[0].sessionIdSha256=a[0].sessionIdSha256,(a,o,r)=>r[0].decimal="43",(a,o,r)=>o[0].fixture=true,(a,o,r)=>r[0].providerReceiptSha256="a".repeat(64),(a,o,r)=>o[0].usage.completion=undefined]){
 const args=structuredClone([a,o,r]); mutate(...args); assert.throws(()=>inspectRepeat(lease,...args));
}
assert.throws(()=>inspectRepeat(canonical({...scope,attemptCeiling:5}),a,o,r));
assert.throws(()=>repeatLeaseBytes({...scope,runId:"47162202449"},100));
assert.throws(()=>repeatLeaseBytes(scope,200));
console.log("15 assertions passed (synthetic only)");

const stamp={runId:scope.runId,workflowSha:scope.workflowSha,actorId:scope.actorId};
const broker=o.map(x=>({...stamp,...x,schema:"asen.t16b.direct-repeats-outcome/v1",phase:"complete",verifiedProviderResult:true,
 providerResponse:"complete-provider-result",httpCategory:"verified_200",safeDecimal:x.decimal,correct:x.decimal==="43",providerBufferedHttpMs:1.75,
 receipt:{schema:"asen.t16.direct-http/v1",source:"broker",fixture:false,status:200,model:LIGHTNING,finish:"stop",
 responseIdSha256:x.responseIdSha256,httpBodySha256:sha("http"+x.ordinal),outputSha256:x.outputSha256,usage:x.usage}}));
const proved=broker.map(x=>{
 const outcome={...x,consumedSha256:sha("consumption"+x.ordinal)};
 return {...outcome,provenance:{schema:"asen.t16b.direct-repeats-validated-ledger/v1",recordSha256:sha("r"+x.ordinal),
   consumedSha256:outcome.consumedSha256,outcomeSha256:sha(JSON.stringify(outcome)+"\n"),artifactId:String(x.ordinal),artifactSha256:sha("a"+x.ordinal)}};
});
const summary={...stamp,schema:"asen.t16b.direct-repeats-summary/v1",stockComparison:false,nativeReplayIncluded:false,attempt:1,requestSha256:REQUEST_SHA,slots:proved};
assert.equal(trustedDirectRepeat(summary,4,stamp).safeDecimal,"43");
assert.equal(trustedDirectRepeat(summary,1,stamp).correct,false);
for(const mutate of [(r)=>r.slots[0].phase="unknown",(r)=>r.slots[1].receipt.responseIdSha256=r.slots[0].receipt.responseIdSha256,(r)=>r.slots[3].correct=false,(r)=>r.slots[2].receipt.fixture=true,(r)=>r.slots[0].grantSha256=sha("old"),(r)=>r.slots[1].actorId="100"]){
 const r=structuredClone(summary);mutate(r);assert.throws(()=>trustedDirectRepeat(r,4,stamp));
}
assert.throws(()=>trustedDirectRepeat(summary,5,stamp));
console.log("9 broker-replay receipt assertions passed (synthetic only)");

assert.deepEqual(SLOTS.map(x=>minimumRemainingSeconds(x,"prepare")),[162,124,86,48]);
assert.deepEqual(SLOTS.map(x=>minimumRemainingSeconds(x,"send")),[142,104,66,28]);
assert.equal(fitsRemainingBudget(SLOTS[0],"prepare",262,100),true);
assert.equal(fitsRemainingBudget(SLOTS[0],"prepare",261,100),false);
assert.equal(fitsRemainingBudget(SLOTS[3],"send",128,100),true);
assert.equal(fitsRemainingBudget(SLOTS[3],"send",127,100),false);
assert.throws(()=>minimumRemainingSeconds({ordinal:5},"send"));
assert.doesNotThrow(()=>repeatLeaseBytes({...scope,expiresAt:340},100));
assert.throws(()=>repeatLeaseBytes({...scope,expiresAt:341},100));
assert.throws(()=>repeatLeaseBytes({...scope,workflowRef:DIRECT_WORKFLOW_REF+"-lookalike"},100));
assert.throws(()=>repeatLeaseBytes({...scope,leaseOrigin:DIRECT_ROUTE.leaseOrigin+"-lookalike"},100));
assert.deepEqual(scope.dispatchBudget,DIRECT_BUDGET);
console.log("Direct route and one-lease budget: 12 controls passed (synthetic only)");
