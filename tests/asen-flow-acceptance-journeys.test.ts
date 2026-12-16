import assert from "node:assert/strict";
import test,{type TestContext} from "node:test";
import {execFileSync} from "node:child_process";
import {mkdir,mkdtemp,realpath,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createPiExtension} from "../extensions/asen.js";
import {PersistentAgentStore} from "../src/runtime/agents/agent-store.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {writeProfilesFile} from "../src/runtime/lifecycle/profile-store.js";
import {ASEN_PROFILES_SCHEMA} from "../src/runtime/lifecycle/profiles.js";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";

async function createJourney(t:TestContext,sessionId:string){
 const scratch=process.platform==="win32"?(process.env.RUNNER_TEMP??tmpdir()):tmpdir();
 const root=await realpath(await mkdtemp(join(scratch,"asen-aceptacion-directa-")));
 const home=join(root,"home"),repo=join(root,"repo");
 await mkdir(home);await mkdir(repo);
 const file="README.md",original="Horario de prueba: 08:00–16:00.\n";
 await writeFile(join(repo,file),original);
 await writeFile(join(repo,".gitignore"),".asen/\n");
 const git=(...args:string[])=>execFileSync("git",["-C",repo,...args],{
  env:isolatedGitEnvironment(),encoding:"utf8",stdio:["ignore","pipe","pipe"]
 }).trim();
 git("init","-q");git("add",file,".gitignore");
 git("-c","user.name=ASEN CI","-c","user.email=asen@example.invalid","commit","-qm","Base de prueba");
 const project=await realpath(git("rev-parse","--show-toplevel"));
 const identity={sessionId,projectId:project},head=git("rev-parse","HEAD");
 const profileFile=join(home,"profiles.json"),todoStoreFile=join(home,"todos.json"),agentStoreFile=join(home,"agents.json");
 await writeProfilesFile(profileFile,{schema:ASEN_PROFILES_SCHEMA,active:"normal",
  profiles:[{name:"normal",mode:"organic",routes:{}},{name:"coordinado",mode:"full-delegation",routes:{}}]});
 let launches=0,confirmations=0,modelChanges=0;
 const closed:Array<()=>Promise<void>>=[];
 t.after(async()=>{
  try{for(const shutdown of closed.reverse())await shutdown();}
  finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
 async function open(reason:"new"|"resume",autoAdvance=false){
  const notifications:string[]=[];
  const commands=new Map<string,{handler:(args:string,ctx:unknown)=>unknown}>();
  const tools=new Map<string,any>(),hooks=new Map<string,Array<(event:any,ctx:any)=>unknown>>();
  const pi={
   registerTool(tool:any){tools.set(tool.name,tool);},
   async setModel(){modelChanges++;return false;},
   registerCommand(name:string,value:{handler:(args:string,ctx:unknown)=>unknown}){commands.set(name,value);},getCommands(){return [];},getAllTools(){return [];},
   on(name:string,handler:(event:any,ctx:any)=>unknown){hooks.set(name,[...(hooks.get(name)??[]),handler]);}
  };
  const ctx={cwd:project,mode:"rpc",hasUI:true,
   sessionManager:{getSessionId:()=>identity.sessionId,getEntries:()=>[]},
   ui:{notify(message:string){notifications.push(message);},setStatus(){},setWidget(){},confirm:async()=>{confirmations++;return false;}}};
  createPiExtension({homeDir:()=>home,profilesFile:profileFile,todoStoreFile,agentStoreFile,
   enableMemoryRuntime:false,enableWorkspaceRuntime:false,autoAdvancePlans:autoAdvance,
   agentRunner:{run:async request=>{launches++;return {id:request.id,ok:false,output:"No se esperaba delegación"};}}
  })(pi as any);
  let live=true;
  const shutdown=async()=>{if(!live)return;live=false;for(const h of hooks.get("session_shutdown")??[])await h({},ctx);};
  closed.push(shutdown);
  for(const h of hooks.get("session_start")??[])await h({reason},ctx);
  const execute=(name:string,params:unknown)=>{
   const tool=tools.get(name);assert.ok(tool,name);
   return tool.execute(name,params,new AbortController().signal,()=>{},ctx);
  };
  const command=async(name:string,args:string)=>{
   const handler=commands.get(name)?.handler;assert.ok(handler,name);
   const initialCount=notifications.length;
   await handler(args,ctx);
   return notifications.slice(initialCount).at(-1);
  };
  const fire=async(name:string,event:object)=>Promise.all((hooks.get(name)??[]).map(h=>h(event,ctx)));
  const turnSections=async()=>{
   const sections:Record<string,string>={};
   for(const hook of hooks.get("before_agent_start")??[])
    await hook({prompt:"Continúa con la consulta",systemPromptOptions:{sections,selectedTools:[...tools.keys()]}},ctx);
   return sections;
  };
  return {execute,command,turnSections,fire,shutdown};
 }
 const readTodos=async()=>(await SessionTodoStore.open(todoStoreFile)).list(identity);
 const assertNoWork=async(expectedTodos:Awaited<ReturnType<typeof readTodos>>=[],expectedConfirmations=0)=>{
  assert.equal(launches,0);
  assert.equal(modelChanges,0);
  assert.equal(confirmations,expectedConfirmations);
  assert.deepEqual(await readTodos(),expectedTodos);
  assert.deepEqual(await (await PersistentAgentStore.open(agentStoreFile)).store.list(sessionId,project),[]);
  assert.equal(await readFile(join(project,file),"utf8"),original);
  assert.equal(git("rev-parse","HEAD"),head);
  assert.equal(git("status","--porcelain","--untracked-files=all"),"");
 };
 return {file,open,assertNoWork,readTodos,readProfiles:()=>readFile(profileFile,"utf8")};
}

function readingRequest(file:string,instruction:string,options:{continuation?:boolean;unresolvedDecisions?:string[]}={}){
 return {instruction,intent:"analysis",scope:{kind:"known",expectedPaths:[file]},writes:[],riskOperations:[],
  session:{estimatedMinutes:3,continuation:options.continuation??false},testing:{kind:"n_a",reason:"Solo lectura"},
  review:{kind:"none",estimatedMinutes:0},unresolvedDecisions:options.unresolvedDecisions??[]};
}

test("Aceptación E1: el control directo queda en el padre sin Todo ni agentes, incluso al reabrir",async t=>{
 const {file,open,assertNoWork}=await createJourney(t,"control-directo");
 const first=await open("new");
 const plan=await first.execute("asen_plan_request",readingRequest(file,"Lee README.md y devuelve el horario; no edites nada."));
 assert.equal(plan.details.route,"direct");
 assert.equal(plan.details.inlineContinuation,true);
 assert.deepEqual(plan.details.requiredAgentRoles,[]);
 assert.equal(plan.details.execution.started,false);
 assert.equal(plan.details.execution.authorized,false);
 await assertNoWork();
 await first.shutdown();
 const reopened=await open("resume");
 assert.equal((await reopened.execute("asen_plan_dispatch_next",{})).details.status,"blocked");
 await assertNoWork();
 await reopened.shutdown();
});

test("Aceptación 14: la aclaración no se despacha al reabrir; la respuesta se evalúa como lectura acotada",async t=>{
 const {file,open,assertNoWork}=await createJourney(t,"aclaracion-horario");
 const first=await open("new");
 const question=await first.execute("asen_plan_request",readingRequest(file,"¿Cuál es el horario?",{
  unresolvedDecisions:["¿Quieres la hora de apertura o la de cierre?"],
 }));
 assert.equal(question.details.route,"plan");
 assert.equal(question.details.inlineClarification,true);
 assert.equal(question.details.persistence.status,"not-needed");
 assert.equal(question.details.execution.started,false);
 assert.equal(question.details.execution.authorized,false);
 assert.match(question.content[0].text,/Haz un único mensaje breve en esta conversación/u);
 await assertNoWork();
 await first.shutdown();

 const reopened=await open("resume");
 assert.equal((await reopened.execute("asen_plan_dispatch_next",{})).details.status,"blocked");
 await assertNoWork();
 // La fachada representa la nueva llamada que haría el modelo tras «La de cierre».
 // No fabrica un recibo de diálogo real ni autoriza acciones.
 const answer=await reopened.execute("asen_plan_request",readingRequest(file,
  "El usuario ha aclarado que quiere sólo la hora de cierre de README.md. Consulta sin editar.",{continuation:true}));
 assert.equal(answer.details.route,"direct");
 assert.equal(answer.details.inlineContinuation,true);
 assert.deepEqual(answer.details.requiredAgentRoles,[]);
 assert.equal(answer.details.persistence.status,"not-needed");
 assert.equal(answer.details.execution.started,false);
 assert.equal(answer.details.execution.authorized,false);
 assert.match(answer.content[0].text,/continúa en esta misma conversación de Pi/u);
 assert.equal((await reopened.execute("asen_plan_dispatch_next",{})).details.status,"blocked");
 await assertNoWork();
 await reopened.shutdown();

 const again=await open("resume");
 assert.equal((await again.execute("asen_plan_dispatch_next",{})).details.status,"blocked");
 await assertNoWork();
 await again.shutdown();
});


test("Aceptación 01: se recupera una aclaración guardada sin iniciar agentes con el avance automático activo",async t=>{
 const {file,open,assertNoWork,readTodos}=await createJourney(t,"plan-guardado");
 const first=await open("new",true);
 const taskIdentity="consulta-interna-guardada";
 // La entrada estructurada conserva la ruta de aclaración. La entrada
 // conversacional, cubierta arriba, intencionadamente no guarda un Todo.
 const facts={...readingRequest(file,"Precisar qué hora consultar en README.md",{
  unresolvedDecisions:["¿Quieres la hora de apertura o la de cierre?"],
 }),taskIdentity};
 const output=await first.command("asen-plan",JSON.stringify(facts));
 assert.ok(output);
 const plan=JSON.parse(output);
 assert.equal(plan.route,"plan");
 assert.equal(plan.persistence.status,"saved");
 assert.equal(plan.execution.started,false);
 assert.equal(plan.execution.authorized,false);
 assert.match(plan.execution.reason,/Material clarification is required/u);
 const before=await readTodos();
 assert.equal(before.length,1);
 assert.equal(before[0]?.requestId,`asen-plan:${taskIdentity}:clarifier`);
 assert.equal(before[0]?.taskId,plan.persistedTasks[0]?.todoId);
 assert.equal(before[0]?.current.state,"planned");
 assert.equal(before[0]?.plan?.role,"clarifier");
 await assertNoWork(before);
 await first.shutdown();

 for(let reopen=0;reopen<2;reopen++){
  const host=await open("resume",true);
  await assertNoWork(before);
  const context=(await host.turnSections()).asen_active_plan;
  assert.ok(context);
  assert.match(context,/aclaración: pendiente/u);
  assert.match(context,/No concede permisos ni autoriza reanudar/u);
  assert.doesNotMatch(context,new RegExp(taskIdentity,"u"));
  await assertNoWork(before);
  await host.shutdown();
 }
});


test("Aceptación 02: el perfil de sesión cambia guía y control juntos en el turno siguiente",async t=>{
 const {file,open,assertNoWork,readProfiles}=await createJourney(t,"perfil-sesion-modo");
 const host=await open("new");
 const originalProfileFile=await readProfiles();
 const action=async()=>{
  const results=await host.fire("tool_call",{type:"tool_call",toolName:"write",toolCallId:"propuesta-sin-ejecucion",
   input:{path:file,content:"No se ejecuta esta propuesta."}});
  return results.some(result=>typeof result==="object"&&result!==null&&"block" in result&&result.block===true);
 };
 const select=async(args:string,active:string,source:string)=>{
  const response=await host.command("asen-profiles",args);
  assert.ok(response);
  const selected=JSON.parse(response);
  assert.equal(selected.active,"normal","la selección de sesión no activa un perfil global");
  assert.equal(selected.sessionProfile.active,active);
  assert.equal(selected.sessionProfile.source,source);
  assert.equal(await readProfiles(),originalProfileFile);
 };
 const nextTurn=()=>host.fire("input",{source:"interactive",text:"Consulta el horario de prueba"});
 assert.equal((await host.turnSections()).asen_delegation_mode,undefined);
 assert.equal(await action(),false,"la guarda en modo orgánico no bloquea esta propuesta inocua");
 await select("session coordinado","coordinado","explicit-session");
 // Cambiar el perfil no cambia el permiso capturado para un turno ya iniciado.
 assert.equal(await action(),false);
 await nextTurn();
 assert.match((await host.turnSections()).asen_delegation_mode??"",/Modo delegación completa/u);
 assert.equal(await action(),true,"el mismo modo anunciado restringe al padre a coordinación");
 const read=await host.execute("asen_plan_request",readingRequest(file,"Lee sólo la hora de cierre en README.md."));
 assert.equal(read.details.route,"direct","el perfil coordinado no fuerza la delegación de una lectura acotada");
 assert.equal(read.details.execution.started,false);
 assert.equal(read.details.execution.authorized,false);
 await select("session --inherit","normal","inherited-global");
 assert.equal(await action(),true,"el turno actual retiene su captura restrictiva");
 await nextTurn();
 assert.equal((await host.turnSections()).asen_delegation_mode,undefined);
 assert.equal(await action(),false);
 await assertNoWork();
 await host.shutdown();
});


test("Aceptación 11: la entrada natural escala sólo el riesgo nombrado y no confunde el plan con permiso",async t=>{
 const {file,open,assertNoWork,readTodos}=await createJourney(t,"riesgo-proporcional");
 const host=await open("new",true);
 const facts={...readingRequest(file,"Propón cambiar el horario de prueba de README.md."),
  intent:"implementation",writes:[{path:file,changeKind:"behavior"}],testing:{kind:"required"},
  review:{kind:"ordinary",estimatedMinutes:5}};
 const plan=(extra:object={})=>host.execute("asen_plan_request",{...facts,...extra});
 const ordinary=(await plan()).details;
 assert.equal(ordinary.route,"direct");
 assert.equal(ordinary.risk,"medium");
 assert.equal(ordinary.verification,"tests");
 assert.equal(ordinary.inlineContinuation,true);
 assert.deepEqual(ordinary.requiredAgentRoles,[]);
 assert.deepEqual(ordinary.execution,{started:false,authorized:false});
 await assertNoWork();

 const high=(await plan({riskOperations:["security_boundary"]})).details;
 assert.equal(high.route,"plan");
 assert.equal(high.risk,"high");
 assert.equal(high.inlineClarification,true);
 assert.equal(high.persistence.status,"not-needed");
 assert.deepEqual(high.execution,{started:false,authorized:false});
 await assertNoWork();

 const escalated=(await plan({namedRisks:[{item:3,reason:"El horario es una regla pública que consume otro módulo del ejemplo."}]})).details;
 assert.equal(escalated.route,"orchestrate");
 assert.equal(escalated.risk,"medium");
 assert.equal(escalated.verification,"independent");
 assert.equal(escalated.persistence.status,"saved");
 assert.equal(escalated.execution.started,false);
 assert.equal(escalated.execution.authorized,false);
 assert.match(escalated.execution.reason,/declined the exact scoped write authorization/u);

 const saved=await readTodos();
 assert.deepEqual(saved.map(item=>item.plan?.role),["worker","reviewer","verifier"]);
 assert.ok(saved.every(item=>item.current.state==="planned"));
 const [worker,reviewer,verifier]=saved;
 assert.ok(worker&&reviewer&&verifier&&worker.plan?.candidate);
 assert.deepEqual(worker.plan.writeSurfaces,[file]);
 assert.equal(reviewer.plan?.candidateRevision,worker.plan.candidate.revision);
 assert.equal(verifier.plan?.candidateRevision,worker.plan.candidate.revision);
 assert.deepEqual(reviewer.dependsOn,[worker.taskId]);
 assert.deepEqual(new Set(verifier.dependsOn),new Set([worker.taskId,reviewer.taskId]));
 // Única confirmación del ensayo: el host plantea el permiso del Writer,
 // se rechaza; ningún lector reemplaza esa negativa ni se adelanta.
 await assertNoWork(saved,1);
 await host.shutdown();
});
