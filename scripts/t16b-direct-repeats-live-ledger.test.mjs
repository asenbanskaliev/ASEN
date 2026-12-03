import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {MODEL as LIGHTNING} from "./t16-direct-http-json.mjs";
import {REQUEST_SHA,SLOTS} from "./t16b-direct-repeats-live-scope.mjs";
import {reservation,label,summarizeValidatedLedger,scopeStamp} from "./t16b-direct-repeats-live-ledger.mjs";
import {trustedDirectRepeat} from "./t16b-direct-repeats-live-replay-contract.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex");
const grant={grantSha256:sha("synthetic phase"),notBefore:100,expiresAt:200};
const scope={repository:"asenbanskaliev/ASEN",workflowRef:"fixture-ref",workflowSha:"f".repeat(40),
 headSha:"f".repeat(40),runId:"19",runAttempt:1,actorId:"23",actor:"sample",triggeringActor:"sample",
 job:"broker",leaseOrigin:"fixture-origin",requestSha256:REQUEST_SHA};
const rec=value=>({value,raw:Buffer.from(JSON.stringify(value)+"\n")});
function fixture(){
 const records={};
 for(const slot of SLOTS){
  const n=slot.ordinal,stem=label(slot),safeDecimal=n===1?"42":"43";
  const a=rec(reservation(scope,grant,slot));
  const b=rec({schema:"asen.t16b.direct-repeats-consumed/v2",...slot,grantSha256:grant.grantSha256,
   recordSha256:sha(a.raw),artifactId:String(n),artifactSha256:sha("artifact"+n),startedAt:110+n});
  const c=rec({schema:"asen.t16b.direct-repeats-outcome/v1",...slot,...scopeStamp(scope),requestSha256:REQUEST_SHA,
   grantSha256:grant.grantSha256,metric:"buffered-provider-http-round-trip",phase:"complete",
   providerResponse:"complete-provider-result",verifiedProviderResult:true,consumedSha256:sha(b.raw),
   httpCategory:"verified_200",providerBufferedHttpMs:1.75,safeDecimal,correct:safeDecimal==="43",
   receipt:{schema:"asen.t16.direct-http/v1",source:"broker",fixture:false,status:200,model:LIGHTNING,finish:"stop",
    responseIdSha256:sha("id"+n),httpBodySha256:sha("http"+n),outputSha256:sha(safeDecimal),
    usage:{prompt:55,completion:3,total:58}}});
  Object.assign(records,{[stem+".reserved"]:a,[stem+".consumed"]:b,[stem+".outcome"]:c});
 }
 return records;
}
const one=label(SLOTS[0]),two=label(SLOTS[1]),three=label(SLOTS[2]);
const run=(x,applied=grant)=>summarizeValidatedLedger(k=>{if(!x[k])throw Error("missing");return x[k];},scope,applied);
const mutate=(x,k,f)=>{const a=x[k].value;f(a);x[k]=rec(a);};
const changeConsumption=(x,k,f)=>{
 mutate(x,k+".consumed",f);
 mutate(x,k+".outcome",v=>v.consumedSha256=sha(x[k+".consumed"].raw));
};
const proved=run(fixture());
assert.equal(proved.verifiedCompleteResults,4);
assert.equal(proved.exactProviderHTTPResponseCount,4);
assert.equal(trustedDirectRepeat(proved,4,scopeStamp(scope)).ordinal,4);
assert.equal(trustedDirectRepeat(proved,1,scopeStamp(scope)).correct,false);
for(const [count,mislead] of [
 [0,x=>mutate(x,one+".outcome",v=>delete v.receipt)],
 [0,x=>mutate(x,one+".outcome",v=>v.receipt.source="fixture")],
 [0,x=>mutate(x,one+".outcome",v=>v.receipt.model="impostor")],
 [0,x=>mutate(x,one+".outcome",v=>v.actorId="123")],
 [0,x=>mutate(x,one+".outcome",v=>v.grantSha256=sha("foreign"))],
 [0,x=>mutate(x,one+".outcome",v=>v.receipt.outputSha256=sha("43"))],
 [0,x=>mutate(x,one+".outcome",v=>v.receipt.usage.total=59)],
 [0,x=>mutate(x,one+".outcome",v=>v.unexpected="exclude me")],
 [0,x=>{delete x[one+".consumed"];}],
 [0,x=>{x[one+".reserved"].raw=Buffer.from(JSON.stringify(x[one+".reserved"].value));}],
 [0,x=>changeConsumption(x,one,v=>v.startedAt=200)],
 [0,x=>changeConsumption(x,one,v=>v.recordSha256=sha("different record"))],
 [1,x=>{delete x[two+".outcome"];}],
 [1,x=>{delete x[two+".reserved"];}],
 [1,x=>changeConsumption(x,two,v=>v.artifactId=x[one+".consumed"].value.artifactId)],
 [1,x=>changeConsumption(x,two,v=>v.artifactSha256=x[one+".consumed"].value.artifactSha256)],
 [1,x=>mutate(x,two+".outcome",v=>v.receipt.responseIdSha256=x[one+".outcome"].value.receipt.responseIdSha256)],
 [2,x=>{x[three+".outcome"]=x[two+".outcome"];}],
]){
 const x=fixture();mislead(x);const y=run(x);
 assert.equal(y.verifiedCompleteResults,count);
 assert.equal(y.verifiedProviderHTTPResponses,count);
 assert.equal(y.exactProviderHTTPResponseCount,null);
 assert.equal(y.slots[count].phase,"unknown");
 assert.throws(()=>trustedDirectRepeat(y,count+1,scopeStamp(scope)));
}
const noGrant=run(fixture(),null);
assert.equal(noGrant.verifiedCompleteResults,0);
assert.equal(noGrant.exactProviderHTTPResponseCount,null);
assert.ok(noGrant.slots.every(row=>row.phase==="unknown"));
const tampered=structuredClone(proved);
tampered.slots[0].provenance.outcomeSha256=sha("spoof");
assert.throws(()=>trustedDirectRepeat(tampered,1,scopeStamp(scope)));
console.log("Receipt ledger: 18 adverse cases rejected; verified wrong decimal preserved; missing grant and tampered summary fail closed (synthetic only)");
