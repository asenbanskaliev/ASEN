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
import type {AgentRuntime} from "../src/agents/agent-runtime.js";
import type {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";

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
 writeFileSync(join(repo,suite),`import test from "node:test";
import assert from "node:assert/strict";
import { discount } from "./src/discount.mjs";
test("redondea los medios centavos hacia arriba",()=>assert.equal(discount(5,1000),1));
test("conserva valores exactos",()=>assert.equal(discount(250,1000),25));
`);
 git("add",target,suite);git("commit","-qm","base");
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
 return {base,root,git,tree,id,sessionId,raw,draft};
}
// Sólo Linux/macOS implementan el diario durable; Windows ya verifica el rechazo.
test("R3 de laboratorio: una evidencia firmada y un sí separado preceden un cambio rojo→verde de un archivo",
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
 const runtime={
  // Doble explícito: no Binder, AgentRuntime real, Pi ni herramientas.
  async startControlledWorker(args:Parameters<AgentRuntime["startControlledWorker"]>[0]){
   assert.equal(evidenceVerified,true);
   assert.equal(independentlyConfirmed,true);
   assert.deepEqual(args.writeSurfaces,[target]);
   assert.equal(args.candidate.revision,head);
   assert.equal(args.session.sessionId,identity.sessionId);
   assert.ok(args.writerAdmission);
   await args.validateStart?.();
   assert.equal(writes++,0);
   writeFileSync(join(f.root,target),greenSource);
   return "writer-fijo-del-fixture";
  }
 } as unknown as AgentRuntime;
 const links={} as TaskAgentLinkStore;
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
 assert.equal(readFileSync(join(f.root,target),"utf8"),redSource);
 // El fixture simula un sí independiente. Jamás lo deriva del recibo.
 const launched=await dispatchNextPlanTask({...dispatch,confirm:async task=>{
  assert.deepEqual(task.writeSurfaces,[target]);
  assert.equal(task.candidateRevision,head);
  confirmations++;independentlyConfirmed=true;return true;
 }});
 assert.equal(launched.status,"dispatched");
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
});
