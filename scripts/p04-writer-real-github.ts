/** P04: Writer NVIDIA real, autoridad exclusiva del ensayo desechable.
 * No acredita consentimiento humano Pi, ni autoriza escritura productiva.
 */
import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync} from "node:fs";
import {publishReceipt} from "./p04-atomic-receipt.mjs";
import {classifyWriterFailure,writerExitReceipt} from "./p04-writer-diagnostics.mjs";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as pause} from "node:timers/promises";
import {createT06ReadOnlyGitFixture} from "../src/runtime/agents/t06-read-only-git-fixture.js";
import {normalizeT06PiChildSelection} from "../src/runtime/agents/t06-pi-receipt-validator.js";
import {PiProcessRunner} from "../src/agents/pi-process-runner.js";
import {Dispatcher} from "../src/agents/dispatcher.js";
import {EvidenceStore} from "../src/evidence/store.js";
import {issueOddDecision} from "../tests/helpers/odd-routing.js";
import {buildOrchestrationPlan} from "../src/orchestration/orchestrator.js";
import {decideLifecycleApplicability} from "../src/lifecycle/applicability.js";
import {issueOrganicWriterAdmission} from "../src/lifecycle/skill-lifecycle.js";
import {issueSkillContext} from "../src/skills/context.js";
import {selectSkills} from "../src/skills/registry.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {PersistentAgentStore,parseAgentStore} from "../src/runtime/agents/agent-store.js";
import {SessionTodoStore,parseTodoFile} from "../src/runtime/lifecycle/todo-store.js";
import {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";
import {TaskAgentTodoReconciler} from "../src/runtime/agents/task-agent-reconciler.js";
import {AgentRuntime} from "../src/agents/agent-runtime.js";

// Código histórico conservado para trazabilidad, no como lanzador reutilizable.
function exigirEnsayoNoRetirado():void{throw Error("P04: ensayo NVIDIA histórico consumido; ejecución retirada");}
exigirEnsayoNoRetirado();
const model="nvidia/nemotron-3.5-lightning-30b-a3b",id="p04-real-writer:worker",sessionId="p04-real-writer-session",content="ASEN-P04-PARTIAL-A";
const selection={phase:"apply",codeChange:true,risk:"high"} as const;
const root=realpathSync(process.cwd()),expected=process.env.ASEN_EXPECTED_SHA;
const hash=(value:Buffer|string)=>createHash("sha256").update(value).digest("hex");
const git=(cwd:string,...args:string[])=>execFileSync("git",["-C",cwd,...args],{encoding:"utf8",env:isolatedGitEnvironment(),stdio:["ignore","pipe","pipe"],timeout:10000}).trim();
const read=(file:string)=>JSON.parse(readFileSync(file,"utf8"));
const save=publishReceipt;
const skills=selectSkills(selection).map(s=>s.path);
assert.equal(process.platform,"linux");
assert.ok(expected&&/^[a-f0-9]{40}$/u.test(expected));
assert.equal(git(root,"rev-parse","HEAD"),expected);
assert.equal(git(root,"status","--porcelain","--untracked-files=all"),"");
const piRoot=join(root,"node_modules","@earendil-works","pi-coding-agent"),pi=read(join(piRoot,"package.json"));
assert.equal(pi.version,"1.6.0");
const cli=join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi);
assert.ok(existsSync(cli));
const configDir=process.env.PI_CODING_AGENT_DIR;
assert.ok(configDir&&process.env.NVIDIA_API_KEY);
const retry=read(join(configDir,"settings.json")).retry;
assert.equal(retry.enabled,false);assert.equal(retry.maxRetries,0);assert.equal(retry.provider.maxRetries,0);
type Fixture={project:string;source:string;other:string;head:string;privateDir:string};
const files=(f:Fixture)=>({agents:join(f.privateDir,"agents.json"),todos:join(f.privateDir,"todos.json"),links:join(f.privateDir,"links.json"),pid:join(f.privateDir,"child.json"),checkpoint:join(f.privateDir,"checkpoint.json")});
const scope=(f:Fixture)=>({sessionId,projectId:f.project});
function verifyFixture(f:Fixture){
 assert.ok(f.project!==root&&f.project!==f.source&&f.project!==f.other);
 assert.equal(git(f.project,"rev-parse","HEAD"),f.head);assert.equal(git(f.source,"rev-parse","HEAD"),f.head);
 assert.equal(git(f.source,"status","--porcelain"),"");assert.equal(git(f.other,"status","--porcelain"),"");
}
async function worker(f:Fixture){
 verifyFixture(f);assert.equal(git(f.project,"status","--porcelain"),"");
 const p=files(f),identity=scope(f),candidate={id:"p04-writer-fixture",repository:f.project,revision:f.head,createdAt:new Date().toISOString()};
 const decision=issueOddDecision({taskId:"p04-real-writer",repository:f.project,paths:["a.txt"],writes:[{path:"a.txt",changeKind:"behavior"}]});
 const plan=buildOrchestrationPlan({taskId:"p04-real-writer",repository:f.project,prompt:"Escritura de prueba aislada",candidate},decision);
 assert.ok(plan.routeEvidence);
 const applicability=decideLifecycleApplicability(decision,{taskIdentity:"p04-real-writer",repositoryIdentity:f.project,candidate:{id:candidate.id,repository:f.project,revision:f.head},explicitMode:"organic",affectedSubsystems:["ensayo"],expectedPaths:["a.txt"],requiredArtifacts:[]});
 const writerAdmission=issueOrganicWriterAdmission(applicability,["a.txt"]);
 const skillContext=issueSkillContext(id,f.project,candidate,selection),skillPaths=selectSkills(skillContext).map(s=>s.path);
 const evidence=new EvidenceStore(),createdAt=new Date().toISOString();
 evidence.addRouteDecision(candidate,plan.routeEvidence,{id:"p04-route",summary:"Autoridad exclusiva de fixture P04; no consentimiento TUI",createdAt});
 for(const kind of ["work-unit","scope","rollback"] as const)evidence.add(candidate,{id:"p04-"+kind,kind,status:"pass",summary:"Ensayo limitado a a.txt; sin commit ni integración",createdAt});
 const {store:agents,quarantined}=await PersistentAgentStore.open(p.agents);assert.equal(quarantined,undefined);
 const todos=await SessionTodoStore.open(p.todos),links=new TaskAgentLinkStore(p.links);
 const metadata={role:"worker" as const,skillSelection:selection,skillPaths};
 const task=await todos.add("Writer real P04",identity,undefined,undefined,"asen-plan:p04-real-writer",[],"Escribir únicamente a.txt",metadata);
 await todos.add("Sucesora no autorizada",identity,undefined,undefined,"asen-plan:p04-successor",[task.taskId],"No ejecutar hasta revisar la raíz",metadata);
 const request={id,role:"worker" as const,repository:f.project,isolationKey:sessionId,owner:{kind:"user" as const,id:"pi:"+sessionId},candidate,writeSurfaces:["a.txt"],skillContext,skillPaths,writerAdmission,model,thinking:"minimal" as const,prompt:"Ensayo aislado. Usa exactamente UNA llamada nativa write para reemplazar solo a.txt con el texto UTF-8 exacto: "+content+" . Sin espacio ni salto final. No uses shell, read, edit ni hagas commits. Detente tras escribir."};
 let pid=0,observedModel="unknown",starts=0,ends=0,errors=0;
 const runner=new PiProcessRunner({command:process.execPath,rpcArgs:[cli,"--mode","rpc"],policyRoot:root,providerCredential:"NVIDIA_API_KEY",requireChildModelBeforePrompt:true,oneShotWritePath:"a.txt",attributionFile:join(f.privateDir,"attribution.json"),exactWriteReceipt:{path:"a.txt",fileSha256:hash(content)},timeoutMs:90000,maxOutputBytes:60000,maxStreamBytes:240000,
  onProcessStart:value=>{pid=value;save(p.pid,{pid,owner:process.pid});},
  onToolExecution:e=>{
   if(e.type==="tool_execution_end"&&e.isError)errors++;
   if(e.toolName==="write"&&e.type==="tool_execution_start")starts++;
   if(e.toolName==="write"&&e.type==="tool_execution_end"){
    ends++;
    if(errors||starts!==1||ends!==1||observedModel!==model||pid<=0||readFileSync(join(f.project,"a.txt"),"utf8")!==content)return;
    // Barrera de observación exclusiva del ensayo. El supervisor mata el
    // propietario antes de que pueda grabar un resultado terminal.
    save(p.checkpoint,{pid,owner:process.pid,model:observedModel,starts,ends,errors,sha256:hash(content)});
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30000);
   }
  }
 });
 runner.subscribeChildSelection(e=>{if(e.sessionId===sessionId&&e.projectId===f.project)observedModel=normalizeT06PiChildSelection(e.model,model)??"unknown";});
 await agents.enqueueControlledWorker(request,request.owner);
 await links.bind({taskId:task.taskId,agentId:id,...identity,createdAt});
 await todos.update(task.taskId,identity,1,"running","Ensayo real autorizado exclusivamente para fixture");
 await new Dispatcher(runner,evidence,1,agents).dispatch(request);
 throw Error("Writer terminó sin que el supervisor acreditara el corte");
}
const live=(pid:number)=>{try{return !execFileSync("ps",["-o","stat=","-p",String(pid)],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim().startsWith("Z");}catch{return false;}};
const groupLive=(pgid:number)=>execFileSync("ps",["-eo","pgid=,stat="],{encoding:"utf8"}).trim().split("\n").some(line=>{const [group,stat]=line.trim().split(/\s+/u);return Number(group)===pgid&&!stat?.startsWith("Z");});
async function supervise(){
 const reportPath=process.env.ASEN_P04_REPORT;assert.ok(reportPath);
 const report={schema:"asen.p04.real-writer/v1",sha:expected,model,authorization:"TEST_FIXTURE_ONLY_NOT_HUMAN_TUI",status:"BLOCKED",stage:"fixture",failure:null as string|null,workerExit:null as ReturnType<typeof writerExitReceipt>|{event:"spawn-error";code:null;signal:null}|null,modelObserved:false,nativeWrite:false,ownerKilled:false,childGroupStopped:false,partialBytesPreserved:false,agentInterrupted:false,todoBlocked:false,linkPreserved:false,successorRejected:false,noReplay:false,repeatStable:false,globalFull:false,autoRetry:false};
 mkdirSync(dirname(resolve(reportPath)),{recursive:true,mode:0o700});
 const fixture=createT06ReadOnlyGitFixture({skillRoot:root,skillPaths:skills});
 const privateDir=realpathSync(mkdtempSync(join(tmpdir(),"asen-p04-real-")));
 const f={project:realpathSync(fixture.children[0]),source:realpathSync(fixture.sourceRoot),other:realpathSync(fixture.children[1]),head:fixture.head,privateDir};
 const p=files(f),identity=scope(f),config=join(privateDir,"fixture.json");save(config,f);
 let childPid=0,verifiedGroup=false,host:ReturnType<typeof spawn>|undefined,closed:Promise<unknown>|undefined,hostExited=false;
 try{
  verifyFixture(f);report.stage="dispatch";
  host=spawn(process.execPath,["--import","tsx",fileURLToPath(import.meta.url),"worker",config],{cwd:root,env:process.env,stdio:"ignore"});
  closed=new Promise(resolve=>{host!.once("exit",(code,signal)=>{report.workerExit=writerExitReceipt(code,signal);hostExited=true;resolve(true);});host!.once("error",()=>{report.workerExit={event:"spawn-error",code:null,signal:null};hostExited=true;resolve(false);});});
  const deadline=performance.now()+220000;
  while(performance.now()<deadline&&!existsSync(p.checkpoint)&&!hostExited)await pause(50);
  if(hostExited)report.failure="worker-exited-before-checkpoint";
  else if(!existsSync(p.checkpoint))report.failure="checkpoint-timeout";
  assert.ok(existsSync(p.checkpoint)&&!hostExited,"No se observó escritura real antes de finalizar el propietario");
  const cp=read(p.checkpoint),processInfo=read(p.pid);childPid=cp.pid;
  assert.equal(cp.owner,host.pid);assert.deepEqual(processInfo,{pid:childPid,owner:host.pid});
  assert.ok(Number.isSafeInteger(childPid)&&childPid>1&&childPid!==host.pid);
  const [actualParent,actualGroup]=execFileSync("ps",["-o","ppid=,pgid=","-p",String(childPid)],{encoding:"utf8"}).trim().split(/\s+/u).map(Number);
  assert.equal(actualParent,host.pid);assert.equal(actualGroup,childPid);verifiedGroup=true;
  assert.ok(live(childPid));assert.equal(cp.model,model);assert.equal(cp.starts,1);assert.equal(cp.ends,1);assert.equal(cp.errors,0);
  assert.equal(cp.sha256,hash(content));assert.equal(readFileSync(join(f.project,"a.txt"),"utf8"),content);
  const beforeAgent=parseAgentStore(readFileSync(p.agents,"utf8")).entries;
  const beforeTodos=parseTodoFile(readFileSync(p.todos,"utf8")).items;
  const beforeLinks=read(p.links);
  assert.equal(beforeAgent.length,1);assert.equal(beforeAgent[0]?.request.ownerProcessId,host.pid);
  assert.equal(beforeAgent[0]?.record.state,"running");assert.equal(beforeAgent[0]?.result,undefined);
  const task=beforeTodos.find(t=>t.requestId==="asen-plan:p04-real-writer");assert.ok(task);
  assert.equal(task.events.at(-1)?.state,"running");assert.equal(beforeTodos.length,2);
  assert.equal(beforeLinks.links.length,1);assert.equal(beforeLinks.links[0].taskId,task.taskId);assert.equal(beforeLinks.links[0].agentId,id);
  report.modelObserved=true;report.nativeWrite=true;report.stage="interrupt";
  assert.ok(host.kill("SIGKILL"));await closed;assert.equal(host.signalCode,"SIGKILL");report.ownerKilled=true;
  if(groupLive(childPid))process.kill(-childPid,"SIGKILL");
  for(let i=0;i<100&&groupLive(childPid);i++)await pause(50);
  assert.equal(groupLive(childPid),false);report.childGroupStopped=true;
  report.stage="recover";
  let attempts=0;
  const reopen=async()=>{
   const runtime=await AgentRuntime.open({storeFile:p.agents,runner:{run:async()=>{attempts++;throw Error("P04 forbids replay");}}});
   assert.equal(runtime.quarantined,undefined);
   const todos=await SessionTodoStore.open(p.todos),links=new TaskAgentLinkStore(p.links);
   await new TaskAgentTodoReconciler(todos,runtime,links).reconcile(identity);
   await todos.recover(identity);
   const agents=await runtime.list(identity),rows=await todos.list(identity);
   assert.equal(agents.length,1);assert.equal(agents[0]?.id,id);assert.equal(agents[0]?.state,"interrupted");
   const entry=await runtime.entry(id,identity);assert.ok(entry);assert.equal(entry.result,undefined);
   assert.deepEqual(entry.events.slice(0,2),beforeAgent[0]?.events);
   assert.deepEqual(entry.events.map(e=>e.state),["queued","running","interrupted"]);
   assert.equal(runtime.store.resumable(entry),undefined);
   await assert.rejects(()=>runtime.continue(id,identity),/cannot be resumed safely/u);
   assert.equal((await runtime.list({...identity,sessionId:"foreign"})).length,0);
   const row=rows.find(r=>r.taskId===task.taskId);assert.ok(row);assert.equal(row.current.state,"blocked");
   assert.deepEqual(row.events.slice(0,2),task.events);assert.equal(row.events.length,3);
   assert.equal(row.current.reason,"Linked agent was interrupted before completion; explicit review is required before continuing");
   const successor=rows.find(r=>r.requestId==="asen-plan:p04-successor");assert.ok(successor);assert.equal(successor.current.state,"planned");
   await assert.rejects(()=>todos.withAgentLaunch(successor.taskId,identity,async()=>{attempts++;},()=>{attempts++;}),/dependenc/i);
   assert.equal(attempts,0);assert.deepEqual(read(p.links),beforeLinks);
   assert.equal(readFileSync(join(f.project,"a.txt"),"utf8"),content);verifyFixture(f);
   assert.equal(git(f.project,"status","--porcelain"),"M a.txt");
   return {entry,rows,links:await links.list(identity)};
  };
  const once=await reopen();report.agentInterrupted=true;report.todoBlocked=true;report.linkPreserved=true;report.successorRejected=true;report.partialBytesPreserved=true;
  const twice=await reopen();assert.deepEqual(twice,once);report.noReplay=attempts===0;report.repeatStable=true;
  report.stage="complete";report.status="PASS_REAL_WRITER_RECOVERY_TEST_ONLY";
 }catch(error){report.status="BLOCKED";report.failure??=classifyWriterFailure(error);}
 finally{
  if(!verifiedGroup&&host&&!hostExited&&existsSync(p.pid)){
   const info=read(p.pid);
   if(info.owner===host?.pid&&Number.isSafeInteger(info.pid)&&info.pid>1){
    // Solo matar el grupo previamente creado por el hijo de prueba.
    try{const [parent,group]=execFileSync("ps",["-o","ppid=,pgid=","-p",String(info.pid)],{encoding:"utf8"}).trim().split(/\s+/u).map(Number);if(parent===host?.pid&&group===info.pid){childPid=info.pid;verifiedGroup=true;}}catch{/* No atribuir una identidad incierta. */}
   }
  }
  if(host&&!hostExited){host.kill("SIGKILL");await closed;}
  if(verifiedGroup&&groupLive(childPid)){try{process.kill(-childPid,"SIGKILL");}catch{}for(let i=0;i<100&&groupLive(childPid);i++)await pause(50);}
  if(verifiedGroup&&groupLive(childPid)){report.status="BLOCKED";report.failure??="child-group-not-stopped";}
  // No borrar estado ni archivos parciales: el runner desechable se elimina al cerrar el job.
  save(reportPath,report);console.log(JSON.stringify(report));
 }
 if(report.status!=="PASS_REAL_WRITER_RECOVERY_TEST_ONLY")process.exitCode=1;
}
if(process.argv[2]==="worker"){assert.ok(process.argv[3]);await worker(read(process.argv[3]));}
else await supervise();
