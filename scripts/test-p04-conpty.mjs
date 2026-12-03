import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {p04DispatchWitnessKeys,sameP04PhysicalPath as samePhysicalPath} from './p04-native-ui-observation.mjs';
import {publishReceipt} from './p04-atomic-receipt.mjs';

const fixture = fileURLToPath(new URL('../tests/fixtures/p04-conpty-supervisor.cpp', import.meta.url));
const receipt = 'P04 token=p04-roundtrip-82 exit=73 close=returned eof=drained job=empty';
const failedProbeReceipt = 'P04 probe=timeout child=terminated:74 close=returned eof=drained job=empty --probe-failure';
const nativeDialogReceipt = 'P04 native-dialog=visible input=command-only child=terminated:75 close=returned eof=drained job=empty --native-dialog';
const nativeNotificationReceipt = 'P04 native-notification=visible dialog=absent child=terminated:75 close=returned eof=drained job=empty --native-notification';
const nativeReopenReceipt = 'P04 native-reopen=verified input=none child=terminated:76 close=returned eof=drained job=empty --native-reopen';
const nativeApprovedReceipt = 'P04 native-approved=fixture-three-dialogs two-roots=active child=terminated:77 close=returned eof=drained job=empty --native-approved';
const deadlineMs = 10_000;
const pendingProof = Object.freeze({state:'pending-and-frozen'});
const nativeStages = ['ready', 'command-sent', 'dialog-visible', 'job-terminated', 'child-exited', 'conpty-closed', 'eof-drained', 'job-empty'];
const nativeStageLine = (stage) => `P04_STAGE ${stage}\r\n`;
const nativeStageReceipt = nativeStages.map(nativeStageLine).join('');
const notificationStageReceipt = nativeStages.map(s=>s==='dialog-visible'?'notification-visible':s).map(nativeStageLine).join('');
const reopenStages = ['reopen-verified', ...nativeStages.slice(3)];
const approvedStages = [...nativeStages.slice(0,3),'second-consent-visible','writer-consent-visible','two-roots-active',...nativeStages.slice(3)];
const approvedStageReceipt=approvedStages.map(nativeStageLine).join('');
const reopenStageReceipt = reopenStages.map(nativeStageLine).join('');
function observedNativeStages(stderr) {
  // No mostrar texto libre ni bytes de la terminal; solo hitos conocidos.
  const lines = stderr.split('\r\n');
  return [...new Set([...nativeStages, 'notification-visible', ...reopenStages, ...approvedStages])].filter(stage => lines.includes(`P04_STAGE ${stage}`));
}
// Windows puede devolver nombres cortos o distinta capitalización. Exigir que ambos existan y resuelvan al mismo destino físico.
// Los diagnósticos pueden quedar truncados por TerminateJobObject.
// No sustituir el error del supervisor ni mostrar contenido libre del diario.
function diagnosticWitness(file,keys,includeMode=false){
  try{
    const report=JSON.parse(readFileSync(file,'utf8'));
    if(!report||typeof report!=='object'||Array.isArray(report))return {witnessReadable:false};
    const safe={witnessReadable:true};
    for(const key of keys)if(typeof report[key]==='boolean')safe[key]=report[key];
    if(includeMode&&['tui','rpc','json','print','other'].includes(report.mode))safe.mode=report.mode;
    return safe;
  }catch{return {witnessReadable:false};}
}
function withProjectionCleanup(inspect, cleanup) {
  let failed = false, primary;
  try { return inspect(); }
  catch (error) { failed = true; primary = error; throw error; }
  finally {
    try { cleanup(); }
    catch (error) {
      if (failed) throw new AggregateError([primary,error], 'P04 fallo de proyección y limpieza');
      throw error;
    }
  }
}

class WatchdogTimeout extends Error {}
class ProbeFailure extends Error {}

function supervise(exe, mode, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [mode], { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const expected = `${mode === '--native-approved' ? nativeApprovedReceipt : mode === '--native-reopen' ? nativeReopenReceipt : mode === '--native-dialog' ? nativeDialogReceipt : mode === '--native-notification' ? nativeNotificationReceipt : mode === '--probe-failure' ? failedProbeReceipt : `${receipt} ${mode}`}\r\n`;
    const budget = mode === '--native-approved' ? 120_000 : mode.startsWith('--native-') ? 45_000 : deadlineMs;
    const deadline = performance.now() + budget;
    let receiptOnTime = false;
    let stdout = '';
    let stderr = '';
    let overflow = false;
    let failure;
    let timedOut = false;
    let killed = false;
    let reap;
    let reapDeadline, pendingRequestSent = false;
    function collect(buffer, chunk) {
      if (buffer.length + chunk.length <= 4096) return buffer + chunk;
      overflow = true;
      return buffer;
    }
    child.on('error', (error) => { failure ??= error; });
    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      stdout = collect(stdout, chunk);
      if (!timedOut && !overflow && stdout === expected && performance.now() < deadline) receiptOnTime = true;
    });
    child.stderr?.setEncoding('utf8').on('data', (chunk) => {
      stderr = collect(stderr, chunk);
      if (mode === '--native-dialog' && env.P04_PENDING_REQUEST && !overflow && !pendingRequestSent &&
          stderr.split('\r\n').includes('P04_STAGE dialog-visible')) {
        pendingRequestSent = true;
        try { writeFileSync(env.P04_PENDING_REQUEST, 'freeze-pending\n', {flag:'wx'}); }
        catch (error) { failure ??= error; child.kill('SIGKILL'); }
      }
    });
    const timer = setTimeout(() => {
      timedOut = true;
      killed = child.kill('SIGKILL'); // On Windows, terminates this exact process handle.
      reapDeadline = performance.now() + 5_000;
      reap = setTimeout(() => {
        child.unref();
        child.stdout?.destroy();
        child.stderr?.destroy();
        reject(new Error(`P04 ${mode}: watchdog did not observe supervisor reaping`));
      }, 5_000);
    }, budget);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      clearTimeout(reap);
      if (timedOut && performance.now() >= reapDeadline) return reject(new Error(`P04 ${mode}: watchdog did not observe supervisor reaping`));
      if (failure) return reject(failure);
      if (timedOut) {
        if (!killed || code !== null || signal !== 'SIGKILL') {
          return reject(new Error(`P04 ${mode}: deadline expired without proven watchdog termination`));
        }
        if (mode !== '--hang' || !receiptOnTime || overflow || stdout !== expected || stderr !== '') {
          return reject(new Error(`P04 ${mode}: timeout without an exact pre-deadline cleanup receipt${mode.startsWith('--native-') ? '; stages=' + observedNativeStages(stderr).join(',') : ''}`));
        }
        return reject(new WatchdogTimeout(`P04 ${mode}: external timeout (${deadlineMs} ms); supervisor terminated and reaped`));
      }
      if (performance.now() >= deadline) return reject(new Error(`P04 ${mode}: completion after deadline`));
      if (mode === '--native-approved' && code === 77 && signal === null && receiptOnTime && !overflow && stdout === expected && stderr === approvedStageReceipt) return resolve(nativeApprovedReceipt);
      if (mode === '--native-dialog' && code === 75 && signal === null && receiptOnTime && !overflow && stdout === expected && stderr === nativeStageReceipt) {
        return resolve(nativeDialogReceipt);
      }
      if (mode === '--native-notification' && code === 75 && signal === null && receiptOnTime && !overflow && stdout === expected && stderr === notificationStageReceipt) return resolve(nativeNotificationReceipt);
      if (mode === '--native-reopen' && code === 76 && signal === null && receiptOnTime && !overflow && stdout === expected && stderr === reopenStageReceipt) {
        return resolve(nativeReopenReceipt);
      }
      if (mode === '--probe-failure' && code === 74 && signal === null && receiptOnTime && !overflow && stdout === expected && stderr === '') {
        return reject(new ProbeFailure('P04 probe timeout; child forcibly terminated; Job empty; supervisor exited:74 (not clean)'));
      }
      if (mode !== '--normal' || code !== 0 || signal !== null || !receiptOnTime || overflow || stdout !== expected || stderr !== '') {
        return reject(new Error(`P04 ${mode}: code=${code}, signal=${signal}, stdout=${JSON.stringify(stdout)}, stderr=${JSON.stringify(stderr)}`));
      }
      resolve(receipt);
    });
  });
}


async function observeNativeDialog(exe, work, supervisorEnv, allowed, approved=false, notificationOnly=false) {
  const repo = fileURLToPath(new URL('../', import.meta.url));
  const meta = JSON.parse(readFileSync(join(repo, 'node_modules', '@earendil-works', 'pi-coding-agent', 'package.json'), 'utf8'));
  assert.equal(meta.version, '1.6.0', 'Se requiere Pi nativo 1.6.0');
  const binary = join(repo, 'node_modules', '@earendil-works', 'pi-coding-agent', typeof meta.bin === 'string' ? meta.bin : meta.bin.pi);
  const project = join(work, 'project'), home = join(work, 'home'), probe = join(work, 'probe.ts');
  const blocked = join(work, 'forbidden-dispatch');
  const witness = join(work, 'startup.json');
  const pendingRequest=join(work,'pending-request'),pendingAck=join(work,'pending-ack');
  const identityFile = join(work, 'identity.json'), snapshotFile = join(work, 'before-reopen.json');
  const sessionFile = join(work, 'p04-session.jsonl');
  const interruptedFile = join(work,'interrupted-fixture.json');
  const linkedSnapshot=join(work,'linked-before.json'),linkedFixture=join(work,'linked-fixture.json');
  const agentFile=join(home,'.asen','agents.json'),linkFile=join(home,'.asen','task-agent-links.json');
  const linkedId='p04-synthetic-linked-worker';
  const partialBytes = 'P04 synthetic partial edit, no Writer launched\n';
  mkdirSync(project); mkdirSync(home); mkdirSync(join(home, '.asen'));
  const env = { ...supervisorEnv, ...allowed(['PATH', 'PATHEXT', 'ComSpec']), HOME:home, USERPROFILE:home,
    APPDATA:home, LOCALAPPDATA:home, PI_CODING_AGENT_DIR:join(home,'pi'), ASEN_NO_SKILL_REGISTRY:'1',
    PI_TELEMETRY:'0', TERM:'xterm-256color', GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:join(home,'empty.gitconfig'),
    GIT_TERMINAL_PROMPT:'0', ASEN_MAX_AGENTS:'2' };
  writeFileSync(env.GIT_CONFIG_GLOBAL,'');
  const git = (...args) => execFileSync('git',['-C',project,...args],{encoding:'utf8',env,stdio:['ignore','pipe','pipe']}).trim();
  git('init','-q','-b','p04-fixture');git('config','user.name','P04 fixture');git('config','user.email','p04@example.invalid');
  for(const name of ['a.txt','b.txt','c.txt'])writeFileSync(join(project,name),'original\n');
  writeFileSync(join(project,'.git','info','exclude'),'/.asen/skill-registry.md\n/.asen/skill-registry.cache.json\n');
  if(approved){
    const {selectSkills}=await import('../src/skills/registry.ts');
    for(const skill of selectSkills({selectionProfile:'organic',phase:'apply',risk:'low',defect:false,codeChange:false,behaviorChange:false,filesTouched:1})){
      const target=join(project,skill.path);mkdirSync(dirname(target),{recursive:true});copyFileSync(join(repo,skill.path),target);
    }
    git('config','core.autocrlf','false');git('add','.');
  }else git('add','--','a.txt','b.txt','c.txt');
  git('commit','-qm','base aislada');if(approved)git('branch','main');
  const baseline=git('rev-parse','HEAD'),worktrees=git('worktree','list','--porcelain');
  const inventory=()=>git('worktree','list','--porcelain','-z').split('\0').filter(field=>field.startsWith('worktree ')).map(field=>field.slice(9));
  const baselineRoots=inventory();assert.equal(baselineRoots.length,1);assert.ok(samePhysicalPath(baselineRoots[0],project));
  const profilesFile=join(home,'.asen','profiles.json');
  writeFileSync(profilesFile,JSON.stringify({schema:'asen.runtime-profiles/v1',active:'ensayo',profiles:[{name:'ensayo',mode:'full-delegation',routes:{worker:{model:'openai/gpt-4o'}}}]}));
  const facts={taskIdentity:'p04-native-dialog-2-plus-1',instruction:'Completar dos archivos y después la integración',intent:'implementation',
    scope:{kind:'known',expectedPaths:['a.txt','b.txt','c.txt']},
    writes:['a.txt','b.txt','c.txt'].map(path=>({path,changeKind:'documentation'})),
    riskOperations:[],session:{estimatedMinutes:120,continuation:false},testing:{kind:'required'},
    review:{kind:'none',estimatedMinutes:0},unresolvedDecisions:[],taskUnits:[
      {id:'a',objective:'Preparar A',estimatedMinutes:40,dependsOn:[],writePaths:['a.txt']},
      {id:'b',objective:'Preparar B',estimatedMinutes:40,dependsOn:[],writePaths:['b.txt']},
      {id:'c',objective:'Integración',estimatedMinutes:40,dependsOn:['a','b'],writePaths:['c.txt']} ]};
  const source=[
    'import {writeFileSync,readFileSync,realpathSync,existsSync} from "node:fs";',
    'import {join} from "node:path";',
    'import {execFileSync} from "node:child_process";',
    'import {observeP04Ui,sameP04PhysicalPath as samePhysicalPath} from '+JSON.stringify(pathToFileURL(join(repo,'scripts','p04-native-ui-observation.mjs')).href)+';',
    'import {publishReceipt} from '+JSON.stringify(pathToFileURL(join(repo,'scripts','p04-atomic-receipt.mjs')).href)+';',
    'import {SessionTodoStore,todoProjectStorageFile} from '+JSON.stringify(pathToFileURL(join(repo,'src','runtime','lifecycle','todo-store.ts')).href)+';',
    'import {PersistentAgentStore,parseAgentStore} from '+JSON.stringify(pathToFileURL(join(repo,'src','runtime','agents','agent-store.ts')).href)+';',
    'import {TaskAgentLinkStore} from '+JSON.stringify(pathToFileURL(join(repo,'src','runtime','agents','task-agent-link-store.ts')).href)+';',
    'import {sameWorkspaceIdentityPath} from '+JSON.stringify(pathToFileURL(join(repo,'src','runtime','workspace-store.ts')).href)+';',
    'import assert from "node:assert/strict";',
    'import {controlledInstructionPlanCommand} from '+JSON.stringify(pathToFileURL(join(repo,'src','runtime','lifecycle','route-command.ts')).href)+';',
    'import {createPiExtension} from '+JSON.stringify(pathToFileURL(join(repo,'extensions','asen.ts')).href)+';',
    'export default function(pi){',
    ' let plan; let invoked=false;const reopening=process.env.P04_REOPEN==="1",fixturePhase=process.env.P04_INTERRUPTED_FIXTURE??"";',
    ' const approved='+JSON.stringify(approved)+',notificationOnly='+JSON.stringify(notificationOnly)+'; const active=new Set();let bothActive;const activeBarrier=new Promise(resolve=>{bothActive=resolve;});',
    ' const report={extensionLoaded:true,stdinTTY:process.stdin.isTTY===true,stdoutTTY:process.stdout.isTTY===true,stderrTTY:process.stderr.isTTY===true};',
    ' const record=()=>writeFileSync('+JSON.stringify(witness)+',JSON.stringify(report));',
    ' const requestPath='+JSON.stringify(pendingRequest)+',ackPath='+JSON.stringify(pendingAck)+';',
    ' const watchPending=observer=>setInterval(()=>{if(!existsSync(requestPath))return;try{',
    '  observer.assertRecorded();',
    '  assert.equal(report.firstConfirmationPending,true,"P04 confirmation no longer pending");',
    '  assert.notEqual(report.worktreeConfirmedAnswered,true);assert.notEqual(report.unexpectedDialog,true);',
    '  report.pendingProofFrozen=true;record();',
    '  publishReceipt(ackPath,'+JSON.stringify(pendingProof)+');',
    '  // No Pi callback can run after this ACK and before exact Job termination.',
    '  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20000);',
    ' }catch{process.exit(79);}process.exit(79);},10);',
    ' record();',
    // Probar el contrato puro antes de enviar cualquier entrada a Pi.
    ' const planArgs='+JSON.stringify(JSON.stringify(facts))+';',
    ' const input=JSON.parse(planArgs), incomplete={...input};delete incomplete.taskIdentity;',
    ' const project=realpathSync.native('+JSON.stringify(project)+');',
    ' const candidate={id:"p04-preflight",repository:project,revision:'+JSON.stringify(baseline)+',createdAt:"2026-11-29T00:00:00.000Z"};',
    ' const profiles={global:JSON.parse(readFileSync('+JSON.stringify(profilesFile)+',"utf8"))};',
    ' const preview=value=>JSON.parse(controlledInstructionPlanCommand(JSON.stringify(value),project,candidate,profiles));',
    ' assert.throws(()=>preview(incomplete),/ASEN plan input must contain exactly/);',
    ' const expected=preview(input);assert.equal(expected.partitionExecution,"supervised-worktrees-required");',
    ' assert.deepEqual(expected.execution,{started:false,authorized:false});',
    ' const tasks=expected.executablePlan.tasks;assert.equal(tasks.length,3);',
    ' const roots=tasks.filter(t=>t.role==="worker"&&t.dependsOn.length===0&&t.status==="ready");',
    ' assert.equal(roots.length,2);assert.deepEqual(roots.map(t=>t.writeSurfaces.join(",")).sort(),["a.txt","b.txt"]);',
    ' const successor=tasks.find(t=>t.role==="worker"&&t.status==="waiting"&&t.dependsOn.length===2);',
    ' assert.ok(successor);assert.deepEqual([...successor.dependsOn].sort(),roots.map(t=>t.id).sort());assert.deepEqual(successor.writeSurfaces,["c.txt"]);',
    ' report.contractChecked=true;record();',
    ' const forbid=()=>{writeFileSync('+JSON.stringify(blocked)+',"blocked");throw Error("P04_NO_MODEL_OR_WORKER");};',
    ' pi.on("before_agent_start",()=>{try{forbid();}finally{process.exit(78);}});',
    ' const adapter={};',
    ' for(const [name,descriptor] of Object.entries(Object.getOwnPropertyDescriptors(pi))){if("value" in descriptor&&typeof descriptor.value==="function"){Object.defineProperty(adapter,name,{value:descriptor.value.bind(pi),enumerable:true,configurable:true,writable:true});}}',
    ' for(const name of ["on","registerCommand","registerTool","getCommands","getAllTools"]){if(typeof adapter[name]!=="function")throw Error("P04_PUBLIC_API_UNAVAILABLE");}',
    ' adapter.registerCommand=(name,command)=>{if(name==="asen-plan")plan=command.handler;return pi.registerCommand(name,command);};',
    ' const fixtureRunner={run:async request=>{',
    '  if(!approved||reopening||report.worktreeConfirmed!==true||report.childSessionsConfirmed!==true||report.writerBatchConfirmed!==true||report.confirmationsComplete!==true)return forbid();',
    '  report.runnerEntered=true;record();try{',
    '  const names=request.writeSurfaces;assert.equal(request.role,"worker");assert.equal(names?.length,1);const name=names[0];',
    '  assert.ok(["a.txt","b.txt"].includes(name)&&!active.has(name));assert.equal(request.model,"openai/gpt-4o");',
    '  report.runnerScopeChecked=true;record();',
    '  const privateDir='+JSON.stringify(join(home,'.asen'))+';',
    '  const batches=JSON.parse(readFileSync(join(privateDir,"parallel-todo-worktrees.json"),"utf8")).records;assert.equal(batches.length,1);const batch=batches[0];',
    '  assert.equal(batch.state,"prepared");assert.equal(batch.sourceHead,'+JSON.stringify(baseline)+');',
    '  const unit=batch.tasks.find(t=>t.writeSurfaces.length===1&&t.writeSurfaces[0]===name);assert.ok(unit);',
    '  assert.ok(samePhysicalPath(request.repository,unit.worktreeRoot));assert.equal(samePhysicalPath(request.repository,project),false);',
    '  report.runnerWorktreeChecked=true;record();',
    '  const sessions=JSON.parse(readFileSync(join(privateDir,"parallel-worktree-sessions.json"),"utf8")).links;assert.equal(sessions.length,2);',
    '  const linked=sessions.find(t=>t.sourceTodoId===unit.taskId);assert.ok(linked&&linked.childSessionId===request.isolationKey&&samePhysicalPath(linked.childProjectId,request.repository));',
    '  assert.equal(request.candidate?.revision,batch.sourceHead);assert.equal(execFileSync("git",["-C",request.repository,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),batch.sourceHead);',
    '  report.runnerSessionChecked=true;record();',
    '  assert.equal(readFileSync(join(request.repository,name),"utf8"),"original\\n");',
    '  writeFileSync(join(request.repository,name),"P04 fixture partial "+name+"\\n");active.add(name);if(active.size===2)bothActive();',
    '  report[name==="a.txt"?"rootAActive":"rootBActive"]=true;record();',
    '  return new Promise(()=>{});',
    '  }catch(error){report.runnerFailed=true;record();throw error;}',
    ' }};',
    ' createPiExtension({homeDir:()=>'+JSON.stringify(home)+',packageRoot:'+JSON.stringify(repo)+',profilesFile:'+JSON.stringify(profilesFile)+',enableMemoryRuntime:false,enableWorkspaceRuntime:false,enableAgentRuntime:true,enableTodoRuntime:true,autoAdvancePlans:true,agentMaxConcurrency:2,agentRunner:fixtureRunner})(adapter);',
    ' report.adapterRegistered=true;record();',
    ' pi.registerCommand("p04-observe",{description:"P04 disposable plan, no consent",handler:async(_args,ctx)=>{if(reopening||invoked||!plan||!ctx.hasUI)throw Error("P04_PLAN_UNAVAILABLE");invoked=true;report.commandEntered=true;record();ctx.ui.setWidget("p04-ready",undefined);let restore,pendingWatcher;try{restore=observeP04Ui(ctx.ui,fields=>{Object.assign(report,fields);record();});report.uiObservationInstalled=true;record();if(!approved&&!notificationOnly)pendingWatcher=watchPending(restore);if(notificationOnly){ctx.ui.notify("Preparar dos carpetas Git aisladas?","info");ctx.ui.setWidget("p04-notification",["P04-NOTIFICATION-ONLY"]);await new Promise(()=>{});return;}await plan(planArgs,ctx);restore?.assertRecorded();report.commandReturned=true;record();if(approved){assert.equal(report.worktreeConfirmed,true,"P04 worktree consent not observed");assert.equal(report.childSessionsConfirmed,true,"P04 sessions consent not observed");assert.equal(report.writerBatchConfirmed,true,"P04 final consent not observed");assert.equal(report.supervisorStarted,true,"P04 supervisor did not start");assert.equal(report.twoAdmitted,true,"P04 two admissions not observed");let timer;try{await Promise.race([activeBarrier,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("P04 fixture runners not active")),20000);})]);}finally{clearTimeout(timer);}assert.equal(active.size,2);restore.assertRecorded();assert.equal(report.confirmationsComplete,true,"P04 requires exactly three ordered affirmative confirmations");assert.notEqual(report.unexpectedDialog,true,"P04 unexpected confirmation");report.twoFixtureRunnersActive=true;record();ctx.ui.setWidget("p04-active",["P04-APPROVED-ROOTS-ACTIVE"]);}}catch(error){report.commandFailed=true;throw error;}finally{clearInterval(pendingWatcher);restore?.();record();}}});',
    ' pi.on("session_start",async(_event,ctx)=>{',
    '  report.sessionStarted=true;report.mode=["tui","rpc","json","print"].includes(ctx.mode)?ctx.mode:"other";report.hasUI=ctx.hasUI===true;report.planRegistered=typeof plan==="function";record();',
    '  try{assert.ok(plan&&ctx.hasUI&&ctx.mode==="tui");assert.equal(typeof ctx.ui.setWidget,"function");',
    '   const scope={sessionId:ctx.sessionManager.getSessionId(),projectId:realpathSync.native(ctx.cwd)};',
    '   assert.ok(scope.sessionId);assert.equal(scope.projectId,project);',
    '   const file=ctx.sessionManager.getSessionFile();assert.ok(file);',
    '   const todoRoot='+JSON.stringify(join(home,'.asen','todos'))+';',
    '   const todoPath=todoProjectStorageFile(todoRoot,scope.projectId);',
    '   if(!reopening){',
    '    assert.equal(typeof ctx.sessionManager.appendMessage,"function");',
    '    ctx.sessionManager.appendMessage({role:"user",content:[{type:"text",text:"P04_SYNTHETIC_SESSION_NO_MODEL_TURN"}],timestamp:Date.now()});',
    '    assert.ok(existsSync(file));',
    '    writeFileSync('+JSON.stringify(identityFile)+',JSON.stringify({scope,sessionFile:realpathSync.native(file),todoPath}));',
    '    ctx.ui.setWidget("p04-ready",["P04-PI-READY"]);report.readyWidgetSet=true;record();',
    '   }else{',
    '    const original=JSON.parse(readFileSync('+JSON.stringify(identityFile)+',"utf8"));',
    '    assert.equal(scope.sessionId,original.scope.sessionId);assert.ok(sameWorkspaceIdentityPath(scope.projectId,original.scope.projectId));',
    '    assert.ok(samePhysicalPath(file,original.sessionFile));',
    '    assert.ok(sameWorkspaceIdentityPath(todoPath,original.todoPath));report.reopenIdentityChecked=true;record();',
    '    assert.ok(ctx.sessionManager.getEntries().some(e=>e.type==="message"&&e.message.role==="user"&&Array.isArray(e.message.content)&&e.message.content.some(p=>p.type==="text"&&p.text==="P04_SYNTHETIC_SESSION_NO_MODEL_TURN")));',
    '    if(approved){report.recoveryChecked=true;record();ctx.ui.setWidget("p04-reopen",["P04-REOPEN-VERIFIED"]);return;}',
    '    const store=await SessionTodoStore.openProjectScoped(todoRoot,'+JSON.stringify(join(home,'.asen','todos.json'))+');',
    '    const rows=await store.list(scope);assert.equal(rows.length,3);report.reopenRowsChecked=true;record();',
    '    const previous=JSON.parse(readFileSync('+JSON.stringify(snapshotFile)+',"utf8"));',
    '    const items=rows.map(({current,...item})=>item);',
    '    const root=rows.find(r=>r.plan?.writeSurfaces?.length===1&&r.plan.writeSurfaces[0]==="a.txt");assert.ok(root);',
    '    if(fixturePhase==="linked-seed"||fixturePhase==="linked-recover"){',
    '     const before=JSON.parse(readFileSync('+JSON.stringify(linkedSnapshot)+',"utf8"));',
    '     const other=rows.find(r=>r.plan?.writeSurfaces?.[0]==="b.txt");assert.ok(other);',
    '     const links=new TaskAgentLinkStore('+JSON.stringify(linkFile)+');',
    '     const agentId='+JSON.stringify(linkedId)+';',
    '     const agentPath='+JSON.stringify(agentFile)+';',
    '     if(fixturePhase==="linked-seed"){',
    '      assert.deepEqual(items,before);assert.equal(other.current.state,"planned");',
    '      const {store:agents,quarantined}=await PersistentAgentStore.open(agentPath);assert.equal(quarantined,undefined);',
    '      assert.equal((await agents.list(scope.sessionId,scope.projectId)).length,0);',
    '      // Solo diario de ciclo de vida: queued no concede autoridad ni conserva solicitud ejecutable.',
    '      await agents.queued({id:agentId,role:"worker",owner:{kind:"user",id:"pi:"+scope.sessionId},sessionId:scope.sessionId,projectId:scope.projectId,createdAt:new Date().toISOString()});',
    '      await links.bind({taskId:other.taskId,agentId,...scope,createdAt:new Date().toISOString()});',
    '      await agents.running(agentId);',
    '      const running=await store.update(other.taskId,scope,1,"running","P04 synthetic linked lifecycle; no agent dispatched");',
    '      const entry=await agents.get(agentId,scope.sessionId,scope.projectId);assert.ok(entry);assert.equal(entry.record.state,"running");',
    '      assert.equal(entry.request.prompt,"Queued task payload unavailable");assert.equal(entry.result,undefined);',
    '      writeFileSync('+JSON.stringify(linkedFixture)+',JSON.stringify({todo:running,agent:entry,links:await links.list(scope)}));',
    '      report.linkedSeeded=true;record();',
    '     }else{',
    '      const prior=JSON.parse(readFileSync('+JSON.stringify(linkedFixture)+',"utf8"));',
    '      // Leer el diario ya recuperado por ASEN; abrir otro store aquí ocultaría un fallo del arranque.',
    '      const entries=parseAgentStore(readFileSync(agentPath,"utf8")).entries;assert.equal(entries.length,1);',
    '      const entry=entries[0];assert.equal(entry.record.id,agentId);assert.equal(entry.record.state,"interrupted");',
    '      assert.equal(entry.record.role,"worker");assert.equal(entry.record.sessionId,scope.sessionId);assert.ok(sameWorkspaceIdentityPath(entry.record.projectId,scope.projectId));',
    '      assert.deepEqual(entry.request,prior.agent.request);assert.deepEqual(entry.record.owner,prior.agent.record.owner);assert.equal(entry.result,undefined);',
    '      assert.deepEqual(entry.events.slice(0,2),prior.agent.events);assert.deepEqual(entry.events.map(e=>e.state),["queued","running","interrupted"]);',
    '      report.linkedAgentInterrupted=true;record();',
    '      assert.deepEqual(await links.list(scope),prior.links);assert.equal((await links.list({...scope,sessionId:scope.sessionId+"-foreign"})).length,0);',
    '      assert.equal((await links.list({...scope,projectId:realpathSync.native('+JSON.stringify(home)+')})).length,0);',
    '      assert.equal(other.taskId,prior.todo.taskId);assert.equal(other.current.state,"blocked");assert.equal(other.current.revision,3);',
    '      const {events:otherEvents,current:otherCurrent,...otherPlan}=other,{events:seedEvents,current:seedCurrent,...seedPlan}=prior.todo;assert.deepEqual(otherPlan,seedPlan);',
    '      assert.deepEqual(other.events.slice(0,2),prior.todo.events);assert.equal(other.current.reason,"Linked agent was interrupted before completion; explicit review is required before continuing");',
    '      assert.deepEqual(items.filter(t=>t.taskId!==other.taskId),before.filter(t=>t.taskId!==other.taskId));',
    '      const successor=rows.find(r=>r.plan?.writeSurfaces?.[0]==="c.txt");assert.ok(successor);',
    '      let launched=false;await assert.rejects(()=>store.withAgentLaunch(successor.taskId,scope,async()=>{launched=true;},()=>{launched=true;}),/dependenc/i);',
    '      await assert.rejects(()=>store.withAgentLaunch(other.taskId,scope,async()=>{launched=true;},()=>{launched=true;}),/remain active/u);assert.equal(launched,false);',
    '      report.linkedRecovered=true;record();',
    '     }',
    '    }else if(fixturePhase==="recover"){',
    '     const prior=JSON.parse(readFileSync('+JSON.stringify(interruptedFile)+',"utf8"));',
    '     assert.equal(prior.taskId,root.taskId);assert.equal(root.current.state,"blocked");assert.equal(root.current.revision,3);',
    '     const {events:rootEvents,current:rootCurrent,...rootPlan}=root,{events:seedEvents,current:seedCurrent,...seedPlan}=prior;assert.deepEqual(rootPlan,seedPlan);',
    '     assert.equal(root.events.length,3);assert.deepEqual(root.events.slice(0,2),prior.events);',
    '     report.interruptedStateChecked=true;record();',
    '     // La reconciliación real antecede a TodoStore.recover: sin vínculo no hay resultado atribuible.',
    '     assert.equal(root.current.reason,"Running Todo has no durable agent link; execution outcome unknown; explicit review required");',
    '     report.interruptedReasonChecked=true;record();',
    '     assert.deepEqual(items.filter(t=>t.taskId!==root.taskId),previous.filter(t=>t.taskId!==root.taskId));',
    '     assert.equal(readFileSync(join(project,"a.txt"),"utf8"),'+JSON.stringify(partialBytes)+');report.interruptedBytesChecked=true;record();',
    '     const successor=rows.find(r=>r.plan?.writeSurfaces?.[0]==="c.txt");assert.ok(successor);assert.equal(successor.current.state,"planned");',
    '     let launched=false;await assert.rejects(()=>store.withAgentLaunch(successor.taskId,scope,async()=>{launched=true;},()=>{launched=true;}),/dependenc/i);assert.equal(launched,false);',
    '     report.successorRejected=true;report.interruptedBlocked=true;record();',
    '    }else{',
    '     assert.ok(rows.every(r=>r.current.state==="planned"));assert.deepEqual(items,previous);',
    '     if(fixturePhase==="seed"){',
    '      // Estado y bytes sintéticos: no equivalen a autorización ni despacho de Writer.',
    '      const running=await store.update(root.taskId,scope,1,"running","P04 synthetic interruption fixture; no agent or consent");',
    '      assert.equal(running.events.at(-1).state,"running");',
    '      writeFileSync(join(project,"a.txt"),'+JSON.stringify(partialBytes)+');',
    '      writeFileSync('+JSON.stringify(interruptedFile)+',JSON.stringify(running));',
    '      report.interruptedSeeded=true;record();',
    '     }else assert.equal(fixturePhase,"");',
    '    }',
    '    report.reopenHistoryChecked=true;record();',
    '    assert.equal((await store.list({...scope,sessionId:scope.sessionId+"-foreign"})).length,0);',
    '    assert.equal((await store.list({...scope,projectId:realpathSync.native('+JSON.stringify(home)+')})).length,0);',
    '    assert.equal((await store.archived(scope)).length,0);',
    '    report.recoveryChecked=true;record();ctx.ui.setWidget("p04-reopen",["P04-REOPEN-VERIFIED"]);',
    '   }',
    '  }catch(error){report.recoveryFailed=true;record();throw error;}',
    ' });',
    ' pi.on("session_shutdown",()=>{report.sessionShutdown=true;record();});',
    '}'
  ].join('\n');
  writeFileSync(probe,source);
  // La API pública de Pi retorna void en sus comandos. La admisión se acredita
  // con diarios duraderos, nunca interpretando el valor de retorno del host.
  const args=[process.execPath,binary,'--no-extensions','--extension',probe,'--no-skills','--no-builtin-tools','--provider','openai','--model','gpt-4o','--session',sessionFile];
  assert.ok(args.every(a=>!a.includes('"')&&!a.includes('\r')&&!a.includes('\n')));
  let result;
  try{
    result=await supervise(exe,notificationOnly?'--native-notification':approved?'--native-approved':'--native-dialog',project,{...env,...(!approved&&!notificationOnly?{P04_PENDING_REQUEST:pendingRequest,P04_PENDING_ACK:pendingAck}:{}),P04_NATIVE_EXE:process.execPath,P04_NATIVE_COMMAND:args.map(a=>'"'+a+'"').join(' ')});
  }finally{
    // Solo campos acotados de un test descartable; no mostrar salida, rutas ni credenciales.
    if(approved){
      const dir=join(home,'.asen');
      const safeRead=(file,key,valid=()=>true)=>{try{const data=JSON.parse(readFileSync(file,'utf8'));const rows=data?.[key];return Array.isArray(rows)&&rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row)&&valid(row))?rows:null;}catch{return null;}};
      const batches=safeRead(join(dir,'parallel-todo-worktrees.json'),'records',b=>typeof b.state==='string');
      const sessions=safeRead(join(dir,'parallel-worktree-sessions.json'),'links');
      const claims=safeRead(join(dir,'parallel-parent-supervisor-claims.json'),'claims');
      const agents=safeRead(agentFile,'entries',e=>typeof e.record?.state==='string');
      const links=safeRead(linkFile,'links');
      const states=['queued','running','completed','failed','interrupted','cancelled'];
      const counts=Object.fromEntries(states.map(state=>[state,agents?.filter(e=>e.record?.state===state).length??null]));
      console.log('P04_DURABLE '+JSON.stringify({prepared:batches?.filter(b=>b.state==='prepared').length??null,childSessions:sessions?.length??null,supervisorClaims:claims?.length??null,taskAgentLinks:links?.length??null,agentStates:counts}));
    }
    console.log('P04_STARTUP '+JSON.stringify(diagnosticWitness(witness,['extensionLoaded','stdinTTY','stdoutTTY','stderrTTY','contractChecked','adapterRegistered','sessionStarted','hasUI','planRegistered','readyWidgetSet','commandEntered','commandReturned','commandFailed','uiObservationInstalled','firstConfirmationPending','pendingProofFrozen','writerConfirmationPending','worktreeConfirmed','worktreeConfirmedAnswered','childSessionsConfirmed','childSessionsConfirmedAnswered','writerBatchConfirmed','writerBatchConfirmedAnswered','unexpectedDialog','confirmationsComplete','supervisorReported','supervisorStarted','supervisorDeclined','supervisorBlocked','supervisorPartial','twoAdmitted','changedDuringConsent','claimBlocked','childIdentityBlocked','dispatchAmbiguous','dispatchBlocked',...p04DispatchWitnessKeys,'candidateBlocked','recordsBlocked','unclassifiedBlocker','runnerEntered','runnerScopeChecked','runnerWorktreeChecked','runnerSessionChecked','rootAActive','rootBActive','runnerFailed','twoFixtureRunnersActive','recoveryChecked','recoveryFailed','sessionShutdown'],true)));
  }
  const startup=JSON.parse(readFileSync(witness,'utf8'));
  assert.equal(startup.stdinTTY,true);assert.equal(startup.stdoutTTY,true);
  assert.equal(startup.mode,'tui');assert.equal(startup.hasUI,true);assert.equal(startup.planRegistered,true);
  assert.equal(startup.contractChecked,true);assert.equal(startup.readyWidgetSet,true);assert.equal(startup.commandEntered,true);
  if(notificationOnly){
    assert.equal(startup.uiObservationInstalled,true);assert.notEqual(startup.firstConfirmationPending,true);assert.notEqual(startup.worktreeConfirmedAnswered,true);assert.notEqual(startup.commandReturned,true);assert.notEqual(startup.commandFailed,true);assert.equal(existsSync(blocked),false);assert.equal(git('status','--porcelain'),'');assert.equal(git('worktree','list','--porcelain'),worktrees);console.log(result+' negativeControl=true providerCalls=0');return;
  }
  if(approved){
    assert.equal(startup.commandReturned,true);assert.equal(startup.twoFixtureRunnersActive,true);assert.equal(startup.confirmationsComplete,true);assert.equal(startup.writerConfirmationPending,false);assert.equal(startup.unexpectedDialog,false);
    assert.notEqual(startup.commandFailed,true);assert.equal(existsSync(blocked),false);
    const {todoProjectStorageFile,parseTodoFile}=await import('../src/runtime/lifecycle/todo-store.ts');
    const {parseAgentStore}=await import('../src/runtime/agents/agent-store.ts');
    const {SessionManager}=await import('@earendil-works/pi-coding-agent');
    const parseNativeEntries=source=>source.toString('utf8').split('\n').filter(line=>line.trim()).map(line=>JSON.parse(line));
    const assertActiveDelegation=(manager, entry)=>{
      const matches=manager.buildSessionProjection().entries.filter(p=>p.sourceEntry.id===entry.id);
      assert.equal(matches.length,1,'P04: falta la instrucción delegada en el contexto activo');
      const messages=matches[0].messages;
      assert.equal(messages.length,1,'P04: la instrucción delegada debe contribuir al contexto activo');
      assert.equal(messages[0].role,'user');
      assert.deepEqual(messages[0].content,entry.message.content);
    };
    const original=JSON.parse(readFileSync(identityFile,'utf8'));
    const privateDir=join(home,'.asen');
    const readJson=path=>JSON.parse(readFileSync(path,'utf8'));
    const batchPath=join(privateDir,'parallel-todo-worktrees.json');
    const sessionPath=join(privateDir,'parallel-worktree-sessions.json');
    const claimPath=join(privateDir,'parallel-parent-supervisor-claims.json');
    const prepared=readJson(batchPath),sessions=readJson(sessionPath),claimed=readJson(claimPath),linkSeed=readJson(linkFile);
    assert.equal(linkSeed.schema,'asen.task-agent-links/v1');assert.equal(linkSeed.revision,2);assert.equal(linkSeed.links.length,2);
    assert.equal(prepared.records.length,1);const batch=prepared.records[0];
    assert.equal(batch.state,'prepared');assert.equal(batch.sourceHead,baseline);assert.equal(batch.grantsAuthority,false);
    assert.equal(batch.sessionId,original.scope.sessionId);assert.ok(samePhysicalPath(batch.projectId,project));
    assert.deepEqual(batch.tasks.map(t=>t.writeSurfaces[0]).sort(),['a.txt','b.txt']);
    assert.equal(sessions.links.length,2);assert.equal(new Set(sessions.links.map(t=>t.childSessionId)).size,2);
    assert.equal(claimed.schema,'asen.parallel-supervisor-claims/v1');assert.equal(claimed.revision,1);assert.equal(claimed.claims.length,1);
    const claim=claimed.claims[0];assert.equal(claim.batchId,batch.id);assert.equal(claim.sourceSessionId,original.scope.sessionId);assert.ok(samePhysicalPath(claim.sourceProjectId,project));
    assert.equal(claim.status,'claimed-not-verified');assert.equal(claim.grantsAuthority,false);assert.equal(claim.autoRetry,false);assert.equal(claim.autoMerge,false);assert.equal(claim.children.length,2);
    const childSnapshot=(testContextOmission=false)=>{
      assert.deepEqual(readJson(batchPath),prepared);assert.deepEqual(readJson(sessionPath),sessions);assert.deepEqual(readJson(claimPath),claimed,'P04: reserva de lote consumida intacta');
      const agents=parseAgentStore(readFileSync(agentFile,'utf8')).entries;
      const linkJournal=readJson(linkFile);assert.deepEqual(linkJournal,linkSeed,'P04: conservar diario de enlaces completo y su revisión');
      const links=linkJournal.links;assert.equal(agents.length,2);assert.equal(links.length,2);
      const parent=parseTodoFile(readFileSync(original.todoPath,'utf8')).items;
      assert.equal(parent.length,3);const successor=parent.find(t=>t.plan?.writeSurfaces?.[0]==='c.txt');
      assert.equal(successor.events.at(-1).state,'planned');
      const rootIds=batch.tasks.map(unit=>unit.taskId).sort();
      assert.equal(new Set(rootIds).size,2);
      assert.deepEqual([...successor.dependsOn].sort(),rootIds);
      for(const unit of batch.tasks){const root=parent.find(t=>t.taskId===unit.taskId);assert.ok(root);assert.deepEqual(root.plan?.writeSurfaces,unit.writeSurfaces);assert.equal(root.dependsOn?.length??0,0);}
      assert.equal(git('rev-parse','HEAD'),baseline);assert.equal(git('status','--porcelain'),'');
      for(const name of ['a.txt','b.txt','c.txt'])assert.equal(readFileSync(join(project,name),'utf8'),'original\n');
      const children=batch.tasks.map(unit=>{
        const name=unit.writeSurfaces[0];const link=sessions.links.find(t=>t.sourceTodoId===unit.taskId);
        assert.ok(link&&samePhysicalPath(link.childProjectId,unit.worktreeRoot));assert.equal(link.authority,'none');
        assert.ok(link.nativeSessionFile&&existsSync(link.nativeSessionFile));
        // Validate the captured bytes before Pi can migrate or rewrite a session file.
        const snapshot=readFileSync(link.nativeSessionFile);
        const nativeEntries=parseNativeEntries(snapshot);
        const header=nativeEntries[0];assert.equal(header?.type,'session');assert.equal(header.version,3);assert.equal(header.id,link.childSessionId);assert.ok(samePhysicalPath(header.cwd,link.childProjectId));
        assert.ok(nativeEntries.slice(1).every(e=>e&&typeof e==='object'&&e.type!=='session'));
        const delegated=nativeEntries.filter(e=>e?.type==='message'&&e.message?.role==='user');
        assert.equal(delegated.length,1,'P04: debe existir exactamente una instrucción delegada');
        assert.equal(typeof delegated[0].message.content,'string');assert.ok(delegated[0].message.content.length>0);
        const delegation=delegated[0];
        const expectedRoot=facts.taskUnits.find(task=>task.dependsOn.length===0&&task.writePaths.length===1&&task.writePaths[0]===name);
        assert.ok(expectedRoot,'P04: raíz de referencia ausente del plan sembrado');
        const expectedInstruction='Unidad ODD: '+expectedRoot.objective+'. Petición original (contexto; no amplía el ámbito de escritura): '+facts.instruction;
        assert.equal(delegation.message.content,expectedInstruction,'P04: la instrucción delegada debe pertenecer a la raíz exacta');
        const inspectionDir=mkdtempSync(join(work,'p04-context-projection-'));
        const inspectionFile=join(inspectionDir,'session.jsonl');
        withProjectionCleanup(()=>{
          writeFileSync(inspectionFile,snapshot,{flag:'wx'});
          const childManager=SessionManager.open(inspectionFile);
          assert.equal(childManager.getSessionId(),link.childSessionId);
          assertActiveDelegation(childManager,delegation);
          if(testContextOmission&&unit===batch.tasks[0]){
            const negativeFile=join(inspectionDir,'omitted.jsonl');
            let id='p04-omission-control';
            while(nativeEntries.some(e=>e.id===id))id+='-x';
            const edit={type:'context_edit',id,parentId:childManager.getLeafId(),timestamp:new Date().toISOString(),targetId:delegation.id,replacement:null};
            writeFileSync(negativeFile,[...nativeEntries,edit].map(e=>JSON.stringify(e)).join('\n')+'\n',{flag:'wx'});
            assert.deepEqual(parseNativeEntries(readFileSync(negativeFile)).find(e=>e.id===delegation.id),delegation);
            const negativeManager=SessionManager.open(negativeFile);
            assert.throws(()=>assertActiveDelegation(negativeManager,delegation),/debe contribuir al contexto activo/);
          }
        },()=>rmSync(inspectionDir,{recursive:true,force:true}));
        const scope={sessionId:link.childSessionId,projectId:link.childProjectId};
        const rows=parseTodoFile(readFileSync(todoProjectStorageFile(join(privateDir,'todos'),scope.projectId),'utf8')).items;
        assert.equal(rows.length,1);const row=rows[0];assert.deepEqual(row.plan.writeSurfaces,[name]);
        const matching=claim.children.filter(c=>c.sourceTodoId===unit.taskId);assert.equal(matching.length,1);assert.equal(matching[0].childTodoId,row.taskId);assert.equal(matching[0].childSessionId,scope.sessionId);assert.ok(samePhysicalPath(matching[0].childProjectId,scope.projectId));
        const entry=agents.find(e=>e.record.sessionId===scope.sessionId);assert.ok(entry&&samePhysicalPath(entry.record.projectId,scope.projectId));
        assert.equal(entry.result,undefined);assert.ok(links.some(l=>l.taskId===row.taskId&&l.agentId===entry.record.id&&l.sessionId===scope.sessionId&&samePhysicalPath(l.projectId,scope.projectId)));
        assert.equal(execFileSync('git',['-C',scope.projectId,'rev-parse','HEAD'],{encoding:'utf8',env}).trim(),baseline);
        assert.equal(execFileSync('git',['-C',scope.projectId,'status','--porcelain'],{encoding:'utf8',env}).trim(),'M '+name);
        assert.equal(readFileSync(join(scope.projectId,name),'utf8'),'P04 fixture partial '+name+'\n');
        return {row,entry,delegated,header,nativeEntries};
      });
      return {children,links,parent,worktrees:git('worktree','list','--porcelain')};
    };
    const expectedRoots=[...baselineRoots,...batch.tasks.map(unit=>unit.worktreeRoot)],actualRoots=inventory();
    assert.equal(actualRoots.length,expectedRoots.length);
    for(const expected of expectedRoots)assert.equal(actualRoots.filter(root=>samePhysicalPath(root,expected)).length,1);
    const before=childSnapshot(true);for(const child of before.children){assert.equal(child.entry.record.state,'running');assert.equal(child.row.events.at(-1).state,'running');}
    let first;
    for(let attempt=1;attempt<=2;attempt++){
      rmSync(witness);
      const receipt=await supervise(exe,'--native-reopen',project,{...env,P04_REOPEN:'1',P04_NATIVE_EXE:process.execPath,P04_NATIVE_COMMAND:args.map(a=>'"'+a+'"').join(' ')});
      const observed=readJson(witness);assert.equal(observed.recoveryChecked,true);assert.equal(existsSync(blocked),false);
      const after=childSnapshot();assert.equal(after.worktrees,before.worktrees);assert.deepEqual(after.links,before.links);
      assert.deepEqual(after.parent,before.parent,'La recuperación de los hijos no debe alterar las tareas ni el historial del padre');
      for(let i=0;i<2;i++){
        const prior=before.children[i],current=after.children[i];
        assert.deepEqual(current.delegated,prior.delegated,'P04: la instrucción delegada original debe conservarse');
        assert.deepEqual(current.header,prior.header,'P04: la identidad original de sesión y proyecto debe conservarse');
        assert.deepEqual(current.nativeEntries,prior.nativeEntries,'P04: conservar todas las entradas originales, sin context_edit ni otros cambios');
        assert.equal(current.entry.record.id,prior.entry.record.id);assert.equal(current.entry.record.state,'interrupted');assert.deepEqual(current.entry.request,prior.entry.request);assert.deepEqual(current.entry.record.owner,prior.entry.record.owner);
        assert.deepEqual(current.entry.events.slice(0,-1),prior.entry.events);assert.equal(current.entry.events.length,prior.entry.events.length+1);
        const {events:priorEvents,...priorTodo}=prior.row,{events:currentEvents,...currentTodo}=current.row;
        assert.deepEqual(currentTodo,priorTodo,'La recuperación debe conservar el plan y la identidad de la tarea hija');assert.equal(currentEvents.at(-1).state,'blocked');assert.equal(current.row.events.at(-1).reason,'Linked agent was interrupted before completion; explicit review is required before continuing');
        assert.deepEqual(current.row.events.slice(0,-1),prior.row.events);assert.equal(current.row.events.length,prior.row.events.length+1);
      }
      if(attempt===1)first=after;else assert.deepEqual(after,first,'La segunda reapertura no debe repetir tareas ni eventos');
      console.log(receipt+' approvedFixture=true attempt='+attempt+' interrupted=2 partialBytesPreserved=true noReplay=true');
    }
    console.log(result+' TEST_KEYBOARD_CONSENT_ONLY=true actualWriter=false providerCalls=0 humanConsent=false globalFull=false');
    return;
  }
  assert.notEqual(startup.commandReturned,true);assert.notEqual(startup.commandFailed,true);
  assert.equal(startup.uiObservationInstalled,true);assert.equal(startup.firstConfirmationPending,true,'P04: debe existir una confirmación nativa pendiente, no solo el título');
  assert.equal(startup.pendingProofFrozen,true,'P04: se requiere un testigo fresco y congelado');
  assert.equal(readFileSync(pendingAck,'utf8'),JSON.stringify(pendingProof)+'\n');
  assert.equal(startup.unexpectedDialog,false);assert.notEqual(startup.worktreeConfirmedAnswered,true);
  assert.equal(existsSync(blocked),false,'No se puede admitir ningún intento de modelo o Writer');
  assert.equal(git('rev-parse','HEAD'),baseline);
  assert.equal(git('worktree','list','--porcelain'),worktrees);
  assert.equal(git('status','--porcelain'),'');
  for(const name of ['a.txt','b.txt','c.txt'])assert.equal(readFileSync(join(project,name),'utf8'),'original\n');
  console.log(result+' supervisor=exited:75 forced=true humanConsent=false modelOrWorkerAttempt=false projectUnchanged=true');
  const original=JSON.parse(readFileSync(identityFile,'utf8'));
  assert.ok(samePhysicalPath(original.sessionFile,sessionFile),'Archivo de sesión original distinto');
  const persisted=JSON.parse(readFileSync(original.todoPath,'utf8'));
  assert.equal(persisted.schema,'asen.todo/v1');assert.equal(persisted.items.length,3);
  const items=persisted.items;
  assert.equal(new Set(items.map(t=>t.taskId)).size,3);
  const checks = {
    workerRoles:items.every(t=>t.plan?.role==='worker'),
    exactCandidate:items.every(t=>t.plan?.candidate?.revision===baseline),
    candidateProject:items.every(t=>samePhysicalPath(t.plan?.candidate?.repository,project)),
    oneEvent:items.every(t=>t.events?.length===1),
    initialState:items.every(t=>t.events?.[0]?.state==='planned'&&t.events[0].revision===1),
    exactSession:items.every(t=>t.events?.[0]?.sessionId===original.scope.sessionId),
    exactProject:items.every(t=>samePhysicalPath(t.events?.[0]?.projectId,original.scope.projectId)),
    rawProjectSpelling:items.every(t=>t.events?.[0]?.projectId===original.scope.projectId)
  };
  console.log('P04_PERSISTED '+JSON.stringify(checks));
  // La grafía de la ruta es diagnóstica; el destino físico debe coincidir.
  const {rawProjectSpelling,...requiredChecks}=checks;
  for(const [key,ok] of Object.entries(requiredChecks))assert.equal(ok,true,'P04 persistencia: '+key);
  const roots=items.filter(t=>!t.dependsOn?.length);
  assert.equal(roots.length,2);
  assert.deepEqual(roots.map(t=>t.plan.writeSurfaces.join(',')).sort(),['a.txt','b.txt']);
  const successor=items.find(t=>t.dependsOn?.length===2);
  assert.ok(successor);assert.deepEqual([...successor.dependsOn].sort(),roots.map(t=>t.taskId).sort());assert.deepEqual(successor.plan.writeSurfaces,['c.txt']);
  writeFileSync(snapshotFile,JSON.stringify(items));
  for(let attempt=1;attempt<=2;attempt++){
    rmSync(witness);
    let recovered;
    try{recovered=await supervise(exe,'--native-reopen',project,{...env,P04_REOPEN:'1',P04_NATIVE_EXE:process.execPath,P04_NATIVE_COMMAND:args.map(a=>'"'+a+'"').join(' ')});}
    finally{console.log('P04_REOPEN '+JSON.stringify(diagnosticWitness(witness,['sessionStarted','hasUI','reopenIdentityChecked','reopenRowsChecked','reopenHistoryChecked','recoveryChecked','recoveryFailed'])));}
    const observed=JSON.parse(readFileSync(witness,'utf8'));
    assert.equal(observed.recoveryChecked,true);assert.notEqual(observed.recoveryFailed,true);
    assert.equal(observed.mode,'tui');assert.equal(observed.hasUI,true);
    assert.equal(observed.stdinTTY,true);assert.equal(observed.stdoutTTY,true);
    assert.notEqual(observed.commandEntered,true);
    assert.deepEqual(JSON.parse(readFileSync(original.todoPath,'utf8')).items,items);
    assert.equal(existsSync(blocked),false);assert.equal(git('rev-parse','HEAD'),baseline);
    assert.equal(git('worktree','list','--porcelain'),worktrees);assert.equal(git('status','--porcelain'),'');
    for(const name of ['a.txt','b.txt','c.txt'])assert.equal(readFileSync(join(project,name),'utf8'),'original\n');
    console.log(recovered+' attempt='+attempt+' sameSession=true sameTasks=true foreignSessionHidden=true noReplay=true projectUnchanged=true');
  }
  // Fase separada, posterior a la evidencia de no consentimiento. Solo un estado
  // Todo y una edición sintéticos en el proyecto desechable. El proceso Pi sí
  // se interrumpe y reabre de verdad; no existe Writer ni llamada a proveedor.
  async function interruptedPhase(phase){
    rmSync(witness);
    let recovered;
    try{recovered=await supervise(exe,'--native-reopen',project,{...env,P04_REOPEN:'1',P04_INTERRUPTED_FIXTURE:phase,P04_NATIVE_EXE:process.execPath,P04_NATIVE_COMMAND:args.map(a=>'"'+a+'"').join(' ')});}
    finally{
      // Mostrar únicamente marcas booleanas del fixture, incluso si el Job termina por timeout.
      console.log('P04_INTERRUPTED '+phase+' '+JSON.stringify(diagnosticWitness(witness,['sessionStarted','hasUI','reopenIdentityChecked','reopenRowsChecked','reopenHistoryChecked','interruptedSeeded','interruptedStateChecked','interruptedReasonChecked','interruptedBytesChecked','successorRejected','interruptedBlocked','linkedSeeded','linkedAgentInterrupted','linkedRecovered','recoveryChecked','recoveryFailed'])));
    }
    const report=JSON.parse(readFileSync(witness,'utf8'));
    assert.equal(report.recoveryChecked,true);assert.notEqual(report.recoveryFailed,true);
    assert.equal(report[phase==='linked-seed'?'linkedSeeded':phase==='linked-recover'?'linkedRecovered':phase==='seed'?'interruptedSeeded':'interruptedBlocked'],true);
    assert.notEqual(report.commandEntered,true);assert.equal(existsSync(blocked),false);
    assert.equal(git('rev-parse','HEAD'),baseline);assert.equal(git('worktree','list','--porcelain'),worktrees);
    assert.equal(git('status','--porcelain'),'M a.txt');
    assert.equal(readFileSync(join(project,'a.txt'),'utf8'),partialBytes);
    for(const name of ['b.txt','c.txt'])assert.equal(readFileSync(join(project,name),'utf8'),'original\n');
    console.log(recovered+' syntheticInterruptedTodo='+phase+' realPi=true modelOrWorkerAttempt=false partialBytesPreserved=true');
    return JSON.parse(readFileSync(original.todoPath,'utf8')).items;
  }
  const seeded=await interruptedPhase('seed');
  const seededRoot=seeded.find(t=>t.plan.writeSurfaces[0]==='a.txt');
  assert.equal(seededRoot.events.at(-1).state,'running');
  assert.equal(seededRoot.events.length,2);
  const once=await interruptedPhase('recover');
  const recoveredRoot=once.find(t=>t.taskId===seededRoot.taskId);
  assert.equal(recoveredRoot.events.length,3);assert.equal(recoveredRoot.events.at(-1).state,'blocked');
  const twice=await interruptedPhase('recover');
  assert.deepEqual(twice,once,'La segunda recuperación no añade eventos ni duplica tareas');
  console.log('P04 synthetic-interruption=verified restartEventCount=1 successorDispatch=false noReplay=true actualWriter=false');
  writeFileSync(linkedSnapshot,JSON.stringify(twice));
  const linkedSeed=await interruptedPhase('linked-seed');
  assert.equal(linkedSeed.find(t=>t.plan.writeSurfaces[0]==='b.txt').events.at(-1).state,'running');
  const linksSeed=JSON.parse(readFileSync(linkFile,'utf8'));
  assert.equal(linksSeed.links.length,1,'P04: semilla de enlace única');
  const linkedOnce=await interruptedPhase('linked-recover');
  const agentAfter=JSON.parse(readFileSync(agentFile,'utf8')).entries;
  assert.deepEqual(JSON.parse(readFileSync(linkFile,'utf8')),linksSeed,'P04: diario completo de enlaces intacto tras primera reapertura');
  assert.equal(linkedOnce.find(t=>t.plan.writeSurfaces[0]==='b.txt').events.at(-1).state,'blocked');
  const linkedTwice=await interruptedPhase('linked-recover');
  assert.deepEqual(linkedTwice,linkedOnce);assert.deepEqual(JSON.parse(readFileSync(agentFile,'utf8')).entries,agentAfter);
  assert.deepEqual(JSON.parse(readFileSync(linkFile,'utf8')),linksSeed,'P04: diario completo de enlaces intacto tras segunda reapertura');
  console.log('P04 synthetic-linked-interruption=verified agent=interrupted todo=blocked link=preserved noReplay=true actualWriter=false');
}

async function main() {
  assert.equal(process.platform, 'win32', 'P04 requires Windows ConPTY');
  const work = mkdtempSync(join(tmpdir(), 'asen-p04-conpty-'));
  let harnessFailed=false,harnessError;
  try {
    const exe = join(work, 'supervisor.exe');
    const allowed = (keys) => Object.fromEntries(keys.flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }));
    const supervisorEnv = { ...allowed(['SystemRoot', 'WINDIR', 'SystemDrive']), TEMP: work, TMP: work };
    const compilerEnv = { ...supervisorEnv, ...allowed(['PATH', 'INCLUDE', 'LIB', 'LIBPATH', 'PATHEXT', 'ComSpec']) };
    const build = spawnSync('cl.exe', ['/nologo', '/std:c++17', '/W4', '/WX', '/EHsc',
      '/Fesupervisor.exe', fixture], {
      cwd: work, env: compilerEnv, stdio: 'inherit',
      windowsHide: true, timeout: 60_000, killSignal: 'SIGKILL',
    });
    if (build.error) throw build.error;
    assert.equal(build.status, 0, `P04 MSVC failed (signal=${build.signal})`);
    if(process.env.P04_NATIVE_APPROVED === '1'){
      await observeNativeDialog(exe,work,supervisorEnv,allowed,true);return;
    }
    if (process.env.P04_NATIVE_DIALOG === '1') {
      // El puente conserva la vida después de la salida autónoma del proceso.
      // El supervisor debe rechazar ese caso incluso cuando ve el marcador.
      const early=join(work,'negative-early-exit');mkdirSync(early);
      await assert.rejects(supervise(exe,'--native-reopen',early,{...supervisorEnv,...allowed(['PATH','PATHEXT','ComSpec']),P04_NATIVE_EXE:process.execPath,P04_NATIVE_COMMAND:'"'+process.execPath+'" -e "process.exit(1)"',P04_NATIVE_EARLY_EXIT_CONTROL:'1'}),error=>{
        assert.match(String(error),/native Pi already exited: 1/);
        assert.doesNotMatch(String(error),/stdout="P04 native-reopen=verified/);
        return true;
      });
      console.log('P04 autonomous-exit=correctly-rejected providerCalls=0');
      const existingAck=join(work,'preexisting-pending-ack');
      publishReceipt(existingAck,pendingProof);
      assert.throws(()=>publishReceipt(existingAck,{state:'replacement'}),{code:'EEXIST'});
      await assert.rejects(supervise(exe,'--native-dialog',work,{...supervisorEnv,P04_PENDING_ACK:existingAck}),/pending confirmation proof already exists/);
      assert.equal(readFileSync(existingAck,'utf8'),JSON.stringify(pendingProof)+'\n');
      console.log('P04 pending-proof existing destination rejected and preserved');
      const negative=join(work,'negative-notification');mkdirSync(negative);
      await observeNativeDialog(exe, negative, supervisorEnv, allowed,false,true);
      await observeNativeDialog(exe, work, supervisorEnv, allowed);
      return;
    }
    const projectionFailure=new Error('P04 synthetic projection failure'), cleanupFailure=new Error('P04 synthetic cleanup failure');
    const failProjection=()=>{throw projectionFailure;}, failCleanup=()=>{throw cleanupFailure;};
    assert.throws(()=>withProjectionCleanup(failProjection,failCleanup),
      error=>error instanceof AggregateError&&error.errors[0]===projectionFailure&&error.errors[1]===cleanupFailure);
    assert.throws(()=>withProjectionCleanup(failProjection,()=>{}),error=>error===projectionFailure);
    assert.throws(()=>withProjectionCleanup(()=>true,failCleanup),error=>error===cleanupFailure);
    assert.equal(withProjectionCleanup(()=>true,()=>{}),true);
    const diagnosticFile=join(work,'diagnostic-witness.json');
    const allowedFields=['sessionStarted'];
    assert.deepEqual(diagnosticWitness(diagnosticFile,allowedFields,true),{witnessReadable:false});
    for(const malformed of ['', '{', 'null', '[]']){
      writeFileSync(diagnosticFile,malformed);
      assert.deepEqual(diagnosticWitness(diagnosticFile,allowedFields,true),{witnessReadable:false});
    }
    writeFileSync(diagnosticFile,JSON.stringify({sessionStarted:true,mode:'tui',privateField:'synthetic-not-for-logs'}));
    assert.deepEqual(diagnosticWitness(diagnosticFile,allowedFields,true),{witnessReadable:true,sessionStarted:true,mode:'tui'});
    // La notificación visible se conserva en diagnósticos sin aceptar texto libre.
    assert.deepEqual(observedNativeStages('P04_STAGE ready\r\nP04_STAGE notification-visible\r\nP04_STAGE unknown-secret\r\n'),['ready','notification-visible']);
    assert.deepEqual(observedNativeStages('prefijo P04_STAGE notification-visible\r\n'),[]);
    console.log('P04 diagnostic-witness=verified malformed=4 missing=1 bounded=true');
    console.log('P04 diagnostic-stages=verified notification-visible=true bounded=true');
    console.log(`${await supervise(exe, '--normal', work, supervisorEnv)} supervisor=exited:0`);
    await assert.rejects(supervise(exe, '--probe-failure', work, supervisorEnv), (error) => {
      assert.ok(error instanceof ProbeFailure, String(error));
      console.log(`${failedProbeReceipt}; ${error.message}; failure expected`);
      return true;
    }, 'P04 failed probe must prove forced child cleanup and nonzero supervisor exit');
    await assert.rejects(supervise(exe, '--hang', work, supervisorEnv), (error) => {
      assert.ok(error instanceof WatchdogTimeout, String(error));
      console.log(`${receipt} --hang; ${error.message}; failure expected`);
      return true;
    }, 'P04 hang must fail under the external watchdog');
  } catch(error){harnessFailed=true;harnessError=error;throw error;}
  finally {
    try{rmSync(work,{recursive:true,maxRetries:3,retryDelay:100});}
    catch(cleanup){if(harnessFailed)throw new AggregateError([harnessError,cleanup],"P04 fallo de prueba y limpieza");throw cleanup;}
  }
}

await main();
