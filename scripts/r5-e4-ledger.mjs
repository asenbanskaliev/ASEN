/** Estado del anfitrión previo al productor real R5; no envía peticiones ni concede autorización. */
import {createHash} from 'node:crypto';
import {buildR5R6Plan} from './r5-r6-preflight.mjs';

const DIGEST=/^[a-f0-9]{64}$/u;
const isDigest=v=>typeof v==='string'&&v.length===64&&DIGEST.test(v);
const MODEL=/^nvidia\/[a-zA-Z0-9._/-]{1,120}$/u;
const LIMITS=Object.freeze({requestsPerRun:32,inputTokensPerRequest:262144,outputTokensPerRequest:32768});
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const digest=s=>createHash('sha256').update(s).digest('hex');
const plain=v=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const exact=(v,keys)=>plain(v)&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
 const field=Object.getOwnPropertyDescriptor(v,k);return !!field&&Object.hasOwn(field,'value');
});
const VALID_STATUS=['completed','failed','cancelled'];
const invalid=()=>new Error('Contrato R5 inválido');

/** Crea una reserva secuencial en memoria. Una reserva cuenta incluso si se pierde su respuesta.
 * El adaptador de confianza debe ser el único que pueda enviar y medir los tokens de entrada.
 * No es una autorización, una comprobación de tarifa ni un diario durable.
 */
export function createR5Ledger({candidateSha,model,limits,clock=()=>performance.now()}){
 if(typeof model!=='string'||/[\r\n]/u.test(model)||!MODEL.test(model)||!exact(limits,Object.keys(LIMITS))||
  !Object.entries(LIMITS).every(([key,max])=>integer(limits[key],1,max))||typeof clock!=='function')throw invalid();
 const caps=Object.freeze({...limits});
 const plan=buildR5R6Plan(candidateSha);
 const groups=plan.r5.series.map(s=>({id:s.id,piVersion:s.piVersion,runs:[...s.nominalPairs,...s.resiliencePairs]
  .flatMap(pair=>pair.runs.map(run=>({...run,scenario:pair.scenario,
   expectedStatus:plan.r5.fixtures.resilience[pair.scenario]?.expectedStatus??'completed'}))),cursor:0,blocked:null}));
 const rows=[],usedSessions=new Set(),usedReceipts=new Set();
 let active=null,previousTime=-Infinity;
 const now=()=>{
  const n=clock();if(!Number.isFinite(n)||n<0||n<previousTime)throw Error('Reloj R5 inválido');previousTime=n;return n;
 };
 const stop=(code)=>{
  const run=active;if(!run)throw Error('Sin ejecución R5 activa');
  for(const request of run.requests)if(request.status==='pending')request.status='uncertain';
  run.status='blocked';run.reason=code;run.group.blocked=code;active=null;
  return false;
 };
 const checkTime=()=>now()-active.startedAt>=plan.r5.maxSecondsPerRun*1000?stop('tiempo-agotado'):true;
 const get=(id)=>{if(!active||active.run.id!==id)throw Error('Ejecución R5 fuera de secuencia');return active;};
 const start=(id)=>{
  if(active)throw Error('Ya hay una ejecución R5 activa');
  const group=groups.find(g=>!g.blocked&&g.cursor<g.runs.length);
  if(!group||group.runs[group.cursor].id!==id)throw Error('Ejecución R5 fuera de secuencia');
  const startedAt=now(),run=group.runs[group.cursor++];
  active={group,run,startedAt,requests:[],status:'active',reason:null,sessionId:null};
  rows.push(active);
  return Object.freeze({id:run.id,commit:run.commit,scenario:run.scenario,arm:run.arm,
   variant:run.contextGuidance?.value??null,piVersion:group.piVersion,model});
 };
 const openSession=(id,session)=>{
  const row=get(id);
  if(!checkTime())return false;
  if(!exact(session,['sessionId','commit','variant','piVersion','model'])||
   typeof session.sessionId!=='string'||/[\r\n]/u.test(session.sessionId)||!/^[-a-zA-Z0-9._:]{1,128}$/u.test(session.sessionId)||
   row.sessionId!==null||usedSessions.has(session.sessionId)||session.commit!==row.run.commit||
   session.variant!==(row.run.contextGuidance?.value??null)||session.piVersion!==row.group.piVersion||session.model!==model)
   return stop('sesion-o-contexto-no-coincide');
  usedSessions.add(session.sessionId);row.sessionId=session.sessionId;return true;
 };
 const reserve=(id,request)=>{
  const row=get(id);
  if(!checkTime())return null;
  if(!row.sessionId||!exact(request,['requestDigest','model','inputTokensBound','maxOutputTokens'])||
   !isDigest(request.requestDigest)||request.model!==model||
   !integer(request.inputTokensBound,1,caps.inputTokensPerRequest)||
   !integer(request.maxOutputTokens,1,caps.outputTokensPerRequest)){
   stop('solicitud-no-admitida');return null;
  }
  if(row.requests.length>=caps.requestsPerRun||row.requests.some(r=>r.requestDigest===request.requestDigest||r.status==='pending')){
   stop('tope-o-repeticion');return null;
  }
  const index=row.requests.length+1;
  row.requests.push({...request,index,status:'pending',http:null,usage:null,responseDigest:null});
  return Object.freeze({runId:id,index,requestDigest:request.requestDigest,maxOutputTokens:request.maxOutputTokens});
 };
 const complete=(id,reservation,observation)=>{
  const row=get(id);
  if(!checkTime())return false;
  const request=row.requests.at(-1);
  if(!request||request.status!=='pending'||!exact(reservation,['runId','index','requestDigest','maxOutputTokens'])||
   reservation.runId!==id||reservation.index!==request.index||reservation.requestDigest!==request.requestDigest||
   reservation.maxOutputTokens!==request.maxOutputTokens)return stop('reserva-no-coincide');
  request.status='uncertain';
  if(!exact(observation,['http','model','responseDigest','inputTokens','outputTokens','totalTokens']))return stop('respuesta-no-verificada');
  request.http=integer(observation.http,100,599)?observation.http:null;
  if(observation.http!==200||observation.model!==model||!isDigest(observation.responseDigest)||usedReceipts.has(observation.responseDigest)||
   !integer(observation.inputTokens,0,request.inputTokensBound)||!integer(observation.outputTokens,0,request.maxOutputTokens)||
   observation.totalTokens!==observation.inputTokens+observation.outputTokens)return stop('respuesta-no-verificada');
  usedReceipts.add(observation.responseDigest);request.status='recorded';request.responseDigest=observation.responseDigest;
  request.usage={input:observation.inputTokens,output:observation.outputTokens,total:observation.totalTokens};
  return true;
 };
 const finish=(id,result)=>{
  const row=get(id);
  const finishedAt=now();
  if(finishedAt-row.startedAt>=plan.r5.maxSecondsPerRun*1000)return stop('tiempo-agotado');
  if(!exact(result,['outcome','oraclePassed','evidenceDigest'])||!VALID_STATUS.includes(result.outcome)||
   result.outcome!==row.run.expectedStatus||result.oraclePassed!==true||!isDigest(result.evidenceDigest)||usedReceipts.has(result.evidenceDigest)||!row.requests.length||
   row.requests.some(r=>r.status!=='recorded'))return stop('oraculo-o-evidencia-incompletos');
  usedReceipts.add(result.evidenceDigest);row.status='observed';row.outcome=result.outcome;
  row.evidenceDigest=result.evidenceDigest;row.durationMs=Math.max(1,Math.ceil(finishedAt-row.startedAt));active=null;return true;
 };
 const abort=(id)=>{get(id);return stop('interrumpido-sin-reintento');};
 const next=()=>{
  if(active)return null;
  const group=groups.find(g=>!g.blocked&&g.cursor<g.runs.length);
  return group?.runs[group.cursor]?.id??null;
 };
 const summary=()=>{
  const entries=rows.map(({run,group,status,reason,sessionId,requests,outcome,durationMs,evidenceDigest})=>({
   id:run.id,series:group.id,status,reason,sessionDigest:sessionId?digest(sessionId):null,
   outcome:outcome??null,durationMs:durationMs??null,evidenceDigest:evidenceDigest??null,
   requestAttempts:requests.length,knownTokens:requests.reduce((n,r)=>n+(r.usage?.total??0),0),
   totalTokens:requests.every(r=>r.status==='recorded')&&requests.length>0?requests.reduce((n,r)=>n+r.usage.total,0):null,
   requests:requests.map(r=>({index:r.index,status:r.status,http:r.http,inputTokensBound:r.inputTokensBound,
    maxOutputTokens:r.maxOutputTokens,requestDigest:r.requestDigest,responseDigest:r.responseDigest,usage:r.usage?{...r.usage}:null}))
  }));
  return {schema:'asen.r5-host-ledger/v1',candidateSha,model,maximumRuns:plan.r5.maximumRuns,
   maximumRequests:plan.r5.maximumRuns*caps.requestsPerRun,
   maximumInputTokens:plan.r5.maximumRuns*caps.requestsPerRun*caps.inputTokensPerRequest,
   maximumOutputTokens:plan.r5.maximumRuns*caps.requestsPerRun*caps.outputTokensPerRequest,
   entries,groups:groups.map(g=>({id:g.id,blocked:g.blocked,remaining:g.runs.length-g.cursor})),
   attempts:entries.reduce((n,r)=>n+r.requestAttempts,0),providerAuthenticated:false,pricingVerified:false,
   authorizedToExecute:false,durable:false,globalFull:false};
 };
 return Object.freeze({next,start,openSession,reserve,complete,finish,abort,summary});
}
