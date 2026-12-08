/**
 * Bloqueo real del Verifier independiente en el dispatcher.
 *
 * La política de riesgo existe como función pura y está probada en
 * `tests/e3-verificador-obligatorio.test.ts`. Esta prueba demuestra que el
 * dispatcher la aplica de verdad: sin Verifier persistido no se pide
 * consentimiento, no se crea agente y el diario no cambia.
 *
 * Sin proveedor: el plan se construye con el comando de ruta real y el runtime
 * de agentes es inerte.
 */
import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";
import {controlledInstructionPlanCommand} from "../src/runtime/lifecycle/route-command.js";
import {dispatchNextPlanTask} from "../src/runtime/lifecycle/plan-dispatcher.js";
import type {AgentRuntime} from "../src/agents/agent-runtime.js";
import type {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";

const MISSING_VERIFIER="Falta el Verifier independiente obligatorio para el riesgo nombrado";

interface PlanTask{
 readonly id:string;readonly title:string;readonly role:string;readonly instruction:string;
 readonly dependsOn:string[];readonly skillPaths:string[];readonly priority:number;
 readonly model?:string;readonly thinking?:string;readonly skillSelection?:unknown;
 readonly candidate?:unknown;readonly candidateRevision?:string;readonly writeSurfaces?:string[];
 readonly writerAuthorizationBasis?:string;
}

function fixture(t:TestContext){
 const base=realpathSync(mkdtempSync(join(tmpdir(),"asen-verifier-block-")));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const repo=join(base,"repo");mkdirSync(repo);
 const git=(...args:string[])=>execFileSync("git",["-C",repo,...args],{
  encoding:"utf8",env:isolatedGitEnvironment(),stdio:["ignore","pipe","pipe"]
 }).trim();
 git("init","-q");git("config","user.name","ASEN prueba");
 git("config","user.email","asen@example.invalid");
 mkdirSync(join(repo,"src"));writeFileSync(join(repo,"src","value.ts"),"export const value=1;\n");
 git("add","src/value.ts");git("commit","-qm","base");
 const root=realpathSync(repo);
 const candidate={id:"verifier-block",repository:root,revision:git("rev-parse","HEAD"),
  createdAt:new Date().toISOString()};
 const instruction="Implementar el cambio de valor manteniendo el alcance declarado.";
 const raw=JSON.stringify({
  instruction,taskIdentity:"e3-verificador-bloqueo",intent:"implementation",
  scope:{kind:"known",expectedPaths:["src/value.ts"]},
  writes:[{path:"src/value.ts",changeKind:"behavior"}],
  riskOperations:[],namedRisks:[{item:3,reason:"El cambio altera el comportamiento observable"}],
  session:{estimatedMinutes:10,continuation:false},
  testing:{kind:"required"},review:{kind:"none",estimatedMinutes:0},
  unresolvedDecisions:[]
 });
 const output=JSON.parse(controlledInstructionPlanCommand(raw,root,candidate)) as {
  executablePlan:{route:string;verification?:string;topologicalOrder:string[];tasks:PlanTask[]}
 };
 return {base,root,git,instruction,output};
}

function draftsOf(f:ReturnType<typeof fixture>){
 const ordered=f.output.executablePlan.topologicalOrder.map(id=>
  f.output.executablePlan.tasks.find(task=>task.id===id)!);
 return ordered.map(task=>({
  title:task.title,requestId:"asen-plan:"+task.id,
  dependsOn:task.dependsOn.map(id=>"asen-plan:"+id),
  description:task.instruction,
  plan:{
   role:task.role,skillPaths:task.skillPaths,priority:task.priority,
   ...(task.model?{model:task.model}:{}),
   ...(task.thinking?{thinking:task.thinking}:{}),
   ...(task.skillSelection?{skillSelection:task.skillSelection}:{}),
   ...(task.candidate?{candidate:task.candidate}:{}),
   ...(task.candidateRevision?{candidateRevision:task.candidateRevision}:{}),
   ...(task.writeSurfaces?{writeSurfaces:task.writeSurfaces}:{}),
   ...(task.writerAuthorizationBasis?{writerAuthorizationBasis:task.writerAuthorizationBasis}:{})
  }
 }));
}

function inertRuntime(counter:{starts:number}){
 return {
  list:async()=>[],
  startReadOnly:async()=>{counter.starts++;throw new Error("Sin arranque esperado");},
  startControlledWorker:async()=>{counter.starts++;throw new Error("Sin arranque esperado");}
 } as unknown as AgentRuntime;
}

test("el plan del fixture exige verificación independiente y materializa un Verifier",async t=>{
 const f=fixture(t);
 assert.equal(f.output.executablePlan.route,"orchestrate");
 // `verification` no viaja en la salida del comando: la deriva el dispatcher al
 // reconstruir el plan. La presencia del rol Verifier es lo observable aquí.
 const roles=f.output.executablePlan.tasks.map(task=>task.role);
 assert.ok(roles.includes("verifier"),`roles observados: ${roles.join(",")}`);
});

test("sin Verifier persistido el dispatcher bloquea antes de consentimiento y de agente",async t=>{
 const f=fixture(t);
 const all=draftsOf(f);
 const withoutVerifier=all.filter(draft=>draft.plan.role!=="verifier");
 assert.ok(withoutVerifier.length>=1);
 const store=await SessionTodoStore.open(join(f.base,"negativo.json"));
 const identity={sessionId:"sesión-verifier",projectId:f.root};
 await store.addPlan(withoutVerifier as unknown as Parameters<typeof store.addPlan>[0],identity);
 const worker=(await store.list(identity)).find(row=>row.plan?.role==="worker");
 assert.ok(worker);
 const before=await store.list(identity);
 const counter={starts:0};let asks=0;
 const input={
  todos:store,agents:inertRuntime(counter),links:{} as TaskAgentLinkStore,
  identity,validateIdentity:async()=>{},
  confirm:async()=>{asks++;return true;}
 };
 const result=await dispatchNextPlanTask(input);
 assert.equal(result.status,"blocked");
 assert.equal(result.status==="blocked"?result.reason:undefined,MISSING_VERIFIER);
 assert.equal(asks,0,"No se pide consentimiento si el plan no puede verificarse");
 assert.equal(counter.starts,0,"No se crea ni se ejecuta ningún agente");
 const after=await store.list(identity);
 assert.equal(after.length,before.length,"El diario no cambia");
 assert.equal(after.find(row=>row.taskId===worker.taskId)?.current.state,"planned");
});

test("con Verifier persistido el mismo plan llega a consentimiento",async t=>{
 const f=fixture(t);
 const store=await SessionTodoStore.open(join(f.base,"control.json"));
 const identity={sessionId:"sesión-verifier",projectId:f.root};
 await store.addPlan(draftsOf(f) as unknown as Parameters<typeof store.addPlan>[0],identity);
 const worker=(await store.list(identity)).find(row=>row.plan?.role==="worker");
 assert.ok(worker);
 const counter={starts:0};let asks=0;
 const result=await dispatchNextPlanTask({
  todos:store,agents:inertRuntime(counter),links:{} as TaskAgentLinkStore,
  identity,expectedTodoId:worker.taskId,validateIdentity:async()=>{},
  confirm:async()=>{asks++;return false;}
 });
 assert.equal(result.status,"blocked");
 assert.match(result.status==="blocked"?result.reason:"",/declined/u);
 assert.equal(asks,1,"El caso válido sí pide consentimiento");
 assert.equal(counter.starts,0);
});

test("si el Verifier desaparece durante el diálogo el despacho se bloquea",async t=>{
 const f=fixture(t);
 const store=await SessionTodoStore.open(join(f.base,"dialogo.json"));
 const identity={sessionId:"sesión-verifier",projectId:f.root};
 await store.addPlan(draftsOf(f) as unknown as Parameters<typeof store.addPlan>[0],identity);
 const worker=(await store.list(identity)).find(row=>row.plan?.role==="worker");
 assert.ok(worker);
 let hide=false;let asks=0;
 const view=new Proxy(store,{
  get(target,property){
   if(property==="list")return async(scope:typeof identity)=>{
    const rows=await target.list(scope);
    return hide?rows.filter(row=>row.plan?.role!=="verifier"):rows;
   };
   const value=Reflect.get(target,property,target);
   return typeof value==="function"?value.bind(target):value;
  }
 }) as SessionTodoStore;
 const counter={starts:0};
 const result=await dispatchNextPlanTask({
  todos:view,agents:inertRuntime(counter),links:{} as TaskAgentLinkStore,
  identity,expectedTodoId:worker.taskId,validateIdentity:async()=>{},
  confirm:async()=>{asks++;hide=true;return true;}
 });
 assert.equal(result.status,"blocked");
 assert.equal(result.status==="blocked"?result.reason:undefined,MISSING_VERIFIER);
 assert.equal(asks,1);
 assert.equal(counter.starts,0,"No se inicia el Writer con un plan ya no verificable");
});


