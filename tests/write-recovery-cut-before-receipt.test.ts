import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync,spawn,spawnSync} from "node:child_process";
import {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync,statSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test,{type TestContext} from "node:test";
import {BackgroundJobJournal} from "../src/runtime/agents/background-job-journal.js";
import {inspectFlow17} from "../src/runtime/agents/flow-closure-evidence.js";
import {reconcileInterruptedAuthorizedWrite,type AuthorizedWriteRecoveryDecision} from "../src/runtime/agents/authorized-write-recovery.js";

const target="aritmetica.mjs",before="export const suma=(a,b)=>a-b;\n",exact="export const suma=(a,b)=>a+b;\n";
const sessionId="sesion-fixture",interruptedJobId="operacion-fixture",allowedPaths=[target];
const expectedFileSha256={[target]:createHash("sha256").update(exact).digest("hex")};
const digest=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");

function fixture(t:TestContext){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),"asen-write-cut-"))),root=join(dir,"repo");
 t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
 const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
 execFileSync("git",["init","-q",root],{stdio:"pipe"});
 git("config","user.name","ASEN fixture");git("config","user.email","asen@example.invalid");
 git("config","commit.gpgsign","false");git("config","core.autocrlf","false");
 const file=join(root,target),journalFile=join(dir,"jobs.json"),terminalReceipt=join(dir,"writer-finished.json");
 writeFileSync(file,before);git("add",target);git("commit","-qm","fixture aritmético");
 function register(){
  const expectedHead=git("rev-parse","HEAD"),journal=new BackgroundJobJournal(journalFile),now=new Date().toISOString();
  journal.record({id:interruptedJobId,sessionId,projectId:root,command:"fixture aritmético local",args:[target],
   cwd:root,mode:"background",state:"running",createdAt:now,updatedAt:now,exitCode:null,eventCount:0,tail:[],
   authorizationId:"autorizacion-fixture",expectedHead,allowedPaths,authorizationExpiresAt:new Date(Date.now()+60_000).toISOString()});
  return {journal,sessionId,projectId:root,interruptedJobId,expectedHead,allowedPaths,expectedFileSha256};
 }
 return {root,file,git,register,journalFile,terminalReceipt};
}

async function stopAfterWrite(t:TestContext,{file,terminalReceipt}:{file:string;terminalReceipt:string},bytes:string){
 const child=spawn(process.execPath,["-e",`
  const {openSync,writeFileSync,fsyncSync,closeSync}=require("node:fs");
  const [file,bytes,terminalReceipt]=process.argv.slice(1);
  const fd=openSync(file,"w");writeFileSync(fd,bytes);fsyncSync(fd);closeSync(fd);
  process.send("bytes-written");
  // Este paso sólo puede representar el recibo del fixture si el supervisor lo autoriza.
  process.once("message",()=>{writeFileSync(terminalReceipt,"fixture finished");process.exit(0);});
 `,file,bytes,terminalReceipt],{stdio:["ignore","ignore","pipe","ipc"]});
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");});
 await new Promise<void>((resolve,reject)=>{
  let wrote=false;
  const timer=setTimeout(()=>{child.kill("SIGKILL");reject(new Error("No se observó el corte acotado"));},10_000);
  child.once("error",error=>{clearTimeout(timer);reject(error);});
  child.once("message",message=>{wrote=message==="bytes-written";child.kill("SIGKILL");});
  child.once("exit",(code,signal)=>{
   clearTimeout(timer);
   try {
    assert.equal(wrote,true,"El corte debe ser posterior a la escritura observada");
    assert.ok(signal==="SIGKILL"||process.platform==="win32"&&typeof code==="number"&&code!==0,
     "El proceso no puede cerrar normalmente");
    resolve();
   }catch(error){reject(error);}
  });
 });
}

const recoveryUrl=new URL("../src/runtime/agents/authorized-write-recovery.ts",import.meta.url).href;
const journalUrl=new URL("../src/runtime/agents/background-job-journal.ts",import.meta.url).href;
function reopen(input:Omit<Parameters<typeof reconcileInterruptedAuthorizedWrite>[0],"journal">,journalFile:string){
 const result=spawnSync(process.execPath,["--import","tsx","--input-type=module","-e",`
  import {BackgroundJobJournal} from ${JSON.stringify(journalUrl)};
  import {reconcileInterruptedAuthorizedWrite} from ${JSON.stringify(recoveryUrl)};
  const [serialized,file]=process.argv.slice(1);
  console.log(JSON.stringify(reconcileInterruptedAuthorizedWrite({...JSON.parse(serialized),journal:new BackgroundJobJournal(file)})));
 `,JSON.stringify(input),journalFile],{encoding:"utf8",timeout:15_000});
 assert.ifError(result.error);
 assert.equal(result.status,0,result.stderr);
 return JSON.parse(result.stdout) as AuthorizedWriteRecoveryDecision;
}

for(const [kind,bytes,expectedState,expectedAction] of [
 ["exacta",exact,"completed","do-not-replay"],
 ["parcial",exact.slice(0,-4),"uncertain","manual-reconciliation-required"],
] as const){
 test(`corte después de escritura ${kind} y antes del recibo: reabrir no repite ni acepta`,async t=>{
  const f=fixture(t),{journal,...input}=f.register();
  await stopAfterWrite(t,f,bytes);
  assert.equal(existsSync(f.terminalReceipt),false);
  assert.equal(readFileSync(f.file,"utf8"),bytes);
  const journalHash=digest(readFileSync(f.journalFile)),stamp=statSync(f.file,{bigint:true}).mtimeNs;
  const first=reopen(input,f.journalFile),second=reopen(input,f.journalFile);
  assert.equal(first.state,expectedState);assert.equal(first.action,expectedAction);assert.deepEqual(second,first);
  assert.deepEqual(first.observedPaths,[target]);
  assert.equal(statSync(f.file,{bigint:true}).mtimeNs,stamp);
  assert.equal(readFileSync(f.file,"utf8"),bytes);
  assert.equal(digest(readFileSync(f.journalFile)),journalHash);
  assert.equal(f.git("rev-parse","HEAD"),input.expectedHead);
  assert.deepEqual(journal.load(sessionId,input.projectId).map(row=>[row.id,row.state,row.resumable]),
   [[interruptedJobId,"interrupted",false]]);
  const acceptance=inspectFlow17(input.expectedHead,null);
  assert.equal(acceptance.status,"blocked");assert.equal(acceptance.accepted,false);assert.equal(acceptance.globalFull,false);
  assert.equal(existsSync(f.terminalReceipt),false);
 });
}

test("un índice Git sin resolver bloquea la recuperación aunque los bytes sean exactos",t=>{
 const f=fixture(t),base=f.git("rev-parse","HEAD");
 f.git("checkout","-qb","otra-formula");
 writeFileSync(f.file,"export const suma=(a,b)=>a*b;\n");
 f.git("add",target);f.git("commit","-qm","alternativa");
 f.git("checkout","-q","--detach",base);
 writeFileSync(f.file,"export const suma=(a,b)=>Math.abs(a-b);\n");
 f.git("add",target);f.git("commit","-qm","variante");
 const input=f.register();
 assert.throws(()=>f.git("merge","--no-edit","otra-formula"));
 writeFileSync(f.file,exact);
 assert.equal(f.git("status","--porcelain=v1"),"UU "+target);
 assert.equal(f.git("rev-parse","HEAD"),input.expectedHead);
 const observed=reconcileInterruptedAuthorizedWrite(input);
 assert.equal(observed.state,"uncertain");
 assert.equal(observed.action,"manual-reconciliation-required");
 assert.deepEqual(observed.observedPaths,[target]);
 assert.match(observed.reason,/Git index contains unresolved conflicts/u);
 assert.equal(f.git("status","--porcelain=v1"),"UU "+target);
});
