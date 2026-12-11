import {isNativePartitionWriterIdentity,validNativeWriterCompletion,type NativeWriterCompletion} from "./native-writer-completion.js";
import {createHmac,randomBytes,randomUUID,timingSafeEqual} from "node:crypto";
import {open,readFile,rename} from "node:fs/promises";
import {consumePreStartRejection,snapshotAgentModelFallback,type AgentModelFallback,type AgentRequest,type AgentResult} from "../../agents/dispatcher.js";
import {atomicWriteText} from "../../io/atomic-write.js";
import {withExclusiveFileLock} from "../../io/exclusive-file-lock.js";
import {preparePrivateFile} from "../../io/private-file.js";
import {completeAgentRecord,createAgentRecord,recoverAgentLifecycleRecords,transitionAgent,type AgentLifecycleSink,type PublicAgentRecord} from "./agent-lifecycle.js";
import {sameWorkspaceIdentityPath} from "../workspace-store.js";
import {matchesIssuedSkillContext,isIssuedSkillContext} from "../../skills/context.js";
import {selectSkills} from "../../skills/registry.js";
import {isThinking} from "../lifecycle/profiles.js";

const SCHEMA="asen.agents/v1" as const,MAX_RECORDS=2000,MAX_EVENTS=20000,MAX_PROMPT=32000,MAX_OUTPUT=1_000_000,MAX_QUESTION=8000;
function throwIfCancelled(signal?:AbortSignal):void{if(signal?.aborted){const error=new Error("Agent task cancelled");error.name="AbortError";throw error;}}
type AgentRole=AgentRequest["role"];
export interface AgentTaskSpec{ id:string;role:AgentRole;prompt:string;repository:string;isolationKey:string;createdAt:string;ownerProcessId?:number;model?:string;thinking?:AgentRequest["thinking"];modelFallback?:AgentModelFallback;continuationOf?:string;dedupeKey?:string; }
export interface AgentExecutionReceipt{ id:string;ok:true;output:string;sha256:string;nativeCompletion?:NativeWriterCompletion; }
export interface AgentStateEvent{ id:string;revision:number;state:PublicAgentRecord["state"];at:string;summary?:string; }
export interface AgentStoreEntry{ record:PublicAgentRecord;request:AgentTaskSpec;events:AgentStateEvent[];result?:AgentExecutionReceipt;preStartRejection?:string; }
export interface AgentStoreFile{schema:typeof SCHEMA;revision:number;entries:AgentStoreEntry[];}
/** Question-channel state. The shared lifecycle union still models only the six original states, so "waiting" is widened inside this durable store alone. */
export type AgentStoreState=PublicAgentRecord["state"]|"waiting";
export interface AgentPendingQuestion{id:string;text:string;askedAt:number;}
type DurableAgentRecord=Omit<PublicAgentRecord,"state">&{state:AgentStoreState;pendingQuestion?:AgentPendingQuestion};
const PERSISTED_STATES:readonly string[]=["queued","running","waiting","interrupted","cancelled","failed","completed"];
const AGENT_TRANSITIONS:Record<AgentStoreState,AgentStoreState[]>={queued:["running","interrupted","cancelled","failed"],running:["waiting","interrupted","cancelled","failed","completed"],waiting:["running","cancelled","interrupted"],interrupted:["cancelled"],cancelled:[],failed:[],completed:["interrupted"]};
/** One bounded single-line question or reply; terminal sanitization belongs to the display layer. */
const isQuestionLine=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=MAX_QUESTION&&v===v.trim()&&v===v.normalize("NFC")&&!/[\u0000-\u001f\u007f-\u009f]/u.test(v);
const waitingOf=(record:PublicAgentRecord):AgentStoreState=>record.state as AgentStoreState;
function pendingQuestionValue(v:unknown):v is AgentPendingQuestion{if(!v||typeof v!=="object"||Array.isArray(v)||!exact(v,["id","text","askedAt"]))return false;// SAFETY: exact validated the complete persisted pending-question key set before the field checks below.
 const q=v as unknown as AgentPendingQuestion;return identifier(q.id)&&isQuestionLine(q.text)&&Number.isSafeInteger(q.askedAt)&&q.askedAt>0;}
/** Reads the pending-question leg through the store's own validator. Never invents one for a record that has none. */
export function pendingAgentQuestion(record:PublicAgentRecord):AgentPendingQuestion|undefined{
 const durable=record as unknown as DurableAgentRecord,question=durable.pendingQuestion;
 return question!==undefined&&pendingQuestionValue(question)?{id:question.id,text:question.text,askedAt:question.askedAt}:undefined;
}
/** Applies one lifecycle leg. Waiting legs reuse the guards transitionAgent applies because the shared lifecycle module does not model the question channel. */
function moveAgent(record:PublicAgentRecord,next:AgentStoreState,at:string,summary?:string,question?:AgentPendingQuestion):PublicAgentRecord{
 const source=waitingOf(record);
 if(source!=="waiting"&&next!=="waiting")return transitionAgent(record,next,at,summary);
 if(!AGENT_TRANSITIONS[source]?.includes(next))throw new Error("Invalid agent transition; a waiting child can only resume, be cancelled, or be interrupted for review");
 const atTime=Date.parse(at),currentTime=Date.parse(record.updatedAt);
 if(!Number.isFinite(atTime)||!Number.isFinite(currentTime))throw new Error("Invalid agent transition timestamp");
 if(atTime<currentTime)throw new Error("Agent transition is stale");
 const moved=structuredClone(record) as DurableAgentRecord;
 delete moved.pendingQuestion;
 moved.state=next;moved.updatedAt=at;
 if(summary!==undefined)moved.summary=summary;
 if(question!==undefined)moved.pendingQuestion=question;
 return moved as PublicAgentRecord;
}
const exact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const identifier=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=1024&&v===v.trim()&&v===v.normalize("NFC")&&!/[\u0000-\u001f\u007f-\u009f]/u.test(v);
function specFrom(request:AgentRequest&{dedupeKey?:string},createdAt:string,controlledWorker=false):AgentTaskSpec{
 if(!identifier(request.id)||!identifier(request.repository)||!identifier(request.isolationKey??"default")||typeof request.prompt!=="string"||!request.prompt.trim()||request.prompt.length>MAX_PROMPT||/\u0000/u.test(request.prompt)||!(["clarifier","explorer","worker","reviewer","verifier"] as unknown[]).includes(request.role))throw new Error("Invalid persistent agent request");
 const safeControlledWorker=controlledWorker&&request.role==="worker"&&!!request.candidate&&Array.isArray(request.writeSurfaces)&&request.writeSurfaces.length>0&&!!request.writerAdmission&&!request.phaseGrant;
 if(!(["clarifier","explorer","reviewer","verifier"] as unknown[]).includes(request.role)&&!safeControlledWorker||request.writeSurfaces?.length&&!safeControlledWorker||request.candidate&&!safeControlledWorker||request.writerAdmission&&!safeControlledWorker||request.phaseGrant)throw new Error("Authority-bearing agent requests cannot be serialized; create a fresh authorized dispatch");
 if(request.skillContext||request.skillPaths){
  const selected=request.skillContext&&isIssuedSkillContext(request.skillContext)?selectSkills(request.skillContext).map(skill=>skill.path):[];
  const requiredPhase=request.role==="worker"?"apply":{explorer:"explore",reviewer:"adversarial-review",verifier:"verify"}[request.role as "explorer"|"reviewer"|"verifier"];
  if(!request.skillContext||!request.skillPaths||!isIssuedSkillContext(request.skillContext)||request.skillContext.phase!==requiredPhase||request.expectedPhase!==undefined&&request.expectedPhase!==requiredPhase||!matchesIssuedSkillContext(request.skillContext,request.id,request.repository,safeControlledWorker?request.candidate:undefined)||request.skillPaths.length!==selected.length||request.skillPaths.some((path,index)=>path!==selected[index]))throw new Error("Only exact authorized skill selections may be serialized");
 }
 if(request.model!==undefined&&(typeof request.model!=="string"||!identifier(request.model)))throw new Error("Invalid persistent agent model");
 if(request.thinking!==undefined&&!isThinking(request.thinking))throw new Error("Invalid persistent agent thinking level");
 const {model,thinking,dedupeKey}=request,modelFallback=snapshotAgentModelFallback(request.modelFallback);
 if(dedupeKey!==undefined&&(request.role!=="explorer"||request.parentId||controlledWorker||!/^[0-9a-f]{64}$/u.test(dedupeKey)))
  throw new Error("Only fresh, unaffiliated explorer work may be coalesced");
 return {id:request.id,role:request.role,prompt:request.prompt,repository:request.repository,isolationKey:request.isolationKey??"default",createdAt,ownerProcessId:process.pid,...(model?{model}:{}),...(thinking?{thinking}:{}),...(modelFallback?{modelFallback}:{}),...(request.parentId?{continuationOf:request.parentId}:{}),...(dedupeKey?{dedupeKey}:{})};
}
function specValue(v:unknown):v is AgentTaskSpec{
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 const keys=["id","role","prompt","repository","isolationKey","createdAt",...(Object.hasOwn(v,"ownerProcessId")?["ownerProcessId"]:[]),...(Object.hasOwn(v,"model")?["model"]:[]),...(Object.hasOwn(v,"thinking")?["thinking"]:[]),...(Object.hasOwn(v,"modelFallback")?["modelFallback"]:[]),...(Object.hasOwn(v,"continuationOf")?["continuationOf"]:[]),...(Object.hasOwn(v,"dedupeKey")?["dedupeKey"]:[])];
 if(!exact(v,keys))return false;
 // SAFETY: exact validated the complete persisted task-spec key set before field validation below.
 const x=v as unknown as AgentTaskSpec;
 let fallbackValid=true;try{if(x.modelFallback!==undefined)snapshotAgentModelFallback(x.modelFallback);}catch{fallbackValid=false;}
 return fallbackValid&&identifier(x.id)&&(["clarifier","explorer","worker","reviewer","verifier"] as unknown[]).includes(x.role)&&typeof x.prompt==="string"&&x.prompt.length>0&&x.prompt.length<=MAX_PROMPT&&!/[\u0000]/u.test(x.prompt)&&identifier(x.repository)&&identifier(x.isolationKey)&&typeof x.createdAt==="string"&&Number.isFinite(Date.parse(x.createdAt))&&(x.ownerProcessId===undefined||Number.isSafeInteger(x.ownerProcessId)&&x.ownerProcessId>0)&&(x.model===undefined||identifier(x.model))&&(x.thinking===undefined||isThinking(x.thinking))&&(x.continuationOf===undefined||identifier(x.continuationOf))&&(x.dedupeKey===undefined||x.role==="explorer"&&x.continuationOf===undefined&&/^[0-9a-f]{64}$/u.test(x.dedupeKey));
}
function processIsAlive(pid:number):boolean{
 try{process.kill(pid,0);return true;}catch(error){return !!error&&typeof error==="object"&&"code" in error&&(error as NodeJS.ErrnoException).code==="EPERM";}
}
function receiptDigest(key:Buffer,entry:AgentStoreEntry,output:string,nativeCompletion?:NativeWriterCompletion):string{return createHmac("sha256",key).update(JSON.stringify([entry.record.id,entry.record.owner,entry.record.sessionId,entry.record.projectId,entry.request,output,...(nativeCompletion?[nativeCompletion]:[])])).digest("hex");}
function preStartDigest(key:Buffer,entry:AgentStoreEntry):string{return createHmac("sha256",key).update(JSON.stringify(["asen.continuation.pre-start/v1",entry.request,entry.record,entry.events])).digest("hex");}
function unusedContinuation(entry:AgentStoreEntry,key?:Buffer):boolean{
 const proof=entry.preStartRejection;
 if(!key||!entry.request.continuationOf||entry.record.role!=="explorer"||entry.record.state!=="failed"||entry.result||typeof proof!=="string"||!/^[a-f0-9]{64}$/u.test(proof))return false;
 const states=entry.events.map(event=>event.state).join(",");
 return (states==="queued,failed"||states==="queued,running,failed")&&timingSafeEqual(Buffer.from(proof,"hex"),Buffer.from(preStartDigest(key,entry),"hex"));
}
function validAgentHistory(events:AgentStateEvent[],record:PublicAgentRecord):boolean{
 for(let i=0;i<events.length;i++){const current=events[i]!;if(current.revision!==i+1||current.id!==record.id||typeof current.at!=="string"||!Number.isFinite(Date.parse(current.at)))return false;if(i===0){if(current.state!=="queued"||current.at!==record.createdAt)return false;}else{const previous=events[i-1]!;if(!AGENT_TRANSITIONS[previous.state]?.includes(current.state)||Date.parse(current.at)<Date.parse(previous.at))return false;if(previous.state==="completed"&&(current.state!=="interrupted"||current.summary!=="Unverified completion after restart; explicit review is required"))return false;}}
 const last=events.at(-1);return !!last&&last.state===record.state&&last.at===record.updatedAt&&last.summary===record.summary;
}
function entryValue(v:unknown,receiptKey?:Buffer,allowUnverifiedCompletion=false):v is AgentStoreEntry{
 if(!v||typeof v!=="object"||Array.isArray(v))return false;const keys=["record","request","events",...(Object.hasOwn(v,"result")?["result"]:[]),...(Object.hasOwn(v,"preStartRejection")?["preStartRejection"]:[])];if(!exact(v,keys))return false;
 // SAFETY: entryValue validates the complete entry shape and all nested fields before returning true.
 const x=v as unknown as AgentStoreEntry,r=x.record;if(!r||!exact(r,["id","role","owner","sessionId","projectId","state","createdAt","updatedAt",...(Object.hasOwn(r,"summary")?["summary"]:[]),...(Object.hasOwn(r,"pendingQuestion")?["pendingQuestion"]:[])])||!exact(r.owner,["kind","id"])||!specValue(x.request)||x.request.id!==r.id||x.request.role!==r.role||x.request.isolationKey!==r.sessionId||x.request.repository!==r.projectId||!Array.isArray(x.events)||x.events.length<1||x.events.length>MAX_EVENTS)return false;
 try{createAgentRecord({id:r.id,role:r.role,owner:r.owner,sessionId:r.sessionId,projectId:r.projectId,createdAt:r.createdAt});}catch{return false;}
 if(!identifier(r.id)||!PERSISTED_STATES.includes(r.state)||typeof r.updatedAt!=="string"||!Number.isFinite(Date.parse(r.updatedAt))||(r.summary!==undefined&&(typeof r.summary!=="string"||r.summary.length>MAX_OUTPUT)))return false;
 // SAFETY: the durable record projection reuses the exact key set and timestamp validated above for the pending question leg.
 const durable=r as unknown as DurableAgentRecord,question=durable.pendingQuestion;
 if(Object.hasOwn(r,"pendingQuestion")!==(durable.state==="waiting")||question!==undefined&&(durable.state!=="waiting"||!pendingQuestionValue(question)||question.askedAt>Date.parse(durable.updatedAt)))return false;
 if(x.events.some((event,i)=>!exact(event,["id","revision","state","at",...(Object.hasOwn(event,"summary")?["summary"]:[])])||event.id!==r.id||event.revision!==i+1||!PERSISTED_STATES.includes(event.state)||typeof event.at!=="string"||!Number.isFinite(Date.parse(event.at))||(event.summary!==undefined&&(typeof event.summary!=="string"||event.summary.length>MAX_OUTPUT))))return false;
 if(!validAgentHistory(x.events,r))return false;
 if(Object.hasOwn(x,"preStartRejection")&&!unusedContinuation(x,receiptKey))return false;
 if(x.result!==undefined){const result=x.result;if(!result||typeof result!=="object"||Array.isArray(result))return false;const shape=!!receiptKey&&exact(result,["id","ok","output","sha256",...(Object.hasOwn(result,"nativeCompletion")?["nativeCompletion"]:[])])&&(!Object.hasOwn(result,"nativeCompletion")||isNativePartitionWriterIdentity(r.role,r.id)&&validNativeWriterCompletion(result.nativeCompletion))&&result.id===r.id&&result.ok===true&&typeof result.output==="string"&&result.output.length<=MAX_OUTPUT&&typeof result.sha256==="string"&&/^[a-f0-9]{64}$/u.test(result.sha256);let authenticated=false;if(shape){const expected=Buffer.from(receiptDigest(receiptKey!,x,result.output,result.nativeCompletion),"hex"),actual=Buffer.from(result.sha256,"hex");authenticated=actual.length===expected.length&&timingSafeEqual(actual,expected);}if(!authenticated&&!(allowUnverifiedCompletion&&r.state==="completed"))return false;}
 if(allowUnverifiedCompletion&&r.state==="completed"&&x.events.at(-1)?.state==="completed")return true;
 return x.result===undefined?r.state!=="completed":r.state==="completed"&&x.events.at(-1)?.state==="completed";
}
export function parseAgentStore(raw:string,receiptKey?:Buffer,allowUnverifiedCompletion=false):AgentStoreFile{
 let value:unknown;try{value=JSON.parse(raw);}catch(error){throw error;}
 if(!exact(value,["schema","revision","entries"])||value.schema!==SCHEMA||!Number.isSafeInteger(value.revision)||Number(value.revision)<0||!Array.isArray(value.entries)||value.entries.length>MAX_RECORDS||!value.entries.every(entry=>entryValue(entry,receiptKey)||allowUnverifiedCompletion&&entryValue(entry,receiptKey,true)))throw new Error("Invalid ASEN agent store");
 const entries=(value.entries as unknown[]).map(rawEntry=>{const trusted=entryValue(rawEntry,receiptKey),entry=structuredClone(rawEntry) as AgentStoreEntry;if(allowUnverifiedCompletion&&!trusted){delete entry.result;}return entry;}),byId=new Map<string,AgentStoreEntry>(),continuations=new Set<string>();for(const entry of entries){if(byId.has(entry.record.id))throw new Error("Duplicate ASEN agent task id");byId.set(entry.record.id,entry);}for(const entry of entries){const parentId=entry.request.continuationOf;if(!parentId)continue;const parent=byId.get(parentId);if(!parent||parent.record.sessionId!==entry.record.sessionId||parent.record.projectId!==entry.record.projectId||parent.record.role!=="explorer"||entry.record.role!=="explorer"||(!unusedContinuation(entry,receiptKey)&&continuations.has(parentId)))throw new Error("Invalid or duplicate ASEN agent continuation");if(!unusedContinuation(entry,receiptKey))continuations.add(parentId);}
 return {schema:SCHEMA,revision:Number(value.revision),entries:entries.map(entry=>structuredClone(entry))};
}
function empty():AgentStoreFile{return {schema:SCHEMA,revision:0,entries:[]};}
async function read(file:string,receiptKey:Buffer):Promise<AgentStoreFile>{if(!await preparePrivateFile(file))return empty();return parseAgentStore(await readFile(file,"utf8"),receiptKey);}
async function openReceiptKey(path:string):Promise<Buffer>{
 const keyPath=`${path}.receipt-key`;await preparePrivateFile(keyPath,true);
 try{const handle=await open(keyPath,"wx",0o600);try{const key=randomBytes(32);await handle.writeFile(key);await handle.sync();return key;}finally{await handle.close();}}
 catch(error){if(!(error&&typeof error==="object"&&"code" in error&&(error as NodeJS.ErrnoException).code==="EEXIST"))throw error;}
 for(let attempt=0;attempt<100;attempt++){
  const key=await readFile(keyPath);if(key.length===32)return key;if(key.length!==0&&attempt===99)throw new Error("Invalid ASEN agent receipt key");
  await new Promise(resolve=>setTimeout(resolve,5));
 }
 throw new Error("Invalid ASEN agent receipt key");
}
async function write(file:string,value:AgentStoreFile):Promise<void>{await preparePrivateFile(file,true);await atomicWriteText(file,`${JSON.stringify(value)}\n`);}
// Una reapertura puede ocurrir después de un ajuste hacia atrás del reloj.
 // No deducir una hora de caída: conservar el último límite observado.
function recoveryTimestamp(record:PublicAgentRecord,observed:string):string{
 return Date.parse(observed)<Date.parse(record.updatedAt)?record.updatedAt:observed;
}
function event(record:PublicAgentRecord,revision:number):AgentStateEvent{return {id:record.id,revision,state:record.state,at:record.updatedAt,...(record.summary!==undefined?{summary:record.summary.slice(0,MAX_OUTPUT)}:{})};}
function sameIdentity(record:PublicAgentRecord,input:Omit<PublicAgentRecord,"state"|"updatedAt">):boolean{return record.id===input.id&&record.role===input.role&&record.owner.kind===input.owner.kind&&record.owner.id===input.owner.id&&record.sessionId===input.sessionId&&record.projectId===input.projectId;}

/** Durable lifecycle and queue envelope store. Only identity and request data are serialized; opaque grants are never persisted. */
export class PersistentAgentStore implements AgentLifecycleSink{
 readonly #records=new Map<string,PublicAgentRecord>();
 readonly #receiptKey:Buffer;
 private constructor(readonly path:string,private readonly now:()=>string,receiptKey:Buffer,initial:AgentStoreFile){this.#receiptKey=receiptKey;for(const entry of initial.entries)this.#records.set(entry.record.id,structuredClone(entry.record));}
 static async open(path:string,now:()=>string=()=>new Date().toISOString()):Promise<{store:PersistentAgentStore;quarantined?:string}>{
  await preparePrivateFile(path,true);const receiptKey=await openReceiptKey(path);
  // La lectura, reparación y cuarentena comparten el bloqueo de las escrituras.
  // No publicar una instantánea leída antes de que otro proceso termine.
  const {initial,quarantined}=await withExclusiveFileLock(path,async()=>{
   let initial=empty(),quarantined:string|undefined,normalized=false;
   if(await preparePrivateFile(path)){
    const raw=await readFile(path,"utf8");
    try{initial=parseAgentStore(raw,receiptKey);}catch(error){
     if(!(error instanceof SyntaxError)&&!(error instanceof Error&&error.message==="Invalid ASEN agent store"))throw error;
     try{
      initial=parseAgentStore(raw,receiptKey,true);
      for(const entry of initial.entries){
       if(entry.record.state!=="completed"||entry.result)continue;
       const recovered=recoverAgentLifecycleRecords([entry.record],recoveryTimestamp(entry.record,now()))[0]!;
       entry.record={...recovered,summary:"Unverified completion after restart; explicit review is required"};
       entry.events.push(event(entry.record,entry.events.length+1));
      }
      initial=parseAgentStore(JSON.stringify({...initial,revision:initial.revision+1}),receiptKey);
      normalized=true;
     }catch(error){
      // No convertir fallos operativos en corrupción. Solo formatos no válidos.
      if(!(error instanceof SyntaxError)&&!(error instanceof Error&&["Invalid ASEN agent store","Duplicate ASEN agent task id","Invalid or duplicate ASEN agent continuation"].includes(error.message)))throw error;
      const target=`${path}.corrupt-${Date.now()}-${randomUUID()}`;
      await rename(path,target);quarantined=target;initial=empty();
     }
    }
   }
   if(normalized)await write(path,initial);
   return {initial,quarantined};
  });
  const store=new PersistentAgentStore(path,now,receiptKey,initial);await store.#recover();return {store,...(quarantined?{quarantined}:{})};
 }
 createdAt():string{return this.now();}
 snapshot():readonly PublicAgentRecord[]{return [...this.#records.values()].map(record=>structuredClone(record));}
 async list(sessionId:string,projectId:string):Promise<readonly PublicAgentRecord[]>{const data=await read(this.path,this.#receiptKey);return data.entries.map(x=>x.record).filter(x=>x.sessionId===sessionId&&sameWorkspaceIdentityPath(x.projectId,projectId)).map(x=>structuredClone(x));}
 async history(id:string,sessionId:string,projectId:string):Promise<readonly AgentStateEvent[]>{const data=await read(this.path,this.#receiptKey),entry=data.entries.find(x=>x.record.id===id&&x.record.sessionId===sessionId&&sameWorkspaceIdentityPath(x.record.projectId,projectId));return entry?entry.events.map(x=>structuredClone(x)):[];}
 async get(id:string,sessionId:string,projectId:string):Promise<AgentStoreEntry|undefined>{const data=await read(this.path,this.#receiptKey),entry=data.entries.find(x=>x.record.id===id&&x.record.sessionId===sessionId&&sameWorkspaceIdentityPath(x.record.projectId,projectId));return entry?structuredClone(entry):undefined;}
 async #enqueue(request:AgentRequest,owner:PublicAgentRecord["owner"],signal:AbortSignal|undefined,controlledWorker:boolean):Promise<void>{
  throwIfCancelled(signal);const createdAt=this.now(),spec=specFrom(request,createdAt,controlledWorker);if(spec.continuationOf)throw new Error("Continuation tasks must use the atomic interrupted-task claim");const input={id:spec.id,role:spec.role,owner,sessionId:spec.isolationKey,projectId:spec.repository,createdAt},record=createAgentRecord(input),first=event(record,1),entry:AgentStoreEntry={record,request:spec,events:[first]};
  await this.#mutate(data=>{throwIfCancelled(signal);if(data.entries.some(x=>x.record.id===spec.id))throw new Error("Agent task id already exists");data.entries.push(entry);},signal);this.#records.set(record.id,structuredClone(record));
 }
 async enqueue(request:AgentRequest,owner:PublicAgentRecord["owner"],signal?:AbortSignal):Promise<void>{return this.#enqueue(request,owner,signal,false);}
 /** Atomically reuse the identical, unlinked read-only explorer in this session.
  * Running/queued tasks are not relaunched; interrupted tasks require review.
  */
 async enqueueAdHocExplorerOrReuse(
  request:AgentRequest&{dedupeKey:string},owner:PublicAgentRecord["owner"],signal?:AbortSignal,
 ):Promise<{id:string;reused:boolean;state:PublicAgentRecord["state"]}>{
  throwIfCancelled(signal);
  if(request.role!=="explorer"||!request.dedupeKey||request.skillContext||request.skillPaths||
     request.parentId||request.candidate||request.writeSurfaces||request.writerAdmission||request.phaseGrant)
   throw new Error("Coalescing requires an unaffiliated read-only explorer request");
  const at=this.now(),spec=specFrom(request,at);
  let found:{id:string;reused:boolean;state:PublicAgentRecord["state"]}|undefined;
  await this.#mutate(data=>{
   throwIfCancelled(signal);
   const existing=data.entries.find(entry=>
    (entry.record.state==="queued"||entry.record.state==="running")&&
    entry.request.dedupeKey===spec.dedupeKey&&entry.record.role==="explorer"&&
    entry.record.sessionId===spec.isolationKey&&
    sameWorkspaceIdentityPath(entry.record.projectId,spec.repository)&&
    entry.record.owner.kind===owner.kind&&entry.record.owner.id===owner.id&&
    entry.request.prompt===spec.prompt&&entry.request.model===spec.model&&
    entry.request.thinking===spec.thinking&&JSON.stringify(entry.request.modelFallback)===JSON.stringify(spec.modelFallback));
   if(existing){found={id:existing.record.id,reused:true,state:existing.record.state};return;}
   if(data.entries.some(entry=>entry.record.id===spec.id))throw new Error("Agent task id already exists");
   const record=createAgentRecord({id:spec.id,role:spec.role,owner,sessionId:spec.isolationKey,projectId:spec.repository,createdAt:at});
   data.entries.push({record,request:spec,events:[event(record,1)]});
   found={id:record.id,reused:false,state:"queued"};
  },signal);
  if(!found)throw new Error("Explorer launch claim is unavailable");
  const claimed=found as {id:string;reused:boolean;state:PublicAgentRecord["state"]};
  if(!claimed.reused){
   const entry=await this.get(claimed.id,spec.isolationKey,spec.repository);
   if(entry)this.#records.set(claimed.id,structuredClone(entry.record));
  }
  return claimed;
 }

 /** Persists only a descriptive worker record; candidate, file scope and one-use authority remain in memory. */
 async enqueueControlledWorker(request:AgentRequest,owner:PublicAgentRecord["owner"],signal?:AbortSignal):Promise<void>{return this.#enqueue(request,owner,signal,true);}
 /** Atomically claims one interrupted parent and persists its fresh continuation identity. */
 async enqueueContinuation(parentId:string,sessionId:string,projectId:string,owner:PublicAgentRecord["owner"],signal?:AbortSignal):Promise<AgentRequest>{
  throwIfCancelled(signal);
  if(!identifier(parentId)||!identifier(sessionId)||!identifier(projectId))throw new Error("Invalid continuation identity");
  const createdAt=this.now();let continuation:AgentRequest|undefined;let queued:PublicAgentRecord|undefined;
  await this.#mutate(data=>{
   throwIfCancelled(signal);
   const parent=data.entries.find(entry=>entry.record.id===parentId&&entry.record.sessionId===sessionId&&sameWorkspaceIdentityPath(entry.record.projectId,projectId));
   if(!parent)throw new Error("Agent task is unavailable to this session or project");
   if(parent.record.state!=="interrupted"||parent.record.role!=="explorer"||parent.request.role!=="explorer"||parent.request.prompt==="Queued task payload unavailable")throw new Error("This task cannot be resumed safely; create a new task with fresh authority");
   if(data.entries.some(entry=>entry.request.continuationOf===parentId&&!unusedContinuation(entry,this.#receiptKey)))throw new Error("This interrupted task already has a continuation");
   const request:AgentRequest={id:`agent-${randomUUID()}`,role:"explorer",prompt:parent.request.prompt,repository:parent.record.projectId,isolationKey:sessionId,parentId,owner,...(parent.request.model?{model:parent.request.model}:{}),...(parent.request.thinking?{thinking:parent.request.thinking}:{}),...(parent.request.modelFallback?{modelFallback:snapshotAgentModelFallback(parent.request.modelFallback)!}:{})};
   const spec=specFrom(request,createdAt),record=createAgentRecord({id:spec.id,role:spec.role,owner,sessionId,projectId:parent.record.projectId,createdAt}),entry:AgentStoreEntry={record,request:spec,events:[event(record,1)]};
   data.entries.push(entry);continuation=request;queued=record;
  },signal);
  if(queued)this.#records.set(queued.id,structuredClone(queued));
  return continuation!;
 }
 async queued(input:Omit<PublicAgentRecord,"state"|"updatedAt">):Promise<void>{
  const existing=await this.get(input.id,input.sessionId,input.projectId);if(existing){if(existing.record.state!=="queued"||!sameIdentity(existing.record,input))throw new Error("Agent lifecycle record already exists or has conflicting identity");return;}
  const record=createAgentRecord(input),entry:AgentStoreEntry={record,request:{id:record.id,role:record.role as AgentRole,prompt:"Queued task payload unavailable",repository:record.projectId,isolationKey:record.sessionId,createdAt:record.createdAt},events:[event(record,1)]};
  await this.#mutate(data=>{if(data.entries.some(x=>x.record.id===input.id))throw new Error("Agent lifecycle record already exists");data.entries.push(entry);});this.#records.set(record.id,structuredClone(record));
 }
 async running(id:string,at=this.now()):Promise<void>{await this.#move(id,"running",undefined,at);}
 async completed(id:string,result:AgentResult,at=this.now()):Promise<void>{
  let completed:PublicAgentRecord|undefined;
  await this.#mutate(data=>{const entry=data.entries.find(x=>x.record.id===id);if(!entry)throw new Error("Agent lifecycle record does not exist");completed=completeAgentRecord(entry.record,result,this,at);entry.record=completed;entry.result={id,ok:true,output:result.output,...(result.nativeCompletion?{nativeCompletion:result.nativeCompletion}:{}),sha256:receiptDigest(this.#receiptKey,entry,result.output,result.nativeCompletion)};entry.events.push(event(completed,entry.events.length+1));});
  if(completed)this.#records.set(id,structuredClone(completed));
 }
 /** Solo se invoca desde la validación del Dispatcher anterior a runner.run. */
 async rejectContinuationBeforeStart(id:string,proof:unknown):Promise<void>{
  let updated:PublicAgentRecord|undefined;
  await this.#mutate(data=>{const entry=data.entries.find(x=>x.record.id===id);if(!entry||!entry.request.continuationOf||entry.record.role!=="explorer"||!["queued","running"].includes(entry.record.state)||entry.result||!consumePreStartRejection(proof,this,id,entry.record.sessionId,entry.record.projectId,entry.request.continuationOf))throw Error("No unused continuation claim");
   updated=transitionAgent(entry.record,"failed",this.now(),"La continuación no se inició: autorización vigente rechazada; puede solicitarse de nuevo.");entry.record=updated;entry.events.push(event(updated,entry.events.length+1));entry.preStartRejection=preStartDigest(this.#receiptKey,entry);
  });if(updated)this.#records.set(id,structuredClone(updated));
 }
 async failed(id:string,summary?:string,at=this.now()):Promise<void>{await this.#move(id,"failed",summary,at);}
 async cancelled(id:string,summary?:string,at=this.now()):Promise<void>{await this.#move(id,"cancelled",summary,at);}
 /** Child-to-parent question channel: durably parks one running child in waiting with exactly one bounded question. */
 async askQuestion(id:string,sessionId:string,project:string,questionText:string):Promise<boolean>{return this.#question(id,sessionId,project,questionText,"ask");}
 /** Parent-to-child reply: resumes the waiting child and forgets the answered question; the answer itself is not persisted. */
 async answerQuestion(id:string,sessionId:string,project:string,answer:string):Promise<boolean>{return this.#question(id,sessionId,project,answer,"answer");}
 async #question(id:string,sessionId:string,project:string,text:string,mode:"ask"|"answer"):Promise<boolean>{
  if(!identifier(id)||!identifier(sessionId)||!identifier(project))throw new Error("Invalid agent question identity");
  if(!isQuestionLine(text))throw new Error(mode==="ask"?"Invalid agent question; one bounded single line is required":"Invalid agent answer; one bounded single line is required");
  const at=this.now();if(!Number.isFinite(Date.parse(at)))throw new Error("Invalid agent question timestamp");
  let updated:PublicAgentRecord|undefined;
  await this.#mutate(data=>{
   const entry=data.entries.find(x=>x.record.id===id&&x.record.sessionId===sessionId&&sameWorkspaceIdentityPath(x.record.projectId,project));
   if(!entry)return;
   const asking=mode==="ask";
   if(waitingOf(entry.record)!==(asking?"running":"waiting"))return;
   const next=asking?moveAgent(entry.record,"waiting",at,undefined,{id:`question-${randomUUID()}`,text,askedAt:Date.parse(at)}):moveAgent(entry.record,"running",at);
   updated=next;entry.record=next;entry.events.push(event(next,entry.events.length+1));
  });
  if(updated)this.#records.set(id,structuredClone(updated));
  return !!updated;
 }
 async #move(id:string,state:Exclude<PublicAgentRecord["state"],"queued"|"completed">,summary:string|undefined,at:string):Promise<void>{let updated:PublicAgentRecord|undefined;await this.#mutate(data=>{const entry=data.entries.find(x=>x.record.id===id);if(!entry)throw new Error("Agent lifecycle record does not exist");updated=moveAgent(entry.record,state,at,summary);entry.record=updated;entry.events.push(event(updated,entry.events.length+1));});if(updated)this.#records.set(id,structuredClone(updated));}
 async #mutate(change:(data:AgentStoreFile)=>void|false,signal?:AbortSignal):Promise<void>{throwIfCancelled(signal);await preparePrivateFile(this.path,true);throwIfCancelled(signal);try{await withExclusiveFileLock(this.path,async()=>{throwIfCancelled(signal);const data=await read(this.path,this.#receiptKey);throwIfCancelled(signal);if(change(data)===false&&await preparePrivateFile(this.path))return;if(data.entries.length>MAX_RECORDS)throw new Error("ASEN agent store has reached its record limit");const next=parseAgentStore(JSON.stringify({...data,revision:data.revision+1}),this.#receiptKey);throwIfCancelled(signal);
   // After the atomic write begins, let it finish or fail; the destination changes only at rename.
   await write(this.path,next);
  },30000,signal);}catch(error){throwIfCancelled(signal);throw error;}}
 async #recover():Promise<void>{
  let recovered:PublicAgentRecord[]|undefined;
  await this.#mutate(data=>{
   const observed=this.now();let changed=false;
   for(const entry of data.entries){
    const record=entry.record,source=waitingOf(record);
    if(source!=="queued"&&source!=="running"&&source!=="waiting")continue;
    if(entry.request.ownerProcessId!==undefined&&processIsAlive(entry.request.ownerProcessId))continue;
    const at=recoveryTimestamp(record,observed);
    const next=source==="running"?recoverAgentLifecycleRecords([record],at)[0]!:
     source==="queued"?transitionAgent(record,"interrupted",at,"Queued task was not dispatched before process restart; explicit authorization required to resume"):
     moveAgent(record,"interrupted",at,"Waiting agent lost its pending question during process restart; explicit authorization required to resume");
    entry.record=next;entry.events.push(event(next,entry.events.length+1));changed=true;
   }
   recovered=data.entries.map(x=>x.record);
   // Ante una reapertura sin cambios no reemplazar un diario ya existente.
   if(!changed)return false;
  });
  for(const record of recovered??[])this.#records.set(record.id,structuredClone(record));
 }
 /** Returns a request that is safe to resume; authority-bearing requests always need fresh admission. */
 resumable(entry:AgentStoreEntry):AgentRequest|undefined{
  const {request,record}=entry;if(record.state!=="interrupted")return undefined;
  if(request.role!=="explorer"||record.role!=="explorer"||request.repository!==record.projectId||request.isolationKey!==record.sessionId||request.prompt==="Queued task payload unavailable")return undefined;
  return {id:`${record.id}:continue:${entry.events.length}`,role:"explorer",prompt:request.prompt,repository:request.repository,isolationKey:request.isolationKey,...(request.model?{model:request.model}:{}),...(request.thinking?{thinking:request.thinking}:{}),...(request.modelFallback?{modelFallback:snapshotAgentModelFallback(request.modelFallback)!}:{}),parentId:record.id};
 }
}
