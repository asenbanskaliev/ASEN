import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {boundedP04Probe} from "../scripts/p04-dual-cleanup.mjs";
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as pause} from "node:timers/promises";
assert.ok(!process.env.NVIDIA_API_KEY&&process.env.P04_DUAL_REAL!=="1");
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
 const deadline=performance.now()+60000;while(!existsSync(ready)&&!exited&&performance.now()<deadline)await pause(50);
 assert.ok(existsSync(ready)&&!exited);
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
  else console.error("P04 cancelación: verificación no superada; se conservan los recibos del banco en "+dir);
 }
}
