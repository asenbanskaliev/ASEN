import {lstat} from "node:fs/promises";
import type {BigIntStats} from "node:fs";
import path from "node:path";
import {readBoundedOrdinaryFile} from "../../io/bounded-file.js";
import type {MemoryStore} from "../../memory/types.js";
import {parseHistoryStore} from "../lifecycle/history-store.js";
import {parseUsageFile} from "../lifecycle/usage-store.js";
import {projectNocturnoSessionUsage} from "./nocturno-session-panel.js";
import type {NocturnoDataFacts} from "./nocturno-data-page.js";

type Scope=Readonly<{projectId:string;sessionId:string}>;
type SnapshotInput=Readonly<{
 home:string;scope:Scope;memory?:Readonly<Scope&{store:Pick<MemoryStore,"countProject">}>|undefined;
 entries?:readonly unknown[]|undefined;current?:()=>boolean;
}>;
const HISTORY_LIMIT=8*1024*1024;
const USAGE_LIMIT=64*1024;
const same=(a:BigIntStats,b:BigIntStats)=>a.dev===b.dev&&a.ino===b.ino&&a.birthtimeNs===b.birthtimeNs;
const privateMode=(meta:BigIntStats)=>process.platform==="win32"||(meta.mode&0o077n)===0n;
const sameVersion=(a:BigIntStats,b:BigIntStats)=>same(a,b)&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.size===b.size&&a.mode===b.mode;

async function directoryChain(dir:string):Promise<readonly BigIntStats[]>{
 const parts:string[]=[];
 for(let current=dir;;current=path.dirname(current)){
  parts.push(current);
  if(current===path.dirname(current))break;
 }
 const chain:BigIntStats[]=[];
 for(const current of parts.reverse()){
  const info=await lstat(current,{bigint:true});
  if(!info.isDirectory()||info.isSymbolicLink())throw Error("Directorio de datos enlazado o no válido");
  chain.push(info);
 }
 return chain;
}

/** Esta lectura no invoca el reparador de permisos de los comandos
 * tradicionales. Un archivo ausente, cambiante o no privado no es «vacío». */
async function readObservation(home:string,name:"history.json"|"usage.json",ceiling:number):Promise<string|undefined>{
 if(!path.isAbsolute(home))return undefined;
 const dir=path.join(home,".asen"),file=path.join(dir,name);
 try{
  const chain=await directoryChain(dir),directory=chain.at(-1);
  if(!directory||!privateMode(directory))return undefined;
  const before=await lstat(file,{bigint:true});
  if(!before.isFile()||before.isSymbolicLink()||!privateMode(before)||before.nlink!==1n||
    before.size>BigInt(ceiling)||before.size===0n)return undefined;
  const bytes=await readBoundedOrdinaryFile(file,Number(before.size));
  const later=await directoryChain(dir),after=await lstat(file,{bigint:true});
  if(chain.length!==later.length||!chain.every((entry,index)=>same(entry,later[index]!))||
    !privateMode(later.at(-1)!)||!after.isFile()||after.isSymbolicLink()||after.nlink!==1n||
    !sameVersion(before,after)||BigInt(bytes.length)!==before.size)return undefined;
  return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 }catch{return undefined;}
}

function parseObserved<T>(raw:string|undefined,parser:(s:string)=>T):T|undefined{
 try{return raw===undefined?undefined:parser(raw);}catch{return undefined;}
}

/** Obtiene una instantánea acotada; el visor sólo recibe escalares, nunca el
 * contenido de un diario. No crea archivo, conexión de memoria ni bloqueo. */
export async function observeNocturnoData(input:SnapshotInput):Promise<NocturnoDataFacts>{
 const {home,scope}=input;
 const current=()=>{try{return input.current?.()??true;}catch{return false;}};
 if(!scope.projectId||!scope.sessionId||!current())return {};
 const [historyRaw,usageRaw]=await Promise.all([
  readObservation(home,"history.json",HISTORY_LIMIT),readObservation(home,"usage.json",USAGE_LIMIT),
 ]);
 if(!current())return {};
 const history=parseObserved(historyRaw,parseHistoryStore),usage=parseObserved(usageRaw,parseUsageFile);
 const memory=input.memory;
 let counts:NocturnoDataFacts["memory"];
 if(memory?.projectId===scope.projectId&&memory.sessionId===scope.sessionId){
  try{
   const value=memory.store.countProject?.(scope.projectId);
   if(value&&Number.isSafeInteger(value.observations)&&value.observations>=0&&Number.isSafeInteger(value.summaries)&&value.summaries>=0)
    counts={observations:value.observations,summaries:value.summaries};
  }catch{/* La fuente no se pudo observar. */}
 }
 let sessionUsage:NocturnoDataFacts["sessionUsage"];
 try{sessionUsage=projectNocturnoSessionUsage(input.entries);}catch{/* No hay medición válida de sesión. */}
 if(!current())return {};
 return {
  ...(history?{history:{entries:history.entries.filter(entry=>entry.projectId===scope.projectId).length,
    retention:history.policy.maxEntries,enabled:history.policy.enabled}}:{}),
  ...(usage?{localUsage:{counters:usage.snapshot,consentEnabled:usage.telemetryConsent?.enabled??false}}:{}),
  ...(counts?{memory:counts}:{}),
  ...(sessionUsage?{sessionUsage}:{}),
 };
}
