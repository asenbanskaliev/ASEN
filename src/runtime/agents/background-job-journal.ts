import {closeSync,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,readSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {constants} from "node:fs";
import {dirname} from "node:path";
import type {BackgroundJobSnapshot} from "./background-jobs.js";

export interface BackgroundJobJournalEntry extends BackgroundJobSnapshot{
 readonly recoveredAt:string;readonly resumable:false;
 readonly authorizationId?:string;readonly operationDigest?:string;readonly originalJobId?:string;
 readonly expectedHead?:string;readonly allowedPaths?:readonly string[];readonly authorizationExpiresAt?:string;
}
const MAX_JOURNAL_BYTES=2*1024*1024,MAX_ENTRIES=500,MAX_TAIL_LINES=200,MAX_LINE_CHARS=10_000;
// En Windows, renombrar sobre un destino que otro proceso mantiene abierto de
// forma momentánea puede devolver EPERM/EACCES/EBUSY aunque el bloqueo propio ya
// esté tomado: los lectores no participan del bloqueo del diario. Se reintenta
// con el mismo esquema acotado que src/io/atomic-write.ts en lugar de fallar la
// escritura durable.
const WINDOWS_RENAME_RETRY_DELAYS_MS=[10,20,40,80,160,320] as const;
const renameWaitCell=new Int32Array(new SharedArrayBuffer(4));
function commitTemporaryFileSync(temporary:string,destination:string):void{
 for(let attempt=0;;attempt+=1){
  try{renameSync(temporary,destination);return;}
  catch(error){
   const code=(error as NodeJS.ErrnoException).code,delay=WINDOWS_RENAME_RETRY_DELAYS_MS[attempt];
   if(process.platform!=="win32"||delay===undefined||(code!=="EPERM"&&code!=="EACCES"&&code!=="EBUSY"))throw error;
   Atomics.wait(renameWaitCell,0,0,delay);
  }
 }
}
function privatePath(file:string):void{
 const parent=dirname(file);mkdirSync(parent,{recursive:true,mode:0o700});const directory=lstatSync(parent);
 if(!directory.isDirectory()||directory.isSymbolicLink()||(process.platform!=="win32"&&(directory.mode&0o077)!==0))throw new Error("Background journal directory is not private and safe");
 try{const target=lstatSync(file);if(!target.isFile()||target.isSymbolicLink()||(process.platform!=="win32"&&(target.mode&0o077)!==0))throw new Error("Background journal file is not private and safe");}
 catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
}
function validateRows(value:unknown):BackgroundJobJournalEntry[]{
 if(!Array.isArray(value)||value.length>MAX_ENTRIES)throw new Error("Background job journal is corrupt or exceeds its retention bound");
 const seen=new Set<string>();
 for(const row of value){
  if(!row||typeof row!=="object")throw new Error("Background job journal entry is malformed");
  const entry=row as BackgroundJobJournalEntry;
  if(typeof entry.id!=="string"||!entry.id||entry.id.length>256||seen.has(entry.id)||typeof entry.sessionId!=="string"||!entry.sessionId||entry.sessionId.length>256||typeof entry.projectId!=="string"||!entry.projectId||entry.projectId.length>4096||typeof entry.command!=="string"||entry.command.length>16_384||!(["background","monitor"].includes(entry.mode))||!(["running","completed","failed","stopped","timed_out","flooded","interrupted"].includes(entry.state))||typeof entry.createdAt!=="string"||!Number.isFinite(Date.parse(entry.createdAt))||typeof entry.updatedAt!=="string"||!Number.isFinite(Date.parse(entry.updatedAt))||!(entry.exitCode===null||Number.isInteger(entry.exitCode))||!Number.isSafeInteger(entry.eventCount)||entry.eventCount<0||!Array.isArray(entry.tail)||entry.tail.length>MAX_TAIL_LINES||entry.tail.some(line=>typeof line!=="string"||line.length>MAX_LINE_CHARS)||typeof entry.recoveredAt!=="string"||!Number.isFinite(Date.parse(entry.recoveredAt))||entry.resumable!==false||(entry.deliveryState!==undefined&&entry.deliveryState!=="pending"&&entry.deliveryState!=="enqueued")||(entry.deliveryError!==undefined&&(typeof entry.deliveryError!=="string"||entry.deliveryError.length>500)))throw new Error("Background job journal entry is malformed");
  if((entry.authorizationId!==undefined&&(typeof entry.authorizationId!=="string"||!entry.authorizationId))||(entry.operationDigest!==undefined&&!/^[0-9a-f]{64}$/u.test(entry.operationDigest))||(entry.originalJobId!==undefined&&(typeof entry.originalJobId!=="string"||!entry.originalJobId))||(entry.expectedHead!==undefined&&!/^[0-9a-f]{40,64}$/u.test(entry.expectedHead))||(entry.allowedPaths!==undefined&&(!Array.isArray(entry.allowedPaths)||entry.allowedPaths.some(path=>typeof path!=="string"||!path)))||(entry.authorizationExpiresAt!==undefined&&!Number.isFinite(Date.parse(entry.authorizationExpiresAt)))||(entry.args!==undefined&&(!Array.isArray(entry.args)||entry.args.length>256||entry.args.some(arg=>typeof arg!=="string"||arg.length>16_384)))||(entry.cwd!==undefined&&(typeof entry.cwd!=="string"||!entry.cwd||entry.cwd.length>4096)))throw new Error("Background retry binding is malformed");
  seen.add(entry.id);
 }
 return value as BackgroundJobJournalEntry[];
}
export class BackgroundJobJournal{
 constructor(private readonly file:string){if(typeof file!=="string"||!file)throw new Error("Background journal path is invalid");}
 load(sessionId:string,projectId?:string):readonly BackgroundJobJournalEntry[]{
  if(typeof sessionId!=="string"||!sessionId)throw new Error("Background journal session is invalid");
  const rows=this.readAll(),recoveredAt=new Date().toISOString();
  return Object.freeze(rows.filter(row=>row.sessionId===sessionId&&(projectId===undefined||row.projectId===projectId)).map(row=>Object.freeze({...row,state:row.state==="running"?"interrupted":row.state,recoveredAt,resumable:false as const})));
 }
 record(snapshot:BackgroundJobSnapshot):void{
  this.withExclusiveLock(()=>{
   privatePath(this.file);
   const rows=this.readAll(),previous=rows.find(row=>row.id===snapshot.id);
   if(previous){
    // A job identity is immutable across processes. Never let a stale child
    // replace a claimed/stopped/terminal row or erase a delivery receipt.
    const bindingMatches=previous.authorizationId===snapshot.authorizationId&&
     previous.operationDigest===snapshot.operationDigest&&previous.originalJobId===snapshot.originalJobId&&
     previous.expectedHead===snapshot.expectedHead&&
     JSON.stringify(previous.allowedPaths??[])===JSON.stringify(snapshot.allowedPaths??[])&&
     previous.authorizationExpiresAt===snapshot.authorizationExpiresAt;
    if(previous.sessionId!==snapshot.sessionId||previous.projectId!==snapshot.projectId||
     previous.command!==snapshot.command||previous.mode!==snapshot.mode||
     JSON.stringify(previous.args??[])!==JSON.stringify(snapshot.args??[])||
     previous.cwd!==snapshot.cwd||!bindingMatches||
     previous.deliveryState!==snapshot.deliveryState||previous.deliveryError!==snapshot.deliveryError)
     throw new Error("Background journal record conflict: immutable identity or delivery receipt changed");
    if(previous.state==="interrupted"&&previous.authorizationId){
     // The authorized retry claim is the one valid exception: it starts once
     // with the exact durable authorization, and never returns to queued.
     if(snapshot.state!=="running")throw new Error("Background journal record conflict: claimed retry is not starting");
    }else if(previous.state!=="running"||!["completed","failed","stopped","timed_out","flooded"].includes(snapshot.state)||
     previous.createdAt!==snapshot.createdAt){
     throw new Error("Background journal record conflict: stale, duplicate or nonterminal job transition");
    }
   }
   const entry={...snapshot,recoveredAt:new Date().toISOString(),resumable:false as const};
   this.writeRows([...rows.filter(row=>row.id!==snapshot.id),entry]);
  });
 }
 /** Claim an interrupted operation for a fresh, explicitly authorized attempt.
  * Never replays the old command or revives its authority. Atomic across processes.
  * A competing writer or a repeated claim fails closed.
  */
 claimInterruptedForRetry(input:{readonly sessionId:string;readonly projectId:string;readonly interruptedJobId:string;readonly newJobId:string;readonly authorizedCommand:string;readonly authorizationId:string;readonly operationDigest:string;readonly expectedHead:string;readonly allowedPaths:readonly string[];readonly authorizationExpiresAt:string}):BackgroundJobJournalEntry{
  const {sessionId,projectId,interruptedJobId,newJobId,authorizedCommand,authorizationId,operationDigest,expectedHead,allowedPaths,authorizationExpiresAt}=input;
  if([sessionId,projectId,interruptedJobId,newJobId,authorizedCommand,authorizationId,authorizationExpiresAt].some(value=>typeof value!=="string"||!value.trim())||interruptedJobId===newJobId||newJobId.length>256||authorizedCommand.length>16_384||!/^[0-9a-f]{64}$/u.test(operationDigest)||!/^[0-9a-f]{40,64}$/u.test(expectedHead)||!Array.isArray(allowedPaths)||!allowedPaths.length||allowedPaths.some(path=>typeof path!=="string"||!path)||!Number.isFinite(Date.parse(authorizationExpiresAt))||Date.parse(authorizationExpiresAt)<=Date.now())throw new Error("Retry requires a fresh, unexpired authorization bound to this operation");
  return this.withExclusiveLock(()=>{
   const rows=this.readAll(),previous=rows.find(row=>row.id===interruptedJobId);
   if(!previous||previous.sessionId!==sessionId||previous.projectId!==projectId||!(previous.state==="running"||previous.state==="interrupted"))throw new Error("Interrupted operation is not available for retry");
   if(rows.some(row=>row.id===newJobId||row.authorizationId===authorizationId))throw new Error("Retry conflict: job or authorization already consumed");
   const rootOperationId=previous.originalJobId??previous.id;
   if(rows.some(row=>row.originalJobId===rootOperationId))throw new Error("Retry blocked: an earlier attempt has an uncertain outcome; do not replay it");
   // Persist before dispatch. A crash after this point is deliberately blocked:
   // a generic command cannot prove whether its side effects ran.
   const now=new Date().toISOString();
   const claim:BackgroundJobJournalEntry={id:newJobId,sessionId,projectId,command:authorizedCommand,mode:previous.mode,...(previous.args?{args:Object.freeze([...previous.args])}:{}),...(previous.cwd?{cwd:previous.cwd}:{}),state:"interrupted",createdAt:now,updatedAt:now,exitCode:null,eventCount:0,tail:[],recoveredAt:now,resumable:false,authorizationId,operationDigest,originalJobId:rootOperationId,expectedHead,allowedPaths:Object.freeze([...allowedPaths]),authorizationExpiresAt};
   const updated=rows.map(row=>row.id===interruptedJobId?{...row,state:"stopped" as const,updatedAt:now}:row);
   updated.push(claim);
   const serialized=JSON.stringify(validateRows(updated))+"\n";
   if(Buffer.byteLength(serialized)>MAX_JOURNAL_BYTES)throw new Error("Retry journal exceeds retention bound");
   privatePath(this.file);const temporary=`${this.file}.tmp-${process.pid}-${randomUUID()}`;let fd:number|undefined;
   try{fd=openSync(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);writeFileSync(fd,serialized,{encoding:"utf8"});fsyncSync(fd);closeSync(fd);fd=undefined;commitTemporaryFileSync(temporary,this.file);}catch(error){if(fd!==undefined)try{closeSync(fd);}catch{}try{unlinkSync(temporary);}catch{}throw error;}
   return Object.freeze(claim);
  });
 }
 /** Persist an enqueue attempt for a recovered job without changing its ownership. */
 updateDeliveryState(id:string,sessionId:string,projectId:string,state:"pending"|"enqueued",error?:string,expected?:BackgroundJobSnapshot):BackgroundJobJournalEntry{
  if(typeof id!=="string"||!id||typeof sessionId!=="string"||!sessionId||typeof projectId!=="string"||!projectId||!(state==="pending"||state==="enqueued")||(error!==undefined&&(typeof error!=="string"||error.length>500)))throw new Error("Background delivery identity is invalid");
  let updated:BackgroundJobJournalEntry|undefined;
  this.withExclusiveLock(()=>{
   const rows=this.readAll(),index=rows.findIndex(row=>row.id===id),current=rows[index];
   if(!current||current.sessionId!==sessionId||current.projectId!==projectId)throw new Error("Background job does not belong to the requested scope");
   if(current.state==="running")throw new Error("Cannot deliver a running job result");
   if(current.state==="interrupted")throw new Error("Cannot deliver an interrupted job result");
   // A live process must never overwrite a newer terminal result or a delivery
   // state committed by another Pi process. This compare-and-set shares the
   // journal lock with the update and changes only delivery metadata.
   if(expected&&(current.state!==expected.state||current.updatedAt!==expected.updatedAt||
    current.command!==expected.command||current.mode!==expected.mode||
    current.exitCode!==expected.exitCode||current.eventCount!==expected.eventCount||
    current.cwd!==expected.cwd||JSON.stringify(current.args??[])!==JSON.stringify(expected.args??[])||
    JSON.stringify(current.tail)!==JSON.stringify(expected.tail)||
    current.deliveryState!==expected.deliveryState||current.deliveryError!==expected.deliveryError))
    throw new Error("Background job delivery conflict: persisted result or delivery state changed");
   updated={...current,deliveryState:state,...(state==="pending"&&error?{deliveryError:error}:{})};
   if(state==="enqueued"||!error)delete (updated as {deliveryError?:string}).deliveryError;
   rows[index]=updated;this.writeRows(rows);
  });
  return updated!;
 }
 private writeRows(rows:BackgroundJobJournalEntry[]):void{
  const perSession=new Map<string,BackgroundJobJournalEntry[]>();for(const row of rows){const entries=perSession.get(row.sessionId)??[];entries.push(row);perSession.set(row.sessionId,entries);}
  const retained=[...perSession.values()].flatMap(entries=>{
   const protectedRows=entries.filter(row=>row.authorizationId!==undefined||row.state==="running"||row.state==="interrupted"),ordinary=entries.filter(row=>row.authorizationId===undefined&&row.state!=="running"&&row.state!=="interrupted").sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt));
   if(protectedRows.length>MAX_ENTRIES)throw new Error("Background unresolved operation ledger reached its safe retention limit");
   return [...ordinary.slice(-Math.max(0,100-protectedRows.length)),...protectedRows];
  });
  const protectedRows=retained.filter(row=>row.authorizationId!==undefined||row.state==="running"||row.state==="interrupted"),ordinary=retained.filter(row=>row.authorizationId===undefined&&row.state!=="running"&&row.state!=="interrupted").sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt));
  if(protectedRows.length>MAX_ENTRIES)throw new Error("Background unresolved operation ledger reached its safe retention limit");
  const bounded=[...ordinary.slice(-Math.max(0,MAX_ENTRIES-protectedRows.length)),...protectedRows].sort((a,b)=>a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0),serialized=JSON.stringify(bounded)+"\n";if(Buffer.byteLength(serialized)>MAX_JOURNAL_BYTES)throw new Error("Background job journal exceeds its byte limit");
  const temporary=`${this.file}.tmp-${process.pid}-${randomUUID()}`;let fd:number|undefined;
  try{
   fd=openSync(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);writeFileSync(fd,serialized,{encoding:"utf8"});fsyncSync(fd);closeSync(fd);fd=undefined;commitTemporaryFileSync(temporary,this.file);
   try{const dirFd=openSync(dirname(this.file),constants.O_RDONLY);try{fsyncSync(dirFd);}finally{closeSync(dirFd);}}catch{/* Some platforms do not support syncing directories; file data is already flushed. */}
  }catch(error){if(fd!==undefined)try{closeSync(fd);}catch{}try{unlinkSync(temporary);}catch{}throw error;}
 }
 private readAll():BackgroundJobJournalEntry[]{
  privatePath(this.file);let fd:number;try{fd=openSync(this.file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return [];throw error;}
  let raw:Buffer;try{const stat=fstatSync(fd);if(!stat.isFile()||(process.platform!=="win32"&&(stat.mode&0o077)!==0))throw new Error("Background journal file is not private and safe");if(stat.size>MAX_JOURNAL_BYTES)throw new Error("Background job journal exceeds its byte limit");raw=readFileSync(fd);}finally{closeSync(fd);}if(raw.byteLength>MAX_JOURNAL_BYTES)throw new Error("Background job journal exceeds its byte limit");
  let value:unknown;try{value=JSON.parse(raw.toString("utf8"));}catch{throw new Error("Background job journal is corrupt; refusing to treat it as empty");}
  return validateRows(value);
 }
 private withExclusiveLock<T>(operation:()=>T):T{
  privatePath(this.file);const lock=`${this.file}.lock`,startedAt=Date.now(),absoluteDeadline=startedAt+15_000,waitCell=new Int32Array(new SharedArrayBuffer(4));
   let inactiveDeadline=startedAt+3_000,journalIdentity:string|undefined;
   let fd:number|undefined,identity:{dev:number;ino:number}|undefined,ownedLockContents:string|undefined,permissionError:unknown;
  const ownsCurrentLock=():boolean=>{
   if(!identity)return false;
   const current=lstatSync(lock);
   if(!current.isFile()||current.isSymbolicLink()||current.dev!==identity.dev||current.ino!==identity.ino)return false;
   // En Windows, la identidad del archivo puede no distinguir un bloqueo sustituido.
   return ownedLockContents!==undefined?readFileSync(lock,"utf8")===ownedLockContents:current.size===0;
  };
  // Leer los bytes desde nuestro descriptor, no desde la ruta, para reconocer
  // una escritura parcial sin confundirla con el bloqueo de otro proceso.
  const captureOwnLock=():void=>{
   if(fd===undefined)return;
   const stat=fstatSync(fd);
   if(!stat.isFile()||stat.size>1024)return;
   const data=Buffer.alloc(stat.size);let offset=0;
   while(offset<data.length){const count=readSync(fd,data,offset,data.length-offset,offset);if(count===0)throw new Error("No se pudo leer el bloqueo propio");offset+=count;}
   ownedLockContents=data.toString("utf8");
  };
  while(fd===undefined){
   try{fd=openSync(lock,constants.O_RDWR|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);const stat=fstatSync(fd);identity={dev:stat.dev,ino:stat.ino};const lockContents=JSON.stringify({pid:process.pid,createdAt:Date.now(),nonce:randomUUID()});writeFileSync(fd,lockContents);ownedLockContents=lockContents;fsyncSync(fd);}
   catch(error){const failedToCreate=fd===undefined;if(fd!==undefined){try{captureOwnLock();}catch{ownedLockContents=undefined;}try{closeSync(fd);}catch{}fd=undefined;if(identity)try{if(ownsCurrentLock())unlinkSync(lock);}catch{/* Conservar un bloqueo ajeno o de identidad incierta. */}identity=undefined;ownedLockContents=undefined;}
    const code=(error as NodeJS.ErrnoException).code,windowsPermission=failedToCreate&&process.platform==="win32"&&code==="EPERM";
    if(!failedToCreate||code!=="EEXIST"&&!windowsPermission)throw error;
    try{const observed=lstatSync(lock);if(!observed.isFile()||observed.isSymbolicLink()||(process.platform!=="win32"&&(observed.mode&0o077)!==0))throw new Error("Background journal lock is unsafe");}
    catch(lockError){if(windowsPermission&&(lockError as NodeJS.ErrnoException).code!=="ENOENT")throw error;if((lockError as NodeJS.ErrnoException).code!=="ENOENT")throw lockError;}
    if(windowsPermission)permissionError??=error;
    // A concurrent owner may commit many short transactions before this writer
     // gets the lock. Renew the idle budget only for *observable durable journal
     // progress*; never use an untrusted lock PID as an ownership/cleanup grant.
     // An unchanged orphan expires after 3s. Even continuous file replacement
     // has a hard 15s cap, and no foreign lock is removed.
     let observedIdentity="absent";
     try{const stat=lstatSync(this.file);if(!stat.isFile()||stat.isSymbolicLink())throw new Error("Background journal is not a safe regular file");observedIdentity=`${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;}
     catch(journalError){if((journalError as NodeJS.ErrnoException).code!=="ENOENT")throw journalError;}
     if(journalIdentity!==undefined&&journalIdentity!==observedIdentity)
      inactiveDeadline=Math.min(absoluteDeadline,Date.now()+3_000);
     journalIdentity=observedIdentity;
     if(Date.now()>=absoluteDeadline||Date.now()>=inactiveDeadline){if(permissionError)throw permissionError;throw new Error("Background journal is busy; refusing a concurrent overwrite");}
     Atomics.wait(waitCell,0,0,10);
   }
  }
  try{return operation();}finally{try{closeSync(fd);}finally{try{if(ownsCurrentLock())unlinkSync(lock);}catch{/* Nunca borrar un bloqueo ajeno o de propiedad incierta. */}}}
 }
}
