import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {execFileSync,spawnSync} from "node:child_process";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";
import {controlledInstructionPlanCommand} from "../src/runtime/lifecycle/route-command.js";
import {FIX_CONSENT_SCHEMA} from "../src/review/fix-run-consent.js";
import {openFixWriterConsentEvidenceHost} from "../src/review/fix-run-consent-host.js";
import {dispatchNextPlanTask,readFixWriterConsentSnapshot} from "../src/runtime/lifecycle/plan-dispatcher.js";
import {captureWorkspaceReviewProjection} from "../src/review/workspace-review-projection.js";
import {draftOddFromStoredFix} from "../src/review/judgment-fix-odd-draft.js";
import {validateFreshFixOddRequest} from "../src/review/judgment-fix-odd-planning.js";
import {inspectLiveFixCandidate} from "../src/review/judgment-fix-odd-preflight.js";
import type {StoredJudgmentFixProposal} from "../src/review/judgment-fix-proposal-journal.js";
import {registerOrdinaryReviewCommand} from "../src/review/ordinary-review-command.js";
import type {PiReviewRegistry} from "../src/review/pi-model-reviewer.js";
import {AgentRuntime} from "../src/agents/agent-runtime.js";
import {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";
import {TaskAgentTodoReconciler} from "../src/runtime/agents/task-agent-reconciler.js";

import {executeRddRepositoryInspection,prepareRddRepositoryInspection} from "../src/defects/rdd-repository-inspection.js";
import {parseRddPolicyBytes} from "../src/defects/rdd-policy-source.js";
import {authorizeRepositoryOperation,type RepositoryOperationBinding} from "../src/repository/operation-policy.js";
import {recordRddReproduction} from "../src/defects/rdd-reproduction.js";
import {bindRddDefectEvidence} from "../src/defects/rdd-defect-binding.js";
import {executeNodeTestObservation} from "../src/test/tdd-observation.js";

const redSource="export const discount = (cents, bps) => Math.floor(cents * bps / 10000);\n";
const greenSource="export const discount = (cents, bps) => Math.floor((cents * bps + 5000) / 10000);\n";
const target="src/discount.mjs";
const suite="discount.test.mjs";

function fixture(t:TestContext){
 const scratch=process.platform==="win32"?(process.env.RUNNER_TEMP??tmpdir()):tmpdir();
 const base=realpathSync(mkdtempSync(join(scratch,"asen-fix-real-plan-")));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const repo=join(base,"repo");mkdirSync(repo);
 const git=(...args:string[])=>execFileSync("git",["-C",repo,...args],{
  env:isolatedGitEnvironment(),encoding:"utf8",stdio:["ignore","pipe","pipe"]
 }).trim();
 git("init","-q");git("config","user.name","ASEN prueba");
 git("config","user.email","asen@example.invalid");
 mkdirSync(join(repo,"src"));
 writeFileSync(join(repo,target),redSource);
 git("add",target);git("commit","-qm","Base con el defecto sintético");
 const fixtureBase=git("rev-parse","HEAD");
 // Rama de referencia exclusivamente dentro del repositorio temporal.
 git("update-ref","refs/heads/main",fixtureBase);
 git("checkout","-qb","caso-r3");
 writeFileSync(join(repo,suite),`import test from "node:test";
import assert from "node:assert/strict";
import { discount } from "./src/discount.mjs";
test("redondea los medios centavos hacia arriba",()=>assert.equal(discount(5,1000),1));
test("conserva valores exactos",()=>assert.equal(discount(250,1000),25));
`);
 git("add",suite);git("commit","-qm","Demostrar el defecto sin cambiar la implementación");
 // Partir de la raíz que Git reconoce evita alias DOS del directorio temporal.
 const root=realpathSync(git("rev-parse","--show-toplevel")),tree=captureWorkspaceReviewProjection({
  repositoryRoot:root,intendedUntracked:[]
 },["src/discount.mjs"]).candidateTree;
 const sessionId="pi-revisión-real",requestId="juicio-fix",id=createHash("sha256")
  .update([requestId,sessionId,root,tree].join("\0")).digest("hex");
 const proposal:StoredJudgmentFixProposal={
  id,requestId,sessionId,repositoryRoot:root,
  candidateRevision:tree,candidateTreeIdentity:tree,paths:["src/discount.mjs"],
  status:"proposal-only",requiredAction:"new-odd-plan",
  modelRequested:"unknown",modelActual:"unknown",
  createdAt:"2026-11-16T00:00:00.000Z",
  requiresFreshWriterConsent:true,autoLaunch:false,autoMerge:false,
  acceptance:"not-accepted"
 };
 const draft=draftOddFromStoredFix({proposal,identity:{sessionId,projectId:root}});
 const instruction="Corregir el defecto de src/discount.mjs, manteniendo el alcance revisado. Ejecutar las pruebas existentes sin modificarlas.";
 const raw=JSON.stringify({
  instruction,taskIdentity:"fix-"+id.slice(0,24),intent:"defect",
  scope:{kind:"known",expectedPaths:["src/discount.mjs"]},
  writes:[{path:"src/discount.mjs",changeKind:"behavior"}],
  riskOperations:[],session:{estimatedMinutes:30,continuation:false},
  testing:{kind:"required"},review:{kind:"dual_explicit",estimatedMinutes:10},
  unresolvedDecisions:[]
 });
 return {base,root,git,tree,id,sessionId,raw,draft,fixtureBase};
}
// Sólo Linux/macOS implementan el diario durable; Windows ya verifica el rechazo.
test("R3 de laboratorio: una sola corrección rojo→verde y reapertura sin aceptar ni relanzar",
 {skip:process.platform!=="linux"&&process.platform!=="darwin"},async t=>{
 const f=fixture(t),observed=inspectLiveFixCandidate(f.draft);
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
 const head=f.git("rev-parse","HEAD");
 const unchangedSuite=readFileSync(join(f.root,suite),"utf8");
 const check=()=>spawnSync(process.execPath,["--test","--test-reporter=tap",suite],{
  cwd:f.root,encoding:"utf8",env:isolatedGitEnvironment(),timeout:10000
 });
 const red=check();
 assert.equal(red.error,undefined);
 assert.equal(red.status,1,red.stderr);
 assert.match(red.stdout,/# pass 1\b/u);
 assert.match(red.stdout,/# fail 1\b/u);
 let confirmations=0, writes=0, independentlyConfirmed=false, evidenceVerified=false;
 const runtime=await AgentRuntime.open({storeFile:join(f.base,"agents.json"),maxConcurrency:1,runner:{
  // Proceso local fijo; no interpreta instrucciones ni ejecuta Pi.
  async run(request){
   assert.equal(evidenceVerified,true);
   assert.equal(independentlyConfirmed,true);
   assert.equal(request.role,"worker");
   assert.deepEqual(request.writeSurfaces,[target]);
   assert.equal(request.candidate?.revision,head);
   assert.equal(request.repository,identity.projectId);
   assert.equal(request.isolationKey,identity.sessionId);
   assert.equal(writes++,0);
   const child=spawnSync(process.execPath,["--input-type=module","-e",
    "import {writeFileSync} from 'node:fs'; writeFileSync('src/discount.mjs',process.argv[1]);",
    greenSource],{cwd:f.root,encoding:"utf8",env:isolatedGitEnvironment(),timeout:10000});
   assert.equal(child.error,undefined);
   assert.equal(child.status,0,child.stderr);
   return {id:request.id,ok:true,output:"Una escritura del proceso fijo de laboratorio"};
  }
 }});
 const links=new TaskAgentLinkStore(join(f.base,"task-agent-links.json"));
 const validateIdentity=async()=>{
  assert.equal(realpathSync(f.root),identity.projectId);
  assert.equal(f.git("rev-parse","HEAD"),head);
 };
 const dispatch={todos:store,agents:runtime,links,identity,validateIdentity,expectedTodoId:worker.taskId};
 const readScope=()=>readFixWriterConsentSnapshot(dispatch);
 const snapshot=await readScope();
 assert.deepEqual(snapshot.scope.writePaths,[target]);
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const now=1000;
 const journalDir=join(f.base,"diario-host");mkdirSync(journalDir,{mode:0o700});
 const policy={repository:f.root,storageDir:realpathSync(journalDir),publicKey,clock:()=>now};
 const host=await openFixWriterConsentEvidenceHost(policy,readScope);
 const body={schema:FIX_CONSENT_SCHEMA,purpose:"authorize-fix-writer",scope:snapshot.scope,
  nonce:"d".repeat(64),notBefore:999,expiresAt:1001};
 const signature=sign(null,Buffer.from(FIX_CONSENT_SCHEMA+"\0"+JSON.stringify(body),"utf8"),privateKey).toString("hex");
 const rawConsent=JSON.stringify({...body,signature});
 const receipt=await host.verifyWriterEvidence(rawConsent);
 assert.equal(receipt.writerAuthority,false);
 assert.equal(receipt.dispatch,false);
 evidenceVerified=true;
 const reopened=await openFixWriterConsentEvidenceHost(policy,readScope);
 await assert.rejects(reopened.verifyWriterEvidence(rawConsent),/nonce/u);
 const declined=await dispatchNextPlanTask({...dispatch,confirm:async()=>{confirmations++;return false;}});
 assert.equal(declined.status,"blocked");
 assert.equal(writes,0);
 assert.deepEqual(await links.list(identity),[]);
 assert.deepEqual(await runtime.list(identity),[]);
 assert.equal(readFileSync(join(f.root,target),"utf8"),redSource);
 // La autorización Writer no sustituye la admisión RDD: el host del
 // laboratorio registra el defecto con dos observaciones reales de Node.
 const repositoryUrl="https://github.example/asen/fixture",issueUrl=repositoryUrl+"/issues/1";
 const bytes=new TextEncoder().encode('{"schemaVersion":1,"reviewMode":"enabled","issueApproval":{"requiredLabels":["kind:defect","status:approved"]}}');
 const policyId=createHash("sha256").update("asen.rdd-policy.v1\0").update(bytes).digest("hex");
 const rddPolicy=parseRddPolicyBytes(bytes,policyId);
 const binding:RepositoryOperationBinding={host:"github.example",owner:"asen",repository:"fixture",sessionId:identity.sessionId,actor:"test-maintainer",action:"remote_read"};
 const claim=prepareRddRepositoryInspection({binding,repositoryUrl,branch:"main",
  observedMainCommitIdentity:f.fixtureBase,expectedMainCommitIdentity:f.fixtureBase,
  issueUrl,policyLocator:".asen/rdd-policy.json"},rddPolicy);
 const inspection=await executeRddRepositoryInspection(claim,authorizeRepositoryOperation(binding),binding,{read(){
  return {repositoryUrl,branch:"main",observedMainCommitIdentity:f.fixtureBase,issueUrl,issueNumber:1,issueState:"open",
   issueLabels:["kind:defect","status:approved"],policyLocator:".asen/rdd-policy.json",policyBytes:[...bytes],
   policyContentIdentity:policyId,pullRequestAudit:{complete:true,truncated:false,saturated:false,totalCount:0,rows:[]}};
 }});
 const first=await executeNodeTestObservation(candidate,[suite]);
 const second=await executeNodeTestObservation(candidate,[suite]);
 const reproduction=recordRddReproduction(inspection,{repositoryUrl,issueUrl,mainCommitIdentity:f.fixtureBase,
  candidate:{id:candidate.id,repository:candidate.repository,revision:candidate.revision},
  reproductionCaseIds:["redondea los medios centavos hacia arriba"],negativeControlCaseIds:["conserva valores exactos"]},first,second);
 const defect=bindRddDefectEvidence(reproduction,{invariantIds:["approved-issue","current-main","deterministic-reproduction"],
  operatorFlows:[{id:"reproducir",from:"fixture aprobado",to:"prueba reproducida",failureTo:"blocked"}],
  runtimeJourney:{command:[process.execPath,"--test","--test-reporter=tap",suite],commandFingerprint:first.commandFingerprint,
   result:"reproduced",candidateId:candidate.id,candidateRevision:candidate.revision,
   limitations:["fixture sintético de laboratorio; sin autoridad productiva"]},
  rollback:{boundary:"candidate",targetRevision:f.fixtureBase,procedure:["descartar el repositorio temporal"]},
  forecast:{changedLines:1,verificationEffort:"prueba Node y comprobación del alcance",
   remainingUncertainty:["falta Writer de Pi con proveedor"],deferredVerification:["flujo real"]}});
 runtime.recordDefectIntake(candidate,defect);
 // El fixture simula un sí independiente. Jamás lo deriva del recibo.
 try {
  const launched=await dispatchNextPlanTask({...dispatch,confirm:async task=>{
   assert.deepEqual(task.writeSurfaces,[target]);
   assert.equal(task.candidateRevision,head);
   confirmations++;independentlyConfirmed=true;return true;
  }});
  assert.equal(launched.status,"dispatched");
  const linked=await links.list(identity);
  assert.equal(linked.length,1);
  assert.equal(linked[0]?.taskId,worker.taskId);
  assert.equal(linked[0]?.agentId,launched.agentId);
  assert.equal((await store.list(identity)).find(item=>item.taskId===worker.taskId)?.current.state,"running");
  const limit=Date.now()+10000;
  let persistedAgent=await runtime.query(launched.agentId,identity);
  while(persistedAgent&&["queued","running"].includes(persistedAgent.record.state)&&Date.now()<limit){
   await new Promise(resolve=>setTimeout(resolve,25));
   persistedAgent=await runtime.query(launched.agentId,identity);
  }
  assert.equal(persistedAgent?.record.state,"completed",persistedAgent?.record.summary??"Sin diagnóstico");
  assert.equal((await runtime.list(identity)).length,1);
  assert.equal(confirmations,2);
  assert.equal(writes,1);
  assert.equal(readFileSync(join(f.root,suite),"utf8"),unchangedSuite);
  assert.equal(f.git("status","--porcelain","--untracked-files=all"),"M "+target);
  assert.equal(f.git("rev-parse","HEAD"),head);
  const green=check();
  assert.equal(green.error,undefined);
  assert.equal(green.status,0,green.stderr);
  assert.match(green.stdout,/# pass 2\b/u);
  assert.match(green.stdout,/# fail 0\b/u);

  // Reabrir los tres diarios como el anfitrión tras terminar el Worker. El
  // resultado durable permite reconciliarlo, pero no completar la revisión.
  const reopenedTodos=await SessionTodoStore.open(join(f.base,"todos.json"));
  const reopenedLinks=new TaskAgentLinkStore(join(f.base,"task-agent-links.json"));
  let unexpectedRuns=0;
  const reopenedRuntime=await AgentRuntime.open({storeFile:join(f.base,"agents.json"),runner:{
   async run(request){
    unexpectedRuns++;
    return {id:request.id,ok:false,output:"Reejecución inesperada en el fixture"};
   }
  }});
  const reconciler=new TaskAgentTodoReconciler(reopenedTodos,reopenedRuntime,reopenedLinks);
  assert.deepEqual(await reopenedLinks.list(identity),linked);
  assert.equal((await reopenedRuntime.query(launched.agentId,identity))?.record.state,"completed");
  assert.deepEqual(await reconciler.reconcile(identity),[]);
  const afterReconcile=(await reopenedTodos.list(identity)).find(row=>row.taskId===worker.taskId);
  assert.ok(afterReconcile);
  assert.equal(afterReconcile.current.state,"succeeded");
  assert.match(afterReconcile.current.reason??"",/independent review is still required/u);
  assert.deepEqual(await reconciler.reconcile(identity),[]);
  assert.deepEqual((await reopenedTodos.list(identity)).find(row=>row.taskId===worker.taskId),afterReconcile);

  const repeated=await dispatchNextPlanTask({...dispatch,todos:reopenedTodos,links:reopenedLinks,agents:reopenedRuntime,
   confirm:async()=>assert.fail("Un Worker reconciliado no debe volver a pedir permiso")});
  assert.equal(repeated.status,"blocked");
  assert.equal(unexpectedRuns,0);
  assert.equal((await reopenedRuntime.list(identity)).length,1);

  // Revisión separada del workspace corregido. No sustituye el rejuicio
  // vinculado a los hallazgos congelados del Todo ni la aceptación humana.
  const calls:Array<{model:string;tree:string}>=[];
  const author={provider:"autor-local",id:"writer"};
  const judgeA={provider:"juez-local-a",id:"revisor-a"};
  const judgeB={provider:"juez-local-b",id:"revisor-b"};
  const registry:PiReviewRegistry={
   getAvailable:()=>[author,judgeA,judgeB],
   hasConfiguredAuth:model=>model!==author,
   streamSimple:(model,context)=>{return (async function*(){
    const message=context.messages[0]?.content[0];
    assert.ok(message?.type==="text");
    const payload=JSON.parse(message.text);
    assert.deepEqual(payload.candidateFiles.map((file:{path:string;content:string})=>[file.path,file.content]),[[target,greenSource]]);
    calls.push({model:model.provider+"/"+model.id,tree:payload.candidate.treeIdentity});
    yield {type:"done" as const,reason:"stop" as const,message:{role:"assistant",provider:model.provider,model:model.id,
     content:[{type:"text",text:JSON.stringify({verdict:"pass",summary:"Corrección comprobada en laboratorio",findings:[]})}]}};
   })();}
  };
  let command:Parameters<Parameters<typeof registerOrdinaryReviewCommand>[0]>[1]|undefined;
  registerOrdinaryReviewCommand((name,registered)=>{if(name==="asen-review")command=registered;});
  assert.ok(command);
  let authorizeReview=false;
  const context={cwd:f.root,hasUI:true,modelRegistry:registry,model:author,
   sessionManager:{getSessionId:()=>f.sessionId},
   ui:{notify:()=>{},select:async(_title:string,choices:string[])=>choices[0],
    editor:async(title:string)=>title.includes("untracked")?"[]":title.includes("Rutas exactas")?JSON.stringify([target]):"Comprobar el redondeo y no cambiar otros archivos.",
    confirm:async()=>authorizeReview}};
  const corrected=captureWorkspaceReviewProjection({repositoryRoot:f.root,intendedUntracked:[]},[target]).candidateTree;
  assert.notEqual(corrected,f.tree);
  const reviewDenied=await command.handler("workspace judgment-day",context);
  assert.match(JSON.stringify(reviewDenied),/"status":"cancelled"/u);
  assert.equal(calls.length,0);
  authorizeReview=true;
  const reviewed=await command.handler("workspace judgment-day",context) as {
   status:string;acceptance:string;deliveryAuthority:boolean;autoMerge:boolean;fixAgent:string;
   candidate:{treeIdentity:string};judges:Array<{identity?:{status:string}}>;
  };
  assert.equal(reviewed.status,"analysis-complete");
  assert.equal(reviewed.candidate.treeIdentity,corrected);
  assert.deepEqual(calls,[
   {model:"juez-local-a/revisor-a",tree:corrected},{model:"juez-local-b/revisor-b",tree:corrected}
  ]);
  assert.deepEqual(reviewed.judges.map(j=>j.identity?.status),["declared-match","declared-match"]);
  assert.equal(reviewed.acceptance,"not-accepted");
  assert.equal(reviewed.deliveryAuthority,false);
  assert.equal(reviewed.autoMerge,false);
  assert.equal(reviewed.fixAgent,"not-launched");
  assert.deepEqual((await reopenedTodos.list(identity)).find(row=>row.taskId===worker.taskId),afterReconcile,
   "Pasar los dos jueces de workspace no debe aceptar ni finalizar el Todo");
  assert.deepEqual(await reopenedLinks.list(identity),linked);
  const todoCommands=new Map<string,typeof command>();
  registerOrdinaryReviewCommand((name,registered)=>{todoCommands.set(name,registered);},
   undefined,async()=>assert.fail("Una reparación sin linaje no puede preparar jueces"),
   async()=>reopenedTodos.list(identity));
  const todoCommand=todoCommands.get("asen-review");
  assert.ok(todoCommand);
  const blocked=await todoCommand.handler("todo "+worker.taskId+" judgment-day",{
   ...context,ui:{...context.ui,confirm:async()=>assert.fail("El bloqueo debe preceder a cualquier consentimiento")},
  });
  assert.match(JSON.stringify(blocked),/"status":"blocked".*verified repair lineage/u);
  assert.equal(calls.length,2,"No se ejecutó otro juez para el Todo Fix");
  assert.deepEqual((await reopenedTodos.list(identity)).find(row=>row.taskId===worker.taskId),afterReconcile);
  assert.deepEqual(await reopenedLinks.list(identity),linked);
  assert.equal(unexpectedRuns,0);
  assert.equal(writes,1);
  assert.equal(f.git("status","--porcelain","--untracked-files=all"),"M "+target);
  assert.equal(f.git("rev-parse","HEAD"),head);
 }finally{await runtime.cancelSession(identity);}

});

