import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createAsenExtension} from "../extensions/asen.js";
import {renderNocturnoStatus} from "../src/runtime/ui/nocturno-status.js";
import {visibleWidth} from "../src/runtime/responsive-layout.js";
import {projectHostStatus} from "../src/runtime/ui/host-status-projection.js";

const empty={todos:[],agents:[],jobs:[]};
const inventory=()=>["asen-panel","asen-profiles","asen-changes-view","asen-changes"].map(name=>({name}));
const observed=projectHostStatus({model:{provider:"nvidia",id:"modelo"},getContextUsage:()=>({tokens:95,contextWindow:100,percent:95})});

test("la barra existente da prioridad a la alerta y al panel en terminal estrecho",()=>{
 const line=renderNocturnoStatus({...empty,hostStatus:observed},32,{readCommands:inventory});
 assert.match(line,/! ctx 95%/u);
 assert.match(line,/\/asen-panel/u);
 assert.doesNotMatch(line,/\/asen-(profiles|changes)/u);
 assert.ok(visibleWidth(line)<=32);
});

test("la vista ancha conserva estado y ofrece destinos observados; cambios es solo consulta",()=>{
 const line=renderNocturnoStatus({...empty,hostStatus:observed},250,{readCommands:inventory});
 assert.match(line,/ctx 95% error/u);
 assert.match(line,/\/asen-panel · \/asen-profiles · \/asen-changes-view$/u);
 assert.doesNotMatch(line,/\/asen-changes(?:\s|$)/u);
 assert.ok(visibleWidth(line)<=250);
});

test("sin inventario fiable no anuncia accesos ni inventa porcentajes",()=>{
 const snapshot={...empty,hostStatus:projectHostStatus({getContextUsage:()=>({tokens:null,contextWindow:100,percent:0})})};
 for(const readCommands of [()=>undefined,()=>[{name:"asen-changes"}],()=>{throw Error("Inventario caído");}]){
  const line=renderNocturnoStatus(snapshot,80,{readCommands});
  assert.doesNotMatch(line,/\/asen-|%/u);
  assert.match(line,/ctx \?/u);
 }
});

test("respeta columnas visibles y conserva rutas exactas en el cambio de diseño",()=>{
 for(const columns of [1,12,20,21,32,80,139,140,200]){
  const line=renderNocturnoStatus({...empty,changes:{branch:"修复-árbol-🚀".repeat(8),files:2}},columns,{readCommands:inventory});
  assert.ok(visibleWidth(line)<=columns,`${columns}: ${line}`);
  assert.equal(line.includes("/asen-panel"),columns>=21);
  assert.doesNotMatch(line,/\n|\r|\x1b/u);
 }
});

test("una observación repetida no redibuja; una alerta nueva sí y el cierre limpia el pie",async t=>{
 const cwd=await mkdtemp(join(tmpdir(),"asen-nocturno-status-"));
 t.after(()=>rm(cwd,{force:true,recursive:true,maxRetries:5}));
 const hooks=new Map<string,Array<(event:unknown,ctx:unknown)=>unknown>>();
 const output:Array<string|undefined>=[];
 createAsenExtension({homeDir:()=>cwd,enableAgentRuntime:false,enableTodoRuntime:false,
  enableWorkspaceRuntime:false,enableMemoryRuntime:false})({
  getCommands:inventory,
  registerCommand(){},
  on(name,handler){hooks.set(name,[...(hooks.get(name)??[]),handler]);}
 });
 let tokens=15;
 const ctx={cwd,mode:"tui",hasUI:true,sessionManager:{getSessionId:()=>"nocturno-status"},
  model:{provider:"nvidia",id:"modelo"},
  getContextUsage:()=>({tokens,contextWindow:100,percent:tokens}),
  ui:{setStatus(key:string,text:string|undefined){if(key==="asen:host")output.push(text);}}};
 const fire=async(name:string)=>{for(const handler of hooks.get(name)??[])await handler({},ctx);};
 try{
  await fire("model_select");
  await fire("thinking_level_select");
  assert.equal(output.length,1);
  assert.match(output[0]??"",/ctx 15%/u);
  tokens=95;
  await fire("model_select");
  assert.equal(output.length,2);
  assert.match(output[1]??"",/ctx 95%/u);
 }finally{await fire("session_shutdown");}
 assert.deepEqual(output.slice(2),[undefined]);
});

test("el panel local sigue visible aunque no se consulte inventario en estrecho",()=>{
 let reads=0;
 const readCommands=()=>{reads++;throw Error("Inventario no necesario");};
 assert.match(renderNocturnoStatus(empty,80,{ownPanel:true,readCommands}),/\/asen-panel/u);
 assert.equal(reads,0);
});

test("El pie de Mando editorial no repite Panel y conserva los avisos",()=>{
 const base={agents:[],todos:[],jobs:[]};
 const options={commandBarAtTop:true,panelInHeader:true,ownPanel:true};
 assert.equal(renderNocturnoStatus(base,58,options),"");
 assert.match(renderNocturnoStatus({...base,activityUnavailable:true},58,options),/actividad no disponible/u);
 assert.equal(renderNocturnoStatus(base,58,{...options,panelInHeader:false}),"/asen-panel");
});
