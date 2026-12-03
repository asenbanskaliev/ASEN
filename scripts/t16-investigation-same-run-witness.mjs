import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {ROUTE,LEASE_REF,WORKFLOW_REF,verifyInvestigationGrant,exactReservation} from "./t16-investigation-inert-route.mjs";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {sha,encodeRequest} from "./t16-investigation-pipe-contract.mjs";
import {createInvestigationTransport} from "./t16-investigation-transport.mjs";
import {createFixedInvestigationHttps} from "./t16-investigation-https-disabled.mjs";

const packed=o=>Buffer.from(JSON.stringify(o)+"\n");
const [mode,root,runId,workflowSha,archiveId,archiveDigest]=process.argv.slice(2);
assert.match(runId,/^[1-9][0-9]{0,19}$/);
assert.match(workflowSha,/^[0-9a-f]{40}$/);
const {ticket,body}=makeInvestigationFixtureArm("asen").beginTurn();
const scope={runId,workflowSha,headSha:workflowSha,actorId:"1",actor:"fixture",triggeringActor:"fixture",
 firstPublicBodySha256:sha(body),readContractSha256:sha(packed(FILES))};
const grant={grantSha256:sha("TEST-ONLY-UNSIGNED-RESERVATION")};
const frame=encodeRequest("asen",ticket.ordinal,body),record=exactReservation(frame,body,scope,grant,"asen",1,null);
const where=join(root,"asen-1.reserved");
if(mode==="produce"){
 writeFileSync(where,packed(record),{flag:"wx",mode:0o600});
}else{
 assert.equal(mode,"verify");
 assert.match(archiveId,/^[1-9][0-9]{0,19}$/);
 assert.match(archiveDigest,/^[0-9a-f]{64}$/);
 assert.ok(readFileSync(where).equals(packed(record)));
 const witness={schema:"asen.t16.investigation.external-reserve-witness/v1",runId,workflowSha,runAttempt:1,
  slot:"asen-1",recordSha256:sha(packed(record)),artifactId:archiveId,artifactSha256:archiveDigest};
 let keyRead=false;
 assert.throws(()=>createFixedInvestigationHttps({getAuthorization(){keyRead=true;},expiresAtMs:Date.now()+10000}),/DISABLED/);
 assert.equal(keyRead,false);
 // A correctly signed grant on the same test key and all otherwise expected
 // fields must not pass merely because its run, fixture and expiry match.
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const anchor=publicKey.export({type:"spki",format:"pem"});
 const now=1000;
 const signed={schema:"asen.t16.investigation.external-grant/v1",audience:"asen.t16.investigation.live",
  repository:"asenbanskaliev/ASEN",workflowRef:WORKFLOW_REF,workflowSha,headSha:workflowSha,
  job:"investigation-broker",runId,runAttempt:1,actorId:"1",actor:"fixture",triggeringActor:"fixture",leaseOrigin:LEASE_REF,
  endpoint:"https://"+ROUTE.hostname+ROUTE.path,model:ROUTE.model,firstPublicBodySha256:scope.firstPublicBodySha256,
  readContractSha256:scope.readContractSha256,modes:["serial-read","serial-read","final"],arms:["asen","reference"],
  maxPerArm:3,maxTotal:6,grantId:"a".repeat(64),notBefore:990,expiresAt:1010};
 const verifyWith=(claims)=>{const bytes=Buffer.from(JSON.stringify(claims));
  return verifyInvestigationGrant(bytes,sign(null,bytes,privateKey).toString("base64url"),anchor,scope,now);};
 assert.ok(verifyWith(signed).grantSha256);
 assert.throws(()=>verifyWith({...signed,audience:"asen.t16.controlled.direct.live"}));
 assert.throws(()=>verifyWith({...signed,schema:"asen.t16.external-controlled-live-grant/v1"}));
 const dir="/tmp/witness-slot-"+runId;
 mkdirSync(dir,{mode:0o700});
 let exchanges=0;
 const transport=createInvestigationTransport({mode:"fixture-only",scope,grant,dir,fixtureExchange:async input=>{
  ++exchanges;
  const sampled=JSON.parse(readFileSync(join(dir,"asen-1.attempt"),"utf8"));
  assert.deepEqual(sampled.witness,witness);
  assert.equal(sha(input.bytes),sampled.record.publicBodySha256);
  const bytes=Buffer.from(JSON.stringify({id:"fixture-same-run",object:"chat.completion",model:ROUTE.model,
   choices:[{index:0,finish_reason:"tool_calls",message:{role:"assistant",content:null,
   tool_calls:[{id:"fixture_read_1",type:"function",function:{name:"read",arguments:JSON.stringify({path:Object.keys(FILES)[0]})}}]}}],
   usage:{prompt_tokens:120,completion_tokens:3,total_tokens:123}}));
  return {status:200,contentType:"application/json",contentLength:bytes.length,chunks:(async function*(){yield bytes;})()};
 }});
 const result=await transport.dispatch(frame,witness);
 assert.equal(exchanges,1);assert.equal(result.receipt.artifactId,archiveId);
 assert.equal(result.receipt.projectionSha256,sha(result.projection));
 console.log(JSON.stringify({runId,workflowSha,archiveId,archiveDigest,slot:witness.slot,witnessed:true,
   directAudienceRejected:true,schemaRejected:true,wireAdapterArmed:false,signedLiveGrant:false,providerContact:false,fixtureExchanges:exchanges}));
}
