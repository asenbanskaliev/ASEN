import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {createR4BoundedTransport} from "../scripts/r4-nvidia-bounded-transport.mjs";
import {R4_NVIDIA_CONTRACT as c} from "../scripts/r4-nvidia-request.mjs";

const id="call_asen_lab",sha256=createHash("sha256").update(c.content).digest("hex");
const proof=()=>({id,starts:1,successfulEnds:1,changedPaths:[c.path],observedSha256:sha256});
const upstream=(finish_reason,message)=>new Response(JSON.stringify({model:c.model,choices:[{index:0,finish_reason,message}]}),
 {headers:{"Content-Type":"application/json"}});
const proposal=()=>upstream("tool_calls",{role:"assistant",tool_calls:[{id,type:"function",
 function:{name:"write",arguments:JSON.stringify({path:c.path,content:c.content})}}]});
const final=()=>upstream("stop",{role:"assistant",content:c.finalText});

test("R4 envía dos cuerpos fijos; el segundo no copia el resultado ni la conversación de Pi",async()=>{
 const observed=[];
 const gateway=createR4BoundedTransport({transport:async(url,request)=>{
  assert.equal(url,c.endpoint);
  assert.equal(request.method,"POST");
  assert.equal(request.redirect,"error");
  assert.deepEqual(request.headers,{"Content-Type":"application/json",Accept:"application/json"});
  const body=JSON.parse(request.body);
  assert.equal(body.model,c.model);
  assert.equal(body.max_tokens,128);
  assert.equal(body.reasoning_budget,0);
  assert.equal(body.stream,false);
  observed.push(body);
  return observed.length===1?proposal():final();
 }});
 assert.deepEqual(await gateway.proposal(),{ok:true,toolCallId:id,path:c.path,content:c.content});
 assert.equal(observed.length,1);
 assert.deepEqual(await gateway.final(proof()),{ok:true});
 assert.equal(observed.length,2);
 assert.equal(observed[1].messages.at(-1).tool_call_id,id);
 assert.equal(observed[1].tool_choice,"none");
 assert.doesNotMatch(JSON.stringify(observed[1]),new RegExp(sha256,"u"));
 assert.equal(gateway.report().phase,"complete");
 assert.equal(gateway.report().attemptedTransportCalls,2);
 assert.equal((await gateway.final(proof())).ok,false);
 assert.equal(observed.length,2);
});

test("R4 no abre la continuación con prueba defectuosa y no reintenta errores",async()=>{
 for(const faulty of [{...proof(),starts:2},{...proof(),id:"otro"},{...proof(),observedSha256:"0".repeat(64)}]){
  let count=0;
  const gateway=createR4BoundedTransport({transport:async()=>{count++;return proposal();}});
  assert.equal((await gateway.proposal()).ok,true);
  assert.equal((await gateway.final(faulty)).ok,false);
  assert.equal((await gateway.final(proof())).ok,false);
  assert.equal(count,1);
 }
 for(const response of [new Response("",{status:429}),new Response("",{status:302}),
   new Response("x".repeat(65537),{headers:{"Content-Type":"application/json"}})]){
  let count=0;
  const gateway=createR4BoundedTransport({transport:async()=>{count++;return response;}});
  assert.equal((await gateway.proposal()).ok,false);
  assert.equal((await gateway.proposal()).ok,false);
  assert.equal(count,1);
 }
});

test("R4 cuenta la solicitud incierta y aborta ante una segunda simultánea",async()=>{
 let release,count=0;
 const gateway=createR4BoundedTransport({transport:async()=>{count++;return new Promise(resolve=>{release=resolve;});}});
 const first=gateway.proposal();
 assert.equal((await gateway.proposal()).ok,false);
 release(proposal());
 assert.equal((await first).ok,false);
 assert.equal(gateway.report().attemptedTransportCalls,1);
 assert.equal(count,1);
});

test("R4 no llama al transporte si ya está cancelado",async()=>{
 const abort=new AbortController();abort.abort();
 const gateway=createR4BoundedTransport({transport:()=>{throw Error("inesperado");},signal:abort.signal});
 assert.equal((await gateway.proposal()).reason,"aborted");
 assert.equal(gateway.report().attemptedTransportCalls,0);
});

test("R4 cancela la espera del transporte aunque ignore la señal y descarta la respuesta tardía",async()=>{
 const abort=new AbortController();let release,cancelled=0;
 const gateway=createR4BoundedTransport({signal:abort.signal,transport:()=>new Promise(resolve=>{release=resolve;})});
 const pending=gateway.proposal();
 abort.abort();
 assert.equal((await pending).reason,"aborted");
 release(new Response(new ReadableStream({cancel(){cancelled++;}}),{headers:{"Content-Type":"application/json"}}));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(cancelled,1);
 assert.equal(gateway.report().attemptedTransportCalls,1);
 assert.equal((await gateway.proposal()).ok,false);
});

test("R4 aplica los 30 segundos también al cuerpo bloqueado y cancela su lector",{timeout:5_000},async t=>{
 const deadline=new AbortController();let entered,cancelled=0;
 const reading=new Promise(resolve=>{entered=resolve;});
 t.mock.method(AbortSignal,"timeout",ms=>{assert.equal(ms,30_000);return deadline.signal;});
 // Sin precarga: pull sólo se ejecuta cuando el lector pide datos.
 const body=new ReadableStream({
  pull(){entered();return new Promise(()=>{});},cancel(){cancelled++;}
 },{highWaterMark:0});
 const gateway=createR4BoundedTransport({transport:async()=>new Response(body,{headers:{"Content-Type":"application/json"}})});
 const pending=gateway.proposal();
 await reading;
 assert.equal(body.locked,true,"La lectura debe estar en curso antes de cancelar");
 deadline.abort();
 assert.equal((await pending).reason,"aborted");
 assert.equal(cancelled,1);
 assert.equal(gateway.report().attemptedTransportCalls,1);
 assert.equal((await gateway.proposal()).ok,false);
});
