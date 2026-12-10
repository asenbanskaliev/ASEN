import assert from "node:assert/strict";
import test, {type TestContext} from "node:test";
import {spawn} from "node:child_process";
import {mkdtemp,realpath,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {crashBoundary,writerFixture,type WriterTransportReceipt} from "./fixtures/scoped-writer-notice.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";

async function setup(t:TestContext){
 const scratch=process.platform==="win32"?(process.env.RUNNER_TEMP??tmpdir()):tmpdir();
 const temp=await realpath(await mkdtemp(join(scratch,"asen-escritura-aviso-")));
 const previous=process.env.ASEN_NO_SKILL_REGISTRY;
 process.env.ASEN_NO_SKILL_REGISTRY="1";
 let fixture:Awaited<ReturnType<typeof writerFixture>>|undefined;
 t.after(async()=>{
  try{await fixture?.close();}
  finally{
   if(previous===undefined)delete process.env.ASEN_NO_SKILL_REGISTRY;
   else process.env.ASEN_NO_SKILL_REGISTRY=previous;
   await rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
 });
 fixture=await writerFixture(temp,true);
 return {temp,fixture};
}

async function assertRecovery(
 fixture:Awaited<ReturnType<typeof writerFixture>>,
 {todoId,agentId,eventId}:{todoId:string;agentId:string;eventId?:string},
){
 const attempted=await fixture.rows();
 assert.equal(attempted.length,1);
 const row=attempted[0]!;
 assert.equal(row.agentId,agentId);
 if(eventId!==undefined)assert.equal(row.eventId,eventId);
 assert.equal(row.delivery,"attempted");
 assert.equal(row.state,"completed");
 assert.equal(await fixture.todoState(todoId),"succeeded","Escritura completada no implica revisión aprobada");
 const counts=fixture.counts();
 const reopened=await fixture.open("resume");
 assert.deepEqual(fixture.sent,[]);
 assert.ok(reopened.uiNotices.some(line=>line.includes("entrega incierta")));
 const inspected=(await reopened.use("asen_agent_status",{id:agentId})).details;
 assert.equal(inspected.task.record.state,"completed");
 await assert.rejects(()=>reopened.use("asen_agent_ack",{eventId:row.eventId}),
  /Inspect this exact terminal agent|enqueued/u);
 assert.deepEqual(await fixture.rows(),attempted);
 assert.deepEqual((await fixture.links.list(fixture.identity)).map(link=>[link.taskId,link.agentId]),[[todoId,agentId]]);
 assert.equal(await fixture.todoState(todoId),"succeeded");
 assert.deepEqual(fixture.counts(),counts);
 await fixture.assertSingleEdit();
}

test("Un Writer de laboratorio escribe una vez; al reabrir no se repite el aviso incierto",
 {timeout:45_000},async t=>{
  const {fixture}=await setup(t);
  const started=await fixture.start();
  const deadline=Date.now()+10_000;
  while(Date.now()<deadline&&!started.first.uiNotices.some(line=>line.includes("no puede confirmar la entrega"))){
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.ok(started.first.uiNotices.some(line=>line.includes("no puede confirmar la entrega")));
  assert.deepEqual(fixture.counts(),{launches:1,writes:1,confirmations:2,attempts:1});
  await started.first.shutdown();
  await assertRecovery(fixture,started);
 });

test("La caída real del anfitrión tras escribir y reclamar el aviso no repite escritura ni envío",
 {timeout:45_000},async t=>{
  const {temp,fixture}=await setup(t);
  const home=join(temp,"home"),helper=new URL("./fixtures/scoped-writer-notice.ts",import.meta.url);
  // El hijo empieza sin credenciales ni configuración personal. Windows
  // guarda su configuración Git temporal dentro del árbol que limpia el supervisor.
  const child=spawn(process.execPath,["--import","tsx","--input-type=module","-e",
   `import {runAbruptWriterFixture} from ${JSON.stringify(helper.href)}; await runAbruptWriterFixture(process.argv[1]);`,
   temp],{
    env:{...isolatedGitEnvironment(),HOME:home,USERPROFILE:home,TEMP:home,TMP:home,TMPDIR:home,
     PI_CODING_AGENT_DIR:join(home,".pi"),PI_OFFLINE:"1",PI_TELEMETRY:"0",ASEN_NO_SKILL_REGISTRY:"1"},
    stdio:["ignore","pipe","pipe"],windowsHide:true,
   });
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");});
  let receipt:WriterTransportReceipt|undefined;
  let stdout="",stderr="",protocolError="";
  let killRequested=false;
  child.stderr.setEncoding("utf8").on("data",(chunk:string)=>{stderr=(stderr+chunk).slice(-4096);});
  child.stdout.setEncoding("utf8").on("data",(chunk:string)=>{
   stdout+=chunk;
   if(stdout.length>16384){protocolError="Salida del hijo fuera de límite";stdout="";child.kill("SIGKILL");return;}
   for(let end=stdout.indexOf("\n");end>=0;end=stdout.indexOf("\n")){
    const line=stdout.slice(0,end);stdout=stdout.slice(end+1);
    if(!line.startsWith(crashBoundary))continue;
    if(receipt){protocolError="Marcador de corte duplicado";continue;}
    try{
     const candidate:WriterTransportReceipt=JSON.parse(line.slice(crashBoundary.length));
     assert.ok(typeof candidate.agentId==="string"&&candidate.agentId.length>0);
     assert.ok(typeof candidate.todoId==="string"&&candidate.todoId.length>0);
     assert.match(candidate.eventId,/^asen:agent:[0-9a-f]{64}:terminal$/u);
     receipt=candidate;
     killRequested=child.kill("SIGKILL");
    }catch(error){protocolError=String(error);child.kill("SIGKILL");}
   }
  });
  const result=await new Promise<{code:number|null;signal:NodeJS.Signals|null}>((resolve,reject)=>{
   const limit=setTimeout(()=>{
    protocolError="No se cerró el anfitrión en el plazo del ensayo";
    child.kill("SIGKILL");
   },25_000);
   child.once("error",error=>{clearTimeout(limit);reject(error);});
   child.once("close",(code,signal)=>{clearTimeout(limit);resolve({code,signal});});
  });
  assert.equal(protocolError,"",stderr);
  assert.ok(receipt&&child.pid&&killRequested,stderr||"El hijo no se detuvo en la frontera esperada");
  if(process.platform==="win32")assert.notEqual(result.code,0,"El hijo no debe cerrar normalmente");
  else assert.deepEqual(result,{code:null,signal:"SIGKILL"});
  await fixture.assertSingleEdit();
  assert.deepEqual(fixture.counts(),{launches:0,writes:0,confirmations:0,attempts:0});
  await assertRecovery(fixture,receipt);
 });
