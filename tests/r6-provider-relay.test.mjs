import test from "node:test";
import assert from "node:assert/strict";
import {MODEL,LOCAL_MODEL,PROMPT,EXPECTED,MAX_RESPONSE,sha256,admitRequest,admitResponse,upstreamBody,
 createSingleRequestGate,simulatedResponse,startRelay,createNvidiaTransport} from "../scripts/r6-provider-relay.mjs";
import {buildProbe,admitCell} from "../scripts/r6-pi-modes.mjs";
const valid=()=>({model:LOCAL_MODEL,stream:true,messages:[{role:"system",content:"Contexto local que nunca sale"},{role:"user",content:PROMPT}]});

test("R6 acepta el único encargo y elimina por completo el contexto de la máquina",async()=>{
 assert.ok(admitRequest(valid()));
 assert.ok(admitRequest({...valid(),messages:[{role:"user",content:[{type:"text",text:PROMPT}]}]}));
 let sent;
 const gate=createSingleRequestGate(async body=>{sent=body;return simulatedResponse(body);});
 assert.equal((await gate.request(valid())).text,EXPECTED);
 assert.deepEqual(sent,upstreamBody());
 assert.equal(JSON.stringify(sent).includes("Contexto local"),false);
 assert.deepEqual(gate.receipt(),{phase:"complete",attempts:1,rejected:0,http:200,upstreamModel:MODEL,totalTokens:12,responseSha256:sha256(EXPECTED)});
});
test("R6 rechaza mensajes, herramientas, modelos y formatos fuera del contrato sin consumir",async()=>{
 for(const bad of [null,{}, {messages:{filter:"x"}},{...valid(),stream:false},{...valid(),model:"otro"},
  {...valid(),messages:[{role:"user",content:"dato ajeno"}]}, {...valid(),tools:[{name:"write"}]},
  {...valid(),messages:[...valid().messages,{role:"tool",content:"resultado"}]}]){
  let sends=0;const gate=createSingleRequestGate(async()=>{sends++;});
  assert.equal(await gate.request(bad),null);assert.equal(sends,0);assert.equal(gate.receipt().phase,"blocked");
 }
});
test("Una solicitud duplicada invalida evidencia incluso antes de finalizar la primera",async()=>{
 let release,sends=0;
 const gate=createSingleRequestGate(async body=>{sends++;await new Promise(r=>release=r);return simulatedResponse(body);});
 const pending=gate.request(valid());assert.equal(await gate.request(valid()),null);release();
 assert.equal(await pending,null);assert.equal(sends,1);assert.equal(gate.receipt().phase,"blocked");
});
test("El modelo, id de respuesta, salida y tokens no se inventan",async()=>{
 const good=await simulatedResponse(upstreamBody());
 assert.ok(admitResponse(good));
 for(const mutator of [
  r=>r.status=429,r=>r.body.model="otro",r=>r.body.choices[0].finish_reason="length",
  r=>r.body.choices[0].message.content="otro",r=>r.body.choices[0].message.tool_calls=[{}],
  r=>r.body.usage.total_tokens=null,r=>r.body.choices.push(r.body.choices[0])
 ]){
  const copy=structuredClone(good);mutator(copy);assert.equal(admitResponse(copy),null);
 }
});
test("El relé local transmite la respuesta y no repite consumo",async()=>{
 const relay=await startRelay(simulatedResponse);
 try{
  const c=Object.values(relay.models.providers)[0];
  const send=()=>fetch(c.baseUrl+"/chat/completions",{method:"POST",headers:{authorization:"Bearer "+c.apiKey,"content-type":"application/json"},body:JSON.stringify(valid())});
  const response=await send();assert.equal(response.status,200);assert.match(await response.text(),new RegExp(EXPECTED));
  assert.equal((await send()).status,502);assert.equal(relay.receipt().attempts,1);assert.equal(relay.receipt().phase,"blocked");
 }finally{await relay.close();}
});
test("NVIDIA exige condición explícita, usa destino fijo y no reintenta",async()=>{
 assert.throws(()=>createNvidiaTransport({secret:"falso",verifiedNoSurcharge:false}),/Coste/);
 assert.throws(()=>createNvidiaTransport({secret:"",verifiedNoSurcharge:true}),/Coste/);
 let sent=0;
 const transport=createNvidiaTransport({secret:"falso",verifiedNoSurcharge:true,fetcher:async(url,options)=>{
  sent++;assert.equal(url,"https://integrate.api.nvidia.com/v1/chat/completions");
  assert.equal(options.redirect,"error");assert.equal(options.headers.Authorization,"Bearer falso");
  assert.deepEqual(JSON.parse(options.body),upstreamBody());
  return new Response(JSON.stringify((await simulatedResponse(upstreamBody())).body),{headers:{"content-type":"application/json"}});
 }});
 await assert.rejects(transport({...upstreamBody(),model:"otro"}),/fuera/);assert.equal(sent,0);
 assert.equal((await transport(upstreamBody())).status,200);await assert.rejects(transport(upstreamBody()),/fuera/);assert.equal(sent,1);
});
test("El transporte rechaza respuesta excesiva sin recuperar ni registrar contenido",async()=>{
 const transport=createNvidiaTransport({secret:"falso",verifiedNoSurcharge:true,fetcher:async()=>new Response(" ".repeat(MAX_RESPONSE+1),{headers:{"content-type":"application/json"}})});
 assert.deepEqual(await transport(upstreamBody()),{status:200,body:null});
 await assert.rejects(transport(upstreamBody()),/fuera/);
});
test("Una celda exige resultado observable, origen, modelo, una petición, cierre y árbol intacto",()=>{
 const record={candidateSha:"a".repeat(40),platform:"linux",mode:"rpc",piVersion:"1.8.0",observation:{
 mode:"rpc",registered:true,modelConfirmed:true,agentStarts:1,agentEnds:1,toolStarts:0,shutdownObserved:true,textSha256:sha256(EXPECTED)},
 exitCode:0,signal:null,timedOut:false,treeUnchanged:true,modeObserved:true,
 relay:{phase:"complete",attempts:1,rejected:0,http:200,upstreamModel:MODEL,totalTokens:12,responseSha256:sha256(EXPECTED)}};
 assert.ok(admitCell(record));
 for(const patch of [{treeUnchanged:false},{modeObserved:false},{timedOut:true},{signal:"SIGTERM"},{exitCode:1},{piVersion:"1.6.0"},
  {observation:{...record.observation,agentStarts:2}},{observation:{...record.observation,toolStarts:1}},{observation:{...record.observation,textSha256:null}},
  {relay:{...record.relay,attempts:2}},{relay:{...record.relay,upstreamModel:"otro"}},{relay:{...record.relay,rejected:1}}])
  assert.equal(admitCell({...record,...patch}),false);
 assert.match(buildProbe({observation:"recibo",ready:"listo",ack:"ack",done:"fin"}),/setActiveTools\(\[\]\)/);
});

test("Matriz simulada admite exactamente 12 celdas del mismo SHA, nunca proveedor real",async()=>{
 const {summarizeMatrix}=await import("../scripts/r6-pi-matrix-report.mjs");
 const candidateSha="a".repeat(40),artifactSha256="b".repeat(64);
 const receipts=["linux","win32","darwin"].map(platform=>({schema:"asen.r6-pi-platform/v1",candidateSha,platform,piVersion:"1.8.0",
  syntheticOnly:true,realProviderRequests:0,globalFull:false,results:["tui","rpc","json","print"].map(mode=>({
   candidateSha,platform,mode,piVersion:"1.8.0",artifactSha256,simulated:true,realProviderRequests:0,globalFull:false,result:"PASS",
   observation:{mode,registered:true,modelConfirmed:true,agentStarts:1,agentEnds:1,toolStarts:0,shutdownObserved:true,textSha256:sha256(EXPECTED)},
   exitCode:0,signal:null,timedOut:false,treeUnchanged:true,modeObserved:true,
   relay:{phase:"complete",attempts:1,rejected:0,http:200,upstreamModel:MODEL,totalTokens:12,responseSha256:sha256(EXPECTED)}
  }))}));
 const result=summarizeMatrix(candidateSha,receipts);
 assert.equal(result.status,"PASS");assert.equal(result.cellsObserved,12);assert.equal(result.providerAccepted,false);
 assert.equal(result.globalFull,false);assert.equal(result.realProviderRequests,0);
 for(const mutate of [rows=>rows.pop(),rows=>rows[0].candidateSha="c".repeat(40),rows=>rows[1].platform="linux",
  rows=>rows[2].results[0].realProviderRequests=1,rows=>rows[2].results[0].artifactSha256="d".repeat(64),
  rows=>rows[1].results[0].observation.toolStarts=1]){
  const copy=structuredClone(receipts);mutate(copy);assert.equal(summarizeMatrix(candidateSha,copy).status,"INCOMPLETE");
 }
});

test("HTTP observado se conserva con JSON, tipo o lectura inválidos, pero no se admite respuesta",async()=>{
 for(const create of [
  ()=>new Response("{incompleto",{headers:{"content-type":"application/json"}}),
  ()=>new Response("texto",{headers:{"content-type":"text/plain"}}),
  ()=>new Response(new ReadableStream({start(c){c.error(Error("fallo"));}}),{headers:{"content-type":"application/json"}})
 ]){
  const transport=createNvidiaTransport({secret:"falso",verifiedNoSurcharge:true,fetcher:async()=>create()});
  const gate=createSingleRequestGate(transport);
  assert.equal(await gate.request(valid()),null);
  assert.equal(gate.receipt().http,200);
  assert.equal(gate.receipt().attempts,1);
  assert.equal(gate.receipt().phase,"blocked");
  assert.equal(gate.receipt().totalTokens,null);
 }
});
