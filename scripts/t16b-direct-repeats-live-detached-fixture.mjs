import assert from "node:assert/strict";
import {createHash,createPrivateKey,createPublicKey,sign} from "node:crypto";
import {readFileSync} from "node:fs";
import {networkInterfaces} from "node:os";
import {DIRECT_ROUTE,DIRECT_WORKFLOW_REF,DIRECT_BUDGET,SLOTS,repeatLeaseBytes,fitsRemainingBudget} from "./t16b-direct-repeats-live-scope.mjs";
import {verifyPublicFixtureGrant,verifyExternallyAuthorizedDirectGrant} from "./t16b-direct-repeats-live-detached-signature.mjs";
import {PUBLIC_BODY_BYTES,PUBLIC_BODY_SHA,t16bPublicBytes} from "./t16b-controlled-public-body.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex");
const env=process.env;
assert.ok(Object.entries(networkInterfaces()).every(([name,x])=>name==="lo"&&x.every(y=>y.internal)));
assert.ok(!Object.keys(env).some(x=>/KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY/iu.test(x)));
assert.equal(env.GITHUB_REPOSITORY,DIRECT_ROUTE.repository);
assert.equal(env.GITHUB_REF,DIRECT_ROUTE.branch);
assert.equal(env.GITHUB_WORKFLOW_REF,DIRECT_WORKFLOW_REF);
assert.equal(env.GITHUB_WORKFLOW_SHA,env.GITHUB_SHA);
assert.equal(env.GITHUB_JOB,"detached-fixture");
assert.equal(env.GITHUB_EVENT_NAME,"push");
assert.equal(env.GITHUB_RUN_ATTEMPT,"1");
assert.match(env.GITHUB_SHA,/^[0-9a-f]{40}$/);
const rawPlan=readFileSync("/input/plan.json");
const plan=JSON.parse(rawPlan);
assert.equal(plan.schema,"asen.t16b.direct-repeats-seal-plan/v1");
assert.equal(plan.runId,env.GITHUB_RUN_ID);
assert.equal(plan.actorId,env.GITHUB_ACTOR_ID);
assert.equal(plan.attempt,1);
assert.equal(plan.workflowSHA,env.GITHUB_WORKFLOW_SHA);
assert.equal(plan.requestSha256,PUBLIC_BODY_SHA);
assert.deepEqual(plan.slots,SLOTS);
assert.equal(plan.fixture,true);
assert.equal(plan.attemptCeiling,4);
assert.equal(plan.admissions.length,4);
assert.equal(new Set(plan.admissions.map(x=>x.processId)).size,4);
for(const [i,x] of plan.admissions.entries()){
  assert.deepEqual(x,{...SLOTS[i],processId:x.processId});
  assert.match(x.processId,/^[0-9a-f-]{36}$/u);
}
const scope={workflowRef:DIRECT_WORKFLOW_REF,workflowSha:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,actorId:env.GITHUB_ACTOR_ID,
 actor:env.GITHUB_ACTOR,triggeringActor:env.GITHUB_TRIGGERING_ACTOR,leaseOrigin:DIRECT_ROUTE.leaseOrigin};
const now=1000;
const inputs={...scope,grantId:sha("fixture-only/"+scope.runId+"/"+scope.workflowSha),notBefore:now,expiresAt:now+DIRECT_BUDGET.leaseMaximumSeconds};
// Public RFC 8032 test vector. This is not a secret or provisioned signer.
// Never persist the test seed, generated signature, or synthetic grant.
const fixture=Buffer.from("302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60","hex");
const fixturePrivate=createPrivateKey({key:fixture,type:"pkcs8",format:"der"});
fixture.fill(0);
const fixturePublic=createPublicKey(fixturePrivate);
const makeSig=raw=>({ed25519:sign(null,raw,fixturePrivate).toString("base64url")});
const raw=repeatLeaseBytes(inputs,now),sig=makeSig(raw);
const grant=verifyPublicFixtureGrant(raw,sig,scope,now,fixturePublic);
assert.equal(grant.syntheticOnly,true);
assert.throws(()=>verifyExternallyAuthorizedDirectGrant(raw,sig,scope,now,fixturePublic));
assert.throws(()=>verifyPublicFixtureGrant(raw,sig,scope,now-1,fixturePublic));
assert.throws(()=>verifyPublicFixtureGrant(raw,sig,scope,grant.expiresAt,fixturePublic));
assert.throws(()=>verifyPublicFixtureGrant(raw,{ed25519:"A".repeat(86)},scope,now,fixturePublic));
const shifted=repeatLeaseBytes({...inputs,workflowSha:"f".repeat(40)===scope.workflowSha?"e".repeat(40):"f".repeat(40)},now);
assert.throws(()=>verifyPublicFixtureGrant(shifted,makeSig(shifted),scope,now,fixturePublic));
const spaced=Buffer.concat([raw,Buffer.from("\n")]);
assert.throws(()=>verifyPublicFixtureGrant(spaced,makeSig(spaced),scope,now,fixturePublic));
const expanded=Buffer.from(JSON.stringify({...JSON.parse(raw),attemptCeiling:5}));
assert.throws(()=>verifyPublicFixtureGrant(expanded,makeSig(expanded),scope,now,fixturePublic));
const consumed=new Set(),simulated=[];
const body=t16bPublicBytes();
function simulate(slot,stageTime,requestBytes){
 const guess=simulated.length+1;
 assert.ok(slot===SLOTS[guess-1]&&slot.ordinal===guess);
 assert.ok(!consumed.has(slot.ordinal)&&fitsRemainingBudget(slot,"send",grant.expiresAt,stageTime));
 assert.equal(grant.syntheticOnly,true);
 assert.equal(sha(requestBytes),PUBLIC_BODY_SHA);
 assert.equal(requestBytes.length,PUBLIC_BODY_BYTES);
 consumed.add(slot.ordinal);
 simulated.push({...slot,fixture:true,providerCalls:0,fixtureReceiptId:sha("fixture/receipt/"+scope.runId+"/"+slot.ordinal)});
}
assert.throws(()=>simulate(SLOTS[1],now,body));
assert.throws(()=>simulate(SLOTS[0],grant.expiresAt-141,body));
assert.throws(()=>simulate(SLOTS[0],now,Buffer.from("wrong")));
for(const [i,slot] of SLOTS.entries())simulate(slot,now+i*38,body);
assert.throws(()=>simulate(SLOTS[0],now,body));
assert.throws(()=>simulate({...SLOTS[0],ordinal:5},now,body));
assert.equal(new Set(simulated.map(x=>x.fixtureReceiptId)).size,4);
console.log(JSON.stringify({schema:"asen.t16b.direct-detached-fixture-proof/v1",runId:scope.runId,workflowRef:scope.workflowRef,
 workflowSha:scope.workflowSha,runAttempt:1,sealPlanSha256:sha(rawPlan),requestSha256:PUBLIC_BODY_SHA,
 signedAndVerifiedWithPublicTestVector:true,productionVerifierRejectedFixtureSigner:true,simulatedDispatches:simulated.length,
 providerCalls:0,leaseLookups:0,realAuthorizationIssued:false,rows:simulated}));
