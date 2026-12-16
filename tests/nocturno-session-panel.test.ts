import assert from "node:assert/strict";
import test from "node:test";
import {projectHostStatus} from "../src/runtime/ui/host-status-projection.js";
import {parseT11Chrome} from "../src/runtime/ui/t11-chrome-settings.js";
import {projectNocturnoSessionUsage,projectNocturnoFooterAttention,renderNocturnoFooterSignals,renderNocturnoSessionDetail,renderNocturnoSessionRail}
 from "../src/runtime/ui/nocturno-session-panel.js";

test("Uso del panel abarca mensajes, herramientas, compactación y uso asentado sin leer texto",()=>{
 const usage={input:2,output:1,cacheRead:2,cacheWrite:0,cost:{total:.001}};
 const entries=[
  {type:"message",message:{role:"assistant",usage,get content():never{return assert.fail("no leer mensajes");}}},
  {type:"message",message:{role:"toolResult",usage}},
  {type:"branch_summary",usage},{type:"compaction",usage},{type:"usage",usage},
 ];
 assert.deepEqual(projectNocturnoSessionUsage(entries),
  {input:10,output:5,cacheRead:10,cacheWrite:0,partial:false,reportedUsd:.005,latestCacheHit:50});
 const partial=projectNocturnoSessionUsage([...entries,{type:"message",message:{role:"assistant"}}]);
 assert.equal(partial?.partial,true);
 assert.equal(partial?.reportedUsd,null);
 assert.equal(projectNocturnoSessionUsage([]),undefined);
 assert.equal(projectNocturnoSessionUsage(new Array(20_001)),undefined);
});

test("El detalle conserva identidad y contexto, sin presentar coste no observado",()=>{
 const facts={project:"/tmp/demo",branch:"tema-a",name:"Diseño",permission:"yolo",contextWindow:128000,
  host:projectHostStatus({model:{provider:"p",id:"m"},getContextUsage:()=>({tokens:1024,contextWindow:128000,percent:.8})},
   {role:"assistant",provider:"q",responseModel:"n"})};
 assert.deepEqual(renderNocturnoSessionRail(facts,50),["SESIÓN · tema-a","  p/m · Ctx 1%"]);
 assert.deepEqual(renderNocturnoSessionRail(facts,50,true),["SESIÓN · tema-a"]);
 const detail=renderNocturnoSessionDetail(facts,60).join("\n");
 for(const info of ["/tmp/demo","Diseño","tema-a","yolo","p/m","q/n","1% · 1K/128K","Uso de sesión: no observado"])
  assert.ok(detail.includes(info),info);
 assert.doesNotMatch(detail,/USD|Coste/u);
});

test("La ventana de Sesión abrevia miles y millones, sin fingir contexto conocido",()=>{
 for(const [window,label] of [[999,"999"],[1000,"1K"],[1_000_000,"1M"],[1_200_000,"1,2M"]] as const){
  assert.ok(renderNocturnoSessionDetail({project:"Demo",contextWindow:window},38).includes("Contexto: ?/"+label));
 }
 for(const invalid of [undefined,0,NaN,Infinity,-128_000,128_000.1]){
  const facts={project:"Demo",...(invalid===undefined?{}:{contextWindow:invalid})};
  assert.ok(renderNocturnoSessionDetail(facts,38).includes("Contexto: ?"));
 }
});

test("El pie trasladado deja avisos propios y ajenos, sin recuperar métricas debajo del editor",()=>{
 assert.deepEqual(renderNocturnoFooterSignals("",new Map(),105),[]);
 assert.deepEqual(renderNocturnoFooterSignals("! hijos ? · modo YOLO",new Map([
  ["asen:host","estado interno"],["otra","\x1b[31mAVISO externo\x1b[0m"],["terceros","Tarea esperando"],
 ]),60),["! hijos ? · modo YOLO","AVISO externo","Tarea esperando"]);
});

test("La preferencia nativa sigue siendo reversible y valida archivos de la versión anterior",()=>{
 assert.deepEqual(parseT11Chrome({schema:1,header:"split",surface:"transparent"}),{header:"split",surface:"transparent"});
 assert.deepEqual(parseT11Chrome({schema:1,header:"top",surface:"transparent",footer:"native"}),
  {header:"top",surface:"transparent",footer:"native"});
 assert.equal(parseT11Chrome({schema:1,header:"top",surface:"transparent",footer:"invalido"}),undefined);
});

test("Un diagnóstico de disponibilidad no deja ruido debajo del editor; permiso y bloqueo reales sí",()=>{
 const empty={todos:[],agents:[],jobs:[],agentFlowUnavailable:true};
 assert.equal(projectNocturnoFooterAttention(empty,{childUnavailable:true}),"");
 assert.equal(projectNocturnoFooterAttention({...empty,activityUnavailable:true,permission:"YOLO"},{childBlocked:4}),
  "modo YOLO");
 assert.equal(projectNocturnoFooterAttention({...empty,review:{pending:1},agentFlowUnavailable:false},{childBlocked:2,childUnavailable:false}),
  "! 1 por revisar · ! 2 hijos bloqueados");
 assert.equal(projectNocturnoFooterAttention({...empty,review:{pending:1}},{childBlocked:2,childUnavailable:true}),
  "! 1 por revisar");
});

test("Un resumen sin medición vuelve parciales los totales y oculta el coste",()=>{
 const observed={type:"message",message:{role:"assistant",usage:{input:7,output:4,cacheRead:2,cacheWrite:0,cost:{total:.001}}}};
 for(const type of ["compaction","branch_summary"]){
  const entries=[observed,{type}];
  const usage=projectNocturnoSessionUsage(entries);
  assert.equal(usage?.partial,true);
  assert.equal(usage?.reportedUsd,null);
  assert.equal(usage?.input,7);
  const detail=renderNocturnoSessionDetail({project:"/tmp/demo",entries},110).join("\n");
  assert.match(detail,/Uso observado \(parcial\)/u);
  assert.doesNotMatch(detail,/USD|Coste/u);
 }
 const ordinary=projectNocturnoSessionUsage([observed,{type:"message",message:{role:"user"}},
  {type:"message",message:{role:"toolResult"}}]);
 assert.equal(ordinary?.partial,false);
 assert.equal(ordinary?.reportedUsd,.001);
});
