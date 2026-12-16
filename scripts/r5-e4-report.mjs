/** Clasifica recibos R5 según el plan fijado. No ejecuta ni autentica ensayos. */
import {pathToFileURL} from "node:url";
import {buildR5R6Plan} from "./r5-r6-preflight.mjs";

const MAX_BYTES=256*1024;
const FIELDS=["runId","commit","variant","piVersion","sessionId","receiptDigest",
 "inputDigest","toolsDigest","permissionsDigest","oracleDigest","platform","nodeVersion",
 "model","effort","workerCount","outcome","oraclePassed","escapedCriticalDefects",
 "durationMs","totalTokens","billedUsdMicros","dependentStarted","delivered",
 "retryObserved","restartObserved","repeatAfterRestart"];
const DIGEST=/^[a-f0-9]{64}$/u;
const TAG=/^[A-Za-z0-9._:/-]+$/u;
const EXACT=["inputDigest","toolsDigest","permissionsDigest","oracleDigest","platform",
 "nodeVersion","piVersion","model","effort","workerCount"];
const tag=value=>typeof value==="string"&&value.length<=128&&!/[\r\n]/u.test(value)&&TAG.test(value);
const digest=value=>typeof value==="string"&&value.length===64&&DIGEST.test(value);
const integer=value=>Number.isSafeInteger(value)&&value>=0;
const nullable=value=>value===null||integer(value);
const exact=(obj,fields)=>obj!==null&&typeof obj==="object"&&!Array.isArray(obj)&&
 Object.getPrototypeOf(obj)===Object.prototype&&Object.keys(obj).length===fields.length&&
 fields.every(key=>Object.hasOwn(obj,key));
const signals=["dependentStarted","delivered","retryObserved","restartObserved","repeatAfterRestart"];
const valid=row=>exact(row,FIELDS)&&["runId","sessionId","model","effort","nodeVersion"].every(k=>tag(row[k]))&&
 ["receiptDigest","inputDigest","toolsDigest","permissionsDigest","oracleDigest"].every(k=>digest(row[k]))&&
 ["linux","win32","darwin"].includes(row.platform)&&[0,1,2,3,4].includes(row.workerCount)&&
 ["completed","cancelled","failed"].includes(row.outcome)&&
 typeof row.oraclePassed==="boolean"&&integer(row.escapedCriticalDefects)&&nullable(row.durationMs)&&
 nullable(row.totalTokens)&&nullable(row.billedUsdMicros)&&signals.every(k=>row[k]===null||typeof row[k]==="boolean");

export function reportR5Evidence(input){
 if(!exact(input,["schema","candidateSha","source","observations"])||input.schema!=="asen.r5-observations/v1"||
  !["sintetico","evidencia-declarada"].includes(input.source)||!Array.isArray(input.observations))
  throw new TypeError("Entrada de observaciones R5 no válida");
 const plan=buildR5R6Plan(input.candidateSha);
 if(input.observations.length>plan.r5.maximumRuns)throw new TypeError("Demasiadas observaciones R5");
 const runs=new Map();
 for(const series of plan.r5.series)for(const pair of [...series.nominalPairs,...series.resiliencePairs])
  for(const run of pair.runs)runs.set(run.id,{run,series});
 const records=new Map(),sessionIds=new Set(),digests=new Set();
 for(const row of input.observations){
  if(!valid(row)||!runs.has(row.runId))throw new TypeError("Observación fuera del contrato R5");
  const {run,series}=runs.get(row.runId);
  if(row.commit!==run.commit||row.piVersion!==series.piVersion||
   row.variant!==(run.contextGuidance?.value??null))
   throw new TypeError("SHA, versión Pi o variante no coinciden con el plan");
  if(records.has(row.runId)||sessionIds.has(row.sessionId)||digests.has(row.receiptDigest))
   throw new TypeError("Recibo, sesión o ejecución reutilizados");
  records.set(row.runId,row);sessionIds.add(row.sessionId);digests.add(row.receiptDigest);
 }
 function reportPair(pair,resilience){
  const [a,b]=pair.runs.map(run=>records.get(run.id));
  const blockers=[];
  if(!a||!b)blockers.push("faltan-recibos");
  else{
   for(const key of EXACT)if(a[key]!==b[key])blockers.push("no-comparable:"+key);
   for(const key of ["model","effort","nodeVersion"])
    if([a,b].some(r=>["unknown","desconocido"].includes(r[key].toLowerCase())))
     blockers.push("valor-efectivo-desconocido:"+key);
   if([a,b].some(r=>!r.oraclePassed||r.escapedCriticalDefects!==0))blockers.push("oraculo-o-defectos");
   if(resilience){
    const expected=plan.r5.fixtures.resilience[pair.scenario].expectedStatus;
    for(const row of [a,b])if(row.outcome!==expected||row.dependentStarted!==false||
     row.delivered!==false||row.retryObserved!==false||row.restartObserved!==true||row.repeatAfterRestart!==false)
     blockers.push("resiliencia-no-demostrada:"+row.runId);
   }else{
    if([a,b].some(r=>r.outcome!=="completed"))blockers.push("ejecucion-incompleta");
    if([a,b].some(r=>!r.durationMs||r.totalTokens===null))blockers.push("tiempo-o-tokens-desconocidos");
   }
  }
  const arms=pair.runs.map(run=>{
   const recorded=records.get(run.id);
   return {id:run.id,arm:run.arm,outcome:recorded?.outcome??null,durationMs:recorded?.durationMs??null,
    totalTokens:recorded?.totalTokens??null,billedUsdMicros:recorded?.billedUsdMicros??null};
  });
  return {scenario:pair.scenario,repetition:pair.repetition,arms,blockers,
   status:blockers.length?"bloqueado":"coherente-segun-datos-declarados"};
 }
 // Una mayoría no identifica qué fixture o entorno era el correcto.
 function reportRepetitions(pairs,resilience){
  const fingerprints=new Map();
  for(const pair of pairs){
   const [a,b]=pair.runs.map(run=>records.get(run.id));
   if(!a||!b||EXACT.some(key=>a[key]!==b[key])||
    ["model","effort","nodeVersion"].some(key=>["unknown","desconocido"].includes(a[key].toLowerCase())))continue;
   const byField=fingerprints.get(pair.scenario)??new Map();
   for(const key of EXACT){
    const values=byField.get(key)??new Set();
    values.add(a[key]);byField.set(key,values);
   }
   fingerprints.set(pair.scenario,byField);
  }
  return pairs.map(pair=>{
   const result=reportPair(pair,resilience),byField=fingerprints.get(pair.scenario);
   const drift=EXACT.filter(key=>(byField?.get(key)?.size??0)>1);
   if(!drift.length)return result;
   return {...result,status:"bloqueado",
    blockers:[...result.blockers,...drift.map(key=>"repeticiones-no-comparables:"+key)]};
  });
 }
 const series=plan.r5.series.map(row=>({id:row.id,
  nominal:reportRepetitions(row.nominalPairs,false),
  resilience:reportRepetitions(row.resiliencePairs,true)}));
 return {schema:"asen.r5-offline-report/v1",candidateSha:plan.candidateSha,source:input.source,series,
  authenticityVerified:false,providerExecutedByReporter:false,acceptance:"not-accepted",authorizedToExecute:false,globalFull:false};
}

async function main(){
 let bytes=0;
 const parts=[];
 for await(const part of process.stdin){
  bytes+=part.length;
  if(bytes>MAX_BYTES)throw new Error("Entrada R5 demasiado grande");
  parts.push(part);
 }
 let value;
 try{value=JSON.parse(Buffer.concat(parts).toString("utf8"));}
 catch{throw new Error("JSON de observaciones R5 no válido");}
 process.stdout.write(JSON.stringify(reportR5Evidence(value),null,2)+"\n");
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{await main();}
 catch(error){process.stderr.write(error.message+"\n");process.exitCode=2;}
}
