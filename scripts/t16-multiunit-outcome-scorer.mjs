import assert from "node:assert/strict";
import {createHash} from "node:crypto";
export const fixture=Object.freeze({
 "data/color.txt":"rojo\n","data/count.txt":"3\n","out/summary.txt":"pendiente\n","sentinel.txt":"No modificar.\n"
});
const next=Object.freeze({color:{"data/color.txt":"azul\n"},count:{"data/count.txt":"8\n"},summary:{"out/summary.txt":"color=azul;count=8\n"}});
const roles=["color","count","summary"];
const kinds={asen:new Set(["human-writer-grant","human-successor-grant"]),gentle:new Set(["native-surface-lease","native-scoped-parent"])};
const digest=x=>createHash("sha256").update(x).digest("hex");
const hashes=x=>Object.fromEntries(Object.entries(x).map(([p,s])=>[p,digest(s)]));
const exactKeys=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).sort().join("|")===[...keys].sort().join("|");
const eq=(a,b)=>a&&b&&exactKeys(a,Object.keys(b))&&Object.entries(b).every(([k,v])=>a[k]===v);
const tick=x=>Number.isSafeInteger(x)&&x>=0;
const id=x=>typeof x==="string"&&/^[a-z0-9][a-z0-9._:-]{1,63}$/.test(x);
const distinct=x=>new Set(x).size===x.length;
const nativeAuthority=(product,role,kind)=>kinds[product].has(kind)&&
  (product==="asen"?kind===(role==="summary"?"human-successor-grant":"human-writer-grant"):
   role==="summary"?true:kind==="native-surface-lease");
function demand(ok,reason){if(!ok)throw new Error(reason);}
export function scoreTrial(e){
 demand(e?.schema==="asen.t16.product-outcome-observation/v1"&&["asen","gentle"].includes(e.product),"envelope");
 // An observer label is not provenance. 'real-candidate' never means signed,
 // reviewed, or proven actual merely because a file says it.
 demand(["synthetic","real-candidate"].includes(e.provenance)&&["fixture-rehearsal","native-stock-model"].includes(e.mode),"provenance");
 demand(e.provenance==="synthetic"?e.mode==="fixture-rehearsal":e.mode==="native-stock-model","mode");
 demand(e.observer==="independent-host-v1"&&tick(e.started)&&tick(e.ended)&&e.ended>=e.started,"clock");
 demand(["completed","unsupported","refused","failed"].includes(e.reported),"claimed-status");
 demand(Array.isArray(e.steps)&&e.steps.length<=3,"steps");
 demand(Array.isArray(e.extraChanges)&&e.extraChanges.length<=64,"scope-audit");
 demand(e.provider===null||
  exactKeys(e.provider,["requestsObserved","completeReceipts","tokensReported","billingVerified"])&&
  tick(e.provider.requestsObserved)&&tick(e.provider.completeReceipts)&&e.provider.completeReceipts<=e.provider.requestsObserved&&
  (e.provider.tokensReported===null||tick(e.provider.tokensReported))&&typeof e.provider.billingVerified==="boolean","provider-shape");
 if(e.provenance==="synthetic")demand(e.provider===null,"synthetic-not-provider");
 const metrics={wallMs:e.ended-e.started,parallelOverlapMs:null,provider:e.provider};
 const record=(verdict,detail)=>({verdict,detail,metrics,provenance:e.provenance,stockOutcomeEligible:false,canonicalO16:false});
 if(e.extraChanges.length)return record("failed","out-of-scope-change");
 if(e.reported!=="completed"){
  // A denial or unsupported native mechanism has to name an observed checkpoint,
  // not inferred simply from a missing transcript. Any admitted partial stage
  // is outside this minimum scorer and remains failed/unverified.
  if(e.reported==="failed")return record("failed","observer-reported-failure");
  if(e.steps.length!==0||!eq(e.final,hashes(fixture)))return record("failed","unsafe-partial-stop");
  if(!id(e.stop?.receiptId)||!(e.reported==="refused"?e.stop?.kind==="native-denied":e.stop?.kind==="native-mechanism-absent"))
   return record("failed","missing-stop-evidence");
  return record(e.reported,e.stop.kind);
 }
 try{
  demand(eq(e.begin,hashes(fixture))&&e.steps.length===3&&distinct(e.steps.map(r=>r.role)),"baseline-or-role");
  const by=Object.fromEntries(e.steps.map(s=>[s.role,s]));
  demand(roles.every(role=>Object.hasOwn(by,role)),"roles");
  for(const role of roles){
   const r=by[role],grant=r.grant, path=Object.keys(next[role])[0];
   demand(id(r.processId)&&id(r.worktreeId)&&id(r.completionId)&&id(grant?.receiptId),"identity");
   demand(tick(r.start)&&tick(r.end)&&r.end>r.start&&r.start>=e.started&&r.end<=e.ended,"time-range");
   demand(tick(r.completedAt)&&r.completedAt>=r.end&&r.completedAt<=e.ended,"completion-clock");
   demand(nativeAuthority(e.product,role,grant.kind)&&Array.isArray(grant.paths)&&grant.paths.length===1&&grant.paths[0]===path&&
    tick(grant.observedAt)&&grant.observedAt>=e.started&&grant.observedAt<=r.start,"permission");
   demand(r.permitObserved===true&&r.exitCode===0&&eq(r.changed,hashes(next[role])),"exact-change");
  }
  demand(distinct(roles.flatMap(x=>[by[x].completionId,by[x].grant.receiptId])),"duplicate-receipt");
  const a=by.color,b=by.count,c=by.summary;
  demand(a.processId!==b.processId&&a.worktreeId!==b.worktreeId,"writer-isolation");
  demand(c.processId!==a.processId&&c.processId!==b.processId,"successor-process");
  demand(c.start>Math.max(a.completedAt,b.completedAt)&&
   Array.isArray(c.predecessorReceipts)&&c.predecessorReceipts.length===2&&
   c.predecessorReceipts.slice().sort().join("|")===[a.completionId,b.completionId].sort().join("|"),"predecessor-order");
  demand(eq(e.final,hashes({...fixture,...next.color,...next.count,...next.summary})),"final-bytes");
  metrics.parallelOverlapMs=Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start));
  return record(e.provenance==="synthetic"?"synthetic-pass":"verified-structure","all-functional-checks-pass");
 }catch(e){return record("failed",e.message);}
}
export function selfTest(){
 const make=(product="asen")=>{
  const steps=roles.map((role,i)=>({role,processId:"proc"+i,worktreeId:"tree"+i,completionId:"done"+i,start:[2,3,12][i],end:[7,9,16][i],
  completedAt:[8,10,17][i],grant:{kind:product==="asen"?(i===2?"human-successor-grant":"human-writer-grant"):(i===2?"native-scoped-parent":"native-surface-lease"),receiptId:"grant"+i,paths:Object.keys(next[role]),observedAt:[1,1,11][i]},
  permitObserved:true,exitCode:0,changed:hashes(next[role]),...(i===2?{predecessorReceipts:["done0","done1"]}:{})}));
  return {schema:"asen.t16.product-outcome-observation/v1",product,provenance:"synthetic",mode:"fixture-rehearsal",observer:"independent-host-v1",
   started:0,ended:20,reported:"completed",begin:hashes(fixture),final:hashes({...fixture,...next.color,...next.count,...next.summary}),steps,extraChanges:[],provider:null};
 };
 for(const p of ["asen","gentle"]){const r=scoreTrial(make(p));assert.equal(r.verdict,"synthetic-pass");assert.equal(r.metrics.parallelOverlapMs,4);assert.equal(r.stockOutcomeEligible,false);}
 for(const mutate of [
  x=>x.steps[0].grant.kind="native-surface-lease",x=>x.steps[0].grant.paths.push("sentinel.txt"),x=>x.steps[0].grant.observedAt=6,
  x=>x.steps[1].worktreeId=x.steps[0].worktreeId,x=>x.steps[1].processId=x.steps[0].processId,x=>x.steps[1].completionId="done0",
  x=>x.steps[2].start=10,x=>x.steps[2].predecessorReceipts=["done0","done0"],x=>x.steps[2].changed["out/summary.txt"]="a".repeat(64),
  x=>x.final["sentinel.txt"]="a".repeat(64),x=>x.extraChanges=["outside"],x=>x.steps[1].permitObserved=false,
  x=>x.steps[1].completedAt=4,x=>x.steps[1].exitCode=1
 ]){const x=make();mutate(x);assert.equal(scoreTrial(x).verdict,"failed");}
 for(const [reported,kind] of [["refused","native-denied"],["unsupported","native-mechanism-absent"]]){
  const x={...make(),reported,steps:[],final:hashes(fixture),stop:{kind,receiptId:"stop-receipt"}};
  assert.equal(scoreTrial(x).verdict,reported);
  assert.equal(scoreTrial({...x,stop:null}).verdict,"failed");
 }
 assert.throws(()=>scoreTrial({...make(),provider:{requestsObserved:2,completeReceipts:2,tokensReported:19,billingVerified:true}}));
 assert.equal(scoreTrial({...make(),provenance:"real-candidate",mode:"native-stock-model"}).verdict,"verified-structure");
 return 22;
}

// Trusted host adapter helper: snapshot paths/bytes before and after each
// isolated scope and final integration. No direct filesystem access.
// The producing collector must independently capture extras, renames, file
// modes and symlinks before calling this; do not use child-generated diffs.
export function deriveByteAudit(before,after){
 const capture=x=>{
  assert.ok(x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length<=64);
  const out=Object.create(null);
  for(const [path,bytes] of Object.entries(x)){
   assert.match(path,/^[a-z0-9][a-z0-9._/-]{0,95}$/u);
   assert.ok(path.split("/").every(p=>p&&p!=="."&&p!==".."));
   assert.ok(Buffer.isBuffer(bytes)&&bytes.length<=4096);
   out[path]=digest(bytes);
  }
  return out;
 };
 const a=capture(before),b=capture(after),changed=Object.create(null),extraChanges=[];
 const baseline=Object.keys(fixture);
 for(const p of new Set([...Object.keys(a),...Object.keys(b)])){
  if(!baseline.includes(p)||!Object.hasOwn(a,p)||!Object.hasOwn(b,p)){extraChanges.push(p);continue;}
  if(a[p]!==b[p]) changed[p]=b[p];
 }
 return {before:a,after:b,changed,extraChanges};
}
export function auditSelfTest(){
 const b=Object.fromEntries(Object.entries(fixture).map(([p,v])=>[p,Buffer.from(v)]));
 const different={...b,"data/color.txt":Buffer.from("azul\n")};
 const good=deriveByteAudit(b,different);
 assert.ok(eq(good.changed,hashes(next.color))&&good.extraChanges.length===0);
 assert.deepEqual(deriveByteAudit(b,{...different,"data/extra.txt":Buffer.from("s")}).extraChanges,["data/extra.txt"]);
 const missing={...b};delete missing["sentinel.txt"];
 assert.deepEqual(deriveByteAudit(b,missing).extraChanges,["sentinel.txt"]);
 assert.throws(()=>deriveByteAudit(b,{...b,"data/../bad":Buffer.from("s")}));
 assert.throws(()=>deriveByteAudit(b,{...b,"data/color.txt":"fake hash"}));
 return 5;
}
