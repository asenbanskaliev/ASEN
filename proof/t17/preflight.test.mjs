import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {SUBJECT,fingerprint,preflight,signingBytes} from "./preflight.mjs";
const {inspectFlow17}=await import(pathToFileURL(resolve(process.env.ASEN_EXACT_CHECKOUT,
 "src/runtime/agents/flow-closure-evidence.ts")).href);
const pairs=Object.fromEntries(["host","owner","run"].map(role=>[role,generateKeyPairSync("ed25519")]));
const trust={publicKeys:Object.fromEntries(Object.entries(pairs).map(([role,pair])=>
 [role,pair.publicKey.export({type:"spki",format:"pem"})])),workflowSha:"a".repeat(40),
 workflowPath:".github/workflows/t17-synthetic-format-test.yml",workflowBranch:"proof/t17-format-test-only"};
const min=100000,digest=n=>n.toString(16).padStart(64,"0");
const envelope=(role,payload)=>({role,payload,signature:sign(null,signingBytes(role,payload),pairs[role].privateKey).toString("base64url")});
function packet(mutate=()=>{}){
 const base={subject:{...SUBJECT},nonce:"a".repeat(32),syntheticOnly:true};
 const writer=(id,offset)=>({taskId:"fixture-task-"+id,sessionId:"fixture-session-"+id,worktree:"fixture/wt/"+id,
  modelActual:"fixture/mock-"+id,candidateSha:SUBJECT.sha,authorizedPaths:["fixture/"+id+".txt"],
  changedPaths:["fixture/"+id+".txt"],startedAtMs:min+offset,completedAtMs:min+2000+offset,
  piProcessObserved:true,providerReceiptObserved:true,humanGrantVerified:true,testsPassed:true,nativeWriteObserved:true});
 const writers=[writer("a",100),writer("b",400)];
 const host={...base,startedAt:min,finishedAt:min+2500,joinedDigest:digest(1),
  flow:{candidateSha:SUBJECT.sha,githubRunId:"9000001",writers,review:{modelA:"fixture/mock-judge-a",modelB:"fixture/mock-judge-b",
  judgeAReceiptObserved:true,judgeBReceiptObserved:true,verdictA:"pass",verdictB:"pass",unresolvedFindings:0},
  joinedTestsPassed:true,exactCandidateChecked:true,humanAcceptanceVerified:true,automaticMerge:false},
  grants:writers.map((w,i)=>({id:digest(i+2),taskId:w.taskId,sessionId:w.sessionId,worktree:w.worktree,
  model:w.modelActual,paths:[...w.authorizedPaths],nativeConsentFormat:"fixture-explicit-pi-shape",confirmedAt:min+50,expiresAt:min+5000}))};
 const owner={...base,acceptedAt:min+3000,decision:"accept-exact-joined-result",joinedDigest:host.joinedDigest};
 const run={...base,id:"9000001",repository:SUBJECT.repository,workflowSha:trust.workflowSha,workflowPath:trust.workflowPath,
  workflowBranch:trust.workflowBranch,event:"workflow_dispatch",status:"completed",conclusion:"success",
  purpose:"t17-witness-verifier",finishedAt:min+4000,attempt:1};
 mutate({host,owner,run});
 owner.hostDigest??=fingerprint(host);run.hostDigest??=fingerprint(host);run.ownerDigest??=fingerprint(owner);
 return {mode:"synthetic-format-only",trust,inspectFlow17,now:min+5000,
  envelopes:{host:envelope("host",host),owner:envelope("owner",owner),run:envelope("run",run)}};
}
const block=(p,reason)=>assert.deepEqual(preflight(p),{status:"blocked",reason,syntheticOnly:true,accepted:false,providerCalls:0});
test("synthetic signed shape is allowed, but never credited",()=>assert.deepEqual(preflight(packet()),
 {status:"format-ready-only",syntheticOnly:true,accepted:false,providerCalls:0}));
test("production path is unavailable",()=>block({...packet(),mode:"live"},"production-disabled"));
test("wrong exact tree or claimed real mode is rejected",()=>{
 block(packet(({host})=>{host.subject={...SUBJECT,tree:"f".repeat(40)};}),"subject-or-mode");
 block(packet(({host})=>{host.syntheticOnly=false;}),"subject-or-mode");
});
test("payload tampering after signing is rejected",()=>{
 const p=packet();p.envelopes.host.payload.joinedDigest=digest(99);block(p,"signature-invalid:host");
});
test("unrelated technical run ID, workflow, and retries do not qualify",()=>{
 block(packet(({run})=>{run.id="123456";}),"run-origin-or-outcome");
 block(packet(({run})=>{run.purpose="technical-ci";}),"run-origin-or-outcome");
 block(packet(({run})=>{run.workflowSha="f".repeat(40);}),"run-origin-or-outcome");
 block(packet(({run})=>{run.attempt=2;}),"run-origin-or-outcome");
});
test("attempt nonce and signed digests cannot be mixed",()=>{
 block(packet(({owner})=>{owner.nonce="b".repeat(32);}),"nonce-mismatch");
 block(packet(({run})=>{run.hostDigest=digest(7);}),"digest-binding");
});
test("separate owner acceptance follows and binds joined result",()=>{
 block(packet(({owner})=>{owner.acceptedAt=min+100;}),"time-order");
 block(packet(({owner})=>{owner.joinedDigest=digest(40);}),"separate-owner-acceptance");
});
test("per-Writer grants are unique, scoped and unexpired",()=>{
 block(packet(({host})=>{host.grants[1].id=host.grants[0].id;}),"reused-grant");
 block(packet(({host})=>{host.grants[0].paths=["fixture/b.txt"];}),"grant-scope");
 block(packet(({host})=>{host.grants[0].expiresAt=min+100;}),"grant-deadline");
});
test("exact product validator blocks overlap and same judge or missing grant",()=>{
 block(packet(({host})=>{host.flow.writers[0].completedAtMs=min+399;}),"product-validator-blocked");
 block(packet(({host})=>{host.flow.review.modelB=host.flow.review.modelA;}),"product-validator-blocked");
 block(packet(({host})=>{host.flow.writers[0].humanGrantVerified=false;}),"product-validator-blocked");
});
test("host, owner and run authentications are different roles",()=>{
 const p=packet();p.trust={...trust,publicKeys:{...trust.publicKeys,owner:trust.publicKeys.host}};block(p,"roles-share-key");
});

const {preflightEnvironment}=await import("./preflight.mjs");
function environmentPacket(mutate=()=>{}){
 const envTrust={...trust,launcher:"fixture-launcher",owner:"fixture-owner",environment:"t17-fixture"};
 const reservation={nonce:"d".repeat(32),runId:"9000001",attempt:1,scopes:[["fixture/a.txt"],["fixture/b.txt"]],
  manifestDigest:digest(201),expiresAt:min+10_000};
 const entry={subject:{...SUBJECT},syntheticOnly:true,repository:SUBJECT.repository,id:reservation.runId,
  workflowPath:trust.workflowPath,workflowBranch:trust.workflowBranch,workflowSha:trust.workflowSha,attempt:1,
  launcher:envTrust.launcher,approver:envTrust.owner,decision:"approved",bypass:false,preventSelfReview:true,disableAdminBypass:true,
  environment:envTrust.environment,reviewId:"9001",nonce:reservation.nonce,scopes:reservation.scopes.map(xs=>[...xs]),
  manifestDigest:reservation.manifestDigest,gateAt:min+100,approvedAt:min+200};
 mutate({entry,reservation,envTrust});
 return {mode:"synthetic-format-only",envelope:envelope("run",entry),trust:envTrust,reservation,consumed:[],now:min+300};
}
const envBlocked=(p,reason)=>assert.deepEqual(preflightEnvironment(p),
 {status:"blocked",reason,syntheticOnly:true,nativePiConsent:false,accepted:false,providerCalls:0});
test("protected environment approval is not native Pi consent",()=>{
 assert.deepEqual(preflightEnvironment(environmentPacket()),{status:"github-human-approval-format-only",syntheticOnly:true,
  nativePiConsent:false,accepted:false,providerCalls:0});
 envBlocked({...environmentPacket(),mode:"live"},"production-disabled");
});
test("forged actor, self-review, bypass and tampering are rejected",()=>{
 envBlocked(environmentPacket(({entry})=>{entry.approver="another-user";}),"owner-review-or-policy");
 envBlocked(environmentPacket(({entry,envTrust})=>{entry.launcher=entry.approver;envTrust.launcher=entry.approver;}),"owner-review-or-policy");
 envBlocked(environmentPacket(({entry})=>{entry.bypass=true;}),"owner-review-or-policy");
 const p=environmentPacket();p.envelope.payload.approver="tampered";envBlocked(p,"signature-invalid:run");
});
test("altered run/SHA/attempt and different scope are rejected",()=>{
 envBlocked(environmentPacket(({entry})=>{entry.id="99999";}),"run-origin-or-attempt");
 envBlocked(environmentPacket(({entry})=>{entry.subject={...SUBJECT,sha:"f".repeat(40)};}),"subject-or-mode");
 envBlocked(environmentPacket(({entry})=>{entry.attempt=2;}),"run-origin-or-attempt");
 envBlocked(environmentPacket(({entry})=>{entry.scopes=[["fixture/a.txt"],["fixture/a.txt"]];}),"manifest-or-scope");
});
test("previous reservation/approval reuse and stale approval are rejected",()=>{
 const p=environmentPacket();p.consumed=[{runId:p.reservation.runId,nonce:"a".repeat(32)}];envBlocked(p,"already-consumed");
 const q=environmentPacket();q.consumed=[{runId:"9000002",nonce:q.reservation.nonce}];envBlocked(q,"already-consumed");
 const late=environmentPacket();late.now=late.reservation.expiresAt;envBlocked(late,"approval-time");
});
