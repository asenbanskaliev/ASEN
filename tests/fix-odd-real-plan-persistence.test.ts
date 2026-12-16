import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {execFileSync} from "node:child_process";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";
import {controlledInstructionPlanCommand} from "../src/runtime/lifecycle/route-command.js";
import {createLiveFixConsentVerifier,FIX_CONSENT_SCHEMA,type FixConsentScope} from "../src/review/fix-run-consent.js";
import {openFixWriterConsentEvidenceHost} from "../src/review/fix-run-consent-host.js";
import {dispatchNextPlanTask,readFixWriterConsentSnapshot} from "../src/runtime/lifecycle/plan-dispatcher.js";
import {captureWorkspaceReviewProjection} from "../src/review/workspace-review-projection.js";
import {draftOddFromStoredFix} from "../src/review/judgment-fix-odd-draft.js";
import {validateFreshFixOddRequest} from "../src/review/judgment-fix-odd-planning.js";
import {inspectLiveFixCandidate} from "../src/review/judgment-fix-odd-preflight.js";
import type {StoredJudgmentFixProposal} from "../src/review/judgment-fix-proposal-journal.js";
import type {AgentRuntime} from "../src/agents/agent-runtime.js";
import type {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";

function fixture(t:TestContext,objectFormat:"sha1"|"sha256",pathCount:number){
 const scratch=process.platform==="win32"?(process.env.RUNNER_TEMP??tmpdir()):tmpdir();
 const base=realpathSync(mkdtempSync(join(scratch,"asen-fix-real-plan-")));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const repo=join(base,"repo");mkdirSync(repo);
 const git=(...args:string[])=>execFileSync("git",["-C",repo,...args],{
  env:isolatedGitEnvironment(),encoding:"utf8",stdio:["ignore","pipe","pipe"]
 }).trim();
 git("init","-q","--object-format="+objectFormat);git("config","user.name","ASEN prueba");
 git("config","user.email","asen@example.invalid");
 const paths=["src/fix.ts",...Array.from({length:pathCount-1},(_,i)=>"src/fix"+String(i).padStart(3,"0")+".ts")];
 mkdirSync(join(repo,"src"));
 for(const path of paths)writeFileSync(join(repo,path),"original\n");
 git("add","src");git("commit","-qm","base");
 for(const path of paths)writeFileSync(join(repo,path),"cambio revisado\n");
 // Partir de la raíz que Git reconoce evita alias DOS del directorio temporal.
 const root=realpathSync(git("rev-parse","--show-toplevel")),tree=captureWorkspaceReviewProjection({
  repositoryRoot:root,intendedUntracked:[]
 },paths).candidateTree;
 const sessionId="pi-revisión-real",requestId="juicio-fix",id=createHash("sha256")
  .update([requestId,sessionId,root,tree].join("\0")).digest("hex");
 const proposal:StoredJudgmentFixProposal={
  id,requestId,sessionId,repositoryRoot:root,
  candidateRevision:tree,candidateTreeIdentity:tree,paths,
  status:"proposal-only",requiredAction:"new-odd-plan",
  modelRequested:"unknown",modelActual:"unknown",
  createdAt:"2026-11-16T00:00:00.000Z",
  requiresFreshWriterConsent:true,autoLaunch:false,autoMerge:false,
  acceptance:"not-accepted"
 };
 const draft=draftOddFromStoredFix({proposal,identity:{sessionId,projectId:root}});
 const instruction="Corregir el defecto de src/fix.ts, manteniendo el alcance revisado y añadiendo pruebas.";
 const raw=JSON.stringify({
  instruction,taskIdentity:"fix-"+id.slice(0,24),intent:"defect",
  scope:{kind:"known",expectedPaths:paths},
  writes:paths.map(path=>({path,changeKind:"behavior"})),
  riskOperations:[],session:{estimatedMinutes:30,continuation:false},
  testing:{kind:"required"},review:{kind:"dual_explicit",estimatedMinutes:10},
  unresolvedDecisions:[]
 });
 return {base,root,git,tree,id,sessionId,raw,draft,paths};
}
for(const [objectFormat,pathCount] of [["sha1",1],["sha256",65]] as const){
test(`T04/T08 almacena un ODD real con origen Fix (${objectFormat}, ${pathCount} rutas), sin ejecutar agentes`,async t=>{
 const f=fixture(t,objectFormat,pathCount),observed=inspectLiveFixCandidate(f.draft);
 assert.equal(observed.matchedSource,true);
 validateFreshFixOddRequest(f.draft,f.raw);
 const candidate={id:"fix-nuevo",repository:f.root,
  revision:f.git("rev-parse","HEAD"),createdAt:new Date().toISOString()};
 const output=JSON.parse(controlledInstructionPlanCommand(f.raw,f.root,candidate)) as {
  executablePlan:{route:string;topologicalOrder:string[];tasks:Array<{
   id:string;title:string;role:string;instruction:string;dependsOn:string[];
   skillPaths:string[];priority:number;model?:string;thinking?:string;
   skillSelection?:unknown;candidate?:unknown;candidateRevision?:string;
   writeSurfaces?:string[];writerAuthorizationBasis?:string
  }>}
 };
 assert.equal(output.executablePlan.route,"orchestrate");
 const store=await SessionTodoStore.open(join(f.base,"todos.json"));
 const ordered=output.executablePlan.topologicalOrder.map(id=>
  output.executablePlan.tasks.find(task=>task.id===id)!);
 const fixSource={proposalId:f.id,treeIdentity:f.tree};
 const drafts=ordered.map(task=>({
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
   ...(task.writerAuthorizationBasis?{writerAuthorizationBasis:task.writerAuthorizationBasis}:{}),
   ...(task.role==="worker"?{fixSource}:{})
  }
 }));
 const identity={sessionId:f.sessionId,projectId:f.root};
 const persisted=await store.addPlan(drafts as unknown as Parameters<typeof store.addPlan>[0],identity);
 assert.ok(persisted.length>=2);
 const worker=(await store.list(identity)).find(row=>row.plan?.role==="worker");
 assert.ok(worker);
 assert.deepEqual(worker.plan?.fixSource,fixSource);
 assert.equal(worker.current.state,"planned");
 let asks=0,starts=0;
 const runtime={
  startControlledWorker:async()=>{starts++;throw new Error("No se debe iniciar el Worker");}
 } as unknown as AgentRuntime;
 const links={} as TaskAgentLinkStore;
 const input={
  todos:store,agents:runtime,links,identity,
  validateIdentity:async()=>{},
  confirm:async()=>{asks++;return false;}
 };
 // El lector usa el plan que el despachador acaba de reconstruir, pero no
 // emite WriterAdmission y su recibo no cambia el confirm interactivo.
 const scopeInput={todos:store,agents:runtime,links,identity,validateIdentity:input.validateIdentity};
 const readScope=()=>readFixWriterConsentSnapshot({...scopeInput,expectedTodoId:worker.taskId});
 const snapshot=await readScope();
 assert.equal(snapshot.todoRevision,worker.current.revision);
 assert.equal(snapshot.scope.proposalId,f.id);
 assert.equal(snapshot.scope.candidateTree,f.tree);
 assert.equal(snapshot.scope.candidateRevision,candidate.revision);
 assert.equal(snapshot.scope.baseRevision,candidate.revision);
 assert.deepEqual(snapshot.scope.writePaths,f.paths);
 assert.equal(snapshot.scope.candidateRevision.length,objectFormat==="sha256"?64:40);
 assert.equal(snapshot.scope.candidateTree.length,objectFormat==="sha256"?64:40);
 assert.equal((await readScope()).scope.planDigest,snapshot.scope.planDigest);
 await assert.rejects(readFixWriterConsentSnapshot({...scopeInput,expectedTodoId:"todo-ajeno"}),/Todo Fix/u);
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const now=1000,used=new Set<string>();
 let modifyAfterClaim=false;
 const verify=createLiveFixConsentVerifier({publicKey,clock:()=>now,journal:{async claimFreshNonce({nonce}){
  if(used.has(nonce))return false;
  used.add(nonce);
  if(modifyAfterClaim)writeFileSync(join(f.root,"src","fix.ts"),"alterado tras consumir nonce\n");
  return true;
 }}},readScope);
 const encode=(scope:FixConsentScope,nonce:string)=>{
  const body={schema:FIX_CONSENT_SCHEMA,purpose:"authorize-fix-writer",scope,nonce,notBefore:999,expiresAt:1001};
  const signature=sign(null,Buffer.from(FIX_CONSENT_SCHEMA+"\0"+JSON.stringify(body),"utf8"),privateKey).toString("hex");
  return JSON.stringify({...body,signature});
 };
 await assert.rejects(verify(encode({...snapshot.scope,planDigest:"0".repeat(64)},"e".repeat(64)),"authorize-fix-writer"),/ámbito/u);
 assert.equal(used.size,0,"Un plan distinto no consume el nonce");
 const receipt=await verify(encode(snapshot.scope,"a".repeat(64)),"authorize-fix-writer");
 assert.equal(receipt.writerAuthority,false);
 assert.equal(receipt.dispatch,false);
 assert.equal(asks,0);
 assert.equal(starts,0);
 assert.deepEqual((await store.list(identity)).find(row=>row.taskId===worker.taskId),worker);
 if(objectFormat==="sha256"){
  const declined=await dispatchNextPlanTask(input);
  assert.equal(declined.status,"blocked");
  assert.equal(asks,1,"El recibo amplio tampoco sustituye la confirmación Writer");
  assert.equal(starts,0);
  return;
 }

 // Un anfitrión sin proveedor compone el lector real con el diario durable.
 const journalDir=join(f.base,"diario-host");mkdirSync(journalDir,{mode:0o700});
 const policy={repository:f.root,storageDir:realpathSync(journalDir),publicKey,clock:()=>now};
 await assert.rejects(openFixWriterConsentEvidenceHost({...policy,storageDir:f.root},readScope),/árboles disjuntos/u);
 const durable=encode(snapshot.scope,"d".repeat(64));
 if(process.platform==="win32"){
  await assert.rejects(openFixWriterConsentEvidenceHost(policy,readScope),/no admitido/u);
 }else{
  const alien=await openFixWriterConsentEvidenceHost(policy,async()=>{
   const state=await readScope();
   return {...state,scope:{...state.scope,repository:f.base}};
  });
  await assert.rejects(alien.verifyWriterEvidence(durable),/otro repositorio/u);
  const otherKey=generateKeyPairSync("ed25519").publicKey;
  const wrongSigner=await openFixWriterConsentEvidenceHost({...policy,publicKey:otherKey},readScope);
  await assert.rejects(wrongSigner.verifyWriterEvidence(durable),/firma/u);
  const host=await openFixWriterConsentEvidenceHost(policy,readScope);
  const durableReceipt=await host.verifyWriterEvidence(durable);
  assert.equal(durableReceipt.writerAuthority,false);
  assert.equal(durableReceipt.dispatch,false);
  const reopened=await openFixWriterConsentEvidenceHost(policy,readScope);
  await assert.rejects(reopened.verifyWriterEvidence(durable),/nonce/u);
 }
 assert.equal(asks,0);
 assert.equal(starts,0);
 const staleConsent=encode(snapshot.scope,"b".repeat(64));
 modifyAfterClaim=true;
 await assert.rejects(verify(staleConsent,"authorize-fix-writer"),/Fix ODD reviewed tree changed/u);
 assert.equal(used.size,2,"La firma no revive si el candidato cambió tras el consumo");
 writeFileSync(join(f.root,"src","fix.ts"),"cambio revisado\n");
 modifyAfterClaim=false;
 await assert.rejects(verify(staleConsent,"authorize-fix-writer"),/nonce/u);
 assert.equal(starts,0);
 const declined=await dispatchNextPlanTask(input);
 assert.equal(declined.status,"blocked");
 assert.equal(asks,1,"La escritura necesita un consentimiento nuevo, no heredado");
 assert.equal(starts,0);
 writeFileSync(join(f.root,"src","fix.ts"),"cambio posterior\n");
 const stale=await dispatchNextPlanTask(input);
 assert.equal(stale.status,"blocked");
 assert.match(stale.status==="blocked"?stale.reason:"",/Fix ODD reviewed tree changed/u);
 assert.equal(asks,1,"Un candidato alterado se bloquea ANTES del diálogo Writer");
 assert.equal(starts,0);
 // Un cambio durante el diálogo no puede aprovechar el consentimiento dado
 // para un árbol distinto, aunque el HEAD de Git permanezca igual.
 writeFileSync(join(f.root,"src","fix.ts"),"cambio revisado\n");
 const changedDuringConsent=await dispatchNextPlanTask({
  ...input,confirm:async()=>{
   asks++;writeFileSync(join(f.root,"src","fix.ts"),"alterado en el diálogo\n");
   return true;
  }
 });
 assert.equal(changedDuringConsent.status,"blocked");
 assert.match(changedDuringConsent.status==="blocked"?changedDuringConsent.reason:"",
  /Fix ODD reviewed tree changed while awaiting Writer approval/u);
 assert.equal(asks,2);
 assert.equal(starts,0,"No se ejecuta Writer sobre una versión distinta de la aceptada");
});
}
