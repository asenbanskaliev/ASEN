import test from "node:test";
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {join} from "node:path";
import {SUBJECT} from "./preflight.mjs";
import {sanitizeDelegatedFixture} from "./delegated-fixture.mjs";
const {inspectFlow17}=await import(pathToFileURL(join(process.env.ASEN_EXACT_CHECKOUT,"src/runtime/agents/flow-closure-evidence.ts")));
const raw={schema:"asen.p04.dual-recovery/v1",sha:SUBJECT.sha,mode:"fixture-no-provider",authorization:"TEST_HOST_ONLY",
 status:"PASS_SIMULATED_TWO_PROCESS_RECOVERY_ONLY",stage:"complete",failure:null,humanConsent:false,nativeParentTui:false,
 globalFull:false,autoRetry:false,autoMerge:false,billingVerified:false,bothAdmitted:true,bothStoppedAfterWrite:true,ownerKilled:true,
 groupsStopped:true,changesPreserved:true,noReplay:true,successorNotStarted:true,model:null,interrupted:2,blocked:2,reopens:2,
 rawSecretSentinel:"should never be emitted"};
test("receipt explicitly cannot meet original human gate and emits only sanitized fields",()=>{
 const r=sanitizeDelegatedFixture(raw,inspectFlow17);
 assert.equal(r.nativeGate,"blocked");assert.equal(r.nativePiConsent,false);assert.equal(r.independentHumanAcceptance,false);
 assert.equal(r.providerCalls,0);assert.equal(r.globalFull,false);assert.equal(r.actualWriters,false);
 assert.doesNotMatch(JSON.stringify(r),/rawSecretSentinel|should never be emitted|9000001/);
});
test("rejects authority inflation, real model, wrong candidate and incomplete fixture",()=>{
 for(const delta of [{humanConsent:true},{model:"real"},{authorization:"native"},{sha:"f".repeat(40)},{reopens:1}])
  assert.throws(()=>sanitizeDelegatedFixture({...raw,...delta},inspectFlow17));
});
test("does not accept an evidence validator that would credit this counterfactual",()=>{
 assert.throws(()=>sanitizeDelegatedFixture(raw,()=>({status:"evidence-ready-for-independent-audit",accepted:false,blockers:[]})));
});
