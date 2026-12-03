import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {MODEL as LIGHTNING} from "./t16-direct-http-json.mjs";
import {REQUEST_SHA,SLOTS} from "./t16b-direct-repeats-live-scope.mjs";
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash("sha256").update(x).digest("hex");
export function validatedSlotResult(row,slot,scope,grantSha256){
 for(const [k,v] of Object.entries({...slot,...scope,requestSha256:REQUEST_SHA})) assert.equal(row[k],v);
 assert.equal(row.schema,"asen.t16b.direct-repeats-outcome/v1");
 assert.ok(hex(row.grantSha256)); if(grantSha256!==undefined)assert.equal(row.grantSha256,grantSha256);
 assert.equal(row.phase,"complete");assert.equal(row.verifiedProviderResult,true);
 assert.equal(row.providerResponse,"complete-provider-result");assert.equal(row.httpCategory,"verified_200");
 assert.ok(Number.isFinite(row.providerBufferedHttpMs)&&row.providerBufferedHttpMs>=0);
 assert.ok(typeof row.safeDecimal==="string"&&/^[0-9]{1,16}$/.test(row.safeDecimal));
 assert.equal(row.correct,row.safeDecimal==="43");
 const r=row.receipt;
 for(const [k,v] of Object.entries({schema:"asen.t16.direct-http/v1",source:"broker",fixture:false,status:200,model:LIGHTNING,finish:"stop"}))assert.equal(r[k],v);
 for(const k of ["responseIdSha256","httpBodySha256","outputSha256"])assert.ok(hex(r[k]));
 assert.equal(r.outputSha256,sha(row.safeDecimal));
 const u=r.usage;
 assert.ok([u.prompt,u.completion,u.total].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000));
 assert.ok(u.prompt>0&&u.total===u.prompt+u.completion);
 return row;
}
export function trustedDirectRepeat(summary,ordinal,scope){
 assert.equal(summary.schema,"asen.t16b.direct-repeats-summary/v1");
 for(const [k,v] of Object.entries(scope))assert.equal(summary[k],v);
 assert.equal(summary.stockComparison,false);assert.equal(summary.nativeReplayIncluded,false);
 assert.equal(summary.attempt,1);assert.equal(summary.requestSha256,REQUEST_SHA);assert.equal(summary.slots.length,4);
 assert.ok(Number.isInteger(ordinal)&&ordinal>=1&&ordinal<=4);
 const ids=new Set(),artifacts=new Set(),archives=new Set();let grant;
 for(let i=0;i<ordinal;++i){
  const {provenance,...outcome}=summary.slots[i];
  const row=validatedSlotResult(outcome,SLOTS[i],scope,grant);
  assert.equal(provenance.schema,"asen.t16b.direct-repeats-validated-ledger/v1");
  assert.ok(/^\d{1,20}$/.test(provenance.artifactId)&&provenance.artifactId[0]!=="0");
  assert.ok([provenance.recordSha256,provenance.artifactSha256,provenance.consumedSha256,provenance.outcomeSha256].every(hex));
  assert.equal(provenance.consumedSha256,row.consumedSha256);
  assert.equal(provenance.outcomeSha256,sha(JSON.stringify(outcome)+"\n"));
  grant=row.grantSha256;
  assert.ok(!ids.has(row.receipt.responseIdSha256)&&!artifacts.has(provenance.artifactId)&&!archives.has(provenance.artifactSha256));
  ids.add(row.receipt.responseIdSha256);artifacts.add(provenance.artifactId);archives.add(provenance.artifactSha256);
 }
 return summary.slots[ordinal-1];
}
