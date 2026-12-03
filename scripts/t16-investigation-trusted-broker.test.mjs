import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {sha} from "./t16-investigation-pipe-contract.mjs";
import {ROUTE,LEASE_REF,WORKFLOW_REF} from "./t16-investigation-inert-route.mjs";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {buildReadBinding} from "./t16-investigation-dynamic-gate.mjs";
import {runTrustedFixtureSlot,runTrustedLiveSlot} from "./t16-investigation-trusted-broker.mjs";
import {packTrustedRelease,admitTrustedRelease} from "./t16-investigation-trusted-release.mjs";
const enc=o=>Buffer.from(JSON.stringify(o)+"\n");
for(const finalVariant of ["redirect","length","extra-tool","wrong-valid-shape","wrong-format"])test("trusted broker terminal receipt: "+finalVariant,async()=>{
 const root=mkdtempSync(join(tmpdir(),"t16-broker-"));
 try{
  const {publicKey,privateKey}=generateKeyPairSync("ed25519"),anchor=publicKey.export({type:"spki",format:"pem"});
  const model=makeInvestigationFixtureArm("asen"),turn=model.beginTurn(),now=Math.floor(Date.now()/1000);
  const scope={runId:"4201",workflowSha:"a".repeat(40),headSha:"a".repeat(40),actorId:"99",actor:"fixture",triggeringActor:"fixture",
   firstPublicBodySha256:sha(turn.body),readContractSha256:sha(enc(FILES))};
  const claims={schema:"asen.t16.investigation.external-grant/v1",audience:"asen.t16.investigation.live",
   repository:"asenbanskaliev/ASEN",workflowRef:WORKFLOW_REF,workflowSha:scope.workflowSha,headSha:scope.headSha,
   job:"investigation-broker",runId:scope.runId,runAttempt:1,actorId:scope.actorId,actor:scope.actor,triggeringActor:scope.actor,
   leaseOrigin:LEASE_REF,endpoint:"https://"+ROUTE.hostname+ROUTE.path,model:ROUTE.model,firstPublicBodySha256:scope.firstPublicBodySha256,
   readContractSha256:scope.readContractSha256,modes:["serial-read","serial-read","final"],arms:["asen","reference"],maxPerArm:3,maxTotal:6,
   grantId:"d".repeat(64),notBefore:now-5,expiresAt:now+60};
  const signedWith=o=>{const bytes=Buffer.from(JSON.stringify(o));return {bytes,anchor,sig:sign(null,bytes,privateKey).toString("base64url")};};
  const signed=signedWith(claims);
  const inputs=(t,prior)=>{const {arm,ordinal,requestSha256}=t.ticket,slot=arm+"-"+ordinal;
   const tuple={runId:scope.runId,workflowSha:scope.workflowSha,runAttempt:1,campaign:"positive",slot};
   const readyBytes=enc({schema:"asen.t16.fixture.dynamic-ready/v1",...tuple,reserve:{
    schema:"asen.t16.dry.investigation.pair-reservation/v1",arm,ordinal,requestSha256,priorNativeBindingSha256:prior,fixtureOnly:true}});
   const witness={schema:"asen.t16.fixture.dynamic-witness/v1",...tuple,readySha256:sha(readyBytes),
    artifactId:(arm==="reference"?"7":"1")+ordinal,archiveSha256:"b".repeat(64)};
   return {options:{root,scope,signed,slot,readyBytes,witnessBytes:enc(witness)},witness};
  };
  let used=0,secretRead=0;
  const exchange=async req=>{
    assert.equal(req.method,"POST");assert.equal(req.redirect,"error");assert.equal(req.retryLimit,0);
    const index=++used;
    const attempt=JSON.parse(readFileSync(join(root,"asen-"+index+".attempt"),"utf8"));
    assert.equal(attempt.reservation.publicBodySha256,sha(req.bytes));
    if(index===3){
     if(finalVariant==="redirect")return {status:302,get chunks(){throw Error("READ_NOT_ALLOWED");}};
     const message={role:"assistant",content:finalVariant==="wrong-valid-shape"?"A 07:20":finalVariant==="wrong-format"?"B 07:40\n":"B 07:40",tool_calls:finalVariant==="extra-tool"?[{id:"not-authorized"}]:[]};
     const raw=Buffer.from(JSON.stringify({object:"chat.completion",id:"providerish-3",model:ROUTE.model,
      choices:[{index:0,finish_reason:finalVariant==="length"?"length":"stop",message}],
      usage:{prompt_tokens:120,completion_tokens:3,total_tokens:123}}));
     return {status:200,contentType:"application/json",contentLength:raw.length,chunks:(async function*(){yield raw;})()};
    }
    const path=Object.keys(FILES)[index-1];
    const call={id:"opaque_fixture_"+index,type:"function",
      function:{name:"read",arguments:'{  "path": "'+path+'" }'}}; // noncanonical vendor arguments
    const raw=Buffer.from(JSON.stringify({object:"chat.completion",id:"providerish-"+index,model:ROUTE.model,
      choices:[{index:0,finish_reason:"tool_calls",message:{role:"assistant",content:null,tool_calls:[call]}}],
      usage:{prompt_tokens:120,completion_tokens:3,total_tokens:123},mustNotPass:"RAW_ENVELOPE_PRIVATE_FIXTURE"}));
    return {status:200,contentType:"application/json",contentLength:raw.length,chunks:(async function*(){yield raw;})()};
  };
  let t=turn,prior=null;
  const before=inputs(t,prior).options;
  await assert.rejects(runTrustedLiveSlot(before,()=>{secretRead++;}),/DISABLED/);
  await assert.rejects(runTrustedFixtureSlot({...before,signed:signedWith({...claims,audience:"asen.t16.controlled.direct.live"})},exchange));
  assert.equal(used,0);assert.equal(secretRead,0);assert.ok(!existsSync(join(root,"campaign.claim")));
  for(let n=1;n<=2;n++){
   const {options,witness}=inputs(t,prior);
   const result=await runTrustedFixtureSlot(options,exchange);
   assert.equal(result.receipt.state,"verified");
   assert.equal(result.receipt.usage.total,123);
   assert.notEqual(result.receipt.providerEnvelopeSha256,result.receipt.projectionSha256);
   const handoff=packTrustedRelease(result,witness);
   assert.throws(()=>admitTrustedRelease(handoff,{...witness,artifactId:"999"},t.ticket.requestSha256,"fixture-only"));
   const projected=admitTrustedRelease(handoff,witness,t.ticket.requestSha256,"fixture-only");
   assert.ok(!projected.includes("RAW_ENVELOPE_PRIVATE_FIXTURE"));
   const verified=model.recordHttp(t.ticket,{status:200,contentType:"application/json",bytes:projected});
   const call=JSON.parse(projected).choices[0].message.tool_calls[0],text=FILES[verified.path];
   prior=sha(JSON.stringify(buildReadBinding(n,verified,sha(text),sha(projected))));
   model.recordNativeRead({toolCallId:verified.toolCallId,toolName:"read",args:{path:verified.path},content:[{type:"text",text}],isError:false});
   model.bindNativeWire({assistant:{role:"assistant",tool_calls:[call]},tool:{role:"tool",tool_call_id:verified.toolCallId,content:text}});
   t=model.beginTurn();
  }
  const last=inputs(t,prior);
  const denied=await runTrustedFixtureSlot(last.options,exchange);
  const persisted=JSON.parse(readFileSync(join(root,"asen-3.receipt"),"utf8"));
  assert.deepEqual(persisted,denied.receipt);
  if(finalVariant==="redirect"){
   assert.equal(persisted.state,"unknown");assert.equal(persisted.status,302);
   assert.equal(persisted.reason,"http-status-not-200");
  }else if(finalVariant==="extra-tool"){
   assert.equal(persisted.state,"unknown");assert.equal(persisted.status,200);
   assert.equal(persisted.reason,"final-extra-tool");
  }else if(finalVariant==="wrong-valid-shape"){
   assert.equal(persisted.state,"verified");assert.equal(persisted.result,"answer-wrong");
   assert.equal(persisted.status,200);assert.equal(persisted.usage.total,123);
   assert.equal(persisted.answerScore,false);
   const p=admitTrustedRelease(packTrustedRelease(denied,last.witness),last.witness,t.ticket.requestSha256,"fixture-only");
   assert.ok(Buffer.isBuffer(p));
   assert.equal(JSON.parse(p).choices[0].message.content,"A 07:20");
  }else if(finalVariant==="wrong-format"){
   assert.equal(persisted.state,"verified");assert.equal(persisted.result,"answer-format-invalid");
   assert.equal(persisted.status,200);assert.equal(persisted.usage.total,123);
   assert.equal(persisted.answerScore,false);
  }else{
   assert.equal(persisted.state,"verified");assert.equal(persisted.result,"answer-incomplete");
   assert.equal(persisted.status,200);assert.equal(persisted.usage.total,123);
   assert.equal(persisted.answerScore,null);
  }
  if(finalVariant!=="wrong-valid-shape"){
   assert.equal(denied.projection,null);
   assert.equal(admitTrustedRelease(packTrustedRelease(denied,last.witness),last.witness,t.ticket.requestSha256,"fixture-only"),null);
  }
  await assert.rejects(runTrustedFixtureSlot(last.options,exchange)); // no replay even for an exact wrong answer
  const next=inputs(makeInvestigationFixtureArm("reference").beginTurn(),null);
  if(finalVariant==="wrong-valid-shape"){
   assert.ok(!existsSync(join(root,"campaign.terminal")));
   const result=await runTrustedFixtureSlot(next.options,async()=>{
    assert.ok(existsSync(join(root,"reference-1.attempt")));
    const p=Object.keys(FILES)[0];
    const raw=Buffer.from(JSON.stringify({object:"chat.completion",id:"providerish-ref-1",model:ROUTE.model,
     choices:[{index:0,finish_reason:"tool_calls",message:{role:"assistant",content:null,
      tool_calls:[{id:"fixture-ref-1",type:"function",function:{name:"read",arguments:JSON.stringify({path:p})}}]}}],
     usage:{prompt_tokens:120,completion_tokens:3,total_tokens:123}}));
    return {status:200,contentType:"application/json",contentLength:raw.length,chunks:(async function*(){yield raw;})()};
   });
   assert.equal(result.receipt.state,"verified");
   assert.equal(result.receipt.result,"tool-request-admitted");
  }else{
   assert.ok(existsSync(join(root,"campaign.terminal")));
   await assert.rejects(runTrustedFixtureSlot(next.options,exchange));
   assert.ok(!existsSync(join(root,"reference-1.attempt")));
  }
  assert.equal(used,3);
 }finally{rmSync(root,{recursive:true,force:true});}
});
