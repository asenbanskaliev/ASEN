import {execFile} from "node:child_process";
import {lstatSync} from "node:fs";
/** Solo para el banco de pruebas P04: conservar propiedad de limpieza aunque falle el acuse. */
export function registerP04Child(verified,acknowledged,path,receipt,publish){
 if(verified.has(path)||acknowledged.has(path))throw Error("P04 registro duplicado");
 verified.set(path,receipt);
 publish(receipt);
 acknowledged.add(path);
}
/** Una consulta fallida nunca acredita que el grupo desapareció. */
export function possiblyLiveGroup(pid,probe){
 try{return probe(pid)!==false;}catch{return true;}
}

/** Observación acotada de todos los grupos; errores no acreditan ausencia. */
export async function waitP04GroupsGone(groups,deadline,probe,now=()=>performance.now(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 while(now()<deadline){
  let gone=true;
  for(const pid of groups){const remaining=Math.floor(deadline-now());if(remaining<=0)return false;
   try{if(await probe(pid,Math.min(remaining,3000))!==false)gone=false;}catch{gone=false;}
  }
  if(now()>=deadline)return false;
  if(gone)return true;
  const remaining=deadline-now();if(remaining<=0)return false;await sleep(Math.min(50,remaining));
 }
 return false;
}

export function assertUnusedP04Report(path){
 try{lstatSync(path);}catch(error){if(error?.code==="ENOENT")return;throw error;}
 throw Error("P04: elegir una ruta de recibo no utilizada");
}
// Solo ejecutar ps; el plazo mata el proceso de consulta, nunca el PID consultado.
export function boundedP04Probe(args,timeout=3000,execute=execFile){
 return new Promise(resolve=>{
  let settled=false,timer,child;
  const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value);};
  try{
   child=execute("ps",args,{encoding:"utf8",maxBuffer:1024*1024},(error,stdout)=>finish(error?undefined:stdout));
   if(!settled)timer=setTimeout(()=>{finish(undefined);try{child.kill("SIGKILL");}catch{}child.stdout?.destroy();child.stderr?.destroy();child.unref();},timeout);
  }catch{finish(undefined);}
 });
}
