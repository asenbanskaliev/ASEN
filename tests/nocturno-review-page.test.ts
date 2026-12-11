import test from "node:test";
import assert from "node:assert/strict";
import {visibleWidth} from "@earendil-works/pi-tui";
import {createNocturnoReviewPage,projectNocturnoReview} from "../src/runtime/ui/nocturno-review-page.js";
import type {AsenPanelSnapshot} from "../src/runtime/ui/ide-panel.js";
import {createNativeWorkPanel} from "../src/runtime/ui/native-work-panel.js";

const at="2026-12-10T12:05:00.000Z",identity={sessionId:"prueba",projectId:"/proyecto"};
const todo:AsenPanelSnapshot["todos"][number]={taskId:"t1",title:"Revisar el candidato",events:[],
 plan:{role:"reviewer",skillPaths:[],candidateRevision:"a".repeat(40)},
 current:{...identity,taskId:"t1",revision:2,state:"blocked",at,reason:"Linked review result requires explicit user acceptance"}};
const agent:AsenPanelSnapshot["agents"][number]={id:"a1",role:"reviewer",owner:{kind:"user",id:"u"},state:"completed",createdAt:at,updatedAt:at,
 summary:JSON.stringify({verdict:"fail",evidence:['Falta validar el caso "vacío".']}),...identity};
const link={...identity,agentId:agent.id,taskId:todo.taskId,createdAt:at};
const snapshot:AsenPanelSnapshot={todos:[todo],todosObserved:true,agents:[agent],jobs:[]};

test("La proyección vincula un único informe del ámbito y separa dictamen declarado y aceptación",()=>{
 const view=projectNocturnoReview(snapshot,identity,[link]);
 assert.equal(view.pending,1);
 assert.equal(view.items[0]?.verdict,"fail");
 assert.deepEqual(view.items[0]?.evidence,['Falta validar el caso "vacío".']);
 assert.equal(view.items[0]?.candidate,"a".repeat(40));
 for(const links of [undefined,[],[{...link,sessionId:"otra"}],[link,{...link,agentId:"a2"}]]){
  assert.equal(projectNocturnoReview(snapshot,identity,links).items[0]?.verdict,undefined);
 }
 for(const changed of [{...agent,projectId:"/otro"},{...agent,role:"worker"},{...agent,summary:'{"verdict":"pass","evidence":["\\u001b[31m NO"]}'}]){
  assert.equal(projectNocturnoReview({...snapshot,agents:[changed]},identity,[link]).items[0]?.evidence,undefined);
 }
 assert.equal(projectNocturnoReview({...snapshot,activityUnavailable:true},identity,[link]).pending,undefined);
 assert.deepEqual(projectNocturnoReview({...snapshot,activityUnavailable:true},identity,[link]).items,[]);
});

test("Página completa y fluida: clic, teclado, retorno y rechazo de contexto obsoleto",()=>{
 let rows=18,closed=0,current=true;
 const page=createNocturnoReviewPage(projectNocturnoReview(snapshot,identity,[link]),{
  rows:()=>rows,current:()=>current,redraw(){},close:()=>closed++,
  theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},keys:{matches:(data,key)=>data==="\r"&&key==="tui.select.confirm"},
 });
 const fit=(width:number)=>{
  const frame=page.render(width);
  assert.equal(frame.length,rows);
  assert.ok(frame.every(line=>visibleWidth(line)===width));
  return frame;
 };
 const frame=fit(120),y=frame.findIndex(l=>l.includes("Revisar el candidato"));
 assert.ok(y>0);
 const mouse={x:3,y,screenX:3,screenY:y,width:120,height:18,button:"left",shift:false,alt:false,ctrl:false} as const;
 page.handleMouse({...mouse,type:"press"});
 assert.doesNotMatch(fit(120).join("\n"),/Falta validar/u);
 page.handleMouse({...mouse,type:"drag"});
 assert.doesNotMatch(fit(120).join("\n"),/Falta validar/u);
 page.handleMouse({...mouse,type:"click"});
 assert.match(fit(120).join("\n"),/Falta validar/u);
 rows=14;
 const narrow=fit(42).join("\n");
 assert.match(narrow,/Dictamen declarado: desfavorable/u);
 assert.match(narrow,/Hallazgos declarados/u);
 page.handleInput("\x1b");
 assert.doesNotMatch(fit(42).join("\n"),/Falta validar/u);
 page.handleInput("\r");
 assert.match(fit(42).join("\n"),/Falta validar/u);
 current=false;
 assert.doesNotMatch(fit(42).join("\n"),/Falta validar|Revisar el candidato/u);
 page.handleInput("\r");
 assert.equal(closed,1);
});

test("El panel abre la página sólo con Intro sobre Revisión o un clic completo",()=>{
 let opened=0;
 const newPanel=()=>createNativeWorkPanel(snapshot,{
  requestRender(){},close(){},openReview(){opened++;},terminalRows:()=>40,pointer:true,
 });
 const panel=newPanel();
 const y=panel.render(105).findIndex(line=>line.includes("Abrir Revisión"));
 assert.ok(y>0);
 const mouse={x:4,y,screenX:4,screenY:y,width:105,height:36,button:"left",shift:false,alt:false,ctrl:false} as const;
 assert.equal(panel.handleMouse({...mouse,type:"press"})?.handled,true);
 assert.equal(opened,0);
 assert.equal(panel.handleMouse({...mouse,type:"drag"}),undefined);
 assert.equal(opened,0);
 panel.handleMouse({...mouse,type:"click"});
 panel.handleMouse({...mouse,type:"click"});
 assert.equal(opened,1);
 const keys=newPanel();
 for(let i=0;i<4;i++)keys.handleInput("\t");
 assert.match(keys.render(105)[0]!,/REVIEW/u);
 keys.handleInput("\r");
 assert.equal(opened,2);
});

test("Desacuerdo visible sólo entre dictámenes vinculados al mismo SHA; no equivale a aceptación",()=>{
 const make=(key:string,revision:string,role:"reviewer"|"verifier")=>({
  ...todo,taskId:key, title:"Resultado "+key,
  plan:{...todo.plan!,role,candidateRevision:revision},current:{...todo.current,taskId:key},
 });
 const sha="a".repeat(40),other="b".repeat(40);
 const tasks=[todo,make("t2",sha,"verifier"),make("t3",sha,"reviewer"),make("t4",other,"reviewer")];
 const pass={...agent,id:"a2",role:"verifier" as const,summary:JSON.stringify({verdict:"pass",evidence:["Recibo localizado"]})};
 const independent={...agent,id:"a4",summary:pass.summary};
 const links=[link,{...link,taskId:"t2",agentId:"a2"},{...link,taskId:"t4",agentId:"a4"}];
 const extended={...snapshot,todos:tasks,agents:[agent,pass,independent]};
 const view=projectNocturnoReview(extended,identity,links);
 assert.deepEqual(view.candidates.get(sha),{pass:1,fail:1,missing:1});
 assert.deepEqual(view.candidates.get(other),{pass:1,fail:0,missing:0});
 assert.deepEqual(projectNocturnoReview({...extended,agents:[agent,pass,pass,independent]},identity,links).candidates.get(sha),{pass:0,fail:1,missing:2});
 assert.deepEqual(projectNocturnoReview(extended,identity,[...links,{...link,taskId:"t3"}]).candidates.get(sha),{pass:1,fail:0,missing:2});

 const page=createNocturnoReviewPage(view,{
  rows:()=>18,current:()=>true,redraw(){},close(){},
  theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},keys:{matches:(data,key)=>data==="\r"&&key==="tui.select.confirm"},
 });
 const frame=(width:number)=>page.render(width).join("\n");
 for(const width of [160,105]){
  const overview=frame(width);
  assert.match(overview,/Desacuerdo declarado/u);
  assert.match(overview,/1 resultado sin evidencia vinculada/u);
  assert.ok(overview.indexOf("Desacuerdo declarado")<overview.indexOf(sha));
 }
 for(const width of [58,42]){
  assert.match(frame(width),/Desacuerdo declarado/u);
  page.handleInput("\r");
  assert.match(frame(width),/Recibo y aceptación: no verificados/u);
  page.handleInput("\x1b");
 }
 for(let i=0;i<3;i++)page.handleInput("\x1b[B");
 assert.match(frame(105),/Dictamen favorable declarado/u);
 assert.doesNotMatch(frame(105),/Desacuerdo declarado/u);
});

test("El detalle explica la espera registrada sin inventar riesgo, pruebas o aceptación",()=>{
 const detail=(task:typeof todo,width:number)=>{
  const page=createNocturnoReviewPage(projectNocturnoReview({...snapshot,todos:[task]},identity,[link]),{
   rows:()=>18,current:()=>true,redraw(){},close(){},
   theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},keys:{matches:(data,key)=>data==="\r"&&key==="tui.select.confirm"},
  });
  page.render(width);
  page.handleInput("\r");
  return page.render(width).join("\n");
 };
 for(const width of [42,80,120]){
  const blocked=detail(todo,width);
  assert.match(blocked,/Pendiente de aceptación explícita/u);
  assert.match(blocked,/Finalidad: revisar el candidato/u);
  assert.doesNotMatch(blocked,/pruebas obligatorias|autorizado/u);
  const {reason:_,...current}=todo.current;
  const completed=detail({...todo,plan:{...todo.plan!,role:"verifier"},current:{...current,state:"succeeded"}},width);
  assert.match(completed,/Finalidad: verificar el candidato/u);
  assert.doesNotMatch(completed,/Pendiente de aceptación explícita/u);
 }
 const other=detail({...todo,current:{...todo.current,reason:"Motivo distinto y no reconocido"}},105);
 assert.doesNotMatch(other,/Motivo distinto|Pendiente de aceptación explícita/u);
});

test("una revisión parcial no parece favorable por dejar fuera un dictamen adverso",()=>{
 const todos=Array.from({length:41},(_,i)=>({...todo,taskId:"t:"+i,current:{...todo.current,taskId:"t:"+i}}));
 const agents=todos.map((_,i)=>({...agent,id:"a:"+i,summary:JSON.stringify({verdict:i===40?"fail":"pass",evidence:["Ejemplo"]})}));
 const links=todos.map((row,i)=>({...link,taskId:row.taskId,agentId:agents[i]!.id}));
 for(const [subset,expected] of [
  [todos,/Resumen no concluyente/u],[[...todos].reverse(),/Desacuerdo declarado/u],[todos.slice(0,40),/Dictamen favorable declarado/u],
 ] as const){
  const page=createNocturnoReviewPage(projectNocturnoReview({...snapshot,todos:subset,agents},identity,links),{
   rows:()=>18,current:()=>true,redraw(){},close(){},theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},keys:{matches:()=>false},
  });
  for(const width of [42,80,120])assert.match(page.render(width)[1]??"",expected);
 }
});
