import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {registerAsenPlanRequestTool,ASEN_PLAN_REQUEST_TOOL} from "../src/runtime/lifecycle/natural-plan-tool.js";
import {controlledInstructionPlanCommand,routePreviewCommand} from "../src/runtime/lifecycle/route-command.js";
import {addAsenRequestGuidance,ASEN_REQUEST_GUIDANCE_SECTION} from "../src/runtime/ui/request-guidance.js";
import {createAsenExtension} from "../extensions/asen.js";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";

function request(){return {
 instruction:"Add email validation to the form",
 intent:"implementation",
 scope:{kind:"known",expectedPaths:["src/form.ts"]},
 writes:[{path:"src/form.ts",changeKind:"behavior"}],
 riskOperations:[],session:{estimatedMinutes:5,continuation:false},testing:{kind:"required"},
 review:{kind:"none",estimatedMinutes:0},unresolvedDecisions:[],
 };}

test("natural-plan tool generates internal identity and hides machine fields from the user",async()=>{
 let registered:any,received="",observedContext:unknown;
 registerAsenPlanRequestTool({registerTool:tool=>{registered=tool;}},async(args,context)=>{received=args;observedContext=context;return JSON.stringify({task:"private-task-id",route:"orchestrate",risk:"low",executablePlan:{tasks:[{role:"worker",title:"Worker task",status:"ready",dependsOn:[],writeSurfaces:["src/form.ts"]}]},persistence:{status:"saved"},execution:{started:false,authorized:false}});},()=>"task-generated-by-asen");
 assert.equal(registered.name,ASEN_PLAN_REQUEST_TOOL);
 assert.equal(registered.parameters.additionalProperties,false);
 assert.ok(!registered.parameters.required.includes("taskIdentity"));
 assert.ok(!Object.hasOwn(registered.parameters.properties,"repositoryIdentity"));
 const context={cwd:"/repo"};
 const result=await registered.execute("call",request(),undefined,undefined,context);
 const internal=JSON.parse(received);
 assert.equal(internal.taskIdentity,"task-generated-by-asen");assert.equal(internal.repositoryIdentity,undefined);
 assert.equal(internal.instruction,request().instruction);assert.equal(observedContext,context);
 const visible=result.content[0].text;
 assert.match(visible,/archivos propuestos: src\/form\.ts/u);assert.match(visible,/No se ha iniciado ningún trabajo/u);
 assert.doesNotMatch(visible,/private-task-id|task-generated-by-asen|\{"/u);
 assert.equal(result.details.task,"private-task-id");
});

test("la entrada natural conecta unidades funcionales independientes con la ruta ODD",async()=>{
 const units=[
  {id:"api",objective:"Implementar contrato del formulario",estimatedMinutes:45,dependsOn:[]},
  {id:"ui",objective:"Implementar vista independiente del formulario",estimatedMinutes:40,dependsOn:[]},
 ];
 let tool:any,received="";
 registerAsenPlanRequestTool({registerTool:value=>{tool=value;}},async args=>{
  received=args;return controlledInstructionPlanCommand(args,"/repo");
 },()=>"natural-units");
 const actual=await tool.execute("call",{...request(),taskUnits:units},undefined,undefined,{cwd:"/repo"});
 const issued=JSON.parse(received);
 assert.equal(tool.parameters.required.includes("taskUnits"),false);
 assert.deepEqual(tool.parameters.properties.taskUnits.items.required,["id","objective","estimatedMinutes","dependsOn"]);
 assert.deepEqual(issued.taskUnits,units);
 assert.equal(actual.details.route,"orchestrate");
 assert.deepEqual(actual.details.reasons,["independent-substantial-task-units"]);
 assert.equal(actual.details.requiresIsolatedChild,true);
 assert.deepEqual(actual.details.execution,{started:false,authorized:false});
 const {instruction,...previewFacts}=request();
 const preview=routePreviewCommand(JSON.stringify({...previewFacts,taskIdentity:"natural-units-preview",taskUnits:units}),"/repo");
 assert.match(preview,/route: orchestrate/u);
 assert.match(preview,/independent-substantial-task-units/u);
});

test("la entrada natural rechaza unidades mal formadas sin preparar una ruta",async()=>{
 let tool:any,calls=0;
 registerAsenPlanRequestTool({registerTool:value=>{tool=value;}},async args=>{
  calls++;return controlledInstructionPlanCommand(args,"/repo");
 },()=>"natural-units-invalid");
 const malformed={id:"api",objective:"Implementar contrato del formulario",estimatedMinutes:45,dependsOn:["missing"]};
 await assert.rejects(()=>tool.execute("call",{...request(),taskUnits:[malformed]},undefined,undefined,{cwd:"/repo"}),/invalid dependencies/u);
 assert.equal(calls,1);
 await assert.rejects(()=>tool.execute("call",{...request(),taskUnits:[],extra:true},undefined,undefined,{cwd:"/repo"}),/incomplete/u);
 assert.equal(calls,1);
});

test("la entrada natural conserva unidades válidas que superan el límite anterior",async()=>{
 const units=Array.from({length:32},(_,index)=>({
  id:"unidad-"+index,objective:"x".repeat(500),estimatedMinutes:30,dependsOn:[],
 }));
 const facts={...request(),taskUnits:units};
 const {instruction,...previewFacts}=facts;
 const previewInput=JSON.stringify({...previewFacts,taskIdentity:"natural-units-max"});
 assert.ok(previewInput.length>16_384);
 const preview=routePreviewCommand(previewInput,"/repo");
 assert.match(preview,/route: orchestrate/u);
 let tool:any;
 registerAsenPlanRequestTool({registerTool:value=>{tool=value;}},async args=>{
  return controlledInstructionPlanCommand(args,"/repo");
 },()=>"natural-units-max");
 const actual=await tool.execute("call",facts,undefined,undefined,{cwd:"/repo"});
 assert.equal(actual.details.route,"orchestrate");
});

test("registered natural intake preserves controlled command routing and instructions",async t=>{
 const cases=[
  {name:"direct primary",taskIdentity:"parity-direct",route:"direct",taskRoles:["primary"],delegatedRoles:[],facts:{...request(),instruction:"Inspect the bounded form behavior without changing it",writes:[],testing:{kind:"n_a",reason:"Read-only inspection"}}},
  {name:"material clarification",taskIdentity:"parity-clarify",route:"plan",taskRoles:["clarifier"],delegatedRoles:[],facts:{...request(),instruction:"Update the form while preserving its current normalization contract",unresolvedDecisions:["Should surrounding whitespace be rejected or normalized?"]}},
  {name:"explicit coordinated review, medium risk",taskIdentity:"parity-review",route:"orchestrate",taskRoles:["worker","reviewer","reviewer"],delegatedRoles:["worker","reviewer","reviewer"],facts:{...request(),instruction:"Implement the bounded form change with explicit coordinated review",scope:{kind:"known",expectedPaths:["src/form.ts","src/form-rules.ts","tests/form.test.ts","docs/form.md"]},review:{kind:"dual_explicit",estimatedMinutes:10}}},
  {name:"verification",taskIdentity:"parity-verify",route:"verify",taskRoles:["verifier"],delegatedRoles:["verifier"],facts:{...request(),instruction:"Verify the completed form behavior independently",intent:"verification",scope:{kind:"known",expectedPaths:[]},writes:[]}},
 ] as const;
 for(const item of cases)await t.test(item.name,async()=>{
  let tool:any,received="",materialized="",observedContext:unknown;
  registerAsenPlanRequestTool({registerTool:value=>{tool=value;}},async(args,context)=>{received=args;observedContext=context;materialized=controlledInstructionPlanCommand(args,"/repo");return materialized;},()=>item.taskIdentity);
  const context={cwd:"/repo",marker:item.name};
  const actual=(await tool.execute("call",item.facts,undefined,undefined,context)).details;
  const internal=JSON.parse(received),expected=JSON.parse(materialized);
  assert.equal(internal.instruction,item.facts.instruction);assert.equal(observedContext,context);
  assert.equal(actual.route,item.route);assert.equal(actual.route,expected.route);assert.equal(actual.risk,expected.risk);
  assert.deepEqual(actual.executablePlan.tasks.map((task:{role:string})=>task.role),item.taskRoles);
  assert.deepEqual(actual.requiredAgentRoles,item.delegatedRoles);assert.deepEqual(actual.requiredAgentRoles,expected.requiredAgentRoles);
  assert.deepEqual(actual.executablePlan.tasks.map((task:{role:string;instruction:string;dependsOn:string[]})=>({role:task.role,instruction:task.instruction,dependsOn:task.dependsOn})),expected.executablePlan.tasks.map((task:{role:string;instruction:string;dependsOn:string[]})=>({role:task.role,instruction:task.instruction,dependsOn:task.dependsOn})));
  assert.deepEqual(actual.execution,{started:false,authorized:false});assert.equal(actual.executablePlan.execution,"not_started");assert.equal(actual.executablePlan.authorization,"required_before_dispatch");
 });
});

test("natural-plan wording follows issued roles without inventing review or verification",async t=>{
 const cases=[
  {name:"writer only",facts:request(),roles:["worker"],message:"El plan no incluye revisión ni verificación independiente."},
  {name:"reviewers without verifier",facts:{...request(),review:{kind:"dual_explicit",estimatedMinutes:15}},roles:["worker","reviewer","reviewer"],message:"El plan incluye revisión del cambio; no incluye verificación independiente."},
  {name:"independent verifier",facts:{...request(),intent:"verification",writes:[],scope:{kind:"known",expectedPaths:[]}},roles:["verifier"],message:"El plan incluye verificación independiente; no incluye revisión del cambio."},
 ];
 for(const item of cases)await t.test(item.name,async()=>{
  let tool:any,issued:any;
  registerAsenPlanRequestTool({registerTool:value=>{tool=value;}},async args=>{
   // Writer-only response fixture, matching the existing public bridge fixture above.
   // Other compositions reuse the actual producer; no approval or dispatch occurs.
   issued=item.name==="writer only"?{route:"orchestrate",risk:"low",requiredAgentRoles:["worker"],executablePlan:{tasks:[{role:"worker",writeSurfaces:["src/form.ts"]}]}}:JSON.parse(controlledInstructionPlanCommand(args,"/repo"));
   // Only the public response is simulated; no writer approval or dispatch occurs.
   issued.persistence={status:"saved"};issued.execution={started:true,authorized:item.roles.includes("worker")};
   return JSON.stringify(issued);
  },()=>`wording-${item.name.replaceAll(" ","-")}`);
  assert.match(tool.description,/review.*independent verification.*only when.*issued plan/iu);
  assert.match(tool.description,/fresh.*Pi approval/iu);
  assert.match(tool.description,/explicit user acceptance.*available results/iu);
  const result=await tool.execute("call",item.facts,undefined,undefined,{cwd:"/repo"});
  assert.deepEqual(issued.executablePlan.tasks.map((task:{role:string})=>task.role),item.roles);
  assert.deepEqual(result.details,issued,"raw plan and execution results must remain intact");
  assert.ok(result.content[0].text.includes(item.message),result.content[0].text);
  assert.doesNotMatch(result.content[0].text,/continúan automáticamente|verificación superada|cambio aprobado/iu);
  if(item.roles.includes("worker"))assert.match(result.content[0].text,/autorización explícita limitada a los archivos indicados/u);
  else assert.match(result.content[0].text,/escrituras siguen necesitando autorización explícita/u);
 });
});

test("natural-plan wording does not turn preparation failures into success or dispatch",async()=>{
 for(const response of ["invalid-json","prepare-error"]){
  let tool:any,calls=0;
  registerAsenPlanRequestTool({registerTool:value=>{tool=value;}},async()=>{calls++;if(response==="prepare-error")throw new Error("preparation failed");return "not JSON";},()=>"failure-wording");
  await assert.rejects(()=>tool.execute("call",request(),undefined,undefined,{cwd:"/repo"}),response==="prepare-error"?/preparation failed/u:/invalid planning result/u);
  assert.equal(calls,1);
 }
});

test("natural-plan tool refuses missing facts instead of inventing an ODD plan",async()=>{
 let runs=0,tool:any;
 registerAsenPlanRequestTool({registerTool:value=>{tool=value;}},async()=>{runs++;return "{}";},()=>"task-id");
 await assert.rejects(()=>tool.execute("call",{instruction:"Inspect"},undefined,undefined,{cwd:"/repo"}),/incomplete/u);
 assert.equal(runs,0);
});

test("Pi prompt guidance removes user-authored ODD JSON and explains safe automatic advancement",()=>{
 const options:{sections:Record<string,string>}={sections:{existing:"preserved"}};addAsenRequestGuidance(options,true);
 assert.equal(options.sections.existing,"preserved");
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/Never ask the user to write JSON/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/automatically dispatch dependency-ready read-only tasks/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/exact one-run Pi approval/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/Group related unresolved decisions into that same message/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/does not need another confirmation dialog/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/continúa.*reanuda.*qué queda/iu);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/Do not ask the user to run slash commands or copy task IDs/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/explícitamente dice detener, cancelar o sustituir trabajo/iu);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/Conserva trabajo terminado y planes no relacionados/iu);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/No trates una petición nueva no relacionada como cancelación/iu);
 const disabled:{sections:Record<string,string>}={sections:{existing:"preserved"}};addAsenRequestGuidance(disabled,false);assert.deepEqual(disabled,{sections:{existing:"preserved"}});
});

test("Pi guidance keeps explicitly scoped read-only parallelism proportional and authority-free",async t=>{
 const guidance=()=>{const options:{sections:Record<string,string>}={sections:{}};addAsenRequestGuidance(options,true);return options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!;};
 await t.test("uses separate Todo-bound agents for explicitly named independent read-only branches",()=>{
  assert.match(guidance(),/explicitly named, non-overlapping read-only branches.*separate Todos.*Todo-bound asen_agent_start/isu);
 });
 await t.test("does not force decomposition from counts",()=>{
  assert.match(guidance(),/Do not decompose or delegate merely because of task count, file count, or step count/iu);
 });
 await t.test("never routes writers through the independent read-only branch path",()=>{
  assert.match(guidance(),/Never use this independent-branch path for writers or infer write authority from it/iu);
 });
 await t.test("retains the plan dependency DAG for genuinely dependent work",()=>{
  assert.match(guidance(),/Genuinely dependent work retains the existing bounded plan dependency DAG/iu);
 });
});

test("ASEN anuncia el planificador sin sugerir agentes no disponibles",async()=>{
 const events=new Map<string,(...args:any[])=>unknown>(),tools=new Map<string,unknown>();
 const pi={registerCommand(){},registerTool(tool:{name:string}){tools.set(tool.name,tool);},on(name:string,handler:(...args:any[])=>unknown){events.set(name,handler);}};
 createAsenExtension({enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false})(pi);
 assert.ok(tools.has(ASEN_PLAN_REQUEST_TOOL));
 const options={sections:{} as Record<string,string>,selectedTools:[...tools.keys()]};
 assert.equal(tools.has("asen_agent_start"),false,"El motor de agentes está desactivado");
 await events.get("before_agent_start")?.({systemPromptOptions:options},{});
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/ordinary language/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/Never ask the user to write JSON/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/asen_plan_request/u);
 assert.doesNotMatch(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/asen_agent_start|asen_todo_inspect_interrupted_write/u);
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/la planificación no concede permiso de escritura/iu);
});

test("natural-language plan request persists the real planner output without authorizing a write",async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),"asen-natural-plan-"));
 try{
  const tools=new Map<string,any>(),commands=new Map<string,any>(),events=new Map<string,(...args:any[])=>unknown>();
  const todos=await SessionTodoStore.open(path.join(directory,"todos.json"));
  const pi={registerCommand(name:string,command:any){commands.set(name,command);},registerTool(tool:any){tools.set(tool.name,tool);},on(name:string,handler:(...args:any[])=>unknown){events.set(name,handler);}};
  createAsenExtension({enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false,todoStoreFactory:async()=>todos})(pi);
  const tool=tools.get(ASEN_PLAN_REQUEST_TOOL);
  const requestFacts={...request(),scope:{kind:"known",expectedPaths:["src/runtime/lifecycle/natural-plan-tool.ts","src/runtime/lifecycle/route-command.ts","src/orchestration/orchestrator.ts","tests/natural-plan-tool.test.ts"]},writes:[{path:"src/runtime/lifecycle/natural-plan-tool.ts",changeKind:"behavior"}],review:{kind:"dual_explicit",estimatedMinutes:5}};
  const context={cwd:process.cwd(),sessionManager:{getSessionId:()=>"natural-plan-session"},ui:{notify(){}}};
  const result=await tool.execute("call",requestFacts,undefined,undefined,context);
  const persisted=await todos.list({sessionId:"natural-plan-session",projectId:process.cwd()});
  assert.equal(persisted.length,3);
  assert.deepEqual(persisted.map(row=>row.plan?.role),["worker","reviewer","reviewer"]);
  assert.ok(persisted.every(row=>row.current.state==="planned"));
  assert.ok(persisted.find(row=>row.plan?.role==="worker")?.plan?.candidate?.revision);
  assert.equal(result.details.execution.started,false);
  assert.equal(result.details.execution.authorized,false);
  assert.match(result.content[0].text,/El plan quedó guardado/u);
  assert.doesNotMatch(result.content[0].text,/task-[0-9a-f-]{36}|natural-plan-session/u);
 }finally{await rm(directory,{recursive:true,force:true});}
});

test("bounded direct requests stay in chat without leaving a stalled Todo task",async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),"asen-natural-direct-"));
 try{
  const tools=new Map<string,any>(),events=new Map<string,(...args:any[])=>unknown>();
  const todos=await SessionTodoStore.open(path.join(directory,"todos.json"));
  const pi={registerCommand(){},registerTool(tool:any){tools.set(tool.name,tool);},on(name:string,handler:(...args:any[])=>unknown){events.set(name,handler);}};
  createAsenExtension({enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false,todoStoreFactory:async()=>todos})(pi);
  const context={cwd:process.cwd(),sessionManager:{getSessionId:()=>"natural-direct-session"},ui:{notify(){}}};
  const result=await tools.get(ASEN_PLAN_REQUEST_TOOL).execute("call",request(),undefined,undefined,context);
  assert.equal(result.details.route,"direct");
  assert.equal(result.details.inlineContinuation,true);
  assert.equal(result.details.persistence.status,"not-needed");
  assert.equal(result.details.execution.started,false);
  assert.deepEqual(await todos.list({sessionId:"natural-direct-session",projectId:process.cwd()}),[]);
  assert.match(result.content[0].text,/continúa en esta misma conversación de Pi/u);
  assert.match(result.content[0].text,/No guardes una tarea Todo/u);
  assert.doesNotMatch(result.content[0].text,/slash command|task-[0-9a-f-]{36}|natural-direct-session/u);
 }finally{await rm(directory,{recursive:true,force:true});}
});

test("material clarification stays in chat instead of parking a blocked Todo task",async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),"asen-natural-clarify-"));
 try{
  const tools=new Map<string,any>();
  const todos=await SessionTodoStore.open(path.join(directory,"todos.json"));
  const pi={registerCommand(){},registerTool(tool:any){tools.set(tool.name,tool);},on(){}};
  createAsenExtension({enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false,todoStoreFactory:async()=>todos})(pi);
  const context={cwd:process.cwd(),sessionManager:{getSessionId:()=>"natural-clarify-session"},ui:{notify(){}}};
  const facts={...request(),unresolvedDecisions:["Should the form reject or normalize surrounding whitespace?"]};
  const result=await tools.get(ASEN_PLAN_REQUEST_TOOL).execute("call",facts,undefined,undefined,context);
  assert.equal(result.details.route,"plan");
  assert.equal(result.details.inlineClarification,true);
  assert.equal(result.details.persistence.status,"not-needed");
  assert.equal(result.details.execution.started,false);
  assert.deepEqual(await todos.list({sessionId:"natural-clarify-session",projectId:process.cwd()}),[]);
  assert.match(result.content[0].text,/Haz un único mensaje breve en esta conversación/u);
  assert.match(result.content[0].text,/agrupa en él las decisiones relacionadas/u);
  assert.match(result.content[0].text,/No guardes una tarea pendiente/u);
  assert.doesNotMatch(result.content[0].text,/slash command|task-[0-9a-f-]{36}|natural-clarify-session/u);
 }finally{await rm(directory,{recursive:true,force:true});}
});

test("high-risk requests stay blocked without a stale clarification task",async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),"asen-natural-high-risk-"));
 try{
  const tools=new Map<string,any>();
  const todos=await SessionTodoStore.open(path.join(directory,"todos.json"));
  const pi={registerCommand(){},registerTool(tool:any){tools.set(tool.name,tool);},on(){}};
  createAsenExtension({enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false,todoStoreFactory:async()=>todos})(pi);
  const context={cwd:process.cwd(),sessionManager:{getSessionId:()=>"natural-high-risk-session"},ui:{notify(){}}};
  const facts={...request(),writes:[{path:"src/form.ts",changeKind:"security"}],riskOperations:["security_boundary"]};
  const result=await tools.get(ASEN_PLAN_REQUEST_TOOL).execute("call",facts,undefined,undefined,context);
  assert.equal(result.details.route,"plan");
  assert.equal(result.details.risk,"high");
  assert.equal(result.details.inlineClarification,true);
  assert.equal(result.details.execution.started,false);
  assert.deepEqual(await todos.list({sessionId:"natural-high-risk-session",projectId:process.cwd()}),[]);
  assert.match(result.content[0].text,/límite de riesgo alto/u);
  assert.match(result.content[0].text,/No inicies tareas ni escribas/u);
 }finally{await rm(directory,{recursive:true,force:true});}
});

test("risk-based natural plan keeps two blind reviewers but does not invent independent Verifier for medium risk",async()=>{
 const medium={...request(),scope:{kind:"known" as const,expectedPaths:["src/form.ts","tests/form.test.ts"]},
  review:{kind:"dual_explicit" as const,estimatedMinutes:15}};
 let registered:any;
 registerAsenPlanRequestTool({registerTool:tool=>{registered=tool;}},async(args)=>{
  return controlledInstructionPlanCommand(args,"/repo");
 },()=>"medium-risk-review-no-unneeded-verifier");
 const actual=(await registered.execute("call",medium,undefined,undefined,{cwd:"/repo"})).details;
 assert.deepEqual(actual.requiredAgentRoles,["worker","reviewer","reviewer"]);
 assert.equal(actual.executablePlan.tasks.some((entry:{role:string})=>entry.role==="verifier"),false);
 assert.equal(actual.verification,"tests");
});

test("Megatanda B: el modo capturado conserva modelos y no modifica los perfiles",async()=>{
 const {ASEN_PROFILES_SCHEMA,resolveRuntimeDelegationMode,resolveRuntimeRoute,withCapturedDelegationMode}=await import("../src/runtime/lifecycle/profiles.js");
 const layers:import("../src/runtime/lifecycle/profiles.js").ProfileLayer={project:{schema:ASEN_PROFILES_SCHEMA,active:"proyecto",profiles:[{name:"proyecto",mode:"organic" as const,routes:{worker:{model:"nvidia/worker"}}}]},
 global:{schema:ASEN_PROFILES_SCHEMA,active:"global",profiles:[{name:"global",routes:{explorer:{model:"nvidia/explorer"}}}]}};
 const changed=withCapturedDelegationMode(layers,"full-delegation");
 assert.equal(resolveRuntimeDelegationMode(changed).mode,"full-delegation");
 assert.equal(resolveRuntimeDelegationMode(layers).mode,"organic");
 for(const role of ["worker","explorer","verifier"])assert.deepEqual(resolveRuntimeRoute(changed,role),resolveRuntimeRoute(layers,role));
 const removed=withCapturedDelegationMode({},"full-delegation");
 assert.equal(resolveRuntimeDelegationMode(removed).mode,"full-delegation");
 assert.deepEqual(resolveRuntimeRoute(removed,"worker"),{source:"default"});
});

test("Megatanda B: el modo completo no da instrucciones contradictorias ni obliga a explorar",()=>{
 const options={sections:{} as Record<string,string>};
 const tools={plan:true,agent:true,todo:true};
 addAsenRequestGuidance(options,tools,false,{delegationMode:"full-delegation",activePlan:false});
 const full=options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!;
 assert.match(full,/Toda modificación, incluso pequeña/u);
 assert.match(full,/un único Explorer de solo lectura/u);
 assert.match(full,/consultas simples de solo lectura/u);
 assert.doesNotMatch(full,/Resuélvela directamente aunque afecte|keep the work inline in the primary Pi session/u);
 addAsenRequestGuidance(options,tools,false,{delegationMode:"organic"});
 assert.match(options.sections[ASEN_REQUEST_GUIDANCE_SECTION]!,/keep the work inline in the primary Pi session/u);
});

test("Megatanda B: la entrada natural respeta la captura del turno, mantiene lectura directa y conserva bloqueos",async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),"asen-natural-full-delegation-"));
 try{
  const tools=new Map<string,any>();
  const todos=await SessionTodoStore.open(path.join(directory,"todos.json"));
  let mode:"organic"|"full-delegation"="full-delegation";
  const pi={registerCommand(){},registerTool(tool:any){tools.set(tool.name,tool);},on(){}};
  createAsenExtension({homeDir:()=>directory,resolveParentDelegationMode:async()=>mode,enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false,todoStoreFactory:async()=>todos})(pi);
  const context={cwd:process.cwd(),sessionManager:{getSessionId:()=>"natural-captured-mode"},ui:{notify(){}}};
  const execute=(facts:unknown)=>tools.get(ASEN_PLAN_REQUEST_TOOL).execute("call",facts,undefined,undefined,context);
  const delegated=await execute(request());
  assert.deepEqual(delegated.details.requiredAgentRoles,["worker"]);
  assert.equal(delegated.details.requiresIsolatedChild,true);
  assert.equal(delegated.details.requiresSingleWriter,true);
  assert.equal(delegated.details.inlineContinuation,undefined);
  assert.equal(delegated.details.execution.authorized,false);
  assert.match(delegated.content[0].text,/cambio delegado a un agente/u);
  const reading=await execute({...request(),intent:"analysis",writes:[],testing:{kind:"n_a",reason:"Solo lectura"}});
  assert.equal(reading.details.inlineContinuation,true);
  assert.deepEqual(reading.details.requiredAgentRoles,[]);
  const unclear=await execute({...request(),unresolvedDecisions:["Confirmar regla de negocio"]});
  assert.equal(unclear.details.inlineClarification,true);
  const risky=await execute({...request(),riskOperations:["security_boundary"]});
  assert.equal(risky.details.inlineClarification,true);
  assert.equal(risky.details.execution.started,false);
  mode="organic";
  const normal=await execute(request());
  assert.equal(normal.details.inlineContinuation,true);
  const persisted=await todos.list({sessionId:"natural-captured-mode",projectId:process.cwd()});
  assert.equal(persisted.length,1);
  assert.equal(persisted[0]?.plan?.role,"worker");
  assert.equal(persisted[0]?.current.state,"planned");
 }finally{await rm(directory,{recursive:true,force:true});}
});


test("El plan natural conserva el contexto vivo y transmite la cancelación original",async()=>{
 let tool:any,calls=0;
 const controller=new AbortController(),context={cwd:"/repo"};
 registerAsenPlanRequestTool({registerTool:value=>{tool=value;}},async(_args,host,signal)=>{
  calls++;assert.equal(host,context);assert.equal(signal,controller.signal);
  return "{}";
 },()=>"cancelacion-plan");
 await tool.execute("call",request(),controller.signal,undefined,context);
 controller.abort();
 await assert.rejects(()=>tool.execute("call",request(),controller.signal,undefined,context),/Planificación cancelada/u);
 assert.equal(calls,1);
});

test("una invocación repetida no demuestra progreso; un candidato nuevo sí",async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),"asen-replan-fixture-"));
 try{
  const git=(...args:string[])=>execFileSync("git",["-C",directory,...args],{stdio:"pipe"});
  git("init","-q");
  const commit=(message:string)=>git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","-c","commit.gpgsign=false","commit","-q","--allow-empty","-m",message);
  await writeFile(path.join(directory,"form.ts"),"export const revision = 1;\n");
  git("add","form.ts");
  commit("Candidato uno");
  const tools=new Map<string,any>(),todos=await SessionTodoStore.open(path.join(directory,"todos.json"));
  createAsenExtension({enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false,todoStoreFactory:async()=>todos})({registerCommand(){},registerTool(tool:any){tools.set(tool.name,tool);},on(){}});
  const tool=tools.get(ASEN_PLAN_REQUEST_TOOL);
  const scope={sessionId:"replan-fixture",projectId:directory};
  let userEntry="turn-one",branchAvailable=true;
  const context={cwd:directory,sessionManager:{getSessionId:()=>scope.sessionId,getBranch:()=>{if(!branchAvailable)throw new Error("Host sin historial de rama");return [{type:"message",id:userEntry,message:{role:"user"}}];}},ui:{notify(){}}};
  const facts={...request(),scope:{kind:"known",expectedPaths:["src/form.ts","src/model.ts","src/control.ts","tests/form.test.ts"]},review:{kind:"dual_explicit",estimatedMinutes:5}};
  const run=(call:string)=>tool.execute(call,facts,undefined,undefined,context);
  const first=await run("one"), repeated=await run("two");
  assert.equal(first.details.persistence.status,"saved");
  assert.equal(repeated.details.execution.started,false);
  assert.equal(repeated.details.persistence.status,"already-planned");
  assert.equal(repeated.details.executablePlan,undefined);
  assert.match(repeated.content[0].text,/Continúa con el plan existente/u);
  const repeatedCount=(await todos.list(scope)).length;
  await writeFile(path.join(directory,"form.ts"),"export const revision = 2;\n");
  git("add","form.ts");
  commit("Candidato dos");
  const fresh=await run("three"),all=await todos.list(scope);
  assert.equal(fresh.details.persistence.status,"saved");
  assert.equal(fresh.details.execution.authorized,false);
  assert.equal(new Set(all.map(row=>row.plan?.candidate?.revision).filter(Boolean)).size,2);
  assert.equal(repeatedCount,3,"No deben materializarse dos DAG iguales de tres nodos cada uno");
  userEntry="turn-two";
  const askedAgain=await run("four");
  assert.equal(askedAgain.details.persistence.status,"saved");
  assert.equal((await todos.list(scope)).length,9);
  branchAvailable=false;
  const withoutBranch=await run("five");
  assert.equal(withoutBranch.details.persistence.status,"saved");
  assert.equal(withoutBranch.details.execution.authorized,false);
  assert.equal((await todos.list(scope)).length,12);
 }finally{await rm(directory,{recursive:true,force:true});}
});
