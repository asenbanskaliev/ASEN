import test from "node:test";
import assert from "node:assert/strict";
import {readFile,realpath} from "node:fs/promises";
import {join} from "node:path";
import {AgentRuntime} from "../src/agents/agent-runtime.js";
import {PiProcessRunner} from "../src/agents/pi-process-runner.js";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";
import {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";
import {TaskAgentTodoReconciler} from "../src/runtime/agents/task-agent-reconciler.js";
import {TaskAgentCoordinator} from "../src/runtime/agents/task-agent-coordinator.js";
import {dispatchNextPlanTask} from "../src/runtime/lifecycle/plan-dispatcher.js";
import {selectSkills} from "../src/skills/registry.js";
import {createPiRpcFixture} from "./helpers/pi-rpc-fixture.js";

const selection={phase:"explore"} as const;
const outcomes=["silent","ack-only","missing-assistant","missing-agent-end","stale-response","complete"] as const;
for(const outcome of outcomes)test("el padre conserva evidencia y dependencias de un Explorer: "+outcome,{timeout:30_000},async t=>{
 const fixture=await createPiRpcFixture(t,`
import {appendFileSync} from "node:fs";
const emit=value=>process.stdout.write(JSON.stringify(value)+"\\n");
const mode=${JSON.stringify(outcome)};
let buffer="";
process.stdin.on("data",chunk=>{
 buffer+=String(chunk);
 let end;
 while((end=buffer.indexOf("\\n"))>=0){
  const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
  if(!line.trim())continue;const record=JSON.parse(line);
  if(record.type!=="prompt")continue;
  appendFileSync("prompts.log",record.id+"\\n");
  emit({type:"response",id:mode==="stale-response"?"agent-from-previous-attempt":record.id,success:true,command:"prompt"});
  if(mode==="silent"){
   // El terminal que alcanzaría el hijo más tarde no puede cambiar la evidencia.
   setTimeout(()=>{emit({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:"resultado tardío"}]}});emit({type:"agent_end"});},2500);
   continue;
  }
  if(mode==="ack-only"){process.stdout.write("",()=>process.exit(0));continue;}
  emit({type:"agent_start"});
  if(mode!=="missing-assistant")emit({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:"inventario benigno comprobado"}]}});
  if(mode==="missing-agent-end"){process.stdout.write("",()=>process.exit(0));continue;}
  emit({type:"agent_end"});
 }
});
`);
 const projectId=await realpath(fixture.repository),identity={sessionId:"prueba-explorer-"+outcome,projectId};
 const todos=await SessionTodoStore.open(join(projectId,"todos.json")),links=new TaskAgentLinkStore(join(projectId,"links.json"));
 const agents=await AgentRuntime.open({storeFile:join(projectId,"agents.json"),runner:new PiProcessRunner({
  command:process.execPath,rpcArgs:[],extraArgs:[fixture.pi],timeoutMs:1500
 })});
 const [first,dependent]=await todos.addPlan([
  {title:"Inventario",requestId:"asen-plan:inventario:explorer",dependsOn:[],description:"Leer el inventario de ejemplo",
   plan:{role:"explorer",skillPaths:selectSkills(selection).map(skill=>skill.path),skillSelection:selection,priority:1}},
  {title:"Resumen",requestId:"asen-plan:inventario:primary",dependsOn:["asen-plan:inventario:explorer"],description:"Resumir el inventario",
   plan:{role:"primary",skillPaths:[],priority:2}},
 ],identity);
 assert.ok(first&&dependent);
 let unsubscribe:()=>void=()=>{};
 const terminals:string[]=[];
 let settle:()=>void=()=>{};
 const published=new Promise<void>(resolve=>{settle=resolve;});
 unsubscribe=agents.subscribeTerminal(record=>{terminals.push(record.id);settle();});
 t.after(unsubscribe);
 t.after(async()=>{await agents.cancelSession(identity);});
 const launch=()=>dispatchNextPlanTask({todos,agents,links,identity,autoApproveReadOnly:true,
  validateIdentity:async()=>{},confirm:async()=>{assert.fail("no se requiere confirmación para el Explorer de sólo lectura");}});
 const dispatched=await launch();
 assert.equal(dispatched.status,"dispatched");
 const agentId=dispatched.agentId;
 await published;
 const agent=await agents.entry(agentId,identity);assert.ok(agent);
 const reconciler=new TaskAgentTodoReconciler(todos,agents,links),coordinator=new TaskAgentCoordinator(todos,agents,links);
 const blocked=await reconciler.reconcile(identity),snapshot=await coordinator.snapshot(identity);
 const prior=snapshot.tasks.find(row=>row.id===first.taskId),next=snapshot.tasks.find(row=>row.id===dependent.taskId);
 assert.ok(prior&&next);
 if(outcome==="complete"){
  assert.equal(agent.record.state,"completed");
  assert.match(agent.result?.output??"",/inventario benigno comprobado/u);
  assert.deepEqual(blocked,[]);
  assert.equal(prior.state,"done");
  assert.equal(next.ready,true);
  const inline=await launch();assert.equal(inline.status,"inline");assert.equal(inline.todoId,dependent.taskId);
 }else{
  assert.equal(agent.record.state,"failed","un ACK o un dictamen de otro intento no acreditan el fin del trabajo");
  assert.equal(agent.result,undefined);
  assert.match(agent.record.summary??"",{
   silent:/timed out.*phase: turn/u,
   "ack-only":/without a completed assistant turn/u,
   "missing-assistant":/without a completed assistant turn/u,
   "missing-agent-end":/without a completed assistant turn/u,
   "stale-response":/correlated response missing/u,
  }[outcome]);
  assert.doesNotMatch(agent.record.summary??"",/resultado tardío/u);
  assert.deepEqual(blocked,[first.taskId]);
  assert.equal(prior.state,"blocked");
  assert.deepEqual(prior.agents.map(({id,state,summary})=>({id,state,summary})),
   [{id:agentId,state:"failed",summary:agent.record.summary}]);
  assert.equal(prior.recoveryDisposition.automaticDispatch,false);
  assert.equal(next.ready,false);assert.deepEqual(next.blockedBy,[{id:first.taskId,state:"blocked"}]);
  assert.equal((await launch()).status,"blocked");
  assert.deepEqual(await reconciler.reconcile(identity),[]);
 }
 assert.deepEqual(terminals,[agentId]);
 assert.equal((await links.list(identity)).length,1);
 assert.deepEqual((await agents.list(identity)).map(row=>row.id),[agentId]);
 assert.equal((await readFile(join(projectId,"prompts.log"),"utf8")).trim(),agentId);
});
