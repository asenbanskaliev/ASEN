// Review-only Investigation contract. No network client, key reader or live switch.
import assert from "node:assert/strict";
import {createPublicKey,verify} from "node:crypto";
import {MODEL} from "./t16-direct-http-json.mjs";
import {FILES} from "./t16-investigation-fixture-protocol.mjs";
import {sha,verifyRequest} from "./t16-investigation-pipe-contract.mjs";

export const ROUTE=Object.freeze({protocol:"https:",hostname:"integrate.api.nvidia.com",
 path:"/v1/chat/completions",method:"POST",model:MODEL,retryLimit:0,redirectLimit:0,
 maxPerArm:3,maxTotal:6,productionAvailable:false});
export const LEASE_REF="refs/heads/coordination/asen-t16-investigation-repeat2-once-20261203";
export const WORKFLOW_REF="asenbanskaliev/ASEN/.github/workflows/t16-investigation-live.yml@refs/heads/test/asen-t16-investigation-repeat2-20261203";
const AUD="asen.t16.investigation.live";
const SCHEMA="asen.t16.investigation.external-grant/v1";
const H64=/^[a-f0-9]{64}$/u,H40=/^[a-f0-9]{40}$/u,DEC=/^[1-9][0-9]{0,19}$/u,ID=/^[A-Za-z0-9._:-]{1,160}$/u;
const ARMS=["asen","reference"];
const eq=(a,b)=>{assert.deepEqual(a,b);};
const compact=x=>Buffer.from(JSON.stringify(x));
export function verifyInvestigationGrant(bytes,signatureBase64Url,anchor,scope,now){
 assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=4096);
 assert.ok(typeof signatureBase64Url==="string"&&/^[A-Za-z0-9_-]{86}$/u.test(signatureBase64Url));
 const sig=Buffer.from(signatureBase64Url,"base64url");
 eq(sig.toString("base64url"),signatureBase64Url);
 assert.ok(typeof anchor==="string"&&anchor.length>0);
 const key=createPublicKey(anchor);eq(key.asymmetricKeyType,"ed25519");assert.ok(verify(null,bytes,key,sig));
 assert.ok(scope&&H40.test(scope.workflowSha)&&scope.workflowSha===scope.headSha&&DEC.test(scope.runId)&&DEC.test(scope.actorId));
 assert.ok(typeof scope.actor==="string"&&scope.actor===scope.triggeringActor&&/^[A-Za-z0-9-]{1,39}$/u.test(scope.actor));
 assert.ok(H64.test(scope.firstPublicBodySha256)&&H64.test(scope.readContractSha256));
 const grant=JSON.parse(new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes));
 assert.ok(H64.test(grant.grantId)&&Number.isSafeInteger(now)&&Number.isSafeInteger(grant.notBefore)&&Number.isSafeInteger(grant.expiresAt));
 assert.ok(grant.notBefore<=now&&now<grant.expiresAt&&grant.expiresAt-grant.notBefore<=180);
 const intended={schema:SCHEMA,audience:AUD,repository:"asenbanskaliev/ASEN",workflowRef:WORKFLOW_REF,
  workflowSha:scope.workflowSha,headSha:scope.headSha,job:"investigation-broker",runId:scope.runId,runAttempt:1,
  actorId:scope.actorId,actor:scope.actor,triggeringActor:scope.triggeringActor,leaseOrigin:LEASE_REF,
  endpoint:"https://"+ROUTE.hostname+ROUTE.path,model:ROUTE.model,firstPublicBodySha256:scope.firstPublicBodySha256,
  readContractSha256:scope.readContractSha256,modes:["serial-read","serial-read","final"],arms:ARMS,maxPerArm:3,maxTotal:6,
  grantId:grant.grantId,notBefore:grant.notBefore,expiresAt:grant.expiresAt};
 assert.ok(bytes.equals(compact(intended)));
 return Object.freeze({grantSha256:sha(bytes),expiresAt:grant.expiresAt});
}

export function exactReservation(frame,expectedPublicBody,scope,grant,arm,ordinal,priorNativeBindingSha256){
 const body=verifyRequest(frame,arm,ordinal,expectedPublicBody);
 assert.ok(H64.test(grant.grantSha256)&&H40.test(scope.workflowSha)&&DEC.test(scope.runId));
 if(ordinal===1){eq(priorNativeBindingSha256,null);eq(sha(body),scope.firstPublicBodySha256);}
 else assert.ok(typeof priorNativeBindingSha256==="string"&&H64.test(priorNativeBindingSha256));
 return Object.freeze({schema:"asen.t16.investigation.external-reserve/v1",runId:scope.runId,workflowSha:scope.workflowSha,
  runAttempt:1,arm,ordinal,publicBodySha256:sha(body),priorNativeBindingSha256,grantSha256:grant.grantSha256});
}
export function verifyFinalizedSlot(marker,record){
 assert.ok(marker&&DEC.test(marker.artifactId)&&H64.test(marker.artifactSha256));
 const expected={schema:"asen.t16.investigation.external-reserve-witness/v1",runId:record.runId,
  workflowSha:record.workflowSha,runAttempt:1,slot:record.arm+"-"+record.ordinal,
  recordSha256:sha(Buffer.from(JSON.stringify(record)+"\n")),artifactId:marker.artifactId,artifactSha256:marker.artifactSha256};
 eq(marker,expected);
 return Object.freeze(expected); // only valid from independent run control plane, not Pi
}

// Output of the existing strict protocol validator only. Do not pipe raw
// vendor responses to Pi even when they arrive with HTTP 200.
export function projectValidatedReply(validated,row,ordinal){
 assert.ok(row.status===200&&H64.test(row.httpBodySha256)&&H64.test(row.responseIdSha256));
 const u=row.usage;
 assert.ok(u&&[u.prompt,u.completion,u.total].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=10000000));
 assert.ok(u.prompt>0&&u.total===u.prompt+u.completion);
 let message,finish;
 if(ordinal===1||ordinal===2){
  eq(validated.action,"read-fixture");
  assert.ok(ID.test(validated.toolCallId)&&Object.hasOwn(FILES,validated.path));
  eq(row.result,"tool-request-admitted");eq(row.toolIdSha256,sha(validated.toolCallId));eq(row.pathSha256,sha(validated.path));
  message={role:"assistant",content:null,tool_calls:[{id:validated.toolCallId,type:"function",
    function:{name:"read",arguments:JSON.stringify({path:validated.path})}}]};
  finish="tool_calls";
 }else{
  eq(ordinal,3);eq(validated.action,"settled");
  assert.match(validated.answer,/^[A-Z] (?:[01]\d|2[0-3]):[0-5]\d$/u);
  eq(row.answerSha256,sha(validated.answer));
  eq(row.result,validated.answer==="B 07:40"?"answer-correct":"answer-wrong");
  message={role:"assistant",content:validated.answer};finish="stop";
 }
 const safe=compact({object:"chat.completion",id:"projected-"+row.responseIdSha256,model:MODEL,
  choices:[{index:0,finish_reason:finish,message}],usage:{prompt_tokens:u.prompt,completion_tokens:u.completion,total_tokens:u.total}});
 return {safe,receipt:{schema:"asen.t16.investigation.reply-projection/v1",ordinal,status:200,finish,
  providerEnvelopeSha256:row.httpBodySha256,projectionSha256:sha(safe),usage:{prompt:u.prompt,completion:u.completion,total:u.total}}};
}

export function sendProvider(){throw Error("INVESTIGATION_PROVIDER_TRANSPORT_NOT_IMPLEMENTED_OR_ARMED");}
