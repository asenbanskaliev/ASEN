import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const expected=["asen","reference","asen","reference"];
const fields=["registryDigest","activeDigest","wireDigest","permissionsDigest","inputDigest","systemDigest","requestBodyDigest","syntheticReceiptDigest"];
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const args=process.argv.slice(2);
assert.equal(args.length,4);
const rows=args.map((p,i)=>{
 const r=JSON.parse(readFileSync(p,"utf8"));
 assert.equal(r.schema,"asen.t16.dry.controlled-context-arm/v1");
 assert.equal(r.scenario,"directo");assert.equal(r.arm,expected[i]);
 assert.equal(r.contextMode,"fixed-path-isolated-container");
 assert.equal(r.candidate,"30836b90f931c679b5c6fc22bc42efd2f2da8691");
 assert.equal(r.reference,"ce64a9a708e50c0ca899c8023140e63f29f293e1");
 assert.equal(r.gentlePinnedPeer,"1.5.2");assert.equal(r.hostPi,"1.6.0");
 assert.equal(r.providerCalls,0);assert.equal(r.canonicalO16,false);
 assert.match(r.processId,/^[0-9a-f-]{36}$/);
 assert.ok(fields.every(k=>hex(r[k])));
 return r;
});
assert.equal(new Set(rows.map(r=>r.processId)).size,4);
assert.ok(fields.slice(0,5).every(k=>new Set(rows.map(r=>r[k])).size===1));
const arms=Object.fromEntries(["asen","reference"].map(arm=>{
 const reps=rows.filter(r=>r.arm===arm);
 return [arm,{repeats:2,exactSystemReproduced:reps[0].systemDigest===reps[1].systemDigest,
  exactSyntheticBodyReproduced:reps[0].requestBodyDigest===reps[1].requestBodyDigest,
  systemDigests:reps.map(r=>r.systemDigest),requestBodyDigests:reps.map(r=>r.requestBodyDigest)}];
}));
console.log(JSON.stringify({schema:"asen.t16.dry.controlled-context-manifest/v1",
 candidate:rows[0].candidate,reference:rows[0].reference,scenario:"directo",control:"private same paths on fresh Docker tmpfs",
 egressEligible:false,providerCalls:0,canonicalO16:false,arms,contextEqualBetweenArms:rows[0].systemDigest===rows[1].systemDigest,
 authority:{registryDigest:rows[0].registryDigest,activeDigest:rows[0].activeDigest,wireDigest:rows[0].wireDigest,
 permissionsDigest:rows[0].permissionsDigest,inputDigest:rows[0].inputDigest}}));
