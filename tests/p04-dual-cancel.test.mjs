import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {boundedP04Probe,P04_CANCEL_READY_WINDOW_MS} from "../scripts/p04-dual-cleanup.mjs";
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {publishReceipt} from "../scripts/p04-atomic-receipt.mjs";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {setTimeout as pause} from "node:timers/promises";
assert.ok(!process.env.NVIDIA_API_KEY&&process.env.P04_DUAL_REAL!=="1");
const safePid=value=>Number.isSafeInteger(value)&&value>1&&value<=0x7fffffff;
function readSyntheticReceipt(path, project){
 try{
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if(!stat)return {state:"missing"};
  if(!stat.isFile()||stat.size>16384)return {state:"invalid"};
  const row=JSON.parse(readFileSync(path,"utf8"));
  if(!row||Array.isArray(row)||typeof row!=="object")return {state:"invalid"};
  return project(row)??{state:"invalid"};
 }catch{return {state:"unreadable"};}
}
function cancellationEvidence(readyPath,reportPath,{exited,shutdownUnverified}){
 const ready=readSyntheticReceipt(readyPath,row=>safePid(row.host)&&Array.isArray(row.groups)&&row.groups.length===2&&row.groups.every(safePid)
   ?{state:"recorded",host:row.host,groups:[...row.groups]}:undefined);
 const recovery=readSyntheticReceipt(reportPath,row=>row.schema==="asen.p04.dual-recovery/v1"&&row.mode==="fixture-no-provider"&&row.humanConsent===false&&row.globalFull===false
   ?{state:"recorded",blocked:row.status==="BLOCKED",supervisorTerminated:row.failure==="supervisor-terminated",
    sigterm:row.terminationSignal==="SIGTERM",ownerKilled:row.ownerKilled===true,groupsStopped:row.groupsStopped===true}
   :undefined);
 return {schema:"asen.p04.cancel-failure/v1",syntheticOnly:true,exited,shutdownUnverified,ready,recovery};
}
if(process.argv[2]==="--diagnostics-self-test"){
 const sandbox=mkdtempSync(join(tmpdir(),"p04-cancel-diagnostics-"));
 try{
  const readyPath=join(sandbox,"ready.json"),reportPath=join(sandbox,"report.json"),artifact=join(sandbox,"artifact.json");
  assert.equal(cancellationEvidence(readyPath,reportPath,{exited:false,shutdownUnverified:true}).ready.state,"missing");
  writeFileSync(readyPath,JSON.stringify({host:12,groups:[34,56],raw:"not for upload"}));
  writeFileSync(reportPath,JSON.stringify({schema:"asen.p04.dual-recovery/v1",mode:"fixture-no-provider",humanConsent:false,globalFull:false,status:"BLOCKED",failure:"supervisor-terminated",terminationSignal:"SIGTERM",ownerKilled:true,groupsStopped:false,debug:"not for upload"}));
  const evidence=cancellationEvidence(readyPath,reportPath,{exited:true,shutdownUnverified:false});
  assert.deepEqual(evidence.ready,{state:"recorded",host:12,groups:[34,56]});
  assert.deepEqual(evidence.recovery,{state:"recorded",blocked:true,supervisorTerminated:true,sigterm:true,ownerKilled:true,groupsStopped:false});
  publishReceipt(artifact,evidence);
  assert.doesNotMatch(readFileSync(artifact,"utf8"),/raw|debug|not for upload/);
  writeFileSync(reportPath,"x".repeat(16385));
  assert.equal(cancellationEvidence(readyPath,reportPath,{exited:true,shutdownUnverified:false}).recovery.state,"invalid");
  console.log("P04 cancel diagnostics: allowlist, absent and oversized controls verified");
 }finally{rmSync(sandbox,{recursive:true,force:true});}
 process.exit(0);
}
const dir=mkdtempSync(join(tmpdir(),"p04-cancel-test-"));
const ready=join(dir,"ready.json"),report=join(dir,"report.json");
const child=spawn(process.execPath,["--import","tsx","scripts/p04-two-real-writers.mjs"],{env:{...process.env,P04_DUAL_REAL:"0",P04_DUAL_CANCEL_READY:ready,ASEN_P04_DUAL_REPORT:report},stdio:"ignore"});
let exited=false,shutdownUnverified=false,verified=false;
const closed=new Promise(resolve=>{
 child.once("close",(code,signal)=>{exited=true;resolve({code,signal});});
 // Un fallo al señalar un proceso ya iniciado no demuestra que haya terminado.
 child.on("error",()=>{if(child.pid===undefined){exited=true;resolve({code:null,signal:null});}});
});
// La cancelación debe terminar o fallar con diagnóstico, nunca dejar colgado el banco.
const waitClosed=async ms=>{
 let timer;
 try{return await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(()=>resolve(undefined),ms);})]);}
 finally{clearTimeout(timer);}
};
const shutdown=async()=>{
 const result=await waitClosed(30000);
 if(result!==undefined)return result;
 // Solo se señala al supervisor propio; no se confunde el cierre forzado con PASS.
 shutdownUnverified=true;
 try{if(!exited)child.kill("SIGKILL");}catch{/* El plazo posterior sigue siendo obligatorio. */}
 const forced=await waitClosed(5000);
 if(forced===undefined)child.unref();
 throw Error(forced===undefined?"P04 cancelación: supervisor sin cierre tras SIGKILL":"P04 cancelación: supervisor excedió el plazo; cierre forzado, limpieza no acreditada");
};
const live=async pid=>{
 const output=await boundedP04Probe(["-eo","pid=,pgid=,stat="]);
 assert.notEqual(output,undefined,"P04: consulta de proceso no verificada");
 return output.trim().split("\n").some(line=>{const [p,g,state]=line.trim().split(/\s+/u);return (Number(p)===pid||Number(g)===pid)&&!state.startsWith("Z");});
};
try{
 const deadline=performance.now()+P04_CANCEL_READY_WINDOW_MS;
 while(!existsSync(ready)&&!exited&&performance.now()<deadline)await pause(50);
 assert.ok(existsSync(ready)&&!exited&&performance.now()<deadline,"P04: acuse de preparación ausente o fuera de plazo");
 const {host,groups}=JSON.parse(readFileSync(ready,"utf8"));assert.equal(groups.length,2);assert.ok(Number.isSafeInteger(host)&&host>1&&groups.every(x=>Number.isSafeInteger(x)&&x>1));
 assert.ok((await Promise.all([host,...groups].map(live))).every(Boolean));
 assert.ok(child.kill("SIGTERM"));const result=await shutdown();assert.deepEqual(result,{code:1,signal:null});
 const receipt=JSON.parse(readFileSync(report,"utf8"));assert.equal(receipt.status,"BLOCKED");assert.equal(receipt.failure,"supervisor-terminated");assert.equal(receipt.terminationSignal,"SIGTERM");assert.equal(receipt.groupsStopped,true);assert.equal(receipt.ownerKilled,true);
 assert.ok((await Promise.all([host,...groups].map(live))).every(value=>value===false));
 verified=true;
 console.log("P04 cancelación SIGTERM tras dos acuses: host y grupos cerrados, recibo BLOCKED");
}finally{
 try{if(!exited&&!shutdownUnverified){child.kill("SIGTERM");await shutdown();}}
 finally{
  if(verified&&exited&&!shutdownUnverified)rmSync(dir,{recursive:true,force:true});
  else {
   const destination=process.env.P04_CANCEL_DIAGNOSTICS;
   if(destination){
    try{
     if(resolve(destination)!==destination)throw Error("ruta no absoluta");
     mkdirSync(dirname(destination),{recursive:true,mode:0o700});
     publishReceipt(destination,cancellationEvidence(ready,report,{exited,shutdownUnverified}));
     console.error("P04 cancelación: diagnóstico sintético filtrado publicado");
    }catch{console.error("P04 cancelación: no se pudo publicar el diagnóstico sintético filtrado");}
   }
   console.error("P04 cancelación: verificación no superada; se conservan los recibos locales del banco");
  }
 }
}
