import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {registerParallelWorktreeCommand} from "../src/runtime/lifecycle/parallel-worktree-command.js";
import {ParallelTodoWorktreeJournal,newParallelTodoWorktreeBatchId} from "../src/runtime/agents/parallel-todo-journal.js";
import {bindParallelSourceTodos,type SourceTodoRow} from "../src/runtime/agents/parallel-todo-bindings.js";
import {ParallelChildSessionJournal} from "../src/runtime/agents/parallel-todo-session-links.js";
import {ParallelChildPlanClaimJournal} from "../src/runtime/agents/parallel-child-plan-claims.js";
import {ParallelWorkerObservationJournal} from "../src/runtime/agents/parallel-worker-observation-journal.js";
import {ParentSupervisorClaimJournal} from "../src/runtime/agents/parallel-parent-supervisor-claims.js";
import {launchParentApprovedWorkers,type ParentSupervisorReadyWorker} from "../src/runtime/agents/parallel-parent-supervisor.js";
import type {PublicAgentRecord} from "../src/runtime/agents/agent-lifecycle.js";
import type {TaskAgentLink} from "../src/runtime/agents/task-agent-link-store.js";
import type {TodoContext} from "../src/runtime/lifecycle/todo-store.js";
import {readAgentFlowPanelObservation} from "../src/runtime/ui/agent-flow-panel-source.js";
import {createAsenExtension} from "../extensions/asen.js";
import {controlledInstructionPlanCommand} from "../src/runtime/lifecycle/route-command.js";
import {TaskAgentLinkStore} from "../src/runtime/agents/task-agent-link-store.js";
import {createNativeWorkPanel} from "../src/runtime/ui/native-work-panel.js";

// Git heredado desde hooks puede apuntar a un repositorio ajeno a -C.
const localGitNames=new Set(execFileSync("git",["rev-parse","--local-env-vars"],{
 encoding:"utf8",stdio:["ignore","pipe","ignore"]
}).trim().split(/\r?\n/u).filter(Boolean).map(name=>name.toUpperCase()));
const gitFixtureEnvironment=(env:NodeJS.ProcessEnv)=>
 Object.fromEntries(Object.entries(env).filter(([name])=>!localGitNames.has(name.toUpperCase())));
const gitFixtureEnv=gitFixtureEnvironment(process.env);

function fixture(t:TestContext,fixtureGitEnv:NodeJS.ProcessEnv=gitFixtureEnv,childMode?:"full-delegation"){
 const source=resolve(mkdtempSync(join(tmpdir(),"asen-t06-linked-source-"))),
  parent=resolve(mkdtempSync(join(tmpdir(),"asen-t06-linked-worktrees-"))),
  privateRoot=resolve(mkdtempSync(join(tmpdir(),"asen-t06-linked-private-")));
 const git=(...args:string[])=>execFileSync("git",["-C",source,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"],env:fixtureGitEnv}).trim();
 git("init","-q");git("config","user.name","ASEN T06 linked");
 git("config","user.email","asen-t06@example.invalid");
 writeFileSync(join(source,"backend.txt"),"backend\n");
 writeFileSync(join(source,"frontend.txt"),"frontend\n");
 git("add","backend.txt","frontend.txt");git("commit","-qm","baseline");
 const head=git("rev-parse","HEAD"),identity:TodoContext={sessionId:"pi-t06",projectId:source},
  journalFile=join(privateRoot,"parallel-worktrees.json"),journal=new ParallelTodoWorktreeJournal(journalFile),
  sessionLinksFile=join(privateRoot,"parallel-worktree-sessions.json"),sessions=new ParallelChildSessionJournal(sessionLinksFile,journal),
  planClaimsFile=join(privateRoot,"parallel-child-plan-claims.json"),
  observationFile=join(privateRoot,"parallel-worker-observations.json"),
  supervisorClaimsFile=join(privateRoot,"parallel-parent-supervisor-claims.json"),handoffs:string[]=[],
  scopes=[{taskId:"todo-backend",writeSurfaces:["backend.txt"]},{taskId:"todo-frontend",writeSurfaces:["frontend.txt"]}],
  notifications:string[]=[],confirmMessages:string[]=[];
 const row=(taskId:string,file:string,revision=1,state="planned"):SourceTodoRow=>{
  const event={taskId,sessionId:identity.sessionId,projectId:identity.projectId,revision,state,at:"2026-11-15T17:00:00.000Z"};
  return {taskId,title:taskId,requestId:"asen-plan:"+taskId+":worker",description:"Work "+file,
   events:[event],current:event,plan:{role:"worker",skillPaths:["skills/asen-apply/SKILL.md"],
    skillSelection:{phase:"apply",codeChange:true},
    candidate:{id:"source",repository:source,revision:head,createdAt:"2026-11-15T17:00:00.000Z"},
    writeSurfaces:[file],model:"nvidia/nemotron-3.5-lightning-30b-a3b",writerAuthorizationBasis:'{"instruction":"work"}'}
  } as unknown as SourceTodoRow;
 };
 const childRows=new Map<string,SourceTodoRow[]>(),
  childAgentRecords=new Map<string,PublicAgentRecord[]>(),
  childTaskLinks=new Map<string,TaskAgentLink[]>(),
  dispatchedChildren:{sourceTodoId:string;childTodoId:string;model:string}[]=[];
 let rows=[row("todo-backend","backend.txt"),row("todo-frontend","frontend.txt")],
  session=identity.sessionId,approve=true,editorAnswer=JSON.stringify({parentDir:parent,units:scopes});
 let todoReadCount=0;
 let duringTodoRead:((owner:TodoContext,count:number)=>Promise<void>)|undefined;
 let afterWorkerApproval:((unit:ParentSupervisorReadyWorker)=>void)|undefined;
 let afterWorkerDispatch:((unit:ParentSupervisorReadyWorker)=>void)|undefined;
 const commands=new Map<string,{handler:(args:string,ctx:unknown)=>Promise<unknown>}>();
 registerParallelWorktreeCommand((name,command)=>commands.set(name,command as never),{
  journalFile,sessionLinksFile,planClaimsFile,observationFile,supervisorClaimsFile,
  planChildTodo:async input=>{handoffs.push(input);return {status:"model-free-ODD-planner-stub"};},
  ...(childMode?{childProfiles:async()=>({session:{schema:"asen.runtime-profiles/v1" as const,active:"hijo",profiles:[{name:"hijo",mode:childMode,routes:{}}]}})}:{}),
  loadTodos:async identity=>{
   todoReadCount++;await duringTodoRead?.(identity,todoReadCount);
   return identity.sessionId==="pi-t06"?rows:childRows.get(identity.sessionId)??[];
  },
  loadChildAgentRecords:async identity=>childAgentRecords.get(identity.sessionId)??[],
  loadChildTaskAgentLinks:async identity=>childTaskLinks.get(identity.sessionId)??[],
  // Instrumented ONLY: proves the supervisor delegates exact Pi user consent.
  // Real production uses dispatchNextPlanTask + AgentRuntime + TrustedTaskAgentBinder.
  launchChildWorker:async(unit,confirm,validateParent)=>{
   await validateParent();
   const authorized=await confirm({id:unit.childTodoId,title:"ODD child Worker",role:"worker",
    instruction:"Perform only authorized child scope",writeSurfaces:unit.writeSurfaces,
    candidateRevision:unit.baseRevision});
   if(!authorized)return {status:"blocked" as const,reason:"Per-Worker Pi consent declined"};
   afterWorkerApproval?.(unit);
   // El despachador comprueba de nuevo la identidad tras el permiso.
   await validateParent();
   dispatchedChildren.push({sourceTodoId:unit.sourceTodoId,childTodoId:unit.childTodoId,model:unit.model});
   const current=childRows.get(unit.childSessionId)??[];
   childRows.set(unit.childSessionId,current.map(t=>t.taskId===unit.childTodoId?
    {...t,current:{...t.current,state:"running"}} as SourceTodoRow:t));
   const sourceRequest=current.find(t=>t.taskId===unit.childTodoId)?.requestId;
   if(!sourceRequest?.startsWith("asen-plan:"))throw new Error("Falta la identidad ODD del Worker hijo");
   const now="2026-11-15T22:00:00.000Z",agentId=sourceRequest.slice("asen-plan:".length);
   childAgentRecords.set(unit.childSessionId,[{
    id:agentId,role:"worker",state:"running",
    sessionId:unit.childSessionId,projectId:unit.childProjectId,
    owner:{kind:"user",id:"pi:"+unit.childSessionId},createdAt:now,updatedAt:now
   }]);
   childTaskLinks.set(unit.childSessionId,[{taskId:unit.childTodoId,
    agentId,sessionId:unit.childSessionId,projectId:unit.childProjectId,
    createdAt:now}]);
   afterWorkerDispatch?.(unit);
   return {status:"dispatched" as const,role:"worker" as const,
    todoId:unit.childTodoId,agentId};
  },
  loadChildAgents:async identity=>identity.sessionId==="child-pi-1"?
   [{id:"child-worker-1",role:"worker",state:"running"}]:[]
 });
 const ctx:any={cwd:source,mode:"tui",hasUI:true,
  sessionManager:{getSessionId:()=>session},ui:{
   notify:(message:string)=>notifications.push(message),
   editor:async()=>editorAnswer,
   confirm:async(_title:string,message:string)=>{confirmMessages.push(message);return approve;},
   select:async(title:string,options:string[])=>{
    // El fixture recoge los permisos anteriores mediante el selector de Pi.
    const decision:unknown=await ctx.ui.confirm("Autorizar Worker Pi separado?",title);
    return decision===true?options[0]:decision===false?options[1]:undefined;
   }
  }};
 const run=(command:string)=>commands.get("asen-worktrees")!.handler(command,ctx);
 const runChild=(command:string,root:string,id="child-pi-1")=>
  commands.get("asen-worktrees")!.handler(command,{
   ...ctx,cwd:root,sessionManager:{getSessionId:()=>id}
  });
 t.after(()=>{
  if(existsSync(source))try{
   for(const line of git("worktree","list","--porcelain").split(/\r?\n/u)){
    if(line.startsWith("worktree ")){
     const root=line.slice(9);if(root!==source)try{git("worktree","remove","--force",root);}catch{}
    }
   }
  }catch{}
  rmSync(source,{recursive:true,force:true});rmSync(parent,{recursive:true,force:true});
  rmSync(privateRoot,{recursive:true,force:true});
 });
 return {source,parent,head,identity,scopes,rows,run,runChild,journal,sessions,handoffs,ctx,
  journalFile,sessionLinksFile,planClaimsFile,observationFile,supervisorClaimsFile,
  setChildObservations:(id:string,todos:SourceTodoRow[],agents:PublicAgentRecord[],links:TaskAgentLink[])=>{
   childRows.set(id,todos);childAgentRecords.set(id,agents);childTaskLinks.set(id,links);
  },
  getChildObservations:(id:string)=>({
   todos:childRows.get(id)??[],agents:childAgentRecords.get(id)??[],
   links:childTaskLinks.get(id)??[]
  }),
  dispatchedChildren,
  notices:notifications,confirmMessages,
  setRows:(next:SourceTodoRow[])=>{rows=next;},setSession:(next:string)=>{session=next;},
  onTodoRead:(fn?:((owner:TodoContext,count:number)=>Promise<void>))=>{duringTodoRead=fn;},
  setConsent:(next:boolean)=>{approve=next;},setEditor:(value:string)=>{editorAnswer=value;},
  onWorkerApproved:(callback?:((unit:ParentSupervisorReadyWorker)=>void))=>{afterWorkerApproval=callback;},
  onWorkerDispatched:(callback?:((unit:ParentSupervisorReadyWorker)=>void))=>{afterWorkerDispatch=callback;},row};
}

test("T06 linked worktree command reserves actual ODD Todo identities before creating Git worktrees",async t=>{
 const f=fixture(t);
 const result=await f.run("prepare-todos") as {status:string;batchId:string;sourceTodoBound:boolean;
  worktrees:readonly {taskId:string;root:string;head:string}[];autoMerge:boolean;grantsAuthority:boolean};
 assert.equal(result.status,"prepared");assert.equal(result.sourceTodoBound,true);
 assert.equal(result.worktrees.length,2);assert.equal(result.autoMerge,false);assert.equal(result.grantsAuthority,false);
 const stored=await f.journal.list(f.identity);
 assert.equal(stored.length,1);assert.equal(stored[0]!.state,"prepared");assert.equal(stored[0]!.id,result.batchId);
 assert.deepEqual(stored[0]!.tasks.map(x=>x.taskId),["todo-backend","todo-frontend"]);
 assert.equal(f.confirmMessages.length,1);
 const status=await f.run("status") as {status:string;autoResume:boolean;records:readonly {
  state:string;tasks:readonly {sourceTodoId:string;sourceTodoUnchanged:boolean;worktreePresent:boolean;acceptance:string}[]
 }[]};
 assert.equal(status.status,"audit-only");assert.equal(status.autoResume,false);
 assert.equal(status.records[0]!.state,"prepared");
 assert.equal(status.records[0]!.tasks.every(x=>x.sourceTodoUnchanged&&x.worktreePresent&&x.acceptance==="not-accepted"),true);
 await assert.rejects(()=>f.run("prepare-todos"),/already reserved/u);
 assert.equal((await f.journal.list(f.identity)).length,1);
});

test("T06 linked mode declines and refuses stale Todo revisions without reserving",async t=>{
 const f=fixture(t);
 f.setConsent(false);
 assert.deepEqual(await f.run("prepare-todos"),{status:"declined",grantsAuthority:false});
 assert.equal((await f.journal.list(f.identity)).length,0);
 f.setConsent(true);
 f.ctx.ui.confirm=async()=>{
  f.setRows([f.row("todo-backend","backend.txt",2),f.row("todo-frontend","frontend.txt")]);
  return true;
 };
 await assert.rejects(()=>f.run("prepare-todos"),/state changed/u);
 assert.equal((await f.journal.list(f.identity)).length,0);
});

test("T06: cambio de sesión durante segunda lectura ODD no crea worktrees",async t=>{
 const f=fixture(t);
 f.onTodoRead(async(_owner,count)=>{if(count===2)f.setSession("session-foreign");});
 await assert.rejects(()=>f.run("prepare-todos"),/session or project changed/u);
 assert.equal((await f.journal.list(f.identity)).length,0);
 const info=execFileSync("git",["-C",f.source,"worktree","list","--porcelain"],{encoding:"utf8",env:gitFixtureEnv});
 assert.equal(info.split(/\r?\n/u).filter(line=>line.startsWith("worktree ")).length,1);
 assert.equal(f.confirmMessages.length,1);
});
test("T06: aborto durante primera lectura no solicita autorización ni reserva",async t=>{
 const f=fixture(t),cancel=new AbortController();f.ctx.signal=cancel.signal;
 f.onTodoRead(async(_owner,count)=>{if(count===1)cancel.abort();});
 await assert.rejects(()=>f.run("prepare-todos"),/session or project changed/u);
 assert.equal(f.confirmMessages.length,0);
 assert.equal((await f.journal.list(f.identity)).length,0);
});
test("T06: aborto durante segunda lectura no crea worktrees ni reserva",async t=>{
 const f=fixture(t),cancel=new AbortController();f.ctx.signal=cancel.signal;
 f.onTodoRead(async(_owner,count)=>{if(count===2)cancel.abort();});
 await assert.rejects(()=>f.run("prepare-todos"),/session or project changed/u);
 assert.equal((await f.journal.list(f.identity)).length,0);
 const info=execFileSync("git",["-C",f.source,"worktree","list","--porcelain"],{encoding:"utf8",env:gitFixtureEnv});
 assert.equal(info.split(/\r?\n/u).filter(line=>line.startsWith("worktree ")).length,1);
});
test("T06 linked mode rejects changed scopes, foreign Todo and missing planned Workers before confirmation",async t=>{
 const f=fixture(t);
 f.setEditor(JSON.stringify({parentDir:f.parent,units:[
  {taskId:"todo-backend",writeSurfaces:["frontend.txt"]},
  {taskId:"todo-frontend",writeSurfaces:["frontend.txt"]}]}));
 await assert.rejects(()=>f.run("prepare-todos"),/Source Todo|Overlapping/u);
 assert.equal(f.confirmMessages.length,0);
 f.setEditor(JSON.stringify({parentDir:f.parent,units:f.scopes}));
 f.setRows([f.row("todo-backend","backend.txt",1,"running"),f.row("todo-frontend","frontend.txt")]);
 const result=await f.run("prepare-todos") as {status:string};
 assert.equal(result.status,"blocked");
 assert.equal((await f.journal.list(f.identity)).length,0);
});

test("T06 interrupted reservation remains visible, blocks duplicate planning, never authorizes replay",async t=>{
 const f=fixture(t),bindings=bindParallelSourceTodos({
  identity:f.identity,expectedHead:f.head,rows:f.rows,units:f.scopes
 });
 const id=newParallelTodoWorktreeBatchId();
 const reserved=await f.journal.reserve({identity:f.identity,id,head:f.head,parentDir:f.parent,bindings});
 assert.equal(reserved.state,"reserved");
 const inspection=await f.run("status") as {autoResume:boolean;records:readonly {state:string;tasks:readonly {worktreePresent:boolean}[]}[]};
 assert.equal(inspection.autoResume,false);assert.equal(inspection.records[0]!.state,"reserved");
 assert.equal(inspection.records[0]!.tasks.every(t=>t.worktreePresent===false),true);
 await assert.rejects(()=>f.journal.reserve({identity:f.identity,id:newParallelTodoWorktreeBatchId(),head:f.head,parentDir:f.parent,bindings}),/already reserved/u);
 await assert.rejects(()=>f.journal.markPrepared({identity:f.identity,id,allocations:[]}),/absent, stale/u);
 const foreign=await f.journal.list({sessionId:"other-session",projectId:f.source});
 assert.equal(foreign.length,0);
});

test("T06 durable reservations reject overlapping sibling batches but allow disjoint scope reuse",async t=>{
 const f=fixture(t),first=bindParallelSourceTodos({
  identity:f.identity,expectedHead:f.head,rows:f.rows,units:f.scopes
 });
 await f.journal.reserve({identity:f.identity,id:newParallelTodoWorktreeBatchId(),head:f.head,parentDir:f.parent,bindings:first});
 const changed=[{...first[0]!,taskId:"new-backend",requestId:"asen-plan:new-backend:worker"},
  {...first[1]!,taskId:"new-frontend",requestId:"asen-plan:new-frontend:worker"}];
 await assert.rejects(()=>f.journal.reserve({
  identity:{sessionId:"another-session",projectId:f.source},
  id:newParallelTodoWorktreeBatchId(),head:f.head,parentDir:f.parent,bindings:changed
 }),/write scopes overlap/u);
 const disjoint=changed.map((b,i)=>({...b,writeSurfaces:[i?"extra-two.ts":"extra-one.ts"]}));
 const saved=await f.journal.reserve({identity:f.identity,id:newParallelTodoWorktreeBatchId(),head:f.head,parentDir:f.parent,bindings:disjoint});
 assert.equal(saved.state,"reserved");
 assert.equal((await f.journal.list(f.identity)).length,2);
});

test("T06 child Pi attachment never attributes unrelated agents or grants Writer/merge authority",async t=>{
 const f=fixture(t),prepared=await f.run("prepare-todos") as {status:string;worktrees:readonly {root:string}[]};
 assert.equal(prepared.status,"prepared");
 const child=prepared.worktrees[0]!.root;
 const attached=await f.runChild("attach",child) as {status:string;grantsAuthority:boolean;autoDispatch:boolean;sourceTodoId:string};
 assert.equal(attached.status,"attached");
 assert.equal(attached.grantsAuthority,false);assert.equal(attached.autoDispatch,false);
 assert.equal(attached.sourceTodoId,"todo-backend");
 const links=await f.sessions.listSource(f.identity);
 assert.equal(links.length,1);
 assert.equal(links[0]!.childProjectId,child);assert.equal(links[0]!.authority,"none");
 const state=await f.run("status") as {status:string;records:readonly {tasks:readonly {
  sourceTodoId:string;acceptance:string;childSession?:{id:string;agents:readonly {id:string;state:string}[]}
 }[]}[]};
 const associated=state.records[0]!.tasks[0]!;
 assert.equal(associated.childSession?.id,"child-pi-1");
 assert.deepEqual(associated.childSession?.agents,[],
  "attached child session is not a genuine ODD Worker launch or task-agent binding");
 assert.equal(associated.acceptance,"not-accepted");
 await assert.rejects(()=>f.runChild("attach",child),/already linked/u);
 assert.equal((await f.sessions.listSource(f.identity)).length,1);
});

test("T06 child session attachment refuses consent, wrong worktree and reused session",async t=>{
 const f=fixture(t),prepared=await f.run("prepare-todos") as {worktrees:{root:string}[]};
 const first=prepared.worktrees[0]!.root,second=prepared.worktrees[1]!.root;
 f.setConsent(false);
 assert.deepEqual(await f.runChild("attach",first),{status:"declined",grantsAuthority:false,autoDispatch:false});
 assert.equal((await f.sessions.listSource(f.identity)).length,0);
 f.setConsent(true);
 await assert.rejects(()=>f.runChild("attach",f.source),/no prepared source ODD Todo/u);
 assert.equal((await f.runChild("attach",first) as {status:string}).status,"attached");
 await assert.rejects(()=>f.runChild("attach",second,"child-pi-1"),/already linked/u);
 assert.equal((await f.sessions.listSource(f.identity)).length,1);
});

test("T06 child attachment fails closed if worktree HEAD diverges from prepared source",async t=>{
 const f=fixture(t),prepared=await f.run("prepare-todos") as {worktrees:{root:string}[]};
 const root=prepared.worktrees[0]!.root;
 execFileSync("git",["-C",root,"config","user.name","T06 child"],{stdio:"ignore",env:gitFixtureEnv});
 execFileSync("git",["-C",root,"config","user.email","child@example.invalid"],{stdio:"ignore",env:gitFixtureEnv});
 writeFileSync(join(root,"backend.txt"),"different\n");
 execFileSync("git",["-C",root,"add","backend.txt"],{stdio:"ignore",env:gitFixtureEnv});
 execFileSync("git",["-C",root,"commit","-qm","child changed HEAD"],{stdio:"ignore",env:gitFixtureEnv});
 await assert.rejects(()=>f.runChild("attach",root),/exact linked Git candidate/u);
 assert.equal((await f.sessions.listSource(f.identity)).length,0);
});

test("T06 /asen-worktrees review remains advisory and catches a real out-of-scope Git write",async t=>{
 const f=fixture(t),prepared=await f.run("prepare-todos") as {worktrees:readonly {root:string}[]};
 const before=await f.run("review") as {status:string;grantsAuthority:boolean;autoMerge:boolean;
  reconciliation:readonly {disposition:string;acceptance:string;blockers:readonly string[]}[]};
 assert.equal(before.status,"review-preview");assert.equal(before.autoMerge,false);
 assert.equal(before.reconciliation[0]!.disposition,"not-started");
 assert.equal(before.reconciliation[0]!.acceptance,"not-accepted");
 writeFileSync(join(prepared.worktrees[0]!.root,"frontend.txt"),"crossed scope\n");
 const after=await f.run("review") as typeof before;
 assert.equal(after.reconciliation[0]!.disposition,"blocked");
 assert.equal(after.reconciliation[0]!.blockers.some(x=>/outside authorized scope/u.test(x)),true);
 assert.equal(after.grantsAuthority,false);assert.equal(after.autoMerge,false);
});

test("T06 one-shot ODD handoff re-plans an exact original Worker in its Pi worktree after new consent",async t=>{
 const f=fixture(t);
 const basis=(taskId:string,file:string)=>JSON.stringify({
  instruction:"Implement only "+file+" within its approved scope",
  taskIdentity:taskId,intent:"implementation",
  scope:{kind:"known",expectedPaths:[file]},
  writes:[{path:file,changeKind:"behavior"}],
  riskOperations:[],
  session:{estimatedMinutes:20,continuation:false},
  testing:{kind:"required"},
  review:{kind:"dual_explicit",estimatedMinutes:5},
  unresolvedDecisions:[]
 });
 f.setRows(f.rows.map((row,i)=>{
  const exactBasis=basis(i?"todo-frontend":"todo-backend",i?"frontend.txt":"backend.txt");
  return {...row,
   description:"Perform only the authorized, scoped work for: "+(JSON.parse(exactBasis) as {instruction:string}).instruction,
   plan:{...row.plan!,writerAuthorizationBasis:exactBasis}
  } as SourceTodoRow;
 }));
 const prepared=await f.run("prepare-todos") as {worktrees:readonly {root:string}[]};
 const child=prepared.worktrees[0]!.root;
 assert.equal((await f.runChild("attach",child) as {status:string}).status,"attached");
 const start=await f.runChild("plan-todo",child) as {status:string;sourceTodoId:string;grantsAuthority:boolean;autoRetry:boolean};
 assert.equal(start.status,"handed-to-own-odd-planner");
 assert.equal(start.grantsAuthority,false);assert.equal(start.autoRetry,false);
 assert.equal(start.sourceTodoId,"todo-backend");
 assert.equal(f.handoffs.length,1);
 assert.deepEqual(JSON.parse(f.handoffs[0]!),JSON.parse(basis("todo-backend","backend.txt")));
 const source=await f.run("status") as {records:readonly {tasks:readonly {sourceTodoId:string;handoffClaimed:boolean}[]}[]};
 assert.equal(source.records[0]!.tasks.find(row=>row.sourceTodoId==="todo-backend")?.handoffClaimed,true);
 await assert.rejects(()=>f.runChild("plan-todo",child),/previously claimed/u);
 assert.equal(f.handoffs.length,1);
});

test("T06 child ODD handoff never launches after declining consent, Git scope drift or missing link",async t=>{
 const f=fixture(t);
 const basis=JSON.stringify({
  instruction:"Update backend.txt",taskIdentity:"todo-backend",intent:"implementation",
  scope:{kind:"known",expectedPaths:["backend.txt"]},
  writes:[{path:"backend.txt",changeKind:"behavior"}],riskOperations:[],
  session:{estimatedMinutes:20,continuation:false},
  testing:{kind:"required"},review:{kind:"dual_explicit",estimatedMinutes:5},
  unresolvedDecisions:[]
 });
 f.setRows(f.rows.map((row,i)=>({
  ...row,
  ...(i?{}:{description:"Perform only the authorized, scoped work for: Update backend.txt"}),
  plan:{...row.plan!,writerAuthorizationBasis:i?row.plan!.writerAuthorizationBasis:basis}
 } as SourceTodoRow)));
 const prepared=await f.run("prepare-todos") as {worktrees:readonly {root:string}[]};
 const root=prepared.worktrees[0]!.root;
 await assert.rejects(()=>f.runChild("plan-todo",root),/must be attached/u);
 assert.equal((await f.runChild("attach",root) as {status:string}).status,"attached");
 f.setConsent(false);
 assert.deepEqual(await f.runChild("plan-todo",root),{
  status:"declined",grantsAuthority:false,autoDispatch:false
 });
 assert.equal(f.handoffs.length,0);
 f.setConsent(true);
 writeFileSync(join(root,"frontend.txt"),"unexpected out-of-scope change\n");
 await assert.rejects(()=>f.runChild("plan-todo",root),/must remain clean/u);
 assert.equal(f.handoffs.length,0);
});

test("T07 worktree status exposes a read-only overview grounded in real prepared Todos",async t=>{
 const f=fixture(t),prepared=await f.run("prepare-todos") as {status:string;worktrees:readonly {root:string}[]};
 assert.equal(prepared.status,"prepared");
 const source=await f.run("status") as {flowOverview:{
  kind:string;totalBatches:number;totalTasks:number;stages:Record<string,number>;
  modelActual?:string;tasks:readonly {taskId:string;modelActual:string;modelConsumedProven:boolean;nextAction:string}[];
  grantsAuthority:boolean;autoLaunch:boolean;autoMerge:boolean;acceptance:string;
 }};
 assert.equal(source.flowOverview.kind,"read-only-flow-overview");
 assert.equal(source.flowOverview.totalBatches,1);
 assert.equal(source.flowOverview.totalTasks,2);
 assert.equal(source.flowOverview.stages["attach-required"],2);
 assert.equal(source.flowOverview.tasks[0]!.modelActual,"unknown");
 assert.equal(source.flowOverview.tasks[0]!.modelConsumedProven,false);
 assert.equal(source.flowOverview.autoLaunch,false);
 assert.equal(source.flowOverview.grantsAuthority,false);
 assert.equal(source.flowOverview.autoMerge,false);
 assert.equal(source.flowOverview.acceptance,"not-accepted");
 const attached=await f.runChild("attach",prepared.worktrees[0]!.root) as {status:string};
 assert.equal(attached.status,"attached");
 const observed=await f.run("review") as typeof source;
 assert.equal(observed.flowOverview.stages["child-plan-required"],1);
 assert.equal(observed.flowOverview.stages["attach-required"],1);
 assert.equal(observed.flowOverview.acceptance,"not-accepted");
});


test("T07 main work panel reads a bounded source Todo + worktree + Pi child observation",async t=>{
 const f=fixture(t);
 const load=()=>readAgentFlowPanelObservation({
  identity:f.identity,journalFile:f.journalFile,sessionLinksFile:f.sessionLinksFile,
  planClaimsFile:f.planClaimsFile,loadTodos:async()=>f.rows,
  // An unrelated session Worker must not count as a planned/authorized child.
  loadChildAgentRecords:async()=>[{id:"child-worker-1",role:"worker",state:"running",
   sessionId:"child-pi-1",projectId:f.source,owner:{kind:"user",id:"unrelated"},
   createdAt:"2026-11-15T18:00:00.000Z",updatedAt:"2026-11-15T18:01:00.000Z"}],
  loadChildTaskAgentLinks:async()=>[]
 });
 const absent=await load();
 assert.equal(absent.state,"absent");assert.equal(absent.overview.totalTasks,0);
 const created=await f.run("prepare-todos") as {status:string;worktrees:readonly {root:string}[]};
 assert.equal(created.status,"prepared");
 const first=await load();
 assert.equal(first.state,"observed");assert.equal(first.totalRecordedBatches,1);
 assert.equal(first.limited,false);assert.equal(first.overview.totalTasks,2);
 assert.equal(first.overview.stages["attach-required"],2);
 const attached=await f.runChild("attach",created.worktrees[0]!.root) as {status:string};
 assert.equal(attached.status,"attached");
 const withChild=await load();
 assert.equal(withChild.overview.stages["running-observed"],0);
 assert.equal(withChild.overview.stages["child-plan-required"],1);
 assert.equal(withChild.overview.stages["attach-required"],1);
 assert.equal(withChild.overview.tasks[0]!.modelActual,"unknown");
 assert.equal(withChild.overview.tasks[0]!.modelConsumedProven,false);
 assert.equal(withChild.overview.acceptance,"not-accepted");
 assert.equal(withChild.overview.autoMerge,false);
 writeFileSync(join(created.worktrees[0]!.root,"frontend.txt"),"out-of-scope\\n");
 const unsafe=await load();
 assert.equal(unsafe.overview.stages.blocked,1);
 assert.equal(unsafe.overview.tasks[0]!.nextAction,"inspect-blocker");
 assert.equal(unsafe.overview.acceptance,"not-accepted");
});

async function prepareAttributedChildren(f:ReturnType<typeof fixture>,withoutLink=false){
 const prepared=await f.run("prepare-todos") as {status:string;worktrees:readonly {root:string}[]};
 assert.equal(prepared.status,"prepared");assert.equal(prepared.worktrees.length,2);
 for(let i=0;i<2;i++){
  const childId="child-pi-"+(i+1),project=prepared.worktrees[i]!.root;
  assert.equal((await f.runChild("attach",project,childId) as {status:string}).status,"attached");
  const file=i?"frontend.txt":"backend.txt",taskId="child-todo-"+(i+1),
   sourceId=i?"todo-frontend":"todo-backend",
   requestId=f.rows.find(row=>row.taskId===sourceId)!.requestId!;
  const base=f.row(taskId,file),current={
   ...base.current,sessionId:childId,projectId:project,state:"succeeded" as const
  };
  const childTodo={...base,current,requestId,
   plan:{...base.plan!,candidate:{...base.plan!.candidate!,repository:project,revision:f.head},
    writeSurfaces:[file]}
  } as SourceTodoRow;
  const agent:PublicAgentRecord={
   id:requestId.slice("asen-plan:".length),role:"worker",state:"completed",
   sessionId:childId,projectId:project,owner:{kind:"user",id:"pi:"+childId},
   createdAt:"2026-11-15T19:00:00.000Z",updatedAt:"2026-11-15T19:01:00.000Z"
  };
  const taskAgentLink:TaskAgentLink={
   taskId,agentId:requestId.slice("asen-plan:".length),sessionId:childId,projectId:project,
   createdAt:"2026-11-15T19:00:00.000Z"
  };
  f.setChildObservations(childId,[childTodo],[agent],withoutLink&&i===1?[]:[taskAgentLink]);
 }
 const claims=new ParallelChildPlanClaimJournal(f.planClaimsFile),
  sessions=await f.sessions.listSource(f.identity);
 assert.equal(sessions.length,2);
 for(const link of sessions)await claims.claim(link);
 return prepared;
}

test("T06 parent coordinator collects two exact child Worker audit receipts and never fabricates acceptance",async t=>{
 const f=fixture(t),prepared=await prepareAttributedChildren(f);
 const result=await f.run("collect") as {status:string;batchId:string;observed:readonly {agentState:string;modelActual:string}[];acceptance:string;grantsAuthority:boolean;autoMerge:boolean;autoRetry:boolean};
 assert.equal(result.status,"observed-needs-independent-review");
 assert.equal(result.observed.length,2);
 assert.deepEqual(result.observed.map(x=>x.agentState),["completed","completed"]);
 assert.equal(result.observed[0]!.modelActual,"unknown");
 assert.equal(result.acceptance,"not-accepted");
 assert.equal(result.grantsAuthority,false);assert.equal(result.autoMerge,false);assert.equal(result.autoRetry,false);
 const journal=new ParallelWorkerObservationJournal(f.observationFile);
 const links=await f.sessions.listSource(f.identity);
 const receipts=await journal.listSource(f.identity,links);
 assert.equal(receipts.length,2);
 assert.equal(receipts.every(x=>x.acceptance==="not-accepted"&&x.modelConsumedProven===false),true);
 const status=await f.run("status") as {records:readonly {tasks:readonly {workerReceipt?:{agentId:string;agentState:string}}[]}[]};
 assert.equal(status.records[0]!.tasks.filter(x=>x.workerReceipt?.agentState==="completed").length,2);
 await assert.rejects(()=>f.run("collect"),/already recorded/u);
 assert.equal((await journal.listSource(f.identity,links)).length,2);
 assert.equal(prepared.worktrees.length,2);
});

test("T06 parent coordinator will not collect unrelated child Workers or invent missing Todo-agent associations",async t=>{
 const f=fixture(t);await prepareAttributedChildren(f,true);
 const result=await f.run("collect") as {status:string;blockers:readonly string[];grantsAuthority:boolean};
 assert.equal(result.status,"blocked");
 assert.ok(result.blockers.some(x=>/independently attributed/u.test(x)));
 assert.equal(result.grantsAuthority,false);
 const journal=new ParallelWorkerObservationJournal(f.observationFile);
 assert.equal((await journal.listSource(f.identity,await f.sessions.listSource(f.identity))).length,0);
});

test("T06 declining parent evidence collection leaves source and child journals unchanged",async t=>{
 const f=fixture(t);await prepareAttributedChildren(f);
 f.setConsent(false);
 const result=await f.run("collect") as {status:string;grantsAuthority:boolean};
 assert.equal(result.status,"declined");
 assert.equal(result.grantsAuthority,false);
 const journal=new ParallelWorkerObservationJournal(f.observationFile);
 assert.equal((await journal.listSource(f.identity,await f.sessions.listSource(f.identity))).length,0);
});

test("T06/T07 real issued task-agent links are required before any child Worker is shown as running",async t=>{
 const f=fixture(t);
 const created=await prepareAttributedChildren(f);
 assert.equal(created.worktrees.length,2);
 const load=()=>readAgentFlowPanelObservation({
  identity:f.identity,journalFile:f.journalFile,sessionLinksFile:f.sessionLinksFile,
  planClaimsFile:f.planClaimsFile,
  loadTodos:async identity=>identity.sessionId===f.identity.sessionId?f.rows:
   (identity.sessionId==="child-pi-1"?[f.row("irrelevant","backend.txt")]:[]),
  loadChildAgentRecords:async id=>id.sessionId==="child-pi-1"?[
   {id:"unrelated-agent",role:"worker",state:"running",
    sessionId:id.sessionId,projectId:id.projectId,owner:{kind:"user",id:"other"},
    createdAt:"2026-11-15T19:00:00.000Z",updatedAt:"2026-11-15T19:01:00.000Z"}
  ]:[],
  loadChildTaskAgentLinks:async()=>[]
 });
 const panel=await load();
 assert.equal(panel.overview.stages["running-observed"],0);
 assert.equal(panel.overview.stages["handoff-unverified"],2);
 assert.equal(panel.overview.tasks.every(task=>task.modelActual==="unknown"),true);
});

test("T06/T07 el panel relee los diarios y el Git real del hijo durante una ventana abierta",async t=>{
 const f=fixture(t);
 const prepared=await prepareAttributedChildren(f);
 const child=f.getChildObservations("child-pi-1");
 f.setChildObservations("child-pi-1",child.todos.map(row=>({
  ...row,current:{...row.current,state:"running"}
 } as SourceTodoRow)),child.agents.map(agent=>({...agent,state:"running"})),child.links);
 const load=async()=>({
  todos:[],agents:[],jobs:[],
  agentFlow:await readAgentFlowPanelObservation({
   identity:f.identity,journalFile:f.journalFile,sessionLinksFile:f.sessionLinksFile,
   planClaimsFile:f.planClaimsFile,
   loadTodos:async id=>id.sessionId===f.identity.sessionId?f.rows:f.getChildObservations(id.sessionId).todos,
   loadChildAgentRecords:async id=>f.getChildObservations(id.sessionId).agents,
   loadChildTaskAgentLinks:async id=>f.getChildObservations(id.sessionId).links
  })
 });
 let renders=0,closes=0;
 const pane=createNativeWorkPanel(await load(),{
  refresh:load,requestRender(){renders++;},close(){closes++;},terminalRows:()=>150
 });
 assert.match(pane.render(140).join("\n"),/Worktree Workers: 1 active observed/u);
 writeFileSync(join(prepared.worktrees[0]!.root,"backend.txt"),"cambio legítimo\n");
 const running=f.getChildObservations("child-pi-1");
 f.setChildObservations("child-pi-1",running.todos.map(row=>({
  ...row,current:{...row.current,state:"succeeded"}
 } as SourceTodoRow)),running.agents.map(agent=>({...agent,state:"completed"})),running.links);
 await pane.refreshNow();
 const after=pane.render(140).join("\n");
 assert.match(after,/Worktree Workers: 0 active observed/u);
 assert.match(after,/2 awaiting human review/u);
 assert.match(after,/Linked worktrees: 1\/2/u);
 assert.match(after,/no auto-merge/iu,"La revisión debe prohibir la fusión automática");
 assert.doesNotMatch(after,/actual model: (?!unknown)|automatically accepted|auto-merge enabled/iu);
 assert.equal(renders,1);
 const observed=await load();
 assert.equal(observed.agentFlow.overview.stages["manual-review-required"],2);
 assert.equal(observed.agentFlow.overview.tasks[0]?.changeEvidence,"scoped-changes");
 assert.equal(observed.agentFlow.overview.acceptance,"not-accepted");
 pane.dispose();
 await pane.refreshNow();
 assert.equal(renders,1);
 assert.equal(closes,0);
});

test("T06/T07 source views show only genuinely linked and ODD-claimed child Workers as terminal",async t=>{
 const f=fixture(t);
 await prepareAttributedChildren(f);
 const status=await f.run("status") as {flowOverview:{
  stages:Readonly<Record<string,number>>;tasks:readonly {workerObserved:string;modelActual:string}[];
  acceptance:string;autoMerge:boolean;
 }};
 assert.equal(status.flowOverview.stages["manual-review-required"],2);
 assert.equal(status.flowOverview.stages["running-observed"],0);
 assert.equal(status.flowOverview.tasks.every(t=>t.workerObserved==="terminal-unverified"),true);
 assert.equal(status.flowOverview.tasks.every(t=>t.modelActual==="unknown"),true);
 const fromPanel=await readAgentFlowPanelObservation({
  identity:f.identity,journalFile:f.journalFile,sessionLinksFile:f.sessionLinksFile,
  planClaimsFile:f.planClaimsFile,
  loadTodos:async id=>id.sessionId===f.identity.sessionId?f.rows:f.getChildObservations(id.sessionId).todos,
  loadChildAgentRecords:async id=>f.getChildObservations(id.sessionId).agents,
  loadChildTaskAgentLinks:async id=>f.getChildObservations(id.sessionId).links
 });
 assert.equal(fromPanel.overview.stages["manual-review-required"],2);
 assert.equal(fromPanel.overview.acceptance,"not-accepted");
 assert.equal(fromPanel.overview.autoMerge,false);
});

test("T06/T07 a genuinely ODD-linked running child is observable without claiming it succeeded",async t=>{
 const f=fixture(t);
 await prepareAttributedChildren(f);
 const linked=f.getChildObservations("child-pi-1");
 f.setChildObservations("child-pi-1",
  linked.todos.map(row=>({...row,current:{...row.current,state:"running"}} as SourceTodoRow)),
  linked.agents.map(agent=>({...agent,state:"running"})),linked.links
 );
 const status=await f.run("status") as {flowOverview:{
  stages:Readonly<Record<string,number>>;
  tasks:readonly {stage:string;modelActual:string;modelConsumedProven:boolean;acceptance:string}[];
  autoMerge:boolean;
 }};
 assert.equal(status.flowOverview.stages["running-observed"],1);
 assert.equal(status.flowOverview.stages["manual-review-required"],1);
 assert.equal(status.flowOverview.tasks.every(task=>task.acceptance==="not-accepted"),true);
 assert.equal(status.flowOverview.tasks.every(task=>task.modelConsumedProven===false),true);
 assert.equal(status.flowOverview.autoMerge,false);
});

async function prepareSupervisorChildren(f:ReturnType<typeof fixture>){
 await prepareAttributedChildren(f);
 for(let i=0;i<2;i++){
  const id="child-pi-"+(i+1),values=f.getChildObservations(id);
  f.setChildObservations(id,values.todos.map(t=>({
   ...t,current:{...t.current,state:"planned"}
  } as SourceTodoRow)),[],[]);
 }
}

test("T04/T05/T06 la planificación real conserva la petición ODD entre origen e hijo",async t=>{
 const f=fixture(t);
 const prepared=await f.run("prepare-todos") as {status:string;worktrees:readonly {root:string}[]};
 assert.equal(prepared.status,"prepared");
 const root=prepared.worktrees[0]!.root;
 const facts={
  taskIdentity:"mismo-odd",instruction:"Cambiar el fichero backend.txt dentro de un proyecto acotado",
  intent:"implementation",scope:{kind:"known",expectedPaths:["backend.txt","frontend.txt","otro.txt","cuarto.txt"]},
  writes:[{path:"backend.txt",changeKind:"behavior"}],riskOperations:[],
  session:{estimatedMinutes:20,continuation:false},testing:{kind:"required"},
  review:{kind:"dual_explicit",estimatedMinutes:5},unresolvedDecisions:[]
 };
 const base={id:"original",repository:f.source,revision:f.head,createdAt:"2026-11-17T18:00:00.000Z"};
 const source=JSON.parse(controlledInstructionPlanCommand(JSON.stringify(facts),f.source,base)) as {
  executablePlan:{tasks:Array<{id:string;role:string;writerAuthorizationBasis?:string;writeSurfaces?:string[];candidate?:{repository:string;revision:string}}>}
 };
 const child=JSON.parse(controlledInstructionPlanCommand(JSON.stringify(facts),root,{
  ...base,id:"hijo",repository:root
 })) as typeof source;
 const from=source.executablePlan.tasks.find(task=>task.role==="worker");
 const to=child.executablePlan.tasks.find(task=>task.role==="worker");
 assert.ok(from?.writerAuthorizationBasis&&to?.writerAuthorizationBasis,
  "La petición ODD original debe poder recuperarse desde ambos planes");
 assert.equal(to.writerAuthorizationBasis,from.writerAuthorizationBasis);
 assert.equal(to.id,from.id);
 assert.deepEqual(to.writeSurfaces,from.writeSurfaces);
 assert.equal(to.candidate?.revision,f.head);
 assert.equal(to.candidate?.repository,root);
 assert.notEqual(to.candidate?.repository,from.candidate?.repository);
});

test("T04/T05/T06 bloquea un plan hijo reemplazado aunque conserve modelo, SHA y ámbitos",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const before=f.getChildObservations("child-pi-1");
 f.setChildObservations("child-pi-1",before.todos.map(row=>({
  ...row,plan:{...row.plan!,writerAuthorizationBasis:'{"instruction":"sustituida tras el enlace"}'}
 } as SourceTodoRow)),before.agents,before.links);
 const result=await f.run("supervise") as {status:string;blockers:readonly string[]};
 assert.equal(result.status,"blocked");
 assert.ok(result.blockers.some(x=>/exact dependency-ready scoped Worker/u.test(x)));
 assert.equal(f.dispatchedChildren.length,0);
 assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,0);
});

test("T04/T06 bloquea el cambio de identidad ODD del hijo sin consumir un permiso Writer",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const before=f.getChildObservations("child-pi-1");
 f.setChildObservations("child-pi-1",before.todos.map(row=>({
  ...row,requestId:"asen-plan:otra-tarea:worker"
 } as SourceTodoRow)),before.agents,before.links);
 const result=await f.run("supervise") as {status:string;blockers:readonly string[]};
 assert.equal(result.status,"blocked");
 assert.ok(result.blockers.some(x=>/exact dependency-ready scoped Worker/u.test(x)));
 assert.equal(f.dispatchedChildren.length,0);
 assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,0);
});

test("T06 parent supervisor launches two exact independently consented child Workers via delegated dispatcher",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const result=await f.run("supervise") as {status:string;started:readonly {
  sourceTodoId:string;childTodoId:string;agentId:string
 }[];grantsAuthority:boolean;autoRetry:boolean;autoMerge:boolean;acceptance:string};
 assert.equal(result.status,"started");
 assert.equal(result.started.length,2);
 assert.deepEqual(f.dispatchedChildren.map(x=>x.sourceTodoId),["todo-backend","todo-frontend"]);
 assert.equal(result.grantsAuthority,false);assert.equal(result.autoRetry,false);
 assert.equal(result.autoMerge,false);assert.equal(result.acceptance,"not-accepted");
 assert.equal(f.confirmMessages.length,6); // worktree + 2 attach + batch + 2 Worker prompts
 const again=await f.run("supervise") as {status:string;started:readonly unknown[]};
 assert.equal(again.status,"blocked");assert.equal(again.started.length,0);
 assert.equal(f.dispatchedChildren.length,2);
});


test("T06 cancelación entre Workers conserva el primero y prohíbe relanzar el lote",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const batch=(await f.journal.list(f.identity))[0]!;
 let launched=0,checksAfterFirst=0,cancelParent=true;
 const sourceJournal=f.journal,sessionJournal=f.sessions;
 const claimJournal=new ParallelChildPlanClaimJournal(f.planClaimsFile),
  attemptJournal=new ParentSupervisorClaimJournal(f.supervisorClaimsFile);
 const input={
  source:f.identity,batchId:batch.id,sourceJournal,sessionJournal,claimJournal,attemptJournal,
  loadTodos:async(identity:TodoContext)=>identity.sessionId===f.identity.sessionId?
   f.rows:f.getChildObservations(identity.sessionId).todos,
  loadAgents:async(identity:TodoContext)=>f.getChildObservations(identity.sessionId).agents,
  loadTaskAgentLinks:async(identity:TodoContext)=>f.getChildObservations(identity.sessionId).links,
  validateParent:async()=>{
   if(cancelParent&&launched>0&&++checksAfterFirst>1)throw new Error("Sesión padre cancelada");
  },
  confirmBatch:async()=>true,
  confirmWorker:async()=>true,
  launchChild:async(unit:ParentSupervisorReadyWorker,confirm:(task:Readonly<{
   id:string;title:string;role:string;instruction:string;
   writeSurfaces?:readonly string[];candidateRevision?:string
  }>)=>Promise<boolean>,validateExact:()=>Promise<void>)=>{
   await validateExact();
   const approved=await confirm({
    id:unit.childTodoId,title:"Worker hijo",role:"worker",
    instruction:"Solo los archivos aprobados",
    writeSurfaces:unit.writeSurfaces,candidateRevision:unit.baseRevision
   });
   if(!approved)return {status:"blocked" as const,reason:"Permiso denegado"};
   launched++;
   return {status:"dispatched" as const,role:"worker" as const,
    todoId:unit.childTodoId,agentId:"agente-"+launched};
  }
 };
 const result=await launchParentApprovedWorkers(input);
 assert.equal(result.status,"partial-needs-review");
 assert.equal(result.started.length,1);
 assert.equal(result.started[0]?.agentId,"agente-1");
 assert.equal(launched,1);
 assert.equal(result.autoRetry,false);
 assert.equal(result.grantsAuthority,false);
 assert.equal(result.autoMerge,false);
 assert.equal(result.acceptance,"not-accepted");
 assert.ok(result.blockers.some(x=>/Parent Pi session cancelled/u.test(x)));
 cancelParent=false; // La sesión se reabre, pero el lote ya está consumido.
 const again=await launchParentApprovedWorkers(input);
 assert.equal(again.status,"blocked");
 assert.equal(launched,1);
 assert.equal((await attemptJournal.listSource(f.identity)).length,1);
});

test("T06 supervisor refuses after consent declined for second Worker, never retries first",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 let seen=0;
 f.ctx.ui.confirm=async(_title:string,message:string)=>{
  f.confirmMessages.push(message);
  seen++;
  return seen!==3; // Batch and first worker accepted, second rejected.
 };
 const result=await f.run("supervise") as {status:string;started:readonly unknown[];autoRetry:boolean};
 assert.equal(result.status,"partial-needs-review");
 assert.equal(result.started.length,1);assert.equal(f.dispatchedChildren.length,1);
 assert.equal(result.autoRetry,false);
 const again=await f.run("supervise") as {status:string};
 assert.equal(again.status,"blocked");
 assert.equal(f.dispatchedChildren.length,1);
});

test("G49-B rechazo expreso del primer Worker no paraliza al segundo independiente",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 let asked=0;
 f.ctx.ui.confirm=async(_title:string,message:string)=>{
  f.confirmMessages.push(message);
  asked++;
  return asked!==2; // Lote admitido; primer Writer rechazado; segundo confirmado.
 };
 const result=await f.run("supervise") as {
  status:string;started:readonly {sourceTodoId:string;agentId:string}[];
  blockers:readonly string[];autoRetry:boolean;autoMerge:boolean;acceptance:string
 };
 assert.equal(result.status,"partial-needs-review");
 assert.deepEqual(result.started.map(item=>item.sourceTodoId),["todo-frontend"]);
 assert.deepEqual(f.dispatchedChildren.map(item=>item.sourceTodoId),["todo-frontend"]);
 assert.equal(asked,3,"cada Worker sigue requiriendo consentimiento propio");
 assert.equal(result.blockers.length,1);
 assert.match(result.blockers[0]!,/rechazó este Worker/u);
 assert.equal(result.autoRetry,false);
 assert.equal(result.autoMerge,false);
 assert.equal(result.acceptance,"not-accepted");
 assert.equal((await f.run("supervise") as {status:string}).status,"blocked",
  "el lote completo se consumió una vez: el rechazo nunca puede reintentarse");
 assert.equal(f.dispatchedChildren.length,1);
});

test("MEGA-B15 Escape en el selector Pi no rechaza ni permite otro Worker",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 let selections=0;
 f.ctx.ui.select=async(_title:string,options:string[])=>{
  selections++;
  assert.deepEqual(options,[
   "Sí, autorizar únicamente este Worker",
   "No, rechazar expresamente este Worker"
  ]);
  return undefined; // Escape/cierre del selector nativo.
 };
 const result=await f.run("supervise") as {
  status:string;started:readonly unknown[];blockers:readonly string[];autoRetry:boolean
 };
 assert.equal(result.status,"partial-needs-review");
 assert.equal(result.started.length,0);
 assert.equal(selections,1,"Escape impide consultar al segundo Writer");
 assert.equal(f.dispatchedChildren.length,0);
 assert.ok(result.blockers.some(x=>/blocked or ambiguous/u.test(x)));
 assert.equal(result.autoRetry,false);
 assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,1);
 assert.equal((await f.run("supervise") as {status:string}).status,"blocked");
 assert.equal(selections,1,"No se vuelve a abrir el lote cancelado");
});

test("G49-B una confirmación Writer ambigua detiene la tanda sin autorizar al segundo",async t=>{
 for(const [label,answer] of [["cancelada",undefined],["objeto",{"approved":false}]] as const){
  await t.test(label,async sub=>{
   const f=fixture(sub);await prepareSupervisorChildren(f);
   let asked=0;
   f.ctx.ui.confirm=async(_title:string,message:string)=>{
    f.confirmMessages.push(message);asked++;
    return asked===1?true:answer;
   };
   const result=await f.run("supervise") as {
    status:string;started:readonly unknown[];blockers:readonly string[];
    autoRetry:boolean;autoMerge:boolean;acceptance:string
   };
   assert.equal(result.status,"partial-needs-review");
   assert.equal(result.started.length,0);
   assert.equal(f.dispatchedChildren.length,0,"No puede arrancar un Writer sin un sí verdadero");
   assert.equal(asked,2,"La respuesta ambigua del primero impide preguntar por el segundo");
   assert.ok(result.blockers.some(text=>/blocked or ambiguous/u.test(text)));
   assert.equal(result.autoRetry,false);
   assert.equal(result.autoMerge,false);
   assert.equal(result.acceptance,"not-accepted");
   assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,1);
   const repeat=await f.run("supervise") as {status:string;started:readonly unknown[]};
   assert.equal(repeat.status,"blocked","El lote no se repite tras la incertidumbre");
   assert.equal(f.dispatchedChildren.length,0);
  });
 }
});

test("G49-B nunca continúa tras un rechazo si el hijo tiene un Worker de resultado incierto",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const batch=(await f.journal.list(f.identity))[0]!;
 let attempts=0;
 const result=await launchParentApprovedWorkers({
  source:f.identity,batchId:batch.id,sourceJournal:f.journal,sessionJournal:f.sessions,
  claimJournal:new ParallelChildPlanClaimJournal(f.planClaimsFile),
  attemptJournal:new ParentSupervisorClaimJournal(f.supervisorClaimsFile),
  loadTodos:async identity=>identity.sessionId===f.identity.sessionId?
   f.rows:f.getChildObservations(identity.sessionId).todos,
  loadAgents:async identity=>f.getChildObservations(identity.sessionId).agents,
  loadTaskAgentLinks:async identity=>f.getChildObservations(identity.sessionId).links,
  validateParent:async()=>{},confirmBatch:async()=>true,confirmWorker:async()=>false,
  launchChild:async(unit,confirm,validateExact)=>{
   attempts++;
   await validateExact();
   const approved=await confirm({
    id:unit.childTodoId,title:"Worker rechazado",role:"worker",
    instruction:"Solo el ámbito original",
    writeSurfaces:unit.writeSurfaces,candidateRevision:unit.baseRevision
   });
   assert.equal(approved,false);
   // Un ejecutor defectuoso informa «bloqueado» aunque ha dejado un Worker.
   const observed=f.getChildObservations(unit.childSessionId);
   f.setChildObservations(unit.childSessionId,observed.todos,[...observed.agents,{
    id:"worker-ambiguo",role:"worker",state:"running",
    sessionId:unit.childSessionId,projectId:unit.childProjectId,
    owner:{kind:"user",id:"pi:ambiguous"},
    createdAt:"2026-11-19T08:00:00.000Z",updatedAt:"2026-11-19T08:00:00.000Z"
   } as PublicAgentRecord],observed.links);
   return {status:"blocked" as const,reason:"El usuario rechazó la autorización"};
  }
 });
 assert.equal(result.status,"partial-needs-review");
 assert.equal(result.started.length,0);
 assert.equal(attempts,1,"un rechazo ambiguo no alcanza al segundo Worker");
 assert.ok(result.blockers.some(blocker=>/incierto|uncertain/u.test(blocker)));
 assert.equal(result.autoRetry,false);
 assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,1);
});

test("T06 supervisor never starts a Worker when child ODD is unclaimed or its root is dirty",async t=>{
 const f=fixture(t);
 const created=await f.run("prepare-todos") as {worktrees:readonly {root:string}[]};
 assert.equal((await f.runChild("attach",created.worktrees[0]!.root) as {status:string}).status,"attached");
 const unclaimed=await f.run("supervise") as {status:string;blockers:readonly string[]};
 assert.equal(unclaimed.status,"blocked");
 assert.ok(unclaimed.blockers.some(x=>/not uniquely attached|not claimed/u.test(x)));
 assert.equal(f.dispatchedChildren.length,0);
});

test("T06 parent supervisor blocks all starts on dirty worktree without invoking any Worker",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const prepared=(await f.journal.list(f.identity))[0]!;
 writeFileSync(join(prepared.tasks[1]!.worktreeRoot,"frontend.txt"),"changed\\n");
 const result=await f.run("supervise") as {status:string;blockers:readonly string[]};
 assert.equal(result.status,"blocked");
 assert.ok(result.blockers.some(x=>/dirty, changed or unverifiable/u.test(x)));
 assert.equal(f.dispatchedChildren.length,0);
});

test("T06 parent never authorizes a silently changed paid model after batch confirmation",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 f.ctx.ui.confirm=async(_title:string,message:string)=>{
  f.confirmMessages.push(message);
  const v=f.getChildObservations("child-pi-2");
  f.setChildObservations("child-pi-2",v.todos.map(row=>({
   ...row,plan:{...row.plan!,model:"paid-provider/changed-model"}
  } as SourceTodoRow)),v.agents,v.links);
  return true;
 };
 const result=await f.run("supervise") as {status:string;started:readonly unknown[]};
 assert.equal(result.status,"blocked");assert.equal(result.started.length,0);
 assert.equal(f.dispatchedChildren.length,0);
});

test("T06 late child model substitution during second Worker consent stops subsequent launches",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 let confirms=0;
 f.ctx.ui.confirm=async(_title:string,message:string)=>{
  f.confirmMessages.push(message);confirms++;
  if(confirms===3){
   const v=f.getChildObservations("child-pi-2");
   f.setChildObservations("child-pi-2",v.todos.map(row=>({
    ...row,plan:{...row.plan!,model:"unapproved/paid-model"}
   } as SourceTodoRow)),v.agents,v.links);
  }
  return true;
 };
 const interrupted=await f.run("supervise") as {status:string;started:readonly unknown[];blockers:readonly string[];autoRetry:boolean};
 assert.equal(interrupted.status,"partial-needs-review");
 assert.equal(interrupted.started.length,1);assert.equal(interrupted.autoRetry,false);
 assert.ok(interrupted.blockers.some(x=>/ambiguously/u.test(x)));
 assert.equal(f.dispatchedChildren.length,1);
 const retry=await f.run("supervise") as {status:string};
 assert.equal(retry.status,"blocked");
 assert.equal(f.dispatchedChildren.length,1);
});


test("T06 rechaza un cambio del modelo hijo entre permiso y despacho",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 f.onWorkerApproved(unit=>{
  if(unit.sourceTodoId!=="todo-backend")return;
  const observed=f.getChildObservations(unit.childSessionId);
  f.setChildObservations(unit.childSessionId,observed.todos.map(row=>
   row.taskId===unit.childTodoId?{...row,plan:{...row.plan!,model:"modelo-no-autorizado/otro"}} as SourceTodoRow:row
  ),observed.agents,observed.links);
 });
 const result=await f.run("supervise") as {status:string;started:readonly unknown[];autoRetry:boolean};
 assert.equal(result.status,"partial-needs-review");
 assert.equal(result.started.length,0);assert.equal(result.autoRetry,false);
 assert.equal(f.dispatchedChildren.length,0);
 assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,1);
 assert.equal((await f.run("supervise") as {status:string}).status,"blocked");
});

test("T06 no despacha un Worker si cambia su instrucción tras el consentimiento",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 f.onWorkerApproved(unit=>{
  if(unit.sourceTodoId!=="todo-backend")return;
  const current=f.getChildObservations(unit.childSessionId);
  f.setChildObservations(unit.childSessionId,current.todos.map(row=>
   row.taskId===unit.childTodoId?
    {...row,description:"Instrucción distinta después del permiso"} as SourceTodoRow:row
  ),current.agents,current.links);
 });
 const result=await f.run("supervise") as {status:string;started:readonly unknown[];autoRetry:boolean};
 assert.equal(result.status,"partial-needs-review");
 assert.equal(result.started.length,0);assert.equal(result.autoRetry,false);
 assert.equal(f.dispatchedChildren.length,0);
 assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,1);
 assert.equal((await f.run("supervise") as {status:string}).status,"blocked");
});

test("T06 no acepta que un Worker deje de estar planificado después del permiso",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 f.onWorkerApproved(unit=>{
  if(unit.sourceTodoId!=="todo-backend")return;
  const current=f.getChildObservations(unit.childSessionId);
  f.setChildObservations(unit.childSessionId,current.todos.map(row=>
   row.taskId===unit.childTodoId?
    {...row,current:{...row.current,state:"cancelled"}} as SourceTodoRow:row
  ),current.agents,current.links);
 });
 const result=await f.run("supervise") as {status:string;started:readonly unknown[];autoRetry:boolean};
 assert.equal(result.status,"partial-needs-review");
 assert.equal(result.started.length,0);assert.equal(result.autoRetry,false);
 assert.equal(f.dispatchedChildren.length,0);
 assert.equal((await f.run("supervise") as {status:string}).status,"blocked");
});

test("T06 permite únicamente la transición real del binder de planificada a ejecutándose",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const batch=(await f.journal.list(f.identity))[0]!;
 const started:string[]=[];
 const result=await launchParentApprovedWorkers({
  source:f.identity,batchId:batch.id,sourceJournal:f.journal,
  sessionJournal:f.sessions,claimJournal:new ParallelChildPlanClaimJournal(f.planClaimsFile),
  attemptJournal:new ParentSupervisorClaimJournal(f.supervisorClaimsFile),
  loadTodos:async identity=>identity.sessionId===f.identity.sessionId?f.rows:
   f.getChildObservations(identity.sessionId).todos,
  loadAgents:async identity=>f.getChildObservations(identity.sessionId).agents,
  loadTaskAgentLinks:async identity=>f.getChildObservations(identity.sessionId).links,
  validateParent:async()=>{},confirmBatch:async()=>true,confirmWorker:async()=>true,
  launchChild:async(unit,confirm,validateExact)=>{
   await validateExact();
   const approved=await confirm({
    id:unit.childTodoId,title:"Worker comprobado",role:"worker",
    instruction:"Trabajo limitado",writeSurfaces:unit.writeSurfaces,
    candidateRevision:unit.baseRevision
   });
   if(!approved)return {status:"blocked" as const,reason:"Permiso denegado"};
   const observation=f.getChildObservations(unit.childSessionId);
   const next=observation.todos.map(row=>{
    if(row.taskId!==unit.childTodoId)return row;
    const current={...row.current,revision:row.current.revision+1,
     state:"running" as const,reason:"Agent launch claimed before dispatch",
     at:"2026-11-17T17:00:00.000Z"};
    return {...row,current,events:[...row.events,current]} as SourceTodoRow;
   });
   f.setChildObservations(unit.childSessionId,next,observation.agents,observation.links);
   await validateExact();
   started.push(unit.childTodoId);
   return {status:"dispatched" as const,todoId:unit.childTodoId,
    agentId:"agente-"+unit.childTodoId,role:"worker" as const};
  }
 });
 assert.equal(result.status,"started");
 assert.equal(result.started.length,2);
 assert.equal(started.length,2);
 assert.equal(result.autoRetry,false);assert.equal(result.autoMerge,false);
});

test("T06 error de lectura tras primera ejecución conserva el intento sin replay",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const batch=(await f.journal.list(f.identity))[0]!;
 const claims=new ParentSupervisorClaimJournal(f.supervisorClaimsFile);
 let count=0;
 const result=await launchParentApprovedWorkers({
  source:f.identity,batchId:batch.id,sourceJournal:f.journal,
  sessionJournal:f.sessions,claimJournal:new ParallelChildPlanClaimJournal(f.planClaimsFile),attemptJournal:claims,
  loadTodos:async identity=>{
   if(count>0&&identity.sessionId==="child-pi-2")throw Error("error del almacenamiento");
   return identity.sessionId===f.identity.sessionId?f.rows:f.getChildObservations(identity.sessionId).todos;
  },
  loadAgents:async identity=>f.getChildObservations(identity.sessionId).agents,
  loadTaskAgentLinks:async identity=>f.getChildObservations(identity.sessionId).links,
  validateParent:async()=>{},confirmBatch:async()=>true,confirmWorker:async()=>true,
  launchChild:async(unit,confirm)=>{
   if(!await confirm({id:unit.childTodoId,title:"Worker",role:"worker",
    instruction:"Prueba",writeSurfaces:unit.writeSurfaces,candidateRevision:unit.baseRevision}))
    return {status:"blocked",reason:"denegado"} as const;
   count++;
   return {status:"dispatched",todoId:unit.childTodoId,agentId:"agent-"+count,role:"worker"} as const;
  }
 });
 assert.equal(result.status,"partial-needs-review");
 assert.equal(result.started.length,1);assert.equal(count,1);
 assert.equal(result.autoRetry,false);assert.equal(result.autoMerge,false);
 assert.ok(result.blockers.some(x=>/could not be read/u.test(x)));
 assert.equal((await claims.listSource(f.identity)).length,1);
});

test("T06/T07 intento registrado sin Worker visible exige inspección y evita nuevas preguntas",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const batch=(await f.journal.list(f.identity))[0]!;
 const links=await f.sessions.listSource(f.identity);
 const children=links.map(link=>{
  const todo=f.getChildObservations(link.childSessionId).todos[0]!;
  return {sourceTodoId:link.sourceTodoId,childTodoId:todo.taskId,
   childSessionId:link.childSessionId,childProjectId:link.childProjectId};
 });
 await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).claim({
  source:f.identity,batchId:batch.id,children
 });
 const consentBefore=f.confirmMessages.length;
 const blocked=await f.run("supervise") as {status:string;blockers:readonly string[]};
 assert.equal(blocked.status,"blocked");
 assert.ok(blocked.blockers.some(s=>/already claimed/u.test(s)));
 assert.equal(f.confirmMessages.length,consentBefore);
 assert.equal(f.dispatchedChildren.length,0);
 const projection=await readAgentFlowPanelObservation({
  identity:f.identity,journalFile:f.journalFile,sessionLinksFile:f.sessionLinksFile,
  planClaimsFile:f.planClaimsFile,supervisorClaimsFile:f.supervisorClaimsFile,
  loadTodos:async id=>id.sessionId===f.identity.sessionId?f.rows:f.getChildObservations(id.sessionId).todos,
  loadChildAgentRecords:async id=>f.getChildObservations(id.sessionId).agents,
  loadChildTaskAgentLinks:async id=>f.getChildObservations(id.sessionId).links
 });
 assert.equal(projection.overview.stages["launch-unverified"],2);
 assert.equal(projection.overview.tasks.every(row=>row.workerObserved==="not-observed"),true);
 assert.equal(projection.overview.tasks.every(row=>row.modelActual==="unknown"),true);
 assert.equal(projection.overview.autoRetry,false);
 assert.equal(projection.overview.acceptance,"not-accepted");
});

test("T06 global batch denial does not consume one-shot claim; approved launch does",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const claims=new ParentSupervisorClaimJournal(f.supervisorClaimsFile);
 f.setConsent(false);
 assert.equal((await f.run("supervise") as {status:string}).status,"declined");
 assert.equal((await claims.listSource(f.identity)).length,0);
 f.setConsent(true);
 const result=await f.run("supervise") as {status:string};
 assert.equal(result.status,"started");
 const saved=await claims.listSource(f.identity);
 assert.equal(saved.length,1);
 assert.equal(saved[0]!.children.length,2);
 assert.equal(saved[0]!.status,"claimed-not-verified");
 assert.equal(saved[0]!.grantsAuthority,false);
 assert.equal(saved[0]!.autoRetry,false);
 assert.equal(saved[0]!.autoMerge,false);
 const readOnly=await f.run("status") as {supervisorAttempts:readonly {status:string;autoRetry:boolean;grantsAuthority:boolean}[];
  records:readonly {supervisorClaimed:boolean}[]};
 assert.equal(readOnly.supervisorAttempts.length,1);
 assert.equal(readOnly.supervisorAttempts[0]!.status,"claimed-not-verified");
 assert.equal(readOnly.supervisorAttempts[0]!.autoRetry,false);
 assert.equal(readOnly.records[0]!.supervisorClaimed,true);
});

test("T06 simultaneous parent supervisors cannot both claim or re-launch a batch",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const results=await Promise.all([
  f.run("supervise"),f.run("supervise")
 ]) as {status:string;started:readonly unknown[]}[];
 assert.equal(results.filter(r=>r.status==="started").length,1);
 assert.equal(results.filter(r=>r.status!=="started").length,1);
 assert.equal(f.dispatchedChildren.length,2);
 const saved=await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity);
 assert.equal(saved.length,1);
});

test("T02/T05/T06 supervisor rechaza modelos implícitos antes de solicitar permisos",async t=>{
 const f=fixture(t);
 await prepareSupervisorChildren(f);
 const original=f.getChildObservations("child-pi-1");
 f.setChildObservations("child-pi-1",original.todos.map(row=>{
  const {model:_missing,...plan}=row.plan!;
  return {...row,plan} as SourceTodoRow;
 }),original.agents,original.links);
 const result=await f.run("supervise") as {status:string;blockers:readonly string[]};
 assert.equal(result.status,"blocked");
 assert.ok(result.blockers.some(x=>/model is unspecified/u.test(x)));
 assert.equal(f.dispatchedChildren.length,0);
 assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,0);
});
test("T02/T05/T06 superposición entre sesión padre e hijo no abre despacho ni consentimiento",async t=>{
 const f=fixture(t);
 await prepareSupervisorChildren(f);
 const original=f.getChildObservations("child-pi-1");
 // Las asociaciones guardadas deben permanecer atribuidas a la sesión original.
 // Cambiar el identificador de la sesión no permite reclamar la del padre.
 const journal=new ParentSupervisorClaimJournal(f.supervisorClaimsFile);
 await assert.rejects(()=>journal.claim({
  source:f.identity,batchId:"parent-conflict",
  children:[
   {sourceTodoId:"todo-backend",childTodoId:"child-todo-1",
    childSessionId:f.identity.sessionId,childProjectId:original.todos[0]!.current.projectId},
   {sourceTodoId:"todo-frontend",childTodoId:"child-todo-2",
    childSessionId:f.identity.sessionId,childProjectId:resolve(tmpdir(),"second-worktree")}
  ]
 }),/duplicate/u);
 assert.equal((await journal.listSource(f.identity)).length,0);
 assert.equal(f.dispatchedChildren.length,0);
});

test("T02/T04/T05/T06/T07 el panel enlaza modelo fijado, intento y recogida reales sin aceptación",async t=>{
 const f=fixture(t);
 await prepareAttributedChildren(f);
 const links=await f.sessions.listSource(f.identity);
 const batch=(await f.journal.list(f.identity))[0]!;
 const children=links.map(link=>{
  const row=f.getChildObservations(link.childSessionId).todos[0]!;
  return {sourceTodoId:link.sourceTodoId,childTodoId:row.taskId,
   childSessionId:link.childSessionId,childProjectId:link.childProjectId};
 });
 await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).claim({
  source:f.identity,batchId:batch.id,children
 });
 const load=()=>readAgentFlowPanelObservation({
  identity:f.identity,journalFile:f.journalFile,sessionLinksFile:f.sessionLinksFile,
  planClaimsFile:f.planClaimsFile,supervisorClaimsFile:f.supervisorClaimsFile,
  observationFile:f.observationFile,
  loadTodos:async id=>id.sessionId===f.identity.sessionId?f.rows:f.getChildObservations(id.sessionId).todos,
  loadChildAgentRecords:async id=>f.getChildObservations(id.sessionId).agents,
  loadChildTaskAgentLinks:async id=>f.getChildObservations(id.sessionId).links
 });
 const before=await load();
 assert.equal(before.overview.tasks.filter(row=>row.supervisorClaimed===true).length,2);
 assert.equal(before.overview.tasks.filter(row=>row.receiptRecorded===true).length,0);
 assert.equal(before.overview.tasks[0]?.modelRequested,"nvidia/nemotron-3.5-lightning-30b-a3b");
 assert.equal(before.overview.tasks[0]?.modelActual,"unknown");
 assert.equal(before.overview.tasks[0]?.modelConsumedProven,false);
 assert.equal(before.overview.acceptance,"not-accepted");
 assert.equal((await f.run("collect") as {status:string}).status,"observed-needs-independent-review");
 const after=await load();
 assert.equal(after.overview.tasks.filter(row=>row.receiptRecorded===true).length,2);
 assert.equal(after.overview.stages["manual-review-required"],2);
 assert.equal(after.overview.autoMerge,false);
});
test("T06/T07 bloquea intento de supervisor que no corresponde al hijo Pi reservado",async t=>{
 const f=fixture(t);
 await prepareAttributedChildren(f);
 const links=await f.sessions.listSource(f.identity);
 const batch=(await f.journal.list(f.identity))[0]!;
 const children=links.map((link,i)=>({
  sourceTodoId:link.sourceTodoId,
  childTodoId:f.getChildObservations(link.childSessionId).todos[0]!.taskId,
  childSessionId:i===0?"sesion-falsificada":link.childSessionId,
  childProjectId:link.childProjectId
 }));
 await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).claim({
  source:f.identity,batchId:batch.id,children
 });
 await assert.rejects(()=>readAgentFlowPanelObservation({
  identity:f.identity,journalFile:f.journalFile,sessionLinksFile:f.sessionLinksFile,
  planClaimsFile:f.planClaimsFile,supervisorClaimsFile:f.supervisorClaimsFile,
  loadTodos:async id=>id.sessionId===f.identity.sessionId?f.rows:f.getChildObservations(id.sessionId).todos,
  loadChildAgentRecords:async id=>f.getChildObservations(id.sessionId).agents,
  loadChildTaskAgentLinks:async id=>f.getChildObservations(id.sessionId).links
 }),/Supervisor attempt does not match/u);
});

test("T02/T05/T06 el supervisor no solicita consentimientos para rutas de modelo vacías",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 const original=f.getChildObservations("child-pi-1");
 for(const invalid of ["nvidia//modelo","nvidia/modelo//otro","nvidia/default"]){
  f.setChildObservations("child-pi-1",original.todos.map(row=>({
   ...row,plan:{...row.plan!,model:invalid}
  })),original.agents,original.links);
  const result=await f.run("supervise") as {status:string;blockers:readonly string[]};
  assert.equal(result.status,"blocked",invalid);
  assert.ok(result.blockers.some(s=>/model is unspecified/u.test(s)));
  assert.equal(f.dispatchedChildren.length,0);
  assert.equal((await new ParentSupervisorClaimJournal(f.supervisorClaimsFile).listSource(f.identity)).length,0);
 }
});

test("T06/T07 /asen-panel de producción relee diarios, dos sesiones hijas y cambios Git",async t=>{
 const f=fixture(t);await prepareAttributedChildren(f);
 const home=resolve(mkdtempSync(join(tmpdir(),"asen-t07-panel-prod-")));
 t.after(()=>rmSync(home,{recursive:true,force:true}));
 const privateDir=join(home,".asen");mkdirSync(privateDir,{recursive:true});
 for(const [from,to] of [
  [f.journalFile,"parallel-todo-worktrees.json"],
  [f.sessionLinksFile,"parallel-worktree-sessions.json"],
  [f.planClaimsFile,"parallel-child-plan-claims.json"]
 ] as const)copyFileSync(from,join(privateDir,to));
 const binding=new TaskAgentLinkStore(join(privateDir,"task-agent-links.json"));
 for(const id of ["child-pi-1","child-pi-2"])
  for(const link of f.getChildObservations(id).links)await binding.bind(link);
 const first=f.getChildObservations("child-pi-1");
 f.setChildObservations("child-pi-1",
  first.todos.map(item=>({...item,current:{...item.current,state:"running"}} as SourceTodoRow)),
  first.agents.map(item=>({...item,state:"running"})),first.links);
 const commands=new Map<string,{handler:(args:string|undefined,context:unknown)=>Promise<unknown>}>();
 const pi={
  registerCommand(name:string,command:{handler:(args:string|undefined,context:unknown)=>Promise<unknown>}){commands.set(name,command);},
  on(){},registerTool(){},registerShortcut(){},getFlag(){return false;},
  getCommands(){return [] as readonly {name:string}[];},getAllTools(){return [] as readonly {name:string}[];}
 };
 const todos={
  list:async(identity:TodoContext)=>identity.sessionId===f.identity.sessionId?
   f.rows:f.getChildObservations(identity.sessionId).todos
 };
 const agents={
  list:async(identity:TodoContext)=>f.getChildObservations(identity.sessionId).agents
 };
 createAsenExtension({
  homeDir:()=>home,registryLifecycle:{watch:()=>({close(){}})},
  todoStoreFactory:async()=>todos as never,agentRuntimeFactory:async()=>agents as never,
  enableWorkspaceRuntime:false,enableMemoryRuntime:false,
  autoAdvancePlans:false,deferSessionStart:true
 })(pi as never);
 let before="",after="",renders=0,closed=0;
 const ctx={
  cwd:f.source,hasUI:true,mode:"tui",sessionManager:{getSessionId:()=>f.identity.sessionId},
  ui:{
   notify(){},setWidget(){},
   custom:async(factory:(tui:unknown,theme:unknown,keys:unknown,done:(value:unknown)=>void)=>any)=>{
    const pane=factory({terminal:{rows:90},requestRender(){renders++;}},null,null,()=>{closed++;});
    before=pane.render(140).join("\n");
    assert.match(before,/Worktree Workers: 1 active observed/u);
    assert.match(before,/Linked source Todos: 2/u);
    assert.doesNotMatch(before,/Cross-session ODD: linked/u);
    // El panel conserva un resumen breve; el estado detallado se consulta en Integraciones.
    for(let i=0;i<5;i++)pane.handleInput("\t");
    pane.handleInput("\r");
    const detail=pane.render(140).join("\n");
    assert.match(detail,/Cross-session ODD: linked flow observed · actual child model unknown/u);
    pane.handleInput("\u007f");
    const child=f.getChildObservations("child-pi-1");
    writeFileSync(join((await f.sessions.listSource(f.identity)).find(x=>x.childSessionId==="child-pi-1")!.childProjectId,"backend.txt"),"salida por Worker hijo\n");
    f.setChildObservations("child-pi-1",
     child.todos.map(item=>({...item,current:{...item.current,state:"succeeded"}} as SourceTodoRow)),
     child.agents.map(item=>({...item,state:"completed"})),child.links);
    await pane.refreshNow();
    after=pane.render(140).join("\n");
    pane.handleInput("q");
   }
  }
 };
 const result=await commands.get("asen-panel")!.handler("",ctx);
 assert.match(String(result),/closed/u);
 assert.match(after,/Worktree Workers: 0 active observed/u);
 assert.match(after,/awaiting human review/u);
 assert.match(after,/Linked worktrees: 1\/2/u);
 assert.match(after,/actual child model unknown|actual still unknown|actual model: unknown/u);
 assert.ok(renders>=1);
 assert.equal(closed,1);
 assert.doesNotMatch(after,/PASS_TWO_REAL_WRITERS|auto-merge enabled|actual model: nvidia/iu);
});

test("T06 registra el Worker realmente lanzado aunque cambie la sesión padre tras dispatch",async t=>{
 const f=fixture(t);await prepareSupervisorChildren(f);
 f.onWorkerDispatched(()=>f.setSession("sesión-padre-cambiada"));
 const result=await f.run("supervise") as {
  status:string;started:readonly {sourceTodoId:string;childTodoId:string;agentId:string}[];
 };
 assert.equal(result.status,"partial-needs-review");
 assert.equal(f.dispatchedChildren.length,1);
 assert.equal(result.started.length,1,"No ocultar el Worker que ya se ejecuta");
 assert.equal(result.started[0]!.childTodoId,f.dispatchedChildren[0]!.childTodoId);
 assert.ok(result.started[0]!.agentId);
});

test("T06 deniega crear worktrees si cambia la sesión durante el permiso",async t=>{
 for(const action of ["prepare","prepare-todos"]){
  const f=fixture(t);
  f.ctx.ui.confirm=async()=>{f.setSession("pi-otra");return true;};
  await assert.rejects(()=>f.run(action),/session or project changed/u);
  assert.deepEqual(await f.journal.list(f.identity),[]);
 }
});
test("T06 deniega reemplazar el gestor Pi aunque se repita el mismo ID",async t=>{
 const f=fixture(t);
 f.ctx.ui.confirm=async()=>{
  f.ctx.sessionManager={getSessionId:()=>f.identity.sessionId};return true;
 };
 await assert.rejects(()=>f.run("prepare"),/session or project changed/u);
 assert.deepEqual(await f.journal.list(f.identity),[]);
});


test("T06: solo se libera la reserva exacta antes de crear cualquier worktree",async t=>{
 const f=fixture(t),bindings=bindParallelSourceTodos({
  identity:f.identity,expectedHead:f.head,rows:f.rows,units:f.scopes
 });
 const id=newParallelTodoWorktreeBatchId();
 const saved=await f.journal.reserve({identity:f.identity,id,head:f.head,parentDir:f.parent,bindings});
 assert.equal(saved.state,"reserved");
 const attempt=(identity:TodoContext,batchId=id,head=f.head,parentDir=saved.parentDir)=>
  f.journal.releaseUnstarted({identity,id:batchId,head,parentDir});
 await assert.rejects(()=>attempt({...f.identity,sessionId:"otra-sesion"}),/No exact unstarted/u);
 await assert.rejects(()=>attempt(f.identity,newParallelTodoWorktreeBatchId()),/No exact unstarted/u);
 await assert.rejects(()=>attempt(f.identity,id,"f".repeat(40)),/No exact unstarted/u);
 assert.equal((await f.journal.list(f.identity)).length,1,
  "Rechazos ajenos no retiran la reserva de la sesión de origen");
 await attempt(f.identity);
 assert.deepEqual(await f.journal.list(f.identity),[]);
 await assert.rejects(()=>attempt(f.identity),/No exact unstarted/u,
  "El cierre es único y no puede borrar registros posteriores");
 // Los dos scopes se vuelven a poder reservar tras el cierre comprobado.
 const resaved=await f.journal.reserve({
  identity:f.identity,id:newParallelTodoWorktreeBatchId(),
  head:f.head,parentDir:f.parent,bindings
 });
 assert.equal(resaved.state,"reserved");
});
test("T06: nunca se libera una reserva con un destino existente o ya preparado",async t=>{
 const f=fixture(t),bindings=bindParallelSourceTodos({
  identity:f.identity,expectedHead:f.head,rows:f.rows,units:f.scopes
 });
 const record=await f.journal.reserve({
  identity:f.identity,id:newParallelTodoWorktreeBatchId(),head:f.head,parentDir:f.parent,bindings
 });
 const release=()=>f.journal.releaseUnstarted({
  identity:f.identity,id:record.id,head:record.sourceHead,parentDir:record.parentDir
 });
 // Un enlace o un fichero en el destino tampoco se considera ausencia.
 const first=record.tasks[0]!.worktreeRoot;
 writeFileSync(first,"ocupado");
 await assert.rejects(release,/path exists/u);
 assert.equal((await f.journal.list(f.identity))[0]?.state,"reserved");
 rmSync(first);
 // Una reserva ya PREPARED con trabajo verificable nunca entra en esta ruta.
 await release();
 const done=await f.run("prepare-todos") as {status:string;batchId:string};
 assert.equal(done.status,"prepared");
 const stored=(await f.journal.list(f.identity)).find(x=>x.id===done.batchId);
 assert.equal(stored?.state,"prepared");
 await assert.rejects(()=>f.journal.releaseUnstarted({
  identity:f.identity,id:done.batchId,head:f.head,parentDir:stored!.parentDir
 }),/No exact unstarted/u);
 assert.equal((await f.journal.list(f.identity)).length,1);
});

test("T06: dos liberaciones simultáneas no retiran dos veces la misma reserva",async t=>{
 const f=fixture(t),bindings=bindParallelSourceTodos({
  identity:f.identity,expectedHead:f.head,rows:f.rows,units:f.scopes
 });
 const record=await f.journal.reserve({
  identity:f.identity,id:newParallelTodoWorktreeBatchId(),
  head:f.head,parentDir:f.parent,bindings
 });
 const release=()=>f.journal.releaseUnstarted({
  identity:f.identity,id:record.id,head:record.sourceHead,parentDir:record.parentDir
 });
 const results=await Promise.allSettled([release(),release()]);
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
 const rejected=results.find(x=>x.status==="rejected");
 assert.ok(rejected&&rejected.status==="rejected");
 assert.match(String(rejected.reason),/No exact unstarted reservation/u);
 assert.deepEqual(await f.journal.list(f.identity),[]);
});

test("T06: Git sucio tras reservar pero antes del primer add permite liberar",async t=>{
 const f=fixture(t);
 // El comando crea su propia instancia del journal; instrumentar la instancia
 // del fixture no observa la ruta productiva. Restaurar siempre el prototipo.
 const reserve=ParallelTodoWorktreeJournal.prototype.reserve;
 ParallelTodoWorktreeJournal.prototype.reserve=async function(input){
  const saved=await reserve.call(this,input);
  writeFileSync(join(f.source,"archivo-ajeno.txt"),"edición concurrente");
  return saved;
 };
 try{
  await assert.rejects(()=>f.run("prepare-todos"),/clean exact pinned source candidate/u);
 }finally{
  ParallelTodoWorktreeJournal.prototype.reserve=reserve;
 }
 assert.deepEqual(await f.journal.list(f.identity),[]);
 const listed=execFileSync("git",["-C",f.source,"worktree","list","--porcelain"],{encoding:"utf8",env:gitFixtureEnv});
 assert.equal(listed.split(/\r?\n/u).filter(row=>row.startsWith("worktree ")).length,1);
});

test("T06: Git no hereda el GIT_DIR contaminado antes de crear el fixture",t=>{
 const contaminated={...gitFixtureEnv,GIT_DIR:join(tmpdir(),"asen-repo-ajeno-inexistente")};
 const isolated=gitFixtureEnvironment(contaminated);
 assert.equal(isolated.GIT_DIR,undefined);
 assert.equal(Object.keys(isolated).some(key=>key.toUpperCase()==="GIT_DIR"),false);
 const mixed=gitFixtureEnvironment({...gitFixtureEnv,
  Git_Dir:join(tmpdir(),"asen-repo-externo-por-mayusculas")});
 assert.equal(Object.keys(mixed).some(key=>key.toUpperCase()==="GIT_DIR"),false);
 const f=fixture(t,isolated);
 const git=(...args:string[])=>execFileSync("git",["-C",f.source,...args],{
  encoding:"utf8",env:isolated
 }).trim();
 assert.equal(git("rev-parse","--is-inside-work-tree"),"true");
 assert.equal(git("status","--porcelain"),"");
});

test("T06: tras crear el primer worktree no se libera una reserva si falla el segundo",async t=>{
 const f=fixture(t);
 // La reserva del comando es una instancia distinta: intervenir en el prototipo
 // solo durante este caso y restaurarlo incluso si Git falla.
 const reserve=ParallelTodoWorktreeJournal.prototype.reserve;
 ParallelTodoWorktreeJournal.prototype.reserve=async function(input){
  const saved=await reserve.call(this,input);
  // Ocupamos el SEGUNDO destino después de reservar; el primero aún puede
  // crearse. El comando debe conservar la reserva ante un fallo parcial.
  writeFileSync(saved.tasks[1]!.worktreeRoot,"ocupación externa");
  return saved;
 };
 try{
  await assert.rejects(()=>f.run("prepare-todos"),/New worktree location unexpectedly exists/u);
 }finally{
  ParallelTodoWorktreeJournal.prototype.reserve=reserve;
 }
 const saved=(await f.journal.list(f.identity));
 assert.equal(saved.length,1);
 assert.equal(saved[0]!.state,"reserved");
 assert.equal(existsSync(saved[0]!.tasks[0]!.worktreeRoot),true,
  "Git ya creó el primer worktree y no se ha borrado automáticamente");
 assert.equal(existsSync(saved[0]!.tasks[1]!.worktreeRoot),true);
 const bindings=bindParallelSourceTodos({
  identity:f.identity,expectedHead:f.head,rows:f.rows,units:f.scopes
 });
 await assert.rejects(()=>f.journal.reserve({
  identity:f.identity,id:newParallelTodoWorktreeBatchId(),head:f.head,
  parentDir:f.parent,bindings
 }));
 assert.equal((await f.journal.list(f.identity))[0]?.state,"reserved");
});

test("T06: preparar automáticamente selecciona dos tareas ODD sin editor ni permisos Writer",async t=>{
 const f=fixture(t),sibling=resolve(f.source+"-worktrees");mkdirSync(sibling);
 t.after(()=>{if(existsSync(sibling))rmSync(sibling,{recursive:true,force:true});});
 f.ctx.ui.editor=undefined;
 const result=await f.run("prepare-auto") as {status:string;sourceTodoBound:boolean;grantsAuthority:boolean;worktrees:readonly {root:string}[]};
 assert.equal(result.status,"prepared");assert.equal(result.sourceTodoBound,true);
 assert.equal(result.grantsAuthority,false);assert.equal(result.worktrees.length,2);
 assert.equal(f.confirmMessages.length,1);assert.equal(f.dispatchedChildren.length,0);
 assert.equal((await f.journal.list(f.identity)).length,1);
});
test("T06: la preparación automática rechazable nunca inicia ni reserva un Worker",async t=>{
 const f=fixture(t),sibling=resolve(f.source+"-worktrees");mkdirSync(sibling);
 t.after(()=>{if(existsSync(sibling))rmSync(sibling,{recursive:true,force:true});});
 f.setConsent(false);f.ctx.ui.editor=undefined;
 assert.deepEqual(await f.run("prepare-auto"),{status:"declined",grantsAuthority:false});
 assert.deepEqual(await f.journal.list(f.identity),[]);
 assert.equal(f.dispatchedChildren.length,0);
});

test("T06: preparar-auto crea la carpeta hermana con un único consentimiento sin permisos Writer",async t=>{
 const f=fixture(t),source=realpathSync(f.source),sibling=resolve(source+"-worktrees");
 t.after(()=>{if(existsSync(sibling))rmSync(sibling,{recursive:true,force:true});});
 assert.equal(existsSync(sibling),false);
 f.ctx.ui.editor=undefined;
 const result=await f.run("prepare-auto") as {
  status:string;sourceTodoBound:boolean;grantsAuthority:boolean;worktrees:readonly {root:string}[]
 };
 assert.equal(result.status,"prepared");
 assert.equal(result.worktrees.length,2);
 assert.equal(result.sourceTodoBound,true);
 assert.equal(result.grantsAuthority,false);
 assert.equal(f.confirmMessages.length,1);
 assert.equal(existsSync(sibling),true);
 assert.equal(f.dispatchedChildren.length,0);
});

test("T06: rechazo automático no crea la carpeta hermana ni reserva tareas",async t=>{
 const f=fixture(t),source=realpathSync(f.source),sibling=resolve(source+"-worktrees");
 t.after(()=>{if(existsSync(sibling))rmSync(sibling,{recursive:true,force:true});});
 assert.equal(existsSync(sibling),false);
 f.setConsent(false);f.ctx.ui.editor=undefined;
 assert.deepEqual(await f.run("prepare-auto"),{status:"declined",grantsAuthority:false});
 assert.equal(existsSync(sibling),false);
 assert.deepEqual(await f.journal.list(f.identity),[]);
});

test("E2A: la sesión hija admite Writer directo solo con su perfil de delegación completa",async t=>{
 const f=fixture(t,gitFixtureEnv,"full-delegation");
 const exactBasis=(taskId:string,file:string)=>JSON.stringify({
  instruction:"Cambiar únicamente "+file,
  taskIdentity:taskId,intent:"implementation",
  scope:{kind:"known",expectedPaths:[file]},
  writes:[{path:file,changeKind:"behavior"}],riskOperations:[],
  session:{estimatedMinutes:12,continuation:false},testing:{kind:"required"},
  review:{kind:"none",estimatedMinutes:0},unresolvedDecisions:[]
 });
 f.setRows(f.rows.map((row,i)=>{
  const taskId=i?"todo-frontend":"todo-backend",file=i?"frontend.txt":"backend.txt",basis=exactBasis(taskId,file);
  return {...row,description:"Perform only the authorized, scoped work for: "+(JSON.parse(basis) as {instruction:string}).instruction,
   plan:{...row.plan!,writerAuthorizationBasis:basis}} as SourceTodoRow;
 }));
 const prepared=await f.run("prepare-todos") as {worktrees:readonly {root:string}[]};
 const child=prepared.worktrees[0]!.root;
 assert.equal((await f.runChild("attach",child) as {status:string}).status,"attached");
 const result=await f.runChild("plan-todo",child) as {status:string;grantsAuthority:boolean};
 assert.equal(result.status,"handed-to-own-odd-planner");
 assert.equal(result.grantsAuthority,false,"reconstruir el plan no autoriza escrituras");
 assert.equal(f.handoffs.length,1);
 assert.deepEqual(JSON.parse(f.handoffs[0]!),JSON.parse(exactBasis("todo-backend","backend.txt")));
});

test("E2A: una sesión hija sin delegación completa no hereda permisos del padre",async t=>{
 const f=fixture(t);
 const exact=JSON.stringify({
  instruction:"Cambiar únicamente backend.txt",
  taskIdentity:"todo-backend",intent:"implementation",
  scope:{kind:"known",expectedPaths:["backend.txt"]},
  writes:[{path:"backend.txt",changeKind:"behavior"}],riskOperations:[],
  session:{estimatedMinutes:12,continuation:false},testing:{kind:"required"},
  review:{kind:"none",estimatedMinutes:0},unresolvedDecisions:[]
 });
 f.setRows(f.rows.map((row,i)=>i?row:{...row,
  description:"Perform only the authorized, scoped work for: Cambiar únicamente backend.txt",
  plan:{...row.plan!,writerAuthorizationBasis:exact}} as SourceTodoRow));
 const prepared=await f.run("prepare-todos") as {worktrees:readonly {root:string}[]};
 const child=prepared.worktrees[0]!.root;
 await f.runChild("attach",child);
 await assert.rejects(()=>f.runChild("plan-todo",child),/does not produce a delegated Worker/u);
 assert.equal(f.handoffs.length,0);
});
