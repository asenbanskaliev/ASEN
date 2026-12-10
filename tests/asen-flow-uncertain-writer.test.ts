import assert from "node:assert/strict";
import test from "node:test";
import {execFileSync} from "node:child_process";
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createPiExtension} from "../extensions/asen.js";
import {AgentNotificationJournal} from "../src/runtime/agents/agent-notification-journal.js";
import {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";

test("Un Writer de laboratorio escribe una vez; al reabrir no se repite el aviso incierto",
 {timeout:45_000},async t=>{
 const scratch=process.platform==="win32"?(process.env.RUNNER_TEMP??tmpdir()):tmpdir();
 const temp=await realpath(await mkdtemp(join(scratch,"asen-escritura-aviso-incierto-")));
 const home=join(temp,"home"),repo=join(temp,"repo");
 const terminators:Array<()=>Promise<void>>=[];
 t.after(async()=>{
  try{for(const shutdown of terminators.reverse())await shutdown();}
  finally{await rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
 await mkdir(home);await mkdir(repo);
 const before="Registro de ejemplo\n",line="Ventana: 08:00–16:00\n";
 const target="horario.txt";
 await writeFile(join(repo,target),before);
 await writeFile(join(repo,"intacto.txt"),"No cambiar\n");
 const git=(...args:string[])=>execFileSync("git",["-C",repo,...args],{
  env:isolatedGitEnvironment(),encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:10_000,
 }).trim();
 git("init","-q");git("add","--",target,"intacto.txt");
 git("-c","user.name=ASEN","-c","user.email=asen@example.invalid","commit","-qm","Base de laboratorio");
 const head=git("rev-parse","HEAD");
 const identity={sessionId:"writer-aviso-incierto",projectId:await realpath(repo)};
 const todoFile=join(home,"todos.json"),agentFile=join(home,"agents.json");
 const journalFile=join(home,".asen","agent-notices.json");
 const links=new TaskAgentLinkStore(join(home,".asen","task-agent-links.json"));
 const rows=()=>new AgentNotificationJournal(journalFile).list(identity);
 const todoState=async(id:string)=>(await (await SessionTodoStore.open(todoFile)).list(identity))
  .find(item=>item.taskId===id)?.current.state;
 let launches=0,writes=0,confirmations=0,attempts=0;
 const sent:string[]=[];
 let writerError:unknown;
 const previousRegistry=process.env.ASEN_NO_SKILL_REGISTRY;
 process.env.ASEN_NO_SKILL_REGISTRY="1";
 t.after(()=>{if(previousRegistry===undefined)delete process.env.ASEN_NO_SKILL_REGISTRY;else process.env.ASEN_NO_SKILL_REGISTRY=previousRegistry;});
 async function open(reason:"new"|"resume"){
  const hooks=new Map<string,Array<(event:unknown,ctx:unknown)=>unknown>>();
  const commands=new Map<string,any>(),tools=new Map<string,any>(),uiNotices:string[]=[];
  let allowWrite=false;
  const context={mode:"tui",hasUI:true,cwd:identity.projectId,isIdle:()=>true,
   sessionManager:{getSessionId:()=>identity.sessionId,getEntries:()=>[]},
   ui:{notify(message:string){uiNotices.push(message);},setStatus(){},setWidget(){},
    async confirm(title:string,message:string){
     assert.equal(title,"Authorize scoped ASEN write?");
     assert.ok(message.includes(head)&&message.includes(target));
     confirmations++;
     return reason==="new"&&allowWrite;
    }}};
  const pi={
   on(name:string,handler:(event:unknown,ctx:unknown)=>unknown){hooks.set(name,[...(hooks.get(name)??[]),handler]);},
   registerCommand(name:string,command:any){commands.set(name,command);},
   registerTool(tool:any){tools.set(tool.name,tool);},getCommands(){return [];},getAllTools(){return [];},
   sendMessage(message:any){
    if(message.customType!=="asen.agent.result")return;
    if(reason==="new"){attempts++;throw Error("Interrupción simulada en el transporte del aviso");}
    sent.push(message.details.eventId);
   },
  };
  createPiExtension({homeDir:()=>home,todoStoreFile:todoFile,agentStoreFile:agentFile,agentMaxConcurrency:1,
   enableMemoryRuntime:false,enableWorkspaceRuntime:false,autoAdvancePlans:false,agentRunner:{
    async run(request){
     launches++;
     try{
     assert.equal(reason,"new","Una reanudación nunca repite el Writer");
     assert.equal(allowWrite,true);
     assert.equal(request.role,"worker");
     assert.equal(request.repository,identity.projectId);
     assert.equal(request.candidate?.revision,head);
     assert.deepEqual(request.writeSurfaces,[target]);
     assert.ok(request.phaseGrant&&request.runnerWriteReceiver);
     // Node fijo, sin modelo. append hace visible una segunda escritura si ocurriera.
     execFileSync(process.execPath,["--input-type=module","-e",
      "import {appendFileSync} from 'node:fs'; appendFileSync('horario.txt',process.argv[1]);",line],
      {cwd:repo,env:isolatedGitEnvironment(),timeout:10_000});
     writes++;
     return {id:request.id,ok:true,output:"Una escritura del fixture"};
     }catch(error){writerError=error;throw error;}
    },
   }})(pi as never);
  let live=true;
  const shutdown=async()=>{if(!live)return;live=false;for(const hook of hooks.get("session_shutdown")??[])await hook({},context);};
  terminators.push(shutdown);
  for(const hook of hooks.get("session_start")??[])await hook({reason},context);
  const use=(name:string,args:object={})=>{
   const tool=tools.get(name);assert.ok(tool,name);
   return tool.execute(name,args,new AbortController().signal,()=>{},context);
  };
  return {commands,context,use,uiNotices,shutdown,allow:()=>{allowWrite=true;}};
 }
 const first=await open("new");
 const facts={taskIdentity:"fixture-writer-aviso",instruction:"Añade la ventana horaria sólo a horario.txt.",
  intent:"implementation",scope:{kind:"known",expectedPaths:[target]},
  writes:[{path:target,changeKind:"behavior"}],riskOperations:[],session:{estimatedMinutes:10,continuation:false},
  testing:{kind:"required"},review:{kind:"dual_explicit",estimatedMinutes:5},unresolvedDecisions:[]};
 const command=first.commands.get("asen-plan");
 assert.ok(command);
 await command.handler(JSON.stringify(facts),first.context);
 const plan=JSON.parse(first.uiNotices.at(-1)!);
 assert.equal(plan.route,"orchestrate");
 const worker=plan.persistedTasks.find((item:any)=>item.planTaskId.endsWith(":worker"));
 assert.ok(worker?.todoId);
 assert.equal((await first.use("asen_plan_dispatch_next")).details.status,"blocked");
 assert.equal(launches,0);
 assert.equal(await readFile(join(repo,target),"utf8"),before);
 first.allow();
 const run=(await first.use("asen_plan_dispatch_next")).details;
 assert.equal(run.status,"dispatched",run.reason);
 assert.equal(run.todoId,worker.todoId);
 assert.equal(run.role,"worker");
 const deadline=Date.now()+10_000;
 while(Date.now()<deadline&&!first.uiNotices.some(line=>line.includes("no puede confirmar la entrega"))){
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.ok(first.uiNotices.some(line=>line.includes("no puede confirmar la entrega")));
 assert.ifError(writerError);
 assert.equal(launches,1);assert.equal(writes,1);assert.equal(attempts,1);
 assert.equal(await readFile(join(repo,target),"utf8"),before+line);
 assert.equal(await todoState(worker.todoId),"succeeded","Escritura completada no implica revisión aprobada");
 const attempted=await rows();
 assert.equal(attempted.length,1);
 assert.equal(attempted[0]?.agentId,run.agentId);
 assert.equal(attempted[0]?.delivery,"attempted");
 await first.shutdown();

 const reopened=await open("resume");
 assert.deepEqual(sent,[]);
 assert.ok(reopened.uiNotices.some(line=>line.includes("entrega incierta")));
 const inspected=(await reopened.use("asen_agent_status",{id:run.agentId})).details;
 assert.equal(inspected.task.record.state,"completed");
 await assert.rejects(()=>reopened.use("asen_agent_ack",{eventId:attempted[0]!.eventId}),
  /Inspect this exact terminal agent|enqueued/u);
 assert.deepEqual(await rows(),attempted);
 assert.deepEqual((await links.list(identity)).map(row=>[row.taskId,row.agentId]),[[worker.todoId,run.agentId]]);
 assert.equal(await todoState(worker.todoId),"succeeded");
 assert.equal(launches,1);assert.equal(writes,1);assert.equal(attempts,1);assert.equal(confirmations,2);
 assert.equal(await readFile(join(repo,target),"utf8"),before+line);
 assert.equal(await readFile(join(repo,"intacto.txt"),"utf8"),"No cambiar\n");
 assert.equal(git("status","--porcelain=v1","--untracked-files=all"),"M "+target);
 assert.equal(git("rev-parse","HEAD"),head);
 await reopened.shutdown();
});
