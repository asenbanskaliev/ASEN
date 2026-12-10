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
