import {execFile} from "node:child_process";
import {accessSync,constants,lstatSync,realpathSync,statSync} from "node:fs";
import {basename,delimiter,dirname,isAbsolute,join} from "node:path";

// La preparación tiene diez consultas Git acotadas (incluye la comprobación
// inicial) más margen local. La espera del test cubre también toda la admisión.
export const P04_ADMISSION_WINDOW_MS=90_000;
export const P04_CANCEL_READY_WINDOW_MS=P04_ADMISSION_WINDOW_MS+110_000;

export function resolveP04Python(pathEnv){
 for(const directory of (pathEnv??"").split(delimiter)){
  if(!isAbsolute(directory))continue; // No buscar en el worktree ni en el cwd.
  const executable=join(directory,"python3");
  try{
   if(!statSync(executable).isFile())continue;
   accessSync(executable,constants.X_OK);
   return executable;
  }catch{/* Seguir el orden PATH sin ejecutar candidatos para probarlos. */}
 }
 throw Error("P04: falta un Python 3 ejecutable en PATH absoluto");
}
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
// El plazo cancela solo el proceso propio de consulta, nunca el PID consultado.
function boundedP04Command(command,args,options,timeout,execute){
 return new Promise(resolve=>{
  let settled=false,timer,child;
  const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value);};
  try{
   child=execute(command,args,{...options,encoding:"utf8",maxBuffer:1024*1024},(error,stdout)=>finish(error?undefined:stdout));
   if(!settled)timer=setTimeout(()=>{finish(undefined);try{child.kill("SIGKILL");}catch{}child.stdout?.destroy();child.stderr?.destroy();child.unref();},timeout);
  }catch{finish(undefined);}
 });
}

export function boundedP04Probe(args,timeout=3000,execute=execFile){return boundedP04Command("ps",args,{},timeout,execute);}
// Git solo sobre la carpeta explícita con entorno aislado; un error o plazo vencido no acredita estado.
export function boundedP04Git(cwd,args,env,timeout=10000,execute=execFile){return boundedP04Command("git",["-C",cwd,...args],{env},timeout,execute);}

/** Los recibos no pueden compartir destino a través de un directorio enlazado. */
export function assertDistinctP04Receipts(report,ready){
 const canonical=path=>join(realpathSync(dirname(path)),basename(path));
 if(canonical(report)===canonical(ready))throw Error("P04: los recibos deben tener destinos distintos");
 assertUnusedP04Report(ready);
}

/** Un error de señal no demuestra la salida de un proceso ya iniciado. */
export function observeP04HostExit(host){
 let exited=false,signal=null,error;
 const closed=new Promise(resolve=>{
  host.once("exit",(_code,actualSignal)=>{signal=actualSignal;exited=true;resolve();});
  host.on("error",cause=>{error??=cause;if(host.pid===undefined){exited=true;resolve();}});
 });
 return {closed,get exited(){return exited;},get signal(){return signal;},get error(){return error;}};
}
