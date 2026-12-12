import {createHash,randomUUID} from "node:crypto";
import type {AgentFallbackListener,AgentFallbackObservation,AgentModelFallback,AgentRequest,AgentRunner} from "./dispatcher.js";
import {Dispatcher,snapshotAgentModelFallback} from "./dispatcher.js";
import {EvidenceStore} from "../evidence/store.js";
import type {Candidate} from "../core/types.js";
import type {OrchestrationRouteEvidence} from "../orchestration/orchestrator.js";
import {issueSkillContext} from "../skills/context.js";
import type {PublicAgentRecord} from "../runtime/agents/agent-lifecycle.js";
import {PersistentAgentStore} from "../runtime/agents/agent-store.js";
import {workspaceIdentityPathKey} from "../runtime/workspace-store.js";
import {issueControlledPlanPhaseGrant} from "../lifecycle/skill-lifecycle.js";
import {selectSkills,type SkillSelectionContext} from "../skills/registry.js";
import {isThinking} from "../runtime/lifecycle/profiles.js";
import type {RddDefectBinding} from "../defects/rdd-defect-binding.js";

export interface AgentSessionIdentity{sessionId:string;projectId:string;}
/** Production coordinator using the existing Dispatcher, with session checks around every public action. */
export class AgentRuntime{
 readonly #terminalListeners=new Set<(record:PublicAgentRecord)=>void>();
 readonly #fallbackListeners=new Set<AgentFallbackListener>();
 readonly #fallbackOwners=new Map<string,Readonly<{sessionId:string;projectId:string;projectKey:string;host:AgentSessionIdentity;role:AgentRequest["role"];alternatives:readonly string[];validateStart?:()=>Promise<void>}>>();
 readonly #executions=new Map<string,Promise<unknown>>();
 private constructor(readonly store:PersistentAgentStore,private readonly dispatcher:Dispatcher,private readonly evidence:EvidenceStore,readonly quarantined?:string){}
 static async open(options:{storeFile:string;runner:AgentRunner;maxConcurrency?:number;onModelFallback?:AgentFallbackListener}):Promise<AgentRuntime>{
  const {store,quarantined}=await PersistentAgentStore.open(options.storeFile),evidence=new EvidenceStore(),dispatcher=new Dispatcher(options.runner,evidence,options.maxConcurrency??4,store),runtime=new AgentRuntime(store,dispatcher,evidence,quarantined);
  if(options.onModelFallback)runtime.#fallbackListeners.add(options.onModelFallback);
  options.runner.subscribeModelFallback?.(observation=>runtime.#publishModelFallback(observation));
  return runtime;
 }
 snapshot():readonly PublicAgentRecord[]{return this.store.snapshot();}
 async list(identity:AgentSessionIdentity):Promise<readonly PublicAgentRecord[]>{return this.store.list(identity.sessionId,identity.projectId);}
 async query(id:string,identity:AgentSessionIdentity){
  const entry=await this.store.get(id,identity.sessionId,identity.projectId);
  return entry?{record:entry.record,history:entry.events,...(entry.result?.nativeCompletion?{nativeCompletion:entry.result.nativeCompletion}:{}),spec:{...(entry.request.model===undefined?{}:{model:entry.request.model}),...(entry.request.thinking===undefined?{}:{thinking:entry.request.thinking}),...(entry.request.modelFallback===undefined?{}:{modelFallback:snapshotAgentModelFallback(entry.request.modelFallback)}),...(entry.request.continuationOf===undefined?{}:{continuationOf:entry.request.continuationOf})}}:null;
 }
 /** Observers receive only persisted terminal outcomes; notification failures cannot alter execution. */
 /** Full durable entry for read-only projections. It never mutates, replays or re-authorizes a task. */
 async entry(id:string,identity:AgentSessionIdentity){return this.store.get(id,identity.sessionId,identity.projectId);}
 /** Registra evidencia RDD genuina y ligada al candidato antes de un Fix autorizado. */
 recordDefectIntake(candidate:Candidate,proof:RddDefectBinding){
  return this.evidence.addDefectIntake(candidate,proof);
 }
 subscribeTerminal(listener:(record:PublicAgentRecord)=>void):()=>void{
  this.#terminalListeners.add(listener);return ()=>{this.#terminalListeners.delete(listener);};
 }
 /** Optional bounded child-switch observations; listener failures never affect execution. */
 subscribeModelFallback(listener:AgentFallbackListener):()=>void{
  if(typeof listener!=="function")throw new TypeError("Model fallback observer must be a function");this.#fallbackListeners.add(listener);return()=>{this.#fallbackListeners.delete(listener);};
 }
 /** Valida la autorización de lanzamiento que sigue viva; la cadena no concede gasto. */
 async validateActiveModelFallback(attempt:{taskId:string;sessionId:string;projectId:string;role:AgentRequest["role"];to:string},host:AgentSessionIdentity):Promise<boolean>{
  const owner=this.#fallbackOwners.get(attempt.taskId);
  if(!owner?.validateStart||!this.#executions.has(attempt.taskId)||owner.role!=="explorer"||attempt.role!==owner.role||attempt.sessionId!==owner.sessionId||workspaceIdentityPathKey(attempt.projectId)!==owner.projectKey||host.sessionId!==owner.host.sessionId||workspaceIdentityPathKey(host.projectId)!==workspaceIdentityPathKey(owner.host.projectId)||!owner.alternatives.includes(attempt.to))return false;
  try{await owner.validateStart();return this.#fallbackOwners.get(attempt.taskId)===owner&&this.#executions.has(attempt.taskId);}catch{return false;}
 }
 #publishModelFallback(observation:unknown):void{
  if(!observation||typeof observation!=="object"||Array.isArray(observation))return;const value=observation as Partial<Parameters<AgentFallbackListener>[0]>,identity=(candidate:unknown,limit:number)=>typeof candidate==="string"&&candidate.length>0&&candidate.length<=limit&&candidate===candidate.trim()&&!/[\u0000-\u001f\u007f-\u009f]/u.test(candidate),model=(candidate:unknown)=>identity(candidate,256),categories=new Set(["auth","rate_limit","quota","timeout","network","provider_unavailable"]);
  if(!identity(value.taskId,1024)||!identity(value.sessionId,1024)||!identity(value.projectId,32768))return;const taskId=value.taskId as string,projectId=value.projectId as string,owner=this.#fallbackOwners.get(taskId);
  if(!owner||value.sessionId!==owner.sessionId||workspaceIdentityPathKey(projectId)!==owner.projectKey||!model(value.to)||!categories.has(String(value.category))||value.from!==undefined&&!model(value.from)||value.thinking!==undefined&&!isThinking(value.thinking))return;
  const bounded:AgentFallbackObservation=Object.freeze({taskId,sessionId:owner.sessionId,projectId:owner.projectId,...(value.from===undefined?{}:{from:value.from}),to:value.to as string,category:value.category!,...(value.thinking===undefined?{}:{thinking:value.thinking})});
  for(const listener of this.#fallbackListeners)try{listener(bounded);}catch{/* Observers cannot affect child execution. */}
 }
 async #publishTerminal(request:AgentRequest):Promise<void>{
  try{
   const entry=await this.store.get(request.id,request.isolationKey??"default",request.repository);
   if(!entry||!["completed","failed","cancelled"].includes(entry.record.state))return;
   for(const listener of this.#terminalListeners)try{listener(structuredClone(entry.record));}catch{/* The durable result remains queryable. */}
  }catch{/* A failed storage read must never produce a success notification. */}
 }
  #dispatch(request:AgentRequest,signal?:AbortSignal,startBefore?:number,validateStart?:()=>Promise<void>,fallbackHost?:AgentSessionIdentity,onPreStartValidationRejected?:(proof:object)=>Promise<void>):void{
  const sessionId=request.isolationKey??"default",projectId=request.repository,owner=Object.freeze({sessionId,projectId,projectKey:workspaceIdentityPathKey(projectId),host:Object.freeze({...fallbackHost??{sessionId,projectId}}),role:request.role,alternatives:Object.freeze(request.modelFallback?.chain.map(step=>step.model)??[]),...(validateStart?{validateStart}:{})});
  const onAbort=()=>{this.dispatcher.cancel(request.id,sessionId,projectId);};
  signal?.addEventListener("abort",onAbort,{once:true});this.#fallbackOwners.set(request.id,owner);
  const execution=this.dispatcher.dispatch(request,startBefore,validateStart,onPreStartValidationRejected);this.#executions.set(request.id,execution);
  void execution.then(()=>this.#publishTerminal(request),()=>this.#publishTerminal(request)).finally(()=>{signal?.removeEventListener("abort",onAbort);if(this.#executions.get(request.id)===execution)this.#executions.delete(request.id);if(this.#fallbackOwners.get(request.id)===owner)this.#fallbackOwners.delete(request.id);});
 }
 async startReadOnly(input:{role:"clarifier"|"explorer"|"reviewer"|"verifier";prompt:string;session:AgentSessionIdentity;owner?:PublicAgentRecord["owner"];skillSelection?:SkillSelectionContext;model?:string;thinking?:AgentRequest["thinking"];modelFallback?:AgentModelFallback;fallbackHost?:AgentSessionIdentity;reuseScope?:string;validateStart?:()=>Promise<void>;validateAdHocStart?:()=>Promise<void>;onPrepared?:(agentId:string,enqueue:()=>Promise<void>,dispatch:()=>void)=>Promise<void>;onQueued?:(agentId:string,dispatch:()=>void)=>Promise<void>},signal?:AbortSignal):Promise<string>{
  if(!input.session.sessionId||!input.session.projectId||input.onPrepared&&input.onQueued)throw new Error("An active Pi session and project with one launch boundary is required");
  const requiredPhase={explorer:"explore",reviewer:"adversarial-review",verifier:"verify"}[input.role as Exclude<typeof input.role,"clarifier">];
  if(input.role==="clarifier"&&input.skillSelection)throw new Error("clarifier dispatch cannot receive a skill phase");
  if(input.skillSelection&&input.skillSelection.phase!==requiredPhase)throw new Error(`${input.role} dispatch requires a ${requiredPhase}-phase skill selection`);
  const modelFallback=snapshotAgentModelFallback(input.modelFallback),request:AgentRequest={id:`agent-${randomUUID()}`,role:input.role,prompt:input.prompt,repository:input.session.projectId,isolationKey:input.session.sessionId,owner:input.owner??{kind:"user",id:`pi:${input.session.sessionId}`},...(input.model?{model:input.model}:{}),...(input.thinking?{thinking:input.thinking}:{}),...(modelFallback?{modelFallback}:{})};
  if(input.skillSelection){
   request.skillContext=issueSkillContext(request.id,request.repository,undefined,input.skillSelection);
   request.skillPaths=selectSkills(request.skillContext).map(skill=>skill.path);
   // El cierre de un Explorer enlazado puede desbloquear otra tarea.
   if(input.role==="explorer"&&(input.onPrepared||input.onQueued))request.expectedPhase="explore";
  }
  // Only unaffiliated ad-hoc Explorer work may reuse the identical active task.
  // Planned jobs and all reviewers/verifiers always retain unique identity.
  const adHoc=input.role==="explorer"&&!input.owner&&!input.skillSelection&&!input.onQueued&&!input.onPrepared&&!input.validateStart;
  if(input.validateAdHocStart&&!adHoc)throw new Error("Live ad-hoc validation requires an unplanned Explorer");
  if(adHoc){
   await input.validateAdHocStart?.();
   const dedupeKey=createHash("sha256").update(JSON.stringify([
    "asen.explorer.active.v2",input.session.sessionId,workspaceIdentityPathKey(input.session.projectId),
    input.fallbackHost?.sessionId??input.session.sessionId,workspaceIdentityPathKey(input.fallbackHost?.projectId??input.session.projectId),input.reuseScope??null,
    input.role,input.prompt,request.model??null,request.thinking??null,request.modelFallback??null,
   ])).digest("hex");
   const claim=await this.store.enqueueAdHocExplorerOrReuse({...request,dedupeKey},request.owner!,signal);
   try{await input.validateAdHocStart?.();}catch(error){
    if(!claim.reused)await this.store.cancelled(request.id,"Explorer host changed before dispatch").catch(()=>{});
    throw error;
   }
   if(claim.reused){if(signal?.aborted)throw Object.assign(new Error("Agent task cancelled before execution"),{name:"AbortError"});return claim.id;}

   if(signal?.aborted){
    await this.store.cancelled(request.id,"Explorer launch cancelled before dispatch").catch(()=>{});
    throw Object.assign(new Error("Agent task cancelled before execution"),{name:"AbortError"});
   }
   try{this.#dispatch(request,signal,undefined,input.validateAdHocStart,input.fallbackHost);}
   catch(error){await this.store.cancelled(request.id,"Explorer launch could not dispatch").catch(()=>{});throw error;}
   return claim.id;
  }
  let enqueued=false,dispatched=false;
  const enqueue=async()=>{if(enqueued)throw new Error("Agent launch may enqueue only once");await this.store.enqueue(request,request.owner!,signal);enqueued=true;};
  const dispatch=()=>{if(!enqueued)throw new Error("Agent launch must be durably enqueued before dispatch");if(dispatched)throw new Error("Agent launch may dispatch only once");if(signal?.aborted)throw Object.assign(new Error("Agent task cancelled before execution"),{name:"AbortError"});this.#dispatch(request,signal,undefined,input.validateStart,input.fallbackHost);dispatched=true;};
  try{
   if(input.onPrepared)await input.onPrepared(request.id,enqueue,dispatch);
   else{await enqueue();if(signal?.aborted)throw Object.assign(new Error("Agent task cancelled before execution"),{name:"AbortError"});if(input.onQueued)await input.onQueued(request.id,dispatch);else dispatch();}
   if(!enqueued||!dispatched)throw new Error("Trusted Todo binding did not durably enqueue and start the agent dispatch");
  }catch(error){if(enqueued&&!dispatched)await this.store.cancelled(request.id,"Agent binding or launch was cancelled before dispatch").catch(()=>{});throw error;}
  return request.id;
 }
 /** Starts one user-approved worker bound to an exact persisted plan, candidate and file scope. */
 async startControlledWorker(input:{startBefore?:number;validateStart?:()=>Promise<void>;taskIdentity:string;prompt:string;session:AgentSessionIdentity;candidate:Candidate;writeSurfaces:readonly string[];skillSelection:SkillSelectionContext;writerAdmission:object;routeEvidence:OrchestrationRouteEvidence;model?:string;thinking?:AgentRequest["thinking"];modelFallback?:AgentModelFallback;onPrepared:(agentId:string,enqueue:()=>Promise<void>,dispatch:()=>void)=>Promise<void>},signal?:AbortSignal):Promise<string>{
  if(!input.taskIdentity||!input.prompt||input.prompt!==input.prompt.trim()||input.prompt.length>32_000||!input.session.sessionId||!input.session.projectId)throw new Error("A controlled worker requires an exact task, prompt, session and project");
  if(input.candidate.repository!==input.session.projectId||input.skillSelection.phase!=="apply"||!Array.isArray(input.writeSurfaces)||!input.writeSurfaces.length||input.writeSurfaces.length>256||input.writeSurfaces.some(surface=>typeof surface!=="string"||!surface))throw new Error("A controlled worker requires the exact candidate, apply phase and bounded write scope");
  const id=`${input.taskIdentity}:worker`,candidate=structuredClone(input.candidate),writeSurfaces=[...input.writeSurfaces],modelFallback=snapshotAgentModelFallback(input.modelFallback);
  const request:AgentRequest={id,role:"worker",expectedPhase:"apply",prompt:input.prompt,repository:input.session.projectId,isolationKey:input.session.sessionId,owner:{kind:"user",id:`pi:${input.session.sessionId}`},candidate,writeSurfaces,...(input.model?{model:input.model}:{}),...(input.thinking?{thinking:input.thinking}:{}),...(modelFallback?{modelFallback}:{}),phaseGrant:issueControlledPlanPhaseGrant({requestId:id,sessionId:input.session.sessionId,candidate,surfaces:writeSurfaces,writerAdmission:input.writerAdmission}),writerAdmission:input.writerAdmission};
  const context=issueSkillContext(request.id,request.repository,request.candidate,input.skillSelection);
  request.skillContext=context;request.skillPaths=selectSkills(context).map(skill=>skill.path);
  const authorizedAt=new Date().toISOString(),scope=input.writeSurfaces.join(", ");
  let enqueued=false,dispatched=false;
  const enqueue=async()=>{
   if(enqueued)throw new Error("Controlled worker may enqueue only once");
   const {phaseGrant:_phaseGrant,...durableDescription}=request;
   await this.store.enqueueControlledWorker(durableDescription,request.owner!,signal);enqueued=true;
   this.evidence.addRouteDecision(input.candidate,input.routeEvidence,{id:`plan-route:${request.id}`,summary:`Explicit Pi authorization for ${request.id}`,createdAt:authorizedAt});
   this.evidence.add(input.candidate,{id:`plan-work-unit:${request.id}`,kind:"work-unit",status:"pass",summary:`User approved the exact persisted task: ${request.id}`,createdAt:authorizedAt});
   this.evidence.add(input.candidate,{id:`plan-scope:${request.id}`,kind:"scope",status:"pass",summary:`User approved only these write surfaces: ${scope}`,createdAt:authorizedAt});
   this.evidence.add(input.candidate,{id:`plan-rollback:${request.id}`,kind:"rollback",status:"pass",summary:"On failure, stop; do not commit or merge; leave the scoped changes for review.",createdAt:authorizedAt});
  };
  const dispatch=()=>{if(!enqueued)throw new Error("Controlled worker must be durably enqueued before dispatch");if(dispatched)throw new Error("Controlled worker may dispatch only once");if(signal?.aborted)throw Object.assign(new Error("Worker cancelled before execution"),{name:"AbortError"});this.#dispatch(request,signal,input.startBefore,input.validateStart);dispatched=true;};
  try{
   await input.onPrepared(request.id,enqueue,dispatch);
   if(!enqueued||!dispatched)throw new Error("Trusted Todo binding did not durably enqueue and start the worker");
  }catch(error){if(enqueued&&!dispatched)await this.store.cancelled(request.id,"Worker authorization or binding was cancelled before dispatch").catch(()=>{});throw error;}
  return request.id;
 }
 async startExplorer(input:{prompt:string;session:AgentSessionIdentity;owner?:PublicAgentRecord["owner"];skillSelection?:SkillSelectionContext;onQueued?:(agentId:string,dispatch:()=>void)=>Promise<void>},signal?:AbortSignal):Promise<string>{return this.startReadOnly({role:"explorer",...input},signal);}
 async cancel(id:string,identity:AgentSessionIdentity):Promise<boolean>{
  const entry=await this.store.get(id,identity.sessionId,identity.projectId);if(!entry||!["queued","running","interrupted"].includes(entry.record.state))return false;
  if(this.dispatcher.cancel(id,identity.sessionId,identity.projectId)){await this.#executions.get(id)?.catch(()=>{});return true;}
  if(entry.record.state==="queued"||entry.record.state==="interrupted"){await this.store.cancelled(id,"Cancelled by the owning Pi session");return true;}
  return false;
 }
 async continue(id:string,identity:AgentSessionIdentity,signal?:AbortSignal,onQueued?:(agentId:string,dispatch:()=>void)=>Promise<void>,validateStart?:()=>Promise<void>):Promise<string>{
  const prior=await this.store.get(id,identity.sessionId,identity.projectId);
  if(prior?.request.modelFallback&&!validateStart)throw Error("No se puede continuar con alternativas sin comprobar su vigencia");
  await validateStart?.();
  const request=await this.store.enqueueContinuation(id,identity.sessionId,identity.projectId,{kind:"user",id:`pi:${identity.sessionId}`},signal);
  if(signal?.aborted){await this.store.cancelled(request.id,"Pi cancelled the continuation after durable enqueue and before dispatch");throw Object.assign(new Error("Agent task cancelled before execution"),{name:"AbortError"});}
  let dispatched=false;
  const dispatch=()=>{if(dispatched)throw new Error("Agent continuation may dispatch only once");if(signal?.aborted)throw Object.assign(new Error("Agent task cancelled before execution"),{name:"AbortError"});this.#dispatch(request,signal,undefined,validateStart,undefined,!onQueued&&validateStart?proof=>this.store.rejectContinuationBeforeStart(request.id,proof):undefined);dispatched=true;};
  try{if(onQueued){await onQueued(request.id,dispatch);if(!dispatched)throw new Error("Trusted Todo binding did not start the continuation");}else dispatch();}
  catch(error){if(!dispatched)await this.store.cancelled(request.id,"Agent binding or continuation was cancelled before dispatch").catch(()=>{});throw error;}
  return request.id;
 }
 async cancelSessionProjects(sessionId:string):Promise<void>{
  const projects=new Set(this.store.snapshot().filter(record=>record.sessionId===sessionId&&this.#executions.has(record.id)).map(record=>record.projectId));
  await Promise.all([...projects].map(projectId=>this.cancelSession({sessionId,projectId})));
 }
 async cancelSession(identity:AgentSessionIdentity):Promise<void>{
  const entries=await this.store.list(identity.sessionId,identity.projectId);
  await Promise.all(entries.filter(x=>x.state==="queued"||x.state==="running").map(async record=>{
   const cancelled=this.dispatcher.cancel(record.id,identity.sessionId,identity.projectId),execution=this.#executions.get(record.id);
   if(execution)await execution.catch(()=>{});
   else if(!cancelled&&record.state==="queued")await this.store.cancelled(record.id,"Pi session ended before execution");
   return undefined;
  }));
 }
}
