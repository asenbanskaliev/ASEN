/** P04: dos procesos Pi reales detenidos antes del resultado terminal.
 * La variante sin proveedor usa procesos instrumentados y un recibo DISTINTO.
 * Host de diálogo de prueba; no equivale a consentimiento humano ni a la TUI Windows. */
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as pause} from "node:timers/promises";
import {SessionManager} from "@earendil-works/pi-coding-agent";
import {createAsenExtension} from "../extensions/asen.js";
import {AgentRuntime} from "../src/agents/agent-runtime.js";
import {PiProcessRunner} from "../src/agents/pi-process-runner.js";
import {parseAgentStore} from "../src/runtime/agents/agent-store.js";
import {SessionTodoStore,parseTodoFile,todoProjectStorageFile} from "../src/runtime/lifecycle/todo-store.js";
import {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";
import {TaskAgentTodoReconciler} from "../src/runtime/agents/task-agent-reconciler.js";
import {ParallelTodoWorktreeJournal} from "../src/runtime/agents/parallel-todo-journal.js";
import {ParallelChildSessionJournal} from "../src/runtime/agents/parallel-todo-session-links.js";
import {ParallelChildPlanClaimJournal} from "../src/runtime/agents/parallel-child-plan-claims.js";
import {ParallelWorkerObservationJournal} from "../src/runtime/agents/parallel-worker-observation-journal.js";
import {reconcileNativeChildTerminal} from "../src/runtime/agents/parallel-native-child-terminal.js";
import {normalizeT06PiChildSelection} from "../src/runtime/agents/t06-pi-receipt-validator.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {selectSkills} from "../src/skills/registry.js";
import {publishReceipt} from "./p04-atomic-receipt.mjs";
import {classifyWriterFailure} from "./p04-writer-diagnostics.mjs";
import {matchesP04Admission} from "./p04-dual-admission.mjs";
import {registerP04Child,waitP04GroupsGone,boundedP04Probe,assertUnusedP04Report,assertDistinctP04Receipts,observeP04HostExit} from "./p04-dual-cleanup.mjs";
const root=realpathSync(process.cwd()),sha=process.env.ASEN_EXPECTED_SHA;
// Permiso de consumo de #168 agotado. Solo banco sin proveedor.
assert.ok(process.env.P04_DUAL_REAL!=="1"&&!process.env.NVIDIA_API_KEY,"P04: autorización histórica consumida; no repetir");
const real=process.env.P04_DUAL_REAL==="1",model="nvidia/nemotron-3.5-lightning-30b-a3b";
const paths=["a.txt","b.txt"],value=path=>"ASEN-P04-PARTIAL-"+path;
const hash=text=>createHash("sha256").update(text).digest("hex");
const read=file=>JSON.parse(readFileSync(file,"utf8"));
const git=(cwd,...args)=>execFileSync("git",["-C",cwd,...args],{env:isolatedGitEnvironment(),encoding:"utf8",stdio:["ignore","pipe","ignore"],timeout:10000}).trim();
const agentFile=f=>join(f.privateDir,"agents.json"),linkFile=f=>join(f.privateDir,"task-agent-links.json"),todoRoot=f=>join(f.privateDir,"todos");
const marker=(f,name,kind)=>join(f.privateDir,name+"."+kind+".json");
const guard=join(root,"scripts","p04-child-guard.py"),python="/usr/bin/python3";
assert.ok(existsSync(python)&&existsSync(guard));
const reportPath=process.env.ASEN_P04_DUAL_REPORT;
const cancelReady=process.env.P04_DUAL_CANCEL_READY;
assert.ok(!cancelReady||(!real&&resolve(cancelReady)===cancelReady&&cancelReady!==reportPath));
assert.equal(process.platform,"linux");
assert.match(sha??"",/^[a-f0-9]{40}$/u);
assert.equal(git(root,"rev-parse","HEAD"),sha);
assert.equal(git(root,"status","--porcelain","--untracked-files=all"),"");
assert.ok(real?process.env.NVIDIA_API_KEY:!process.env.NVIDIA_API_KEY);
const packageDir=join(root,"node_modules","@earendil-works","pi-coding-agent"),meta=read(join(packageDir,"package.json"));
assert.equal(meta.version,"1.6.0");
const cli=join(packageDir,typeof meta.bin==="string"?meta.bin:meta.bin.pi);
assert.ok(existsSync(cli));
function setup(){
 const base=realpathSync(mkdtempSync(join(tmpdir(),"asen-p04-dual-"))),project=join(base,"repo"),home=join(base,"home"),privateDir=join(home,".asen"),piDir=join(home,"pi");
 try{
 mkdirSync(project);mkdirSync(privateDir,{recursive:true,mode:0o700});mkdirSync(piDir,{mode:0o700});
 writeFileSync(join(piDir,"settings.json"),JSON.stringify({retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},compaction:{enabled:false},cacheWarming:"off"}),{mode:0o600});
 writeFileSync(join(piDir,"tools.json"),JSON.stringify({remove:["read","edit"]}),{mode:0o600});
 git(project,"init","-q","-b","p04-dual");git(project,"config","user.name","ASEN prueba");git(project,"config","user.email","test@example.invalid");git(project,"config","core.autocrlf","false");
 for(const path of [...paths,"c.txt"])writeFileSync(join(project,path),"original");
 const selection={selectionProfile:"organic",phase:"apply",risk:"low",defect:false,codeChange:false,behaviorChange:false,filesTouched:1};
 for(const skill of selectSkills(selection)){const target=join(project,skill.path);mkdirSync(dirname(target),{recursive:true});copyFileSync(join(root,skill.path),target);}
 git(project,"add",".");git(project,"commit","-qm","base aislada");git(project,"branch","main");
 writeFileSync(join(privateDir,"profiles.json"),JSON.stringify({schema:"asen.runtime-profiles/v1",active:"ensayo",profiles:[{name:"ensayo",mode:"full-delegation",routes:{worker:{model,thinking:"minimal"}}}]}),{mode:0o600});
 const f={base,project,home,privateDir,piDir,head:git(project,"rev-parse","HEAD")};
 publishReceipt(join(base,"fixture.json"),f);return f;
 }catch(error){try{rmSync(base,{recursive:true,force:true,maxRetries:3,retryDelay:50});}catch(cleanup){throw new AggregateError([error,cleanup],"P04 setup y limpieza fallidos");}throw error;}
}
async function worker(f){
 assert.equal(process.env.PI_CODING_AGENT_DIR,f.piDir);
 const todos=await SessionTodoStore.openProjectScoped(todoRoot(f),join(f.privateDir,"todos.json"));
 const parent=SessionManager.create(f.project,join(f.base,"parent-sessions"));
 parent.appendMessage({role:"user",content:"Ensayo aislado P04 de dos unidades",timestamp:Date.now()});
 const identity={sessionId:parent.getSessionId(),projectId:f.project},sessionFile=parent.getSessionFile();
 assert.ok(sessionFile&&existsSync(sessionFile));
 publishReceipt(join(f.privateDir,"parent.json"),{identity,sessionFile});
 const batches=new ParallelTodoWorktreeJournal(join(f.privateDir,"parallel-todo-worktrees.json"));
 const sessions=new ParallelChildSessionJournal(join(f.privateDir,"parallel-worktree-sessions.json"),batches);
 const seen=new Set(),dialogs=[];
 const runner={run:async(request,signal)=>{
  const path=request.writeSurfaces?.[0];
  assert.ok(paths.includes(path)&&request.writeSurfaces.length===1&&!seen.has(path));
  assert.equal(request.role,"worker");assert.equal(request.model,model);assert.equal(request.candidate?.revision,f.head);
  assert.equal(request.modelFallback,undefined);
  const batch=(await batches.list(identity))[0],unit=batch.tasks.find(t=>t.writeSurfaces.length===1&&t.writeSurfaces[0]===path);
  const link=(await sessions.listSource(identity)).find(t=>t.sourceTodoId===unit?.taskId);
  assert.ok(link&&unit);assert.equal(request.repository,link.childProjectId);assert.equal(request.isolationKey,link.childSessionId);
  assert.equal(realpathSync(request.repository),realpathSync(unit.worktreeRoot));assert.notEqual(request.repository,f.project);
  assert.equal(git(request.repository,"rev-parse","HEAD"),f.head);assert.equal(git(request.repository,"status","--porcelain"),"");
  assert.equal(readFileSync(join(request.repository,path),"utf8"),"original");
  seen.add(path);
  const pidReceipt=pid=>publishReceipt(marker(f,path,"pid"),{pid,owner:process.pid,agentId:request.id,sessionId:request.isolationKey});
  const selected=()=>publishReceipt(marker(f,path,"model"),{agentId:request.id,sessionId:request.isolationKey,model,real});
  const barrier=marker(f,path,"barrier"),attribution=marker(f,path,"attribution");
  const guardedArgs=[guard,String(process.pid),marker(f,path,"pid"),marker(f,path,"ack"),process.execPath];
  if(!real){
   // Proceso hijo desechable, no Pi ni proveedor. Mismo supervisor y recuperación.
   const child=spawn(python,[...guardedArgs,"--input-type=module","-e",
    "import {writeFileSync,renameSync} from 'node:fs';const [file,bytes,barrier,record]=process.argv.slice(1);writeFileSync(file,bytes);writeFileSync(barrier+'.tmp',record);renameSync(barrier+'.tmp',barrier);process.kill(process.pid,'SIGSTOP');",
    join(request.repository,path),value(path),barrier,JSON.stringify({schemaVersion:1,agentId:request.id,sessionId:request.isolationKey,toolName:"write",toolCallId:"fixture",path,fileSha256:hash(value(path))})],
    {cwd:request.repository,env:{PATH:process.env.PATH??""},stdio:"ignore",detached:true});
   const completion=new Promise(resolve=>{child.once("exit",()=>resolve({id:request.id,ok:false,output:"Fixture finalizada sin corte"}));child.on("error",()=>resolve({id:request.id,ok:false,output:"Fixture no iniciada"}));});
   if(!child.pid)return completion;
   pidReceipt(child.pid);selected();
   return completion;
  }
  const controller=new AbortController();
  const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  let observed=false;
  const pi=new PiProcessRunner({command:python,rpcArgs:[...guardedArgs,cli,"--mode","rpc"],policyRoot:root,
   providerCredential:"NVIDIA_API_KEY",requireChildModelBeforePrompt:true,oneShotWritePath:path,
   exactWriteReceipt:{path,fileSha256:hash(value(path)),barrierFile:barrier},attributionFile:attribution,
   timeoutMs:120000,maxOutputBytes:60000,maxStreamBytes:240000,
   onProcessStart:pidReceipt,onToolExecution:e=>{if(e.toolName!=="write"||e.isError)controller.abort();}});
  const unsubscribe=pi.subscribeChildSelection(e=>{
   if(e.taskId!==request.id||e.sessionId!==request.isolationKey||e.projectId!==request.repository||normalizeT06PiChildSelection(e.model,model)!==model){controller.abort();return;}
   if(!observed){observed=true;selected();}
  });
  try{return await pi.run(request,combined);}finally{unsubscribe();}
 }};
 const agents=await AgentRuntime.open({storeFile:agentFile(f),runner,maxConcurrency:2});
 const tools=new Map();
 createAsenExtension({homeDir:()=>f.home,packageRoot:root,agentRuntimeFactory:async()=>agents,todoStoreFactory:async()=>todos,
  enableWorkspaceRuntime:false,enableMemoryRuntime:false,enableTodoRuntime:false,deferSessionStart:true})({
  registerCommand(){},registerTool(tool){tools.set(tool.name,tool);},on(){}
 });
 const titles=["Preparar dos carpetas Git aisladas?","Preparar sesiones hijas Pi sin iniciar modelos?","Autorizar las dos escrituras ODD exactas de este lote?"];
 const ctx={cwd:f.project,mode:"tui",hasUI:true,sessionManager:parent,isIdle:()=>true,ui:{notify(){},confirm:async title=>{
  if(title!==titles[dialogs.length])return false;dialogs.push(title);return true;
 }}};
 const params={instruction:"Usa exactamente una llamada a write con los argumentos de tu objetivo. Copia content literalmente, sin añadir caracteres. No uses otras herramientas ni hagas commits. Detente tras escribir.",intent:"implementation",
  scope:{kind:"known",expectedPaths:[...paths,"c.txt"]},writes:[...paths,"c.txt"].map(path=>({path,changeKind:"documentation"})),
  riskOperations:[],session:{estimatedMinutes:120,continuation:false},testing:{kind:"required"},review:{kind:"none",estimatedMinutes:0},unresolvedDecisions:[],
  taskUnits:[{id:"a",objective:'write con argumentos {"path":"a.txt","content":"'+value("a.txt")+'"}',estimatedMinutes:40,dependsOn:[],writePaths:["a.txt"]},
   {id:"b",objective:'write con argumentos {"path":"b.txt","content":"'+value("b.txt")+'"}',estimatedMinutes:40,dependsOn:[],writePaths:["b.txt"]},
   {id:"c",objective:"No ejecutar la sucesora en este ensayo",estimatedMinutes:40,dependsOn:["a","b"],writePaths:["c.txt"]}]};
 const detail=(await tools.get("asen_plan_request").execute("call",params,undefined,undefined,ctx)).details;
 assert.deepEqual(dialogs,titles);assert.equal(detail.persistence.status,"saved");assert.equal(detail.worktreePreparation.status,"prepared");assert.equal(detail.childPreparation.status,"prepared");
 assert.equal(detail.supervisedLaunch.status,"started");assert.equal(detail.supervisedLaunch.started.length,2);
 publishReceipt(join(f.privateDir,"admitted.json"),{admitted:detail.supervisedLaunch.started,dialogs:dialogs.length,real});
 // Mantener vivo al propietario sin inventar terminación de los agentes.
 await pause(210000);throw Error("P04 corte no acreditado");
}
async function processInfo(pid){
 if(!Number.isSafeInteger(pid)||pid<=1)return undefined;
 const output=await boundedP04Probe(["-o","ppid=,pgid=,stat=","-p",String(pid)]);
 if(output===undefined)return undefined;
 const [parent,group,state]=output.trim().split(/\s+/u);
 if(!state||!Number.isSafeInteger(Number(parent))||!Number.isSafeInteger(Number(group)))return undefined;
 return {parent:Number(parent),group:Number(group),state};
}
async function groupLive(pid,timeout=3000){
 const output=await boundedP04Probe(["-eo","pgid=,stat="],timeout);
 if(output===undefined)return true;
 return output.trim().split("\n").some(line=>{const [group,state]=line.trim().split(/\s+/u);return Number(group)===pid&&!state?.startsWith("Z");});
}
async function supervise(){
 assert.ok(reportPath&&resolve(reportPath)===reportPath);
 assertUnusedP04Report(reportPath);
 mkdirSync(dirname(reportPath),{recursive:true,mode:0o700});
 if(cancelReady)assertDistinctP04Receipts(reportPath,cancelReady);
 const report={schema:"asen.p04.dual-recovery/v1",sha,mode:real?"real-nvidia":"fixture-no-provider",model:real?model:null,authorization:"TEST_HOST_ONLY",humanConsent:false,nativeParentTui:false,status:"BLOCKED",stage:"fixture",failure:null,
  bothAdmitted:false,bothStoppedAfterWrite:false,ownerKilled:false,groupsStopped:false,changesPreserved:false,interrupted:0,blocked:0,reopens:0,noReplay:false,successorNotStarted:false,globalFull:false,autoRetry:false,autoMerge:false,billingVerified:false};
 let f,host,hostState,cleanupDone=false,cleanupDeadline,termination=null;const verified=new Map(),acknowledged=new Set();
 const handlers=new Map(["SIGTERM","SIGINT","SIGHUP"].map(signal=>[signal,()=>{termination??=signal;} ]));
 for(const [signal,handler] of handlers)process.on(signal,handler);
 const checkTermination=()=>{if(termination)throw Error("P04 supervisor interrupted");if(hostState?.error)throw hostState.error;};
 async function discover(){
  if(!host?.pid||hostState?.exited||!f||termination||!existsSync(join(f.privateDir,"admitted.json")))return;
  const {identity,sessionFile}=read(join(f.privateDir,"parent.json"));
  assert.equal(identity.projectId,f.project);assert.equal(SessionManager.open(sessionFile).getSessionId(),identity.sessionId);
  const admission=read(join(f.privateDir,"admitted.json")),source=new ParallelTodoWorktreeJournal(join(f.privateDir,"parallel-todo-worktrees.json")),sessions=new ParallelChildSessionJournal(join(f.privateDir,"parallel-worktree-sessions.json"),source);
  const batches=await source.list(identity),owners=await sessions.listSource(identity);
  if(batches.length!==1)return;
  const batch=batches[0],entries=parseAgentStore(readFileSync(agentFile(f),"utf8")).entries,links=read(linkFile(f)).links;
  for(const path of paths)if(!verified.has(path)&&existsSync(marker(f,path,"pid"))){
   try{
    const receipt=read(marker(f,path,"pid")),pid=receipt.pid,info=await processInfo(pid);
    if(receipt.owner===host.pid&&Number.isSafeInteger(pid)&&pid>1&&pid!==host.pid&&info?.parent===host.pid&&info.group===pid&&!info.state.startsWith("Z")){
     const unit=batch.tasks.find(t=>t.writeSurfaces?.length===1&&t.writeSurfaces[0]===path),child=owners.find(t=>t.sourceTodoId===unit?.taskId);
     if(!child||termination||hostState?.exited||hostState?.error)continue;
     const rows=parseTodoFile(readFileSync(todoProjectStorageFile(todoRoot(f),child.childProjectId),"utf8")).items;
     if(rows.length!==1||!matchesP04Admission({path,receipt,ownerPid:host.pid,fixtureHead:f.head,parent:identity,batch,owners,entries,links,admission,childTodo:rows[0],real}))continue;
     // Correlación con los diarios, no solo con la propuesta de PID.
     // El host y supervisor son código de confianza del mismo UID.
     registerP04Child(verified,acknowledged,path,{...receipt,pid},record=>publishReceipt(marker(f,path,"ack"),record));
    }
   }catch(error){
    // Si el PID ya fue verificado, fallar sin perder su propiedad de limpieza.
    if(verified.has(path))throw error;
    // Un PID no verificado nunca se señala.
   }
  }
 }
 async function stop(){
  if(cleanupDone)return true;
  // No conceder nuevos acuses durante la limpieza.
  cleanupDeadline??=performance.now()+8000;
  if(host&&!hostState?.exited){
   try{host.kill("SIGKILL");}catch{/* Un fallo al señalar no confirma salida. */}
   let timer;
   try{await Promise.race([hostState.closed,new Promise(resolve=>{timer=setTimeout(resolve,Math.max(0,cleanupDeadline-performance.now()));})]);}
   finally{clearTimeout(timer);}
  }
  if(host&&!hostState?.exited){host.unref();return false;}
  // Este banco retirado solo ejecuta hijos sintéticos sin descendientes.
  // PDEATHSIG los termina al caer el host; no señalar grupos numéricos reutilizables.
  // Si faltan marcadores, no afirmar que conocemos todos los grupos.
  if(!f||!host?.pid||!paths.every(path=>existsSync(marker(f,path,"pid"))))return false;
  const groups=new Set();
  for(const path of paths){const receipt=read(marker(f,path,"pid"));if(receipt.owner!==host.pid||!Number.isSafeInteger(receipt.pid)||receipt.pid<=1||receipt.pid===host.pid)return false;groups.add(receipt.pid);}
  if(groups.size!==2)return false;
  cleanupDone=await waitP04GroupsGone(groups,cleanupDeadline,groupLive);
  return cleanupDone;
 }
 try{
  f=setup();report.stage="launch";
  const env={...isolatedGitEnvironment(),HOME:f.home,USERPROFILE:f.home,PI_CODING_AGENT_DIR:f.piDir,ASEN_EXPECTED_SHA:sha,P04_DUAL_REAL:real?"1":"0",PI_TELEMETRY:"0",ASEN_NO_SKILL_REGISTRY:"1"};
  // Eliminar credenciales heredadas; solo la clave expresamente autorizada.
  const workerEnv=Object.fromEntries(Object.entries(env).filter(([key])=>["PATH","HOME","USERPROFILE","LANG","LC_ALL","TMPDIR","TMP","TEMP","GIT_CONFIG_NOSYSTEM","GIT_CONFIG_GLOBAL","GIT_TERMINAL_PROMPT","PI_CODING_AGENT_DIR","ASEN_EXPECTED_SHA","P04_DUAL_REAL","PI_TELEMETRY","ASEN_NO_SKILL_REGISTRY"].includes(key)));
  if(real)workerEnv.NVIDIA_API_KEY=process.env.NVIDIA_API_KEY;
  host=spawn(python,[guard,"--host",String(process.pid),process.execPath,"--import","tsx",fileURLToPath(import.meta.url),"worker",join(f.base,"fixture.json")],{cwd:root,env:workerEnv,stdio:"ignore",detached:true});
  hostState=observeP04HostExit(host);
  const deadline=performance.now()+(real?190000:90000);
  while(performance.now()<deadline&&!hostState.exited){
   checkTermination();await discover();checkTermination();
   if(cancelReady&&acknowledged.size===2){
    publishReceipt(cancelReady,{host:host.pid,groups:[...verified.values()].map(x=>x.pid)});
    const cancelDeadline=performance.now()+15000;while(performance.now()<cancelDeadline&&!termination)await pause(25);
    checkTermination();throw Error("P04 negative test did not send termination");
   }
   if(acknowledged.size===2&&existsSync(join(f.privateDir,"admitted.json"))&&paths.every(path=>existsSync(marker(f,path,"barrier"))&&existsSync(marker(f,path,"model")))){
    const states=await Promise.all(paths.map(path=>processInfo(verified.get(path).pid)));checkTermination();
    if(states.every(info=>info?.state?.startsWith("T")))break;
   }
   await pause(50);
  }
  checkTermination();assert.ok(!hostState.exited&&verified.size===2&&acknowledged.size===2);assert.equal(new Set([...verified.values()].map(x=>x.pid)).size,2);
  report.stage="admission";
  const {identity,sessionFile}=read(join(f.privateDir,"parent.json")),admission=read(join(f.privateDir,"admitted.json"));
  assert.equal(admission.real,real);assert.equal(admission.dialogs,3);assert.equal(admission.admitted.length,2);
  assert.equal(SessionManager.open(sessionFile).getSessionId(),identity.sessionId);assert.equal(identity.projectId,f.project);
  const sourceJournal=new ParallelTodoWorktreeJournal(join(f.privateDir,"parallel-todo-worktrees.json")),sessionJournal=new ParallelChildSessionJournal(join(f.privateDir,"parallel-worktree-sessions.json"),sourceJournal);
  const [batch]=await sourceJournal.list(identity),owners=await sessionJournal.listSource(identity);
  assert.equal(batch.state,"prepared");assert.equal(batch.sourceHead,f.head);assert.equal(batch.tasks.length,2);assert.equal(owners.length,2);
  const beforeAgents=parseAgentStore(readFileSync(agentFile(f),"utf8")).entries,beforeLinks=read(linkFile(f)),beforeSource=parseTodoFile(readFileSync(todoProjectStorageFile(todoRoot(f),f.project),"utf8")).items;
  assert.equal(beforeAgents.length,2);assert.equal(beforeLinks.links.length,2);assert.equal(beforeSource.length,3);assert.equal(beforeSource.find(t=>t.dependsOn?.length===2)?.events.at(-1)?.state,"planned");
  report.stage="verify-stopped-writers";
  const records=await Promise.all(paths.map(async path=>{
   const proc=verified.get(path),unit=batch.tasks.find(t=>t.writeSurfaces.length===1&&t.writeSurfaces[0]===path),owner=owners.find(t=>t.sourceTodoId===unit.taskId);
   const barrier=read(marker(f,path,"barrier")),selection=read(marker(f,path,"model")),entry=beforeAgents.find(e=>e.record.id===proc.agentId);
   const info=await processInfo(proc.pid);checkTermination();assert.equal(info?.parent,host.pid);assert.ok(info?.state?.startsWith("T"));
   assert.equal(proc.sessionId,owner.childSessionId);assert.deepEqual(selection,{agentId:proc.agentId,sessionId:proc.sessionId,model,real});
   assert.equal(barrier.schemaVersion,1);assert.equal(barrier.agentId,proc.agentId);assert.equal(barrier.sessionId,proc.sessionId);assert.equal(barrier.toolName,"write");assert.ok(barrier.toolCallId);assert.equal(barrier.path,path);assert.equal(barrier.fileSha256,hash(value(path)));
   if(real){
    const claim=read(marker(f,path,"attribution")+".t06-claim");
    assert.equal(claim.agentId,proc.agentId);assert.equal(claim.sessionId,proc.sessionId);assert.equal(claim.path,path);assert.equal(claim.toolCallId,barrier.toolCallId);assert.equal(claim.status,"claimed-not-verified");
    assert.ok(existsSync(marker(f,path,"attribution")));
   }
   const child={sessionId:owner.childSessionId,projectId:owner.childProjectId};
   assert.equal(SessionManager.open(owner.nativeSessionFile).getSessionId(),child.sessionId);
   const [row]=parseTodoFile(readFileSync(todoProjectStorageFile(todoRoot(f),child.projectId),"utf8")).items;
   assert.equal(entry.record.state,"running");assert.equal(entry.request.ownerProcessId,host.pid);assert.equal(entry.result,undefined);assert.equal(row.events.at(-1).state,"running");
   assert.ok(admission.admitted.some(a=>a.agentId===entry.record.id&&a.childTodoId===row.taskId&&a.sourceTodoId===unit.taskId));
   assert.ok(beforeLinks.links.some(l=>l.taskId===row.taskId&&l.agentId===entry.record.id&&l.sessionId===child.sessionId&&l.projectId===child.projectId));
   assert.equal(git(child.projectId,"rev-parse","HEAD"),f.head);assert.equal(git(child.projectId,"status","--porcelain"),"M "+path);assert.equal(readFileSync(join(child.projectId,path),"utf8"),value(path));
   return {child,entry,row,path};
  }));
  checkTermination();report.bothAdmitted=true;report.bothStoppedAfterWrite=true;report.stage="interrupt";
  assert.equal(await stop(),true);assert.equal(host.signalCode,"SIGKILL");report.ownerKilled=true;report.groupsStopped=true;report.stage="recover";
  let launches=0,prior;
  for(let i=0;i<2;i++){
   checkTermination();const reopened=SessionManager.open(sessionFile);assert.equal(reopened.getSessionId(),identity.sessionId);assert.equal(reopened.getCwd(),identity.projectId);
   const agents=await AgentRuntime.open({storeFile:agentFile(f),runner:{run:async()=>{launches++;throw Error("P04 no replay");}}});assert.equal(agents.quarantined,undefined);
   const todos=await SessionTodoStore.openProjectScoped(todoRoot(f),join(f.privateDir,"todos.json")),links=new TaskAgentLinkStore(linkFile(f)),claims=new ParallelChildPlanClaimJournal(join(f.privateDir,"parallel-child-plan-claims.json")),observations=new ParallelWorkerObservationJournal(join(f.privateDir,"parallel-worker-observations.json"));
   const after=[];
   for(const item of records){
    const list=await agents.list(item.child);assert.equal(list.length,1);const record=list[0];
    assert.equal(record.id,item.entry.record.id);assert.equal(record.state,"interrupted");
    await reconcileNativeChildTerminal({record,todos,agents,links,sourceJournal,sessionJournal,claims,observations});
    const nativeRows=await todos.list(item.child);assert.equal(nativeRows.length,1);assert.equal(nativeRows[0].taskId,item.row.taskId);assert.equal(nativeRows[0].current.state,"blocked");assert.equal(nativeRows[0].current.reason,"Linked agent was interrupted before completion; explicit review is required before continuing");
    await new TaskAgentTodoReconciler(todos,agents,links).reconcile(item.child);await todos.recover(item.child);
    const entry=await agents.entry(record.id,item.child),rows=await todos.list(item.child);assert.equal(rows.length,1);
    assert.equal(entry.result,undefined);assert.deepEqual(entry.request,item.entry.request);assert.deepEqual(entry.events.slice(0,-1),item.entry.events);assert.equal(entry.events.length,item.entry.events.length+1);
    assert.equal(rows[0].taskId,item.row.taskId);assert.equal(rows[0].current.state,"blocked");assert.deepEqual(rows[0].events.slice(0,-1),item.row.events);assert.equal(rows[0].events.length,item.row.events.length+1);
    assert.equal(agents.store.resumable(entry),undefined);await assert.rejects(()=>agents.continue(record.id,item.child),/cannot be resumed safely/u);
    assert.equal(git(item.child.projectId,"status","--porcelain"),"M "+item.path);assert.equal(readFileSync(join(item.child.projectId,item.path),"utf8"),value(item.path));
    after.push({entry,rows});
   }
   assert.deepEqual(read(linkFile(f)),beforeLinks);assert.deepEqual((await todos.list(identity)).map(({current,...row})=>row),beforeSource);
   const receipts=await observations.listSource(identity,await sessionJournal.listSource(identity));
   assert.equal(receipts.length,2);
   assert.deepEqual(receipts.map(r=>r.sourceTodoId).sort(),batch.tasks.map(t=>t.taskId).sort());
   for(const item of records){const receipt=receipts.find(r=>r.agentId===item.entry.record.id);assert.ok(receipt);assert.equal(receipt.agentState,"interrupted");assert.equal(receipt.childTodoState,"blocked");assert.equal(receipt.childSessionId,item.child.sessionId);assert.equal(receipt.childTodoId,item.row.taskId);}
   after.push(receipts);
   assert.equal((await agents.list(identity)).length,0);assert.equal(git(f.project,"rev-parse","HEAD"),f.head);assert.equal(git(f.project,"status","--porcelain"),"");
   for(const path of [...paths,"c.txt"])assert.equal(readFileSync(join(f.project,path),"utf8"),"original");
   if(i===0)prior=after;else assert.deepEqual(after,prior);
   assert.equal(launches,0);report.reopens++;
  }
  checkTermination();Object.assign(report,{changesPreserved:true,interrupted:2,blocked:2,noReplay:true,successorNotStarted:true,stage:"complete",status:real?"PASS_REAL_TWO_WRITER_RECOVERY_TEST_ONLY":"PASS_SIMULATED_TWO_PROCESS_RECOVERY_ONLY"});
 }catch(error){report.failure=classifyWriterFailure(error);}
 finally{
  try{const stopped=await stop();if(!stopped){report.status="BLOCKED";report.failure??="group-not-stopped";}else if(termination){report.ownerKilled=hostState?.signal==="SIGKILL";report.groupsStopped=true;}}catch{report.status="BLOCKED";report.failure??="cleanup-unverified";}
  if(termination){report.status="BLOCKED";report.failure="supervisor-terminated";report.terminationSignal=termination;}
  for(const [signal,handler] of handlers)process.removeListener(signal,handler);
  // Conservar el fixture completo para diagnóstico: el runner desechable lo elimina al cerrar.
  // En ejecución local, solo el operador elimina su carpeta temporal tras verificar el cierre.
  publishReceipt(reportPath,report);console.log(JSON.stringify(report));
 }
 if(!report.status.startsWith("PASS_"))process.exitCode=1;
}
if(process.argv[2]==="worker"){assert.ok(process.argv[3]);await worker(read(process.argv[3]));}
else await supervise();
