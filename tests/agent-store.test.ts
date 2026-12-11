import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {AgentRuntime} from "../src/agents/agent-runtime.js";
import type {AgentRequest,AgentRunner} from "../src/agents/dispatcher.js";
import {PersistentAgentStore,parseAgentStore} from "../src/runtime/agents/agent-store.js";
import {withExclusiveFileLock} from "../src/io/exclusive-file-lock.js";

async function fixture(t:import("node:test").TestContext){const dir=await mkdtemp(join(tmpdir(),"asen-agent-store-"));t.after(()=>rm(dir,{recursive:true,force:true}));return join(dir,"agents.json");}
const owner={kind:"user" as const,id:"pi:session-a"};
function req(id:string,sessionId="session-a",repository="/repo"):AgentRequest{return {id,role:"explorer",prompt:`inspect ${id}`,repository,isolationKey:sessionId,owner};}
async function until(check:()=>boolean,attempts=200){for(let i=0;i<attempts;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail("condition did not become true");}

test("persistent queue survives reopen and both queued and running work are quarantined for explicit review",async t=>{
 const file=await fixture(t),child=spawnSync(process.execPath,["--import","tsx",resolve("tests/fixtures/agent-crash-process.ts"),file,"pair"],{encoding:"utf8",timeout:30000});assert.equal(child.status,0,`${child.error?.message??""}\n${child.stderr}`);
 const reopened=await PersistentAgentStore.open(file,()=>"2026-10-10T10:01:00.000Z");
 const rows=await reopened.store.list("session-crash","/repo");assert.equal(rows.find(x=>x.id==="queued-before-crash")?.state,"interrupted");assert.match(rows.find(x=>x.id==="queued-before-crash")?.summary??"",/not dispatched before process restart/);assert.equal(rows.find(x=>x.id==="crash-recovery-task")?.state,"interrupted");
 assert.match((await reopened.store.history("crash-recovery-task","session-crash","/repo")).at(-1)?.summary??"",/explicit authorization required/);
 assert.equal(await reopened.store.get("queued-before-crash","other-session","/repo"),undefined);assert.equal(await reopened.store.get("queued-before-crash","session-crash","/other"),undefined);
});

test("opening a second runtime in a live process does not mark its queued or running agents interrupted",async t=>{
 const file=await fixture(t),{store}=await PersistentAgentStore.open(file,()=>"2026-10-10T10:00:00.000Z"),queued=req("live-queued"),running=req("live-running");
 await store.enqueue(queued,owner);await store.enqueue(running,owner);await store.running(running.id,"2026-10-10T10:00:01.000Z");
 const reopened=await PersistentAgentStore.open(file,()=>"2026-10-10T10:00:02.000Z"),rows=await reopened.store.list("session-a","/repo");
 assert.equal(rows.find(row=>row.id===queued.id)?.state,"queued");assert.equal(rows.find(row=>row.id===running.id)?.state,"running");
});

test("una reapertura sin cambios conserva los bytes y la revisión del diario activo",async t=>{
 const file=await fixture(t),{store}=await PersistentAgentStore.open(file),request=req("no-recovery-write");
 await store.enqueue(request,owner);await store.running(request.id);
 const before=await readFile(file);
 const reopened=await Promise.all([PersistentAgentStore.open(file),PersistentAgentStore.open(file)]);
 for(const attempt of reopened)assert.equal(attempt.store.snapshot()[0]?.state,"running");
 assert.deepEqual(await readFile(file),before,"abrir no debe publicar otra revisión si el dueño sigue vivo");
});

test("si el reloj retrocede tras la caída, se marca interrumpido una sola vez sin fabricar un resultado",async t=>{
 const file=await fixture(t),child=spawnSync(process.execPath,["--import","tsx",resolve("tests/fixtures/agent-crash-process.ts"),file,"pair-with-waiting"],{encoding:"utf8",timeout:30000});
 assert.equal(child.status,0,child.stderr);
 const now=()=>"2026-10-10T09:00:00.000Z";
 const before=JSON.parse(await readFile(file,"utf8")) as {entries:{record:{id:string;updatedAt:string}}[]};
 assert.equal(before.entries.length,3);
 const first=await PersistentAgentStore.open(file,now);
 for(const old of before.entries){
  const found=await first.store.get(old.record.id,"session-crash","/repo");
  assert.equal(found?.record.state,"interrupted");
  assert.equal(found?.record.updatedAt,old.record.updatedAt); // No retrocede ni inventa la hora de la caída.
  assert.equal(found?.events.filter(x=>x.state==="interrupted").length,1);
  assert.equal(found?.result,undefined);
  assert.ok(found?.record&&!Object.hasOwn(found.record,"pendingQuestion"));
 }
 const repaired=await readFile(file);
 const second=await PersistentAgentStore.open(file,now);
 assert.equal(second.store.snapshot().length,before.entries.length);
 assert.deepEqual(await readFile(file),repaired);
});

test("agent recovery lookup accepts Windows case aliases for the same project root",async t=>{
 const file=await fixture(t),{store}=await PersistentAgentStore.open(file),request=req("case-alias","session-case","C:\\Work\\ASEN");
 await store.enqueue(request,owner);
 const alias=await store.list("session-case","c:/work/asen");
 assert.equal(alias.some(row=>row.id===request.id),process.platform==="win32");
});

test("a process crash after durable dispatch is recovered as interrupted without replay",async t=>{
 const file=await fixture(t),child=spawnSync(process.execPath,["--import","tsx",resolve("tests/fixtures/agent-crash-process.ts"),file,"running"],{encoding:"utf8",timeout:30000});
 assert.equal(child.status,0,`${child.error?.message??""}\n${child.stderr}`);
 const recovered=await PersistentAgentStore.open(file,()=>"2026-10-10T10:00:02.000Z"),entry=await recovered.store.get("crash-recovery-task","session-crash","/repo");
 assert.equal(entry?.record.state,"interrupted");assert.match(entry?.record.summary??"",/explicit authorization required/);
 assert.equal(entry?.result,undefined);assert.equal(entry?.events.at(-1)?.state,"interrupted");
});

test("completed result and history survive restart only with a bound execution receipt",async t=>{
 const file=await fixture(t);const runner:AgentRunner={run:async r=>({id:r.id,ok:true,output:"result retained"})};
 const runtime=await AgentRuntime.open({storeFile:file,runner}),id=await runtime.startExplorer({prompt:"read project",session:{sessionId:"session-a",projectId:"/repo"},owner});
 await until(()=>runtime.snapshot().find(x=>x.id===id)?.state==="completed");
 const reopened=await PersistentAgentStore.open(file),entry=await reopened.store.get(id,"session-a","/repo");assert.equal(entry?.record.state,"completed");assert.equal(entry?.result?.output,"result retained");assert.equal(entry?.events.at(-1)?.state,"completed");
 const raw=await readFile(file,"utf8"),receiptKey=await readFile(`${file}.receipt-key`),parsed=JSON.parse(raw);parsed.entries[0].result.output="forged";assert.throws(()=>parseAgentStore(JSON.stringify(parsed),receiptKey),/Invalid ASEN agent store/);
 parsed.entries[0].result.sha256=createHash("sha256").update(JSON.stringify([id,"session-a","/repo","forged"])).digest("hex");assert.throws(()=>parseAgentStore(JSON.stringify(parsed),receiptKey),/Invalid ASEN agent store/);
 const changedPrompt=JSON.parse(raw);changedPrompt.entries[0].request.prompt="run different work";assert.throws(()=>parseAgentStore(JSON.stringify(changedPrompt),receiptKey),/Invalid ASEN agent store/);
 const changedOwner=JSON.parse(raw);changedOwner.entries[0].record.owner.id="other-agent";assert.throws(()=>parseAgentStore(JSON.stringify(changedOwner),receiptKey),/Invalid ASEN agent store/);
 assert.throws(()=>parseAgentStore(raw),/Invalid ASEN agent store/);
 const impossible=JSON.parse(raw);impossible.entries[0].events[1].state="completed";assert.throws(()=>parseAgentStore(JSON.stringify(impossible)),/Invalid ASEN agent store/);
});

test("only read-only explorer tasks can continue, and each continuation has a new identity",async t=>{
 const file=await fixture(t),child=spawnSync(process.execPath,["--import","tsx",resolve("tests/fixtures/agent-crash-process.ts"),file,"running"],{encoding:"utf8",timeout:30000});assert.equal(child.status,0,`${child.error?.message??""}\n${child.stderr}`);
 const recovered=await PersistentAgentStore.open(file,()=>"2026-10-10T10:00:02.000Z"),entry=await recovered.store.get("crash-recovery-task","session-crash","/repo");assert.ok(entry);const resumed=recovered.store.resumable(entry!);assert.ok(resumed);assert.notEqual(resumed.id,entry!.record.id);assert.equal(resumed.parentId,entry!.record.id);assert.equal(resumed.role,"explorer");
 await assert.rejects(()=>recovered.store.enqueue({...resumed,writeSurfaces:["src/"]},owner),/Authority-bearing agent requests cannot be serialized/);
 await assert.rejects(()=>recovered.store.enqueue(resumed,owner),/atomic interrupted-task claim/);
 await assert.rejects(()=>recovered.store.queued({...entry!.record,role:"worker"}),/record|Invalid/);
});

test("an interrupted continuation can itself be recovered once without duplicating its earlier attempt",async t=>{
 const file=await fixture(t),session={sessionId:"session-crash",projectId:"/repo"};
 const firstCrash=spawnSync(process.execPath,["--import","tsx",resolve("tests/fixtures/agent-crash-process.ts"),file,"running"],{encoding:"utf8",timeout:30000});assert.equal(firstCrash.status,0,`${firstCrash.error?.message??""}\n${firstCrash.stderr}`);
 const recoveredParent=await PersistentAgentStore.open(file),parent=await recoveredParent.store.get("crash-recovery-task",session.sessionId,session.projectId);assert.equal(parent?.record.state,"interrupted");
 const continuationCrash=spawnSync(process.execPath,["--import","tsx",resolve("tests/fixtures/agent-crash-process.ts"),file,"continue-running",parent!.record.id],{encoding:"utf8",timeout:30000});assert.equal(continuationCrash.status,0,`${continuationCrash.error?.message??""}\n${continuationCrash.stderr}`);
 const raw=JSON.parse(await readFile(file,"utf8")) as {entries:Array<{record:{id:string};request:{continuationOf?:string}}>},first=raw.entries.find(entry=>entry.request.continuationOf===parent!.record.id);assert.ok(first);
 const restarted=await PersistentAgentStore.open(file),child=await restarted.store.get(first!.record.id,session.sessionId,session.projectId);assert.equal(child?.record.state,"interrupted");
 const second=await restarted.store.enqueueContinuation(first!.record.id,session.sessionId,session.projectId,owner);
 assert.notEqual(second.id,first!.record.id);assert.equal(second.parentId,first!.record.id);assert.equal((await restarted.store.list(session.sessionId,session.projectId)).filter(row=>row.state==="interrupted").length,2);
 await assert.rejects(()=>restarted.store.enqueueContinuation(first!.record.id,session.sessionId,session.projectId,owner),/already has a continuation/);
});

test("concurrent continuation requests atomically create at most one replacement execution",async t=>{
 const file=await fixture(t),session={sessionId:"session-crash",projectId:"/repo"},crash=spawnSync(process.execPath,["--import","tsx",resolve("tests/fixtures/agent-crash-process.ts"),file,"running"],{encoding:"utf8",timeout:30000});assert.equal(crash.status,0,`${crash.error?.message??""}\n${crash.stderr}`);
 const runner:AgentRunner={run:async r=>({id:r.id,ok:true,output:`continued:${r.id}`})},runtimes=await Promise.all([AgentRuntime.open({storeFile:file,runner}),AgentRuntime.open({storeFile:file,runner})]);
 const attempts=await Promise.allSettled(runtimes.map(runtime=>runtime.continue("crash-recovery-task",session)));
 assert.equal(attempts.filter(result=>result.status==="fulfilled").length,1);assert.equal(attempts.filter(result=>result.status==="rejected").length,1);
 const continuation=attempts.find((result):result is PromiseFulfilledResult<string>=>result.status==="fulfilled")!.value;
 await until(()=>runtimes.some(runtime=>runtime.snapshot().find(record=>record.id===continuation)?.state==="completed"));
 const entries=(await runtimes[0]!.store.list(session.sessionId,session.projectId)).filter(record=>record.id===continuation);
 assert.equal(entries.length,1);assert.equal(entries[0]?.state,"completed");
});

test("running cancellation reaches the child runner; session and project boundaries reject cancellation",async t=>{
 const file=await fixture(t);let cleaned=false;const runner:AgentRunner={run:async (r,signal)=>new Promise(resolve=>{signal?.addEventListener("abort",()=>setTimeout(()=>{cleaned=true;resolve({id:r.id,ok:false,output:"closed"});},10),{once:true});})};
 const runtime=await AgentRuntime.open({storeFile:file,runner,maxConcurrency:1}),id=await runtime.startExplorer({prompt:"long",session:{sessionId:"session-a",projectId:"/repo"},owner});
 await until(()=>runtime.snapshot().find(x=>x.id===id)?.state==="running");
 assert.equal(await runtime.cancel(id,{sessionId:"other-session",projectId:"/repo"}),false);assert.equal(await runtime.cancel(id,{sessionId:"session-a",projectId:"/other"}),false);assert.equal(await runtime.cancel(id,{sessionId:"session-a",projectId:"/repo"}),true);
 assert.equal(cleaned,true);assert.equal(runtime.snapshot().find(x=>x.id===id)?.state,"cancelled");
});

test("session shutdown waits for every cancelled runner to release its resources",async t=>{
 const file=await fixture(t);let cleaned=0,release!:()=>void;const runner:AgentRunner={run:async(request,signal)=>new Promise(resolve=>{const onAbort=()=>setTimeout(()=>{cleaned++;resolve({id:request.id,ok:false,output:"closed"});},15);signal?.addEventListener("abort",onAbort,{once:true});release=()=>resolve({id:request.id,ok:true,output:"late"});})};
 const runtime=await AgentRuntime.open({storeFile:file,runner,maxConcurrency:2}),session={sessionId:"session-a",projectId:"/repo"},ids=await Promise.all(["first","second"].map(prompt=>runtime.startExplorer({prompt,session,owner})));
 await until(()=>runtime.snapshot().filter(row=>ids.includes(row.id)).every(row=>row.state==="running"));await runtime.cancelSession(session);
 assert.equal(cleaned,2);assert.ok(runtime.snapshot().filter(row=>ids.includes(row.id)).every(row=>row.state==="cancelled"));release();
});

test("concurrent Pi tasks obey the configured limit, keep result ownership and persist failures",async t=>{
 const file=await fixture(t);let active=0,maxActive=0,started=0,release!:()=>void;const bothStarted=new Promise<void>(resolve=>{release=resolve;});const runner:AgentRunner={run:async request=>{active++;started++;maxActive=Math.max(maxActive,active);if(started===2)release();await bothStarted;active--;if(request.prompt.includes("fail-"))throw new Error("injected runner failure");return {id:request.id,ok:true,output:`owned:${request.id}`};}};
 const runtime=await AgentRuntime.open({storeFile:file,runner,maxConcurrency:2}),session={sessionId:"session-a",projectId:"/repo"},ids=await Promise.all(["one","fail-two","three","four"].map(prompt=>runtime.startExplorer({prompt,session,owner})));
 await until(()=>runtime.snapshot().filter(record=>ids.includes(record.id)).every(record=>["completed","failed"].includes(record.state)));
 assert.ok(maxActive<=2);assert.equal(maxActive,2);const entries=await Promise.all(ids.map(id=>runtime.store.get(id,session.sessionId,session.projectId)));
 assert.equal(entries.filter(entry=>entry?.record.state==="completed").length,3);assert.equal(entries.filter(entry=>entry?.record.state==="failed").length,1);
 for(const entry of entries.filter(Boolean)){if(entry!.record.state==="completed")assert.equal(entry!.result?.output,`owned:${entry!.record.id}`);else assert.match(entry!.record.summary??"",/injected runner failure/);}
 const reopened=await PersistentAgentStore.open(file);assert.equal((await reopened.store.list(session.sessionId,session.projectId)).filter(record=>ids.includes(record.id)).length,4);
});

test("cancelling a capacity-waiting task removes it from the dispatcher queue",async t=>{
 const file=await fixture(t);let release!:()=>void,calls=0;const runner:AgentRunner={run:async request=>{calls++;if(request.prompt==="hold")await new Promise<void>(resolve=>{release=()=>resolve();});return {id:request.id,ok:true,output:request.prompt};}};
 const runtime=await AgentRuntime.open({storeFile:file,runner,maxConcurrency:1}),session={sessionId:"session-a",projectId:"/repo"},first=await runtime.startExplorer({prompt:"hold",session});await until(()=>runtime.snapshot().find(record=>record.id===first)?.state==="running");
 const second=await runtime.startExplorer({prompt:"must not execute",session});await until(()=>runtime.store.snapshot().filter(record=>record.state==="queued").some(record=>record.id===second));assert.equal(await runtime.cancel(second,session),true);await until(()=>runtime.snapshot().find(record=>record.id===second)?.state==="cancelled");
 release();await until(()=>runtime.snapshot().find(record=>record.id===first)?.state==="completed");assert.equal(calls,1);
});

test("corrupt agent store is quarantined instead of resetting over the damaged file",async t=>{
 const file=await fixture(t);await writeFile(file,"{broken",{mode:0o600});const opened=await PersistentAgentStore.open(file);assert.ok(opened.quarantined);assert.equal((await readFile(opened.quarantined!,"utf8")),"{broken");assert.deepEqual(opened.store.snapshot(),[]);
});

test("concurrent writers preserve every unique task under the cross-process file lock",async t=>{
 const file=await fixture(t),stores=await Promise.all(Array.from({length:8},()=>PersistentAgentStore.open(file))),tasks=Array.from({length:8},(_,i)=>stores[i]!.store.enqueue(req(`parallel-${i}`),owner));await Promise.all(tasks);
 const reopened=await PersistentAgentStore.open(file);assert.equal((await reopened.store.list("session-a","/repo")).length,8);
 await assert.rejects(()=>reopened.store.enqueue(req("parallel-1"),owner),/already exists/);
});

test("a completed task missing its receipt is interrupted without losing verified completed results",async t=>{
 const file=await fixture(t),runner:AgentRunner={run:async request=>({id:request.id,ok:true,output:`valid:${request.id}`})},runtime=await AgentRuntime.open({storeFile:file,runner}),session={sessionId:"session-a",projectId:"/repo"};
 const ids=await Promise.all(["missing-receipt","invalid-receipt","verified"].map(prompt=>runtime.startExplorer({prompt,session,owner})));try{await until(()=>runtime.snapshot().filter(row=>ids.includes(row.id)).every(row=>row.state==="completed"),3000);}catch{assert.fail("Los tres resultados deben estar guardados antes de modificar el recibo: "+JSON.stringify(runtime.snapshot().filter(row=>ids.includes(row.id)).map(row=>({id:row.id,state:row.state}))));}
 const parsed=JSON.parse(await readFile(file,"utf8"));delete parsed.entries.find((entry:{record:{id:string}})=>entry.record.id===ids[0])!.result;parsed.entries.find((entry:{record:{id:string}})=>entry.record.id===ids[1])!.result.sha256="0".repeat(64);await writeFile(file,`${JSON.stringify(parsed)}\n`,{mode:0o600});
 const reopened=await PersistentAgentStore.open(file,()=>"2000-01-01T00:00:00.000Z"),rows=await reopened.store.list(session.sessionId,session.projectId),unverified=await reopened.store.get(ids[0]!,session.sessionId,session.projectId),invalid=await reopened.store.get(ids[1]!,session.sessionId,session.projectId),verified=await reopened.store.get(ids[2]!,session.sessionId,session.projectId);
 for(const id of ids.slice(0,2))assert.equal(rows.find(row=>row.id===id)?.state,"interrupted");for(const entry of [unverified,invalid]){assert.match(entry?.record.summary??"",/Unverified completion after restart/);assert.equal(entry?.result,undefined);}
 assert.equal(verified?.record.state,"completed");assert.equal(verified?.result?.output,`valid:${ids[2]}`);
});

test("ECO-06 recovery store rejects persisted write and phase authority",async t=>{
 const file=await fixture(t),{store}=await PersistentAgentStore.open(file);
 const base=req("authority-boundary");
 for(const altered of [
  {...base,role:"worker" as const},
  {...base,writeSurfaces:["src/a.ts"]},
  {...base,candidate:{id:"c",repository:"/repo",revision:"sha",createdAt:"now"}},
  {...base,writerAdmission:Object.freeze({})},
  {...base,phaseGrant:Object.freeze({})},
 ]){
  await assert.rejects(()=>store.enqueue(altered,owner),/Authority-bearing agent requests cannot be serialized/);
 }
 assert.equal((await store.list("session-a","/repo")).length,0);
});

test("ECO-07 persistence rejects forged authority on an explorer before disk write",async t=>{
 const file=await fixture(t),{store}=await PersistentAgentStore.open(file);
 const request=req("forged-explorer");
 const forbidden=[
  {...request,writerAdmission:Object.freeze({})},
  {...request,phaseGrant:Object.freeze({})},
  {...request,writeSurfaces:["src/private.ts"]},
 ];
 for(const candidateRequest of forbidden)
  await assert.rejects(()=>store.enqueue(candidateRequest,owner),/Authority-bearing agent requests cannot be serialized/);
 assert.deepEqual(await store.list("session-a","/repo"),[]);
});

test("EF-603 coalesces only equivalent active ad-hoc explorers under one durable lock",async t=>{
 const file=await fixture(t),{store}=await PersistentAgentStore.open(file);
 const launch=(id:string,project="/repo",session="session-a",model="free-model")=>({
  ...req(id,session,project),prompt:"Inspect the exact same source in this workspace",
  model,dedupeKey:"a".repeat(64),
 });
 const [first,second]=await Promise.all([
  store.enqueueAdHocExplorerOrReuse(launch("one"),owner),
  store.enqueueAdHocExplorerOrReuse(launch("two"),owner),
 ]);
 assert.equal(first.id,second.id);
 assert.equal([first.reused,second.reused].filter(Boolean).length,1);
 assert.equal((await store.list("session-a","/repo")).length,1);
 await store.running(first.id);
 const third=await store.enqueueAdHocExplorerOrReuse(launch("three"),owner);
 assert.deepEqual(third,{id:first.id,reused:true,state:"running"});
 const foreign=await store.enqueueAdHocExplorerOrReuse(launch("foreign","/other"),owner);
 const otherSession=await store.enqueueAdHocExplorerOrReuse(launch("other-session","/repo","session-b"),owner);
 const otherModel=await store.enqueueAdHocExplorerOrReuse(launch("other-model","/repo","session-a","different-model"),owner);
 assert.equal(foreign.reused,false);
 assert.equal(otherSession.reused,false);
 assert.equal(otherModel.reused,false);
 await store.failed(first.id,"The agent did not complete");
 const fresh=await store.enqueueAdHocExplorerOrReuse(launch("fresh"),owner);
 assert.equal(fresh.reused,false,"A failed or terminal task is never treated as still executing");
 assert.notEqual(fresh.id,first.id);
});
test("EF-603 durable task reuse works across two live store instances without relaunch",async t=>{
 const file=await fixture(t),first=(await PersistentAgentStore.open(file)).store,second=(await PersistentAgentStore.open(file)).store;
 const make=(id:string)=>({...req(id),prompt:"Read the same bounded fixture",dedupeKey:"f".repeat(64)});
 const [a,b]=await Promise.all([
  first.enqueueAdHocExplorerOrReuse(make("a"),owner),
  second.enqueueAdHocExplorerOrReuse(make("b"),owner),
 ]);
 assert.equal(a.id,b.id);
 assert.equal([a.reused,b.reused].filter(Boolean).length,1);
 assert.equal((await second.list("session-a","/repo")).length,1);
});
test("EF-603 never accepts forged or authority-bearing deduplication receipts",async t=>{
 const file=await fixture(t),{store}=await PersistentAgentStore.open(file);
 const base={...req("invalid"),dedupeKey:"g".repeat(64)};
 await assert.rejects(()=>store.enqueueAdHocExplorerOrReuse(base,owner),/Only fresh|unaﬃliated|coalescing|Invalid/i);
 await assert.rejects(()=>store.enqueueAdHocExplorerOrReuse({...base,dedupeKey:"a".repeat(64),role:"worker"} as any,owner),/unaffiliated|read-only/u);
 await assert.rejects(()=>store.enqueueAdHocExplorerOrReuse({...base,dedupeKey:"a".repeat(64),skillPaths:["untrusted"]} as any,owner),/unaffiliated/u);
});

 test("M2: revocación en cola libera solo la continuación no ejecutada y conserva el historial",async t=>{
  const file=await fixture(t),session={sessionId:"session-crash",projectId:"/repo"},crash=spawnSync(process.execPath,["--import","tsx",resolve("tests/fixtures/agent-crash-process.ts"),file,"running"],{encoding:"utf8",timeout:30000});assert.equal(crash.status,0,crash.stderr);
  let release!:()=>void,holding=false,valid=true;const calls:string[]=[];
  const runner:AgentRunner={run:async request=>{calls.push(request.id);if(request.prompt==="hold"){holding=true;await new Promise<void>(resolve=>{release=resolve;});}return {id:request.id,ok:true,output:"done"};}};
  const runtime=await AgentRuntime.open({storeFile:file,runner,maxConcurrency:1});
  const hold=await runtime.startExplorer({prompt:"hold",session});await until(()=>holding,2000);
  const validate=async()=>{if(!valid)throw Error("alternativa retirada");};
  const first=await runtime.continue("crash-recovery-task",session,undefined,undefined,validate);
  await assert.rejects(()=>runtime.store.rejectContinuationBeforeStart(first,{}),/No unused continuation claim/);
  valid=false;release();
  await until(()=>runtime.snapshot().find(row=>row.id===first)?.state==="failed",2000);
  assert.deepEqual(calls,[hold]);assert.deepEqual((await runtime.store.get(first,session.sessionId,session.projectId))?.events.map(row=>row.state),["queued","failed"]);
  valid=true;const reopened=await AgentRuntime.open({storeFile:file,runner,maxConcurrency:1});
  const next=await reopened.continue("crash-recovery-task",session,undefined,undefined,validate);assert.notEqual(next,first);
  await until(()=>reopened.snapshot().find(row=>row.id===next)?.state==="completed",2000);
  assert.deepEqual(calls,[hold,next]);await assert.rejects(()=>reopened.continue("crash-recovery-task",session,undefined,undefined,validate),/already has a continuation/);
 });

test("P04 la apertura espera la transacción de otro escritor antes de reparar o poner en cuarentena",async t=>{
 const file=await fixture(t),{store}=await PersistentAgentStore.open(file);
 await store.enqueue(req("preservar"),owner);
 const good=await readFile(file,"utf8");
 let release!:()=>void,entered!:()=>void;
 const hold=new Promise<void>(resolve=>{release=resolve;}),ready=new Promise<void>(resolve=>{entered=resolve;});
 const transaction=withExclusiveFileLock(file,async()=>{
  await writeFile(file,"{provisional",{mode:0o600});
  entered();
  await hold;
  await writeFile(file,good,{mode:0o600});
 });
 await ready;
 let settled=false;
 const opening=PersistentAgentStore.open(file).finally(()=>{settled=true;});
 // Se observa la espera bajo un bloqueo real, no una simulación del almacén.
 try{
  await new Promise<void>(resolve=>setTimeout(resolve,150));
  assert.equal(settled,false,"La reparación no debe leer mientras otro escritor posee el bloqueo");
  assert.equal(await readFile(file,"utf8"),"{provisional");
 }finally{release();await transaction;await opening.catch(()=>{});}
 const reopened=await opening;
 assert.equal(reopened.quarantined,undefined);
 assert.equal((await reopened.store.get("preservar","session-a","/repo"))?.record.state,"queued");
 const persisted=parseAgentStore(await readFile(file,"utf8"),await readFile(file+".receipt-key"));
 assert.equal(persisted.entries.length,1);
});

test("P04 dos aperturas concurrentes normalizan un recibo inválido una sola vez",async t=>{
 const file=await fixture(t),runtime=await AgentRuntime.open({storeFile:file,runner:{run:async request=>({id:request.id,ok:true,output:"resultado"})}});
 const id=await runtime.startExplorer({prompt:"recibo",session:{sessionId:"session-a",projectId:"/repo"},owner});
 await until(()=>runtime.snapshot().find(row=>row.id===id)?.state==="completed",3000);
 const raw=JSON.parse(await readFile(file,"utf8"));
 delete raw.entries[0].result;
 await writeFile(file,JSON.stringify(raw),{mode:0o600});
 const [a,b]=await Promise.all([PersistentAgentStore.open(file),PersistentAgentStore.open(file)]);
 for(const opened of [a,b]){
  assert.equal(opened.quarantined,undefined);
  const entry=await opened.store.get(id,"session-a","/repo");
  assert.equal(entry?.record.state,"interrupted");
  assert.equal(entry?.events.filter(event=>event.state==="interrupted").length,1);
  assert.equal(entry?.result,undefined);
 }
});
