import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createR4RepeatableBroker,createR4RepeatableHttps} from "../scripts/r4-repeatable-broker.mjs";
import {buildR4NvidiaFirstRequest,buildR4NvidiaFinalRequest,R4_NVIDIA_CONTRACT as c} from "../scripts/r4-nvidia-request.mjs";
const id="real_tool_123",first=JSON.stringify(buildR4NvidiaFirstRequest().body);
const final=JSON.stringify(buildR4NvidiaFinalRequest({id,starts:1,successfulEnds:1,changedPaths:[c.path],
 observedSha256:createHash("sha256").update(c.content).digest("hex")}).body);
const answer=(proposal,model=c.model)=>({status:200,contentType:"application/json",body:Buffer.from(JSON.stringify({
 model,usage:{total_tokens:13},choices:[{index:0,finish_reason:proposal?"tool_calls":"stop",message:proposal?
  {role:"assistant",tool_calls:[{id,type:"function",function:{name:"write",arguments:JSON.stringify({path:c.path,content:c.content})}}]}:
  {role:"assistant",content:c.finalText}}]}))});
function fixture(send,verifyWrite=()=>true){
 let calls=0;
 const broker=createR4RepeatableBroker({send:async r=>{calls++;return send(r,calls);},verifyWrite});
 return {broker,count:()=>calls};
}
test("cada ensayo tiene dos solicitudes exactas y un recibo propio",async()=>{
 for(let i=0;i<2;i++){
  const {broker,count}=fixture((_r,n)=>answer(n===1));
  assert.equal((await broker.request(first)).status,200);
  assert.equal((await broker.request(final)).status,200);
  assert.equal(broker.summary().phase,"complete");
  assert.deepEqual(broker.summary().observations.map(o=>o.totalTokens),[13,13]);
  assert.equal((await broker.request(first)).status,502);
  assert.equal(count(),2);
 }
});
test("no envía contenido libre ni continuación prematura",async()=>{
 for(const bad of [final,first.replace(c.content,"archivo ajeno")]){
  const {broker,count}=fixture(()=>answer(true));
  assert.equal((await broker.request(bad)).status,502);
  assert.equal(count(),0);
 }
});
test("sin escritura observada no sale la segunda solicitud",async()=>{
 const {broker,count}=fixture(()=>answer(true),()=>false);
 await broker.request(first);
 assert.equal((await broker.request(final)).status,502);
 assert.equal(count(),1);
});
test("el error de proveedor y el modelo no exacto no se repiten",async()=>{
 for(const response of [{status:429},{status:503},answer(true,"otro-modelo")]){
  const {broker,count}=fixture(()=>response);
  assert.equal((await broker.request(first)).status,502);
  assert.equal((await broker.request(first)).status,502);
  assert.equal(count(),1);
 }
});
test("las peticiones concurrentes se bloquean antes de otra salida",async()=>{
 let release;
 const {broker,count}=fixture(()=>new Promise(r=>{release=r;}));
 const pending=broker.request(first);
 assert.equal((await broker.request(first)).status,502);
 release(answer(true));
 assert.equal((await pending).status,502);
 assert.equal(count(),1);
});
test("el transporte sólo usa destino fijo, sin redirección y con credencial confinada",async()=>{
 let count=0;
 const send=createR4RepeatableHttps("clave-ficticia",async(url,options)=>{
  count++;assert.equal(url,c.endpoint);assert.equal(options.redirect,"error");
  assert.equal(options.headers.Authorization,"Bearer clave-ficticia");
  assert.equal(options.body,first);
  return new Response(answer(true).body,{headers:{"Content-Type":"application/json"}});
 });
 await assert.rejects(send({...buildR4NvidiaFirstRequest(),url:"https://otro.example"}));
 assert.equal(count,0);
 assert.equal((await send(buildR4NvidiaFirstRequest())).status,200);
 assert.equal(count,1);
});
test("conservar el HTTP recibido cuando falla el cuerpo, sin reiterar",async()=>{
 const cases=[
  [200,()=>new Response(new Uint8Array(65_537),{status:200})],
  [200,()=>new Response(null,{status:200})],
  [200,()=>new Response(new ReadableStream({pull(controller){controller.error(Error("lectura ficticia"));}}),{status:200})],
  [429,()=>new Response(new ReadableStream({cancel(){throw Error("cancelación ficticia");}}),{status:429})]
 ];
 for(const [status,response] of cases){
  let count=0;
  const send=createR4RepeatableHttps("ficticia",async()=>{count++;return response();});
  const {broker}=fixture(send);
  assert.equal((await broker.request(first)).status,502);
  assert.equal((await broker.request(first)).status,502);
  assert.equal(count,1);
  assert.deepEqual(broker.summary().observations,[{phase:"proposal",http:status,validated:false,totalTokens:null}]);
 }
});
test("conservar ambos HTTP si falla el cuerpo de la continuación",async()=>{
 let count=0;
 const send=createR4RepeatableHttps("ficticia",async()=>new Response(++count===1?answer(true).body:null,
  {headers:{"Content-Type":"application/json"}}));
 const {broker}=fixture(send);
 assert.equal((await broker.request(first)).status,200);
 assert.equal((await broker.request(final)).status,502);
 assert.equal((await broker.request(final)).status,502);
 assert.equal(count,2);
 assert.deepEqual(broker.summary().observations,[{phase:"proposal",http:200,validated:true,totalTokens:13},
  {phase:"final",http:200,validated:false,totalTokens:null}]);
});

import {summarizeRepeatable} from "../scripts/r4-repeatable-live-summary.mjs";
test("no atribuir PASS real sin el recibo del agente y las dos respuestas verificadas",()=>{
 const sha="a".repeat(40),h=createHash("sha256").update(c.content).digest("hex");
 const primary="asen-r4-fixture/primary",alternative="asen-r4-fixture/alternative";
 const r={status:"PASS",schema:"asen.r4.model-fallback/v1",providerMode:"host-transport-unverified",providerCredential:"loopback-only",
  problems:[],cleanup:"removed",launch:{piVersion:"1.8.0"},repo:{baseRevision:sha,headAfter:sha,cleanBefore:true,cleanAfter:true},
  controlledFailure:{primary429:1,alternativeRequests:2,writeOffered:1,finalResponses:1,rejected:0},
  providerExchange:{schema:"asen.r4.exchange-host-unverified/v1",phase:"complete",attemptedTransportCalls:2,reservedRequests:2,
   reason:null,realProviderRequests:null,durableReservation:false},
  attempts:[{kind:"primary",modelConfirmed:true,effectiveModel:primary,providerAttemptObserved:true},
   {kind:"fallback",modelConfirmed:true,effectiveModel:alternative}],
  switch:{primaryCategory:"rate_limit",switches:[{from:primary,to:alternative,category:"rate_limit"}],
   consents:[{to:alternative,approved:true}]},dispatch:{ok:true},process:{writeStarts:1,writeEnds:1,writeErrors:0,toolErrors:0},
  write:{path:c.path,native:{rpcMatched:true,attributionMatched:true},headPinned:true,exactScope:true,exactBytes:true,
   changedPaths:[c.path],expectedSha256:h,observedSha256:h}};
 const b={phase:"complete",attempts:2,observations:[{http:200,validated:true,totalTokens:5},{http:200,validated:true,totalTokens:7}]};
 assert.equal(summarizeRepeatable(r,b,sha,0,true,"7").status,"PASS");
 assert.equal(summarizeRepeatable({...r,repo:{...r.repo,cleanAfter:false}},b,sha,0,true,"7").status,"FAIL");
 assert.equal(summarizeRepeatable(r,{...b,observations:b.observations.slice(0,1)},sha,0,true,"7").status,"FAIL");
 assert.equal(summarizeRepeatable(r,b,sha,0,false,"7").attemptedRealProviderRequests,0);
});
