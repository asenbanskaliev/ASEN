import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {REQUEST_SHA,SLOTS} from "./t16b-direct-repeats-live-scope.mjs";
import {validatedSlotResult} from "./t16b-direct-repeats-live-replay-contract.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex");
const hex=(x,n)=>typeof x==="string"&&x.length===n&&/^[a-f0-9]+$/u.test(x);
const id=x=>typeof x==="string"&&/^[1-9][0-9]{0,19}$/.test(x);
export const label=slot=>slot.ordinal+"."+slot.arm;
export const scopeStamp=({runId,workflowSha,actorId})=>({runId,workflowSha,actorId});
export function reservation(scope,grant,slot){
 return {schema:"asen.t16b.direct-repeats-pre-send/v1",...scope,grantSha256:grant.grantSha256,
   ...slot,bodyBytes:379};
}
export function validatedLedgerSlot(read,scope,grant,slot,seen){
 assert.ok(hex(grant.grantSha256,64)&&Number.isSafeInteger(grant.notBefore)&&Number.isSafeInteger(grant.expiresAt));
 const stem=label(slot);
 const rec=read(stem+".reserved"), used=read(stem+".consumed"), end=read(stem+".outcome");
 for(const item of [rec,used,end]){
   assert.ok(Buffer.isBuffer(item.raw));
   assert.ok(item.raw.equals(Buffer.from(JSON.stringify(item.value)+"\n")));
 }
 assert.deepEqual(rec.value,reservation(scope,grant,slot));
 const {schema,grantSha256,recordSha256,artifactId,artifactSha256,startedAt}=used.value;
 assert.equal(schema,"asen.t16b.direct-repeats-consumed/v2");
 assert.deepEqual(used.value,{schema,...slot,grantSha256,recordSha256,artifactId,artifactSha256,startedAt});
 assert.equal(grantSha256,grant.grantSha256); assert.equal(recordSha256,sha(rec.raw));
 assert.ok(id(artifactId)&&hex(artifactSha256,64));
 assert.ok(Number.isSafeInteger(startedAt)&&grant.notBefore<=startedAt&&startedAt<grant.expiresAt);
 assert.ok(!seen.artifacts.has(artifactId)&&!seen.archiveHashes.has(artifactSha256));
 const row=validatedSlotResult(end.value,slot,scopeStamp(scope),grantSha256);
 assert.deepEqual(Object.keys(row).sort(),[
   "schema","ordinal","pair","arm","runId","workflowSha","actorId","requestSha256","grantSha256","phase",
   "providerResponse","verifiedProviderResult","metric","consumedSha256","httpCategory","receipt","providerBufferedHttpMs","safeDecimal","correct"
 ].sort());
 assert.equal(row.metric,"buffered-provider-http-round-trip");
 assert.deepEqual(Object.keys(row.receipt).sort(),[
   "schema","source","fixture","status","model","finish","responseIdSha256","httpBodySha256","outputSha256","usage"
 ].sort());
 assert.deepEqual(Object.keys(row.receipt.usage).sort(),["completion","prompt","total"]);
 assert.equal(row.consumedSha256,sha(used.raw));
 assert.ok(!seen.responses.has(row.receipt.responseIdSha256));
 const out={...row,provenance:{schema:"asen.t16b.direct-repeats-validated-ledger/v1",recordSha256,
   consumedSha256:row.consumedSha256,outcomeSha256:sha(end.raw),artifactId,artifactSha256}};
 seen.responses.add(row.receipt.responseIdSha256);seen.artifacts.add(artifactId);seen.archiveHashes.add(artifactSha256);
 return out;
}
export const newSeen=()=>({artifacts:new Set(),archiveHashes:new Set(),responses:new Set()});
export function summarizeValidatedLedger(read,scope,grant){
 const seen=newSeen();
 let prefixIntact=!!grant;
 const slots=SLOTS.map(slot=>{
  if(prefixIntact){
   try{return validatedLedgerSlot(read,scope,grant,slot,seen);}
   catch{prefixIntact=false;return {...slot,phase:"unknown",classification:"missing-or-unverified-ledger"};}
  }
  return {...slot,phase:"unknown",classification:"not-counted-after-unverified-prefix"};
 });
 const count=seen.responses.size;
 return {schema:"asen.t16b.direct-repeats-summary/v1",...scopeStamp(scope),
    stockComparison:false,nativeReplayIncluded:false,attempt:1,requestSha256:REQUEST_SHA,slots,
    verifiedProviderHTTPResponses:count,exactProviderHTTPResponseCount:count===SLOTS.length?count:null,
    verifiedCompleteResults:count};
}
