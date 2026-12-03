import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {repeatLeaseBytes,inspectRepeat,REQUEST_SHA,SLOTS} from "./t16b-direct-repeats-scope.mjs";
const sha=data=>createHash("sha256").update(data).digest("hex");
const canonical=x=>Buffer.from(JSON.stringify(x));

const lease=repeatLeaseBytes({workflowRef:"asenbanskaliev/ASEN/.github/workflows/t16b-direct-repeats.yml@refs/heads/test/inert",workflowSha:"f".repeat(40),runId:"19",actorId:"23",grantId:"a".repeat(64),notBefore:100,expiresAt:200},100);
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
