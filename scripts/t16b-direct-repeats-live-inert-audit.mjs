import assert from "node:assert/strict";
import {createHash,createPublicKey} from "node:crypto";
import {assertPinnedExternalDirectKey} from "./t16b-direct-repeats-live-detached-signature.mjs";
import {readFileSync} from "node:fs";
import {networkInterfaces} from "node:os";
import {fileURLToPath} from "node:url";
import {DIRECT_ROUTE,DIRECT_WORKFLOW_REF,DIRECT_BUDGET,SLOTS,minimumRemainingSeconds,fitsRemainingBudget} from "./t16b-direct-repeats-live-scope.mjs";
import {HTTP_BUDGET_MS,makeDirectHttpClock} from "./t16b-direct-repeats-live-http-clock.mjs";
import {PUBLIC_BODY_BYTES,PUBLIC_BODY_SHA,t16bPublicBytes} from "./t16b-controlled-public-body.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex");
const env=process.env;
const dir=new URL("../",import.meta.url);
const read=name=>readFileSync(fileURLToPath(new URL(name,dir)));
const workflow=read(DIRECT_ROUTE.workflowPath);
const broker=read("scripts/t16b-direct-repeats-live-broker.mjs");
const w=workflow.toString("utf8"),b=broker.toString("utf8");
assert.ok(Object.entries(networkInterfaces()).every(([name,x])=>name==="lo"&&x.every(y=>y.internal)));
assert.ok(!Object.keys(env).some(x=>/KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY/iu.test(x)));
assert.equal(env.GITHUB_REPOSITORY,DIRECT_ROUTE.repository);
assert.equal(env.GITHUB_REF,DIRECT_ROUTE.branch);
assert.equal(env.GITHUB_WORKFLOW_REF,DIRECT_WORKFLOW_REF);
assert.equal(env.GITHUB_WORKFLOW_SHA,env.GITHUB_SHA);
assert.match(env.GITHUB_SHA,/^[0-9a-f]{40}$/);
assert.equal(env.GITHUB_JOB,"inert-audit");
assert.equal(env.GITHUB_EVENT_NAME,"push");
assert.equal(env.GITHUB_ACTOR_ID,"87990400");
assert.equal(env.GITHUB_ACTOR,"asenbanskaliev");
assert.equal(env.GITHUB_TRIGGERING_ACTOR,"asenbanskaliev");
assert.equal(env.GITHUB_RUN_ATTEMPT,"1");
assert.match(env.GITHUB_RUN_ID,/^[1-9][0-9]{0,19}$/);
assert.equal(sha(t16bPublicBytes()),PUBLIC_BODY_SHA);
assert.equal(PUBLIC_BODY_BYTES,379);
const brokerJob=w.split("\n  broker:\n")[1]?.split("\n  replay:\n")[0];
assert.ok(brokerJob);
assert.ok(brokerJob.includes("    if: ${{ github.repository == 'asenbanskaliev/ASEN' && github.event_name == 'push' && github.ref == 'refs/heads/test/asen-t16b-direct-real-ba-ab-20261203' && github.run_attempt == 1 && github.actor == 'asenbanskaliev' && github.triggering_actor == 'asenbanskaliev' && github.actor_id == '87990400' }}"));
assert.equal((w.match(/^          T16_NVIDIA_KEY: \$\{\{ secrets\.NVIDIA_API_KEY \}\}$/gm)??[]).length,4);
assert.equal((w.match(/\bsecrets\./g)??[]).length,4);
assert.equal((brokerJob.match(/\bsecrets\./g)??[]).length,4);
for(const [i,step] of brokerJob.split(/^      - name: /m).filter(x=>x.includes("secrets.NVIDIA_API_KEY")).entries()){
 assert.ok(step.includes('broker.mjs send "$RUNNER_TEMP/t16-live" '+(i+1)));
}
assert.match(b,/^const LIVE_ENABLED = true;$/m);
const encodedKey=b.match(/^const EXTERNAL_T16_PUBLIC_KEY_PEM = (.+);$/m)?.[1];
const verifiedPublic=createPublicKey(JSON.parse(encodedKey));
assertPinnedExternalDirectKey(verifiedPublic);
assert.equal(sha(verifiedPublic.export({type:"spki",format:"der"})),"0d4c8731fbfc51fe627bd629ee66f2e082c247650ee198dd9251fb040ffc35a4");
assert.equal((b.match(/\breq=request\(/g)??[]).length,1);
assert.equal((b.match(/\breq\.end\(bytes\)/g)??[]).length,1);
assert.match(b,/makeDirectHttpClock\(deadline\*1000,Date\.now,process\.hrtime\.bigint\)/);
assert.match(b,/setTimeout\(\(\)=>\{req\?\.destroy\(\);finish\(true\);\},timerMs\)/);
assert.match(b,/if\(!timeAvailable\(\)\|\|socket\.authorized!==true\)\{req\.destroy\(\);finish\(true\);return;\}\n\s*req\.end\(bytes\);/);
assert.match(b,/if\(!res\.complete\|\|!timeAvailable\(\)\)/);
assert.equal((b.match(/fitsRemainingBudget\(slot,"send"/g)??[]).length,2);
assert.equal((b.match(/fitsRemainingBudget\(slot,"prepare"/g)??[]).length,1);
const prep=[162,124,86,48],send=[142,104,66,28];
for(let i=0;i<4;i++){
  const slot=SLOTS[i];
  for(const [stage,min] of [["prepare",prep[i]],["send",send[i]]]){
    assert.equal(minimumRemainingSeconds(slot,stage),min);
    assert.equal(fitsRemainingBudget(slot,stage,100+min,100),true);
    assert.equal(fitsRemainingBudget(slot,stage,99+min,100),false);
  }
}
assert.equal(HTTP_BUDGET_MS,18_000);
assert.equal(DIRECT_BUDGET.httpMaximumSeconds*1000,18_000);
let wall=100_000,mono=500n;
const full=makeDirectHttpClock(340_000,()=>wall,()=>mono);
assert.equal(full.timerMs,18_000);
mono=18_000_000_499n;assert.equal(full.timeAvailable(),true);
wall=90_000;mono=18_000_000_500n;assert.equal(full.timeAvailable(),false);
wall=100_000;mono=500n;
const short=makeDirectHttpClock(105_000,()=>wall,()=>mono);
assert.equal(short.timerMs,5_000);wall=104_999;assert.equal(short.timeAvailable(),true);
wall=105_000;assert.equal(short.timeAvailable(),false);
wall=100_000;
assert.throws(()=>makeDirectHttpClock(100_999,()=>wall,()=>mono));
assert.equal(makeDirectHttpClock(101_000,()=>wall,()=>mono).timerMs,1_000);
console.log(JSON.stringify({schema:"asen.t16b.direct-repeats-inert-audit/v1",runId:env.GITHUB_RUN_ID,
 workflowRef:env.GITHUB_WORKFLOW_REF,headSha:env.GITHUB_SHA,workflowSha:env.GITHUB_WORKFLOW_SHA,
 workflowFileSha256:sha(workflow),brokerFileSha256:sha(broker),requestSha256:PUBLIC_BODY_SHA,
 attempt:1,providerCalls:0,leaseLookups:0,authorizedForLive:false,prepareMinSeconds:prep,sendMinSeconds:send,httpCapMs:HTTP_BUDGET_MS,
 method:DIRECT_ROUTE.method,ledgerAndReplayContractsTested:true}));
