import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createInvestigationTransport} from "./t16-investigation-transport.mjs";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {ROUTE,exactReservation} from "./t16-investigation-inert-route.mjs";
import {sha,encodeRequest} from "./t16-investigation-pipe-contract.mjs";

test("isolated fixture: authentic public reconstruction, prior native read, fail-closed redirect",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"t16-edge-"));
 try{
  const v=makeInvestigationFixtureArm("asen"),turn=v.beginTurn();
  const scope={workflowSha:"a".repeat(40),runId:"1",firstPublicBodySha256:sha(turn.body)};
  const grant={grantSha256:"b".repeat(64)};
  const path=Object.keys(FILES)[0],call={id:"call_t16fixture",type:"function",
   function:{name:"read",arguments:JSON.stringify({path})}};
  const step={role:"assistant",content:null,tool_calls:[call]};
  const body=Buffer.from(JSON.stringify({id:"fixture-1",object:"chat.completion",model:ROUTE.model,
   choices:[{index:0,message:step,finish_reason:"tool_calls"}],usage:{prompt_tokens:128,completion_tokens:2,total_tokens:130},
   neverForward:"private-synthetic"}));
  const options={scope,grant,dir,mode:"fixture-only",fixtureExchange:async input=>{
   events.push(input.method);
   assert.equal(input.url,"https://integrate.api.nvidia.com/v1/chat/completions");
   assert.equal(input.retryLimit,0);
   assert.equal(input.redirect,"error");
   assert.deepEqual(Object.keys(input.headers),["content-type"]);
   const n=events.length,slot="asen-"+n;
   const reserve=JSON.parse(readFileSync(join(dir,slot+".attempt"),"utf8"));
   assert.equal(sha(input.bytes),reserve.record.publicBodySha256);
   if(n===2)return {status:302,get location(){throw Error("READ_NOT_ALLOWED");},get chunks(){throw Error("READ_NOT_ALLOWED");}};
   return {status:200,contentType:"application/json",contentLength:body.length,chunks:(async function*(){
    yield body.subarray(0,20);yield body.subarray(20);
   })()};
  }};
  const events=[];
  assert.throws(()=>createInvestigationTransport({...options,mode:"production"}),/CLOSED/);
  const transport=createInvestigationTransport(options);
  const witnessed=(t,binding)=>{
   const f=encodeRequest("asen",t.ticket.ordinal,t.body),ordinal=t.ticket.ordinal;
   const r=exactReservation(f,t.body,scope,grant,"asen",ordinal,binding);
   return [f,{schema:"asen.t16.investigation.external-reserve-witness/v1",runId:scope.runId,workflowSha:scope.workflowSha,
    runAttempt:1,slot:"asen-"+ordinal,recordSha256:sha(Buffer.from(JSON.stringify(r)+"\n")),artifactId:String(ordinal),
    artifactSha256:"c".repeat(64)}];
  };
  const out=await transport.dispatch(...witnessed(turn,null));
  assert.equal(out.receipt.providerEnvelopeSha256,sha(body));
  assert.equal(out.receipt.projectionSha256,sha(out.projection));
  assert.notEqual(out.receipt.providerEnvelopeSha256,out.receipt.projectionSha256);
  assert.ok(!out.projection.includes("private-synthetic"));
  const event={toolCallId:call.id,toolName:"read",args:{path},content:[{type:"text",text:FILES[path]}],isError:false};
  const wire={assistant:{role:"assistant",tool_calls:[call]},tool:{role:"tool",tool_call_id:call.id,content:FILES[path]}};
  v.recordHttp(turn.ticket,{status:200,contentType:"application/json",bytes:body});
  v.recordNativeRead(event);v.bindNativeWire(wire);
  const prior=transport.bindNativeRead(event,wire),next=witnessed(v.beginTurn(),prior);
  await assert.rejects(transport.dispatch(...next),/CLOSED/);
  await assert.rejects(transport.dispatch(...next),/CLOSED/);
  assert.deepEqual(events,["POST","POST"]);
  assert.deepEqual(readdirSync(dir).sort(),["asen-1.attempt","asen-1.receipt","asen-2.attempt","asen-2.stopped"]);
  assert.equal(JSON.parse(readFileSync(join(dir,"asen-2.stopped"),"utf8")).status,302);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
