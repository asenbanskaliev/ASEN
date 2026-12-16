import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createR4NvidiaExchange} from "../scripts/r4-nvidia-exchange.mjs";
import {R4_NVIDIA_CONTRACT as C} from "../scripts/r4-nvidia-request.mjs";

const id="call_fixture_r4";
const delivered=(choice,status=200)=>({status,contentType:"application/json",
 body:Buffer.from(JSON.stringify({model:C.model,choices:[{index:0,...choice}]}))});
const proposal=(callId=id)=>delivered({finish_reason:"tool_calls",message:{role:"assistant",tool_calls:[
 {id:callId,type:"function",function:{name:"write",arguments:JSON.stringify({path:C.path,content:C.content})}}
]}});
const closed=()=>delivered({finish_reason:"stop",message:{role:"assistant",content:C.finalText}});
const proof=(callId=id)=>({id:callId,starts:1,successfulEnds:1,changedPaths:[C.path],
 observedSha256:createHash("sha256").update(C.content).digest("hex")});
const runProposal=(x)=>x.acceptProposal(x.reserveProposal().ticket,proposal());

test("R4 sólo reserva el cierre tras recibir la llamada y la escritura idénticas",()=>{
 const x=createR4NvidiaExchange(),initial=x.reserveProposal();
 assert.equal(initial.ok,true);
 assert.equal(initial.request.method,"POST");
 assert.equal(x.receipt().reservedRequests,1);
 assert.deepEqual(x.acceptProposal(initial.ticket,proposal()),{ok:true,toolCallId:id,path:C.path,content:C.content});
 const final=x.reserveFinal(proof());
 assert.equal(final.ok,true);
 assert.equal(final.request.body.messages.at(-1).tool_call_id,id);
 assert.equal(x.receipt().reservedRequests,2);
 assert.deepEqual(x.acceptFinal(final.ticket,closed()),{ok:true});
 const receipt=x.receipt();
 assert.equal(receipt.phase,"complete");
 assert.equal(receipt.realProviderRequests,0);
 assert.equal(receipt.durableReservation,false);
 assert.equal(receipt.globalFull,false);
 assert.doesNotMatch(JSON.stringify(receipt),/call_fixture_r4/);
 assert.equal(x.reserveProposal().ok,false);
 assert.deepEqual(x.receipt(),receipt);
});

test("R4 no admite otra propuesta, incluso antes de la primera respuesta",()=>{
 const x=createR4NvidiaExchange(),first=x.reserveProposal();
 assert.equal(x.reserveProposal().ok,false);
 assert.equal(x.acceptProposal(first.ticket,proposal()).ok,false);
 assert.equal(x.receipt().reservedRequests,1);
 assert.equal(x.receipt().phase,"blocked");
});

test("R4 rechaza tickets ajenos y un cierre sin la escritura registrada",()=>{
 const x=createR4NvidiaExchange(),y=createR4NvidiaExchange();
 x.reserveProposal();
 assert.equal(x.acceptProposal(y.reserveProposal().ticket,proposal()).ok,false);
 assert.equal(x.receipt().reservedRequests,1);
 for(const witness of [null,proof("call_ajena"),{...proof(),starts:2},{...proof(),successfulEnds:0}]){
  const z=createR4NvidiaExchange();
  assert.ok(runProposal(z).ok);
  assert.equal(z.reserveFinal(witness).ok,false);
  assert.equal(z.reserveFinal(proof()).ok,false);
  assert.equal(z.receipt().reservedRequests,1);
 }
});

test("R4 consume la reserva y no permite reintentos ante fallo, aborto o respuesta tardía",()=>{
 for(const phase of ["proposal","final"]){
  const x=createR4NvidiaExchange();
  if(phase==="final")assert.ok(runProposal(x).ok);
  const pending=phase==="proposal"?x.reserveProposal():x.reserveFinal(proof());
  x.abort();
  const result=phase==="proposal"?x.acceptProposal(pending.ticket,proposal()):x.acceptFinal(pending.ticket,closed());
  assert.equal(result.ok,false);
  assert.equal(x.receipt().reservedRequests,phase==="proposal"?1:2);
 }
 const x=createR4NvidiaExchange(),p=x.reserveProposal();
 assert.equal(x.acceptProposal(p.ticket,{status:429}).ok,false);
 assert.equal(x.reserveProposal().ok,false);
 assert.equal(x.receipt().reservedRequests,1);
});

test("R4 no acepta dos reservas de cierre ni un ticket de propuesta para el cierre",()=>{
 let x=createR4NvidiaExchange(),p=x.reserveProposal();
 assert.ok(x.acceptProposal(p.ticket,proposal()).ok);
 let f=x.reserveFinal(proof());
 assert.ok(f.ok);
 assert.equal(x.acceptFinal(p.ticket,closed()).ok,false);
 assert.equal(x.acceptFinal(f.ticket,closed()).ok,false);
 x=createR4NvidiaExchange();
 assert.ok(runProposal(x).ok);
 f=x.reserveFinal(proof());
 assert.ok(f.ok);
 assert.equal(x.reserveFinal(proof()).ok,false);
 assert.equal(x.acceptFinal(f.ticket,closed()).ok,false);
 assert.equal(x.receipt().reservedRequests,2);
});

test("R4 no ejecuta getters y la reentrada no consigue una reserva adicional",()=>{
 let x=createR4NvidiaExchange();
 assert.ok(runProposal(x).ok);
 let reads=0;
 const trap={...proof(),get id(){reads++;return id;}};
 assert.equal(x.reserveFinal(trap).ok,false);
 assert.equal(reads,0);
 assert.equal(x.receipt().reservedRequests,1);
 x=createR4NvidiaExchange();
 assert.ok(runProposal(x).ok);
 let inner;
 const proxied=new Proxy(proof(),{ownKeys(target){inner=x.reserveFinal(proof());return Reflect.ownKeys(target);}});
 assert.equal(x.reserveFinal(proxied).ok,false);
 assert.equal(inner.ok,false);
 assert.equal(x.receipt().reservedRequests,1);
 const y=createR4NvidiaExchange(),p=y.reserveProposal();
 assert.equal(Object.isFrozen(p.request.body.messages[0]),true);
 assert.equal(y.acceptProposal(p.ticket,{get status(){y.abort();return 200;}}).ok,false);
 assert.equal(y.receipt().phase,"blocked");
});

test("R4 no ejecuta propiedades del comprobante anidado ni admite claves extra invisibles",()=>{
 const x=createR4NvidiaExchange();
 assert.ok(runProposal(x).ok);
 let reads=0;
 const changedPaths=[C.path];
 Object.defineProperty(changedPaths,"0",{get(){reads++;return C.path;}});
 assert.equal(x.reserveFinal({...proof(),changedPaths}).ok,false);
 assert.equal(reads,0);
 const y=createR4NvidiaExchange();
 assert.ok(runProposal(y).ok);
 assert.equal(y.reserveFinal({...proof(),[Symbol("oculto")]:true}).ok,false);
});
