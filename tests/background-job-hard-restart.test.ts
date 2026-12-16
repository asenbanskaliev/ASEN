import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import test from "node:test";
import {BackgroundJobJournal} from "../src/runtime/agents/background-job-journal.js";
import {BackgroundJobRegistry,pendingBackgroundJobNotifications} from "../src/runtime/agents/background-jobs.js";
import {projectNocturnoActivity} from "../src/runtime/ui/nocturno-plan-activity.js";

const source=new URL("../src/runtime/agents/background-jobs.ts",import.meta.url).href;
const journalSource=new URL("../src/runtime/agents/background-job-journal.ts",import.meta.url).href;
async function artifact(file:string):Promise<string>{
 for(let i=0;i<200;i++){
  try{return await readFile(file,"utf8");}
  catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
  await wait(35);
 }
 throw Error("No apareció la marca "+file);
}
test("Una caída dura con hijo activo no relanza ni convierte su fin tardío en un resultado acreditado",
 {timeout:20_000,skip:process.platform==="win32"?"El ensayo usa orfandad POSIX y SIGKILL":false},async t=>{
 const dir=await realpath(await mkdtemp(join(tmpdir(),"asen-background-hard-restart-")));
 const projectId=join(dir,"proyecto"),file=join(dir,"jobs.json"),owned=join(dir,"hijo-vivo"),gate=join(dir,"continuar"),finished=join(dir,"hijo-fin");
 await mkdir(projectId);
 const sessionId="sesion-antes-de-la-caida";
 const childCode=`
 import {access,writeFile} from "node:fs/promises";
 import {setTimeout} from "node:timers/promises";
 const [ready,gate,finished]=process.argv.slice(1);
 await writeFile(ready,"una ejecución",{flag:"wx"});
 for(let i=0;i<350;i++){
  try{await access(gate);await writeFile(finished,"fin local",{flag:"wx"});break;}
  catch(e){if(e.code!=="ENOENT")throw e;}
  await setTimeout(25);
 }
 `;
 const parentCode=`
 import {BackgroundJobRegistry} from ${JSON.stringify(source)};
 import {BackgroundJobJournal} from ${JSON.stringify(journalSource)};
 const [file,projectId,sessionId]=process.argv.slice(1);
 const r=new BackgroundJobRegistry(new BackgroundJobJournal(file));
 const {done}=r.run({sessionId,projectId,command:process.execPath,
  args:["--input-type=module","-e",${JSON.stringify(childCode)},${JSON.stringify(owned)},${JSON.stringify(gate)},${JSON.stringify(finished)}],
  cwd:projectId,timeoutMs:12000});
 await done;
 `;
 const first=spawn(process.execPath,["--import","tsx","--input-type=module","-e",parentCode,file,projectId,sessionId],{stdio:["ignore","ignore","pipe"]});
 let stderr="";first.stderr?.on("data",chunk=>{stderr=(stderr+String(chunk)).slice(-1600);});
 const exited=once(first,"exit");
 // El hijo tiene su propio límite aun si falla la comprobación o el padre muere.
 t.after(async()=>{if(first.exitCode===null&&first.signalCode===null)first.kill("SIGKILL");await exited;
  await writeFile(gate,"salir").catch(()=>{});await artifact(finished).catch(()=>{});
  await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
 try{assert.equal(await artifact(owned),"una ejecución");}
 catch(error){throw new Error("No inició el fixture: "+stderr,{cause:error});}
 const before=await readFile(file);
 const journal=new BackgroundJobJournal(file);
 const original=journal.load(sessionId,projectId)[0];
 assert.ok(original);
 assert.ok(first.kill("SIGKILL"));
 const [,signal]=await exited;
 assert.equal(signal,"SIGKILL");
 let launches=0;
 const reopen=()=>{
  const r=new BackgroundJobRegistry(new BackgroundJobJournal(file),async()=>{launches++;return{exitCode:0};});
  const visible=r.list(sessionId,projectId);
  assert.equal(visible.length,1);assert.equal(visible[0]?.id,original.id);
  assert.equal(visible[0]?.state,"interrupted");assert.equal(visible[0]?.exitCode,null);
  assert.equal(visible[0]?.deliveryState,undefined);
  assert.deepEqual(pendingBackgroundJobNotifications(visible,sessionId,projectId),[]);
  assert.deepEqual(r.list("otra-sesion",projectId),[]);
  const group=projectNocturnoActivity({jobs:visible,todos:[],agents:[]},{sessionId,projectId},"jobs",true).groups[1];
  assert.match(group?.rows[0]?.label??"",/Histórico · Interrumpido/u);
  assert.doesNotMatch(group?.rows[0]?.label??"",/En ejecución|Terminado/u);
 };
 reopen();
 await writeFile(gate,"continuar",{flag:"wx"});
 assert.equal(await artifact(finished),"fin local");
 reopen();
 assert.equal(launches,0);
 assert.deepEqual(await readFile(file),before,"La reapertura y el fin tardío no deben reescribir el diario");
});
