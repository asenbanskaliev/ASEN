import {randomUUID} from "node:crypto";
import {closeSync,lstatSync,mkdirSync,openSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {basename,dirname,join} from "node:path";
import {withExclusiveFileLock} from "../../io/exclusive-file-lock.js";

type PersistenceOptions=Readonly<{guard?:()=>void;signal?:AbortSignal|undefined}>;

/** Transacción breve entre anfitriones Pi. El valor base se lee sólo después
 * de adquirir el mismo candado que usan todos los guardados de ese archivo. */
export async function changeT11VisualFile<T extends object>(
 file:string,read:()=>T,change:(current:T)=>T,options:PersistenceOptions={},
):Promise<T>{
 const dir=dirname(file);
 const guard=()=>{
  options.guard?.();
  if(options.signal?.aborted)throw new DOMException("Guardado visual cancelado","AbortError");
 };
 const assertSafe=()=>{
  const parent=lstatSync(dir);
  if(parent.isSymbolicLink()||!parent.isDirectory())throw Error("Directorio visual no seguro");
  const target=lstatSync(file,{throwIfNoEntry:false});
  if(target&&(target.isSymbolicLink()||!target.isFile()))throw Error("Archivo visual no seguro");
 };
 guard();mkdirSync(dir,{recursive:true,mode:0o700});assertSafe();
 return withExclusiveFileLock(file,async()=>{
  guard();assertSafe();
  const next=change(read());
  const temporary=join(dir,"."+basename(file)+"-"+randomUUID()+".tmp");
  let fd:number|undefined;
  try{
   fd=openSync(temporary,"wx",0o600);
   writeFileSync(fd,JSON.stringify({schema:1,...next})+"\n","utf8");
   closeSync(fd);fd=undefined;
   // No ceder el event loop entre comprobar ámbito y publicar.
   guard();renameSync(temporary,file);
   return next;
  }finally{if(fd!==undefined)closeSync(fd);rmSync(temporary,{force:true});}
 // Nunca quitar un nombre de candado obsoleto tras una comprobación separada:
 // otro proceso podría haber publicado un dueño nuevo entre ambas operaciones.
 },5000,options.signal,{recoverStale:false});
}
