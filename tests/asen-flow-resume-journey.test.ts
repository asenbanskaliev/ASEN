import assert from "node:assert/strict";
import test from "node:test";
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createPiExtension} from "../extensions/asen.js";
import {AgentNotificationJournal} from "../src/runtime/agents/agent-notification-journal.js";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";
import {selectSkills} from "../src/skills/registry.js";

async function eventually(predicate:()=>boolean|Promise<boolean>,label:string){
 const end=Date.now()+10_000;
 while(Date.now()<end){
  if(await predicate())return;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.fail("No se observó: "+label);
}
function barrier(){
 let release!:()=>void;
 const wait=new Promise<void>(resolve=>{release=resolve;});
 return {wait,release};
}

test("E2B: la sucesora espera ambas lecturas y el padre reabierto no repite entregas", {timeout:45_000},async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),"asen-e2b-reanudacion-")));
 const home=join(root,"home"),repo=join(root,"proyecto");
 const first=barrier(),second=barrier(),close:Array<()=>Promise<void>>=[];
 t.after(async()=>{
  first.release();second.release();
  try{for(const shutdown of close.reverse())await shutdown();}
  finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
 await Promise.all([mkdir(home),mkdir(repo)]);
 const identity={sessionId:"recorrido-e2b",projectId:await realpath(repo)};
 const reads={uno:"ventana A",dos:"ventana B"} as const;
 await Promise.all(Object.entries(reads).map(([name,value])=>writeFile(join(repo,name+".txt"),value)));
 const todoFile=join(home,"todos.json"),agentFile=join(home,"agents.json");
 const notices=new AgentNotificationJournal(join(home,".asen","agent-notices.json"));
 const select={phase:"explore"} as const;
 const plan={role:"explorer" as const,skillPaths:selectSkills(select).map(skill=>skill.path),skillSelection:select,priority:1};
 const todos=()=>SessionTodoStore.open(todoFile);
 const ids={one:"asen-plan:e2b-uno:explorer",two:"asen-plan:e2b-dos:explorer",join:"asen-plan:e2b-sucesora:explorer"};
 const [a,b,c]=await (await todos()).addPlan([
  {title:"Consultar A",requestId:ids.one,description:"Consultar A",dependsOn:[],plan},
  {title:"Consultar B",requestId:ids.two,description:"Consultar B",dependsOn:[],plan:{...plan,priority:2}},
  {title:"Consolidar A y B",requestId:ids.join,description:"Consolidar A y B",dependsOn:[ids.one,ids.two],plan:{...plan,priority:3}},
 ],identity);
 assert.ok(a&&b&&c);
 assert.deepEqual(c.dependsOn,[a.taskId,b.taskId]);
 const launches:string[]=[],sent:Array<{agentId:string;eventId:string;confirmed:boolean}>=[];
 let confirmations=0,active=0,peak=0;
 const readFixture=async(name:keyof typeof reads)=>readFile(join(repo,name+".txt"),"utf8");
 async function open(mode:"rpc"|"tui",reason:"new"|"resume"){
  const hooks=new Map<string,Array<(event:unknown,ctx:unknown)=>unknown>>(),tools=new Map<string,any>();
  const context={mode,hasUI:mode==="tui",cwd:identity.projectId,isIdle:()=>true,
   sessionManager:{getSessionId:()=>identity.sessionId,getEntries:()=>[]},
   ui:{notify(){},setStatus(){},setWidget(){},confirm:async()=>{confirmations++;return false;}}};
  const pi={
   on(name:string,handler:(event:unknown,ctx:unknown)=>unknown){hooks.set(name,[...(hooks.get(name)??[]),handler]);},
   registerCommand(){},registerTool(tool:any){tools.set(tool.name,tool);},getCommands(){return [];},getAllTools(){return [];},
   sendMessage(message:any){if(message.customType==="asen.agent.result")sent.push({
    agentId:message.details.agentId,eventId:message.details.eventId,confirmed:message.details.deliveryConfirmed,
   });},
  };
  createPiExtension({homeDir:()=>home,todoStoreFile:todoFile,agentStoreFile:agentFile,agentMaxConcurrency:2,
   enableMemoryRuntime:false,enableWorkspaceRuntime:false,autoAdvancePlans:false,agentRunner:{
    run:async request=>{
     launches.push(request.prompt);active++;peak=Math.max(peak,active);
     try{
      let output:string;
      if(request.prompt==="Consultar A"){await first.wait;output=await readFixture("uno");}
      else if(request.prompt==="Consultar B"){await second.wait;output=await readFixture("dos");}
      else if(request.prompt==="Consolidar A y B"){output=(await readFixture("uno"))+" + "+(await readFixture("dos"));}
      else throw Error("Instrucción fuera del fixture");
      return {id:request.id,ok:true,output};
     }finally{active--;}
    },
   }})(pi as never);
  let live=true;
  const shutdown=async()=>{if(!live)return;live=false;for(const hook of hooks.get("session_shutdown")??[])await hook({},context);};
  close.push(shutdown);
  for(const hook of hooks.get("session_start")??[])await hook({reason},context);
  const use=(name:string,args:object={})=>{
   const tool=tools.get(name);assert.ok(tool,name);
   return tool.execute(name,args,new AbortController().signal,()=>{},context);
  };
  return {use,next:()=>use("asen_plan_dispatch_next"),shutdown};
 }
 const state=async(taskId:string)=>(await (await todos()).list(identity)).find(row=>row.taskId===taskId)?.current.state;
 const rpc=await open("rpc","new");
 const firstRun=(await rpc.next()).details,secondRun=(await rpc.next()).details;
 assert.equal(firstRun.status,"dispatched");
 assert.equal(firstRun.todoId,a.taskId);
 assert.equal(secondRun.status,"dispatched");
 assert.equal(secondRun.todoId,b.taskId);
 assert.notEqual(firstRun.agentId,secondRun.agentId);
 await eventually(()=>active===2,"dos lecturas iniciales solapadas");
 assert.equal(peak,2);
 assert.equal((await rpc.next()).details.status,"blocked");
 first.release();
 await eventually(async()=>await state(a.taskId)==="done","A termina mientras B sigue en ejecución");
 assert.equal(await state(b.taskId),"running");
 const missingB=(await rpc.next()).details;
 assert.equal(missingB.status,"blocked");
 assert.match(missingB.reason,/dependency-ready/u);
 assert.equal(await state(c.taskId),"planned");
 assert.deepEqual(launches,["Consultar A","Consultar B"]);
 second.release();
 await eventually(async()=>await state(b.taskId)==="done"&&(await notices.list(identity)).length===2,"ambos resultados y avisos durables");
 const pending=await notices.list(identity);
 assert.deepEqual(new Set(pending.map(row=>row.agentId)),new Set([firstRun.agentId,secondRun.agentId]));
 assert.ok(pending.every(row=>row.delivery==="pending"));
 assert.equal(sent.length,0);
 await rpc.shutdown();

 const tui=await open("tui","resume");
 assert.deepEqual(new Set(sent.map(row=>row.eventId)),new Set(pending.map(row=>row.eventId)));
 assert.equal(sent.length,2);
 assert.ok(sent.every(row=>row.confirmed===false));
 const successor=(await tui.next()).details;
 assert.equal(successor.status,"dispatched");
 assert.equal(successor.todoId,c.taskId);
 await eventually(async()=>await state(c.taskId)==="done"&&sent.length===3&&
  (await notices.list(identity)).some(row=>row.agentId===successor.agentId&&row.delivery==="enqueued"),"sucesora y aviso único persistido");
 const answer=(await tui.use("asen_agent_status",{id:successor.agentId})).details;
 assert.equal(answer.task.record.summary,reads.uno+" + "+reads.dos);
 assert.equal(new Set(sent.map(row=>row.eventId)).size,3);
 assert.deepEqual(launches,["Consultar A","Consultar B","Consolidar A y B"]);
 const delivered=await notices.list(identity);
 assert.equal(delivered.length,3);
 assert.ok(delivered.every(row=>row.delivery==="enqueued"));
 await tui.shutdown();

 const reopened=await open("tui","resume");
 assert.equal((await reopened.next()).details.status,"blocked");
 assert.deepEqual(await notices.list(identity),delivered);
 assert.equal(sent.length,3);
 assert.equal(launches.length,3);
 assert.equal(confirmations,0);
 assert.deepEqual(await Promise.all([readFixture("uno"),readFixture("dos")]),Object.values(reads));
 await reopened.shutdown();
});
