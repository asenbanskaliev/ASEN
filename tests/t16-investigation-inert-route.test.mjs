import assert from "node:assert/strict";
import test from "node:test";
import {generateKeyPairSync,sign} from "node:crypto";
import {makeInvestigationFixtureArm,FILES} from "../scripts/t16-investigation-fixture-protocol.mjs";
import {encodeRequest,sha} from "../scripts/t16-investigation-pipe-contract.mjs";
import {ROUTE,LEASE_REF,WORKFLOW_REF,sendProvider,verifyInvestigationGrant,exactReservation,
 verifyFinalizedSlot,projectValidatedReply} from "../scripts/t16-investigation-inert-route.mjs";

const {privateKey,publicKey}=generateKeyPairSync("ed25519"); // ephemeral fixture signer, never a production grant
const anchor=publicKey.export({format:"pem",type:"spki"});
const body=makeInvestigationFixtureArm("asen").beginTurn().body;
const scope={workflowSha:"a".repeat(40),headSha:"a".repeat(40),runId:"19",actorId:"23",actor:"owner",
 triggeringActor:"owner",firstPublicBodySha256:sha(body),readContractSha256:"b".repeat(64)};
const grant={schema:"asen.t16.investigation.external-grant/v1",audience:"asen.t16.investigation.live",
 repository:"asenbanskaliev/ASEN",workflowRef:WORKFLOW_REF,workflowSha:scope.workflowSha,headSha:scope.headSha,
 job:"investigation-broker",runId:scope.runId,runAttempt:1,actorId:scope.actorId,actor:scope.actor,
 triggeringActor:scope.triggeringActor,leaseOrigin:LEASE_REF,endpoint:"https://"+ROUTE.hostname+ROUTE.path,model:ROUTE.model,
 firstPublicBodySha256:scope.firstPublicBodySha256,readContractSha256:scope.readContractSha256,
 modes:["serial-read","serial-read","final"],arms:["asen","reference"],maxPerArm:3,maxTotal:6,
 grantId:"c".repeat(64),notBefore:100,expiresAt:225};
function admit(x=grant,s=scope,now=155){
 const b=Buffer.from(JSON.stringify(x));
 return verifyInvestigationGrant(b,sign(null,b,privateKey).toString("base64url"),anchor,s,now);
}
test("strict signed lease accepts only exact Investigation run and body",()=>{
 assert.equal(admit().expiresAt,225);
 for(const x of [{audience:"asen.t16b.controlled.direct.live"},{audience:"asen.t17.live"},{maxTotal:7},{runAttempt:2},
  {workflowRef:"another"},{leaseOrigin:"another"},{actorId:"99"},{endpoint:"https://example.invalid"},{model:"another"},
  {firstPublicBodySha256:"e".repeat(64)},{notBefore:160},{expiresAt:500},{additional:"ignored"}]){
   assert.throws(()=>admit({...grant,...x}));
 }
 assert.throws(()=>admit(grant,{...scope,runId:"20"}));assert.throws(()=>admit(grant,{...scope,triggeringActor:"other"}));
 assert.throws(()=>admit(grant,scope,225));assert.throws(()=>verifyInvestigationGrant(Buffer.from(JSON.stringify(grant)),"a".repeat(86),"",scope,155));
});
test("immutable slot witness requires exact journal bytes, arm and ordinal",()=>{
 const record=exactReservation(encodeRequest("asen",1,body),body,scope,admit(),"asen",1,null);
 const marker={schema:"asen.t16.investigation.external-reserve-witness/v1",runId:"19",workflowSha:scope.workflowSha,
  runAttempt:1,slot:"asen-1",recordSha256:sha(Buffer.from(JSON.stringify(record)+"\n")),artifactId:"30",artifactSha256:"b".repeat(64)};
 assert.deepEqual(verifyFinalizedSlot(marker,record),marker);
 assert.throws(()=>verifyFinalizedSlot({...marker,slot:"reference-1"},record));
 assert.throws(()=>verifyFinalizedSlot({...marker,recordSha256:"a".repeat(64)},record));
 assert.throws(()=>exactReservation({...encodeRequest("asen",1,body),path:"arbitrary"},body,scope,admit(),"asen",1,null));
 assert.throws(()=>exactReservation(encodeRequest("asen",1,Buffer.from("stock context")),body,scope,admit(),"asen",1,null));
 assert.throws(()=>exactReservation(encodeRequest("asen",2,body),body,scope,admit(),"asen",2,null));
});
test("projection keeps only one exact native tool ID and public path; no vendor extras",()=>{
 const path=Object.keys(FILES)[0],toolCallId="opaque:24";
 const row={status:200,httpBodySha256:"a".repeat(64),responseIdSha256:"b".repeat(64),
  usage:{prompt:22,completion:3,total:25,unknown:"hidden"},result:"tool-request-admitted",
  toolIdSha256:sha(toolCallId),pathSha256:sha(path),vendorContent:"hidden"};
 const out=projectValidatedReply({action:"read-fixture",toolCallId,path,extra:"hidden"},row,1);
 const actual=JSON.parse(out.safe);
 assert.equal(actual.choices[0].message.tool_calls[0].id,toolCallId);
 assert.equal(JSON.parse(actual.choices[0].message.tool_calls[0].function.arguments).path,path);
 assert.equal(out.receipt.projectionSha256,sha(out.safe));
 assert.ok(!out.safe.includes("hidden"));assert.ok(!JSON.stringify(out.receipt).includes("hidden"));
 assert.throws(()=>projectValidatedReply({action:"read-fixture",toolCallId,path:"../x"},row,1));
 assert.throws(()=>projectValidatedReply({action:"read-fixture",toolCallId:"incorrect",path},row,1));
});
test("traced wrong answer survives projection; transport cannot open",()=>{
 const answer="A 07:20",row={status:200,httpBodySha256:"a".repeat(64),responseIdSha256:"b".repeat(64),
  usage:{prompt:22,completion:3,total:25},result:"answer-wrong",answerSha256:sha(answer)};
 assert.equal(JSON.parse(projectValidatedReply({action:"settled",answer},row,3).safe).choices[0].message.content,answer);
 assert.throws(()=>projectValidatedReply({action:"settled",answer:"not a safe result"},row,3));
 assert.equal(ROUTE.productionAvailable,false);
 assert.throws(()=>sendProvider(),/NOT_IMPLEMENTED_OR_ARMED/u);
});
