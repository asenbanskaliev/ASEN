import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {buildR5R6Plan} from "../scripts/r5-r6-preflight.mjs";
import {reportR5Evidence} from "../scripts/r5-e4-report.mjs";

const SHA="a".repeat(40);
const plan=buildR5R6Plan(SHA);
function dataset(){
 let index=0;
 const observations=plan.r5.series.flatMap(series=>[...series.nominalPairs,...series.resiliencePairs]
  .flatMap(pair=>pair.runs.map(run=>{
   const terminal=plan.r5.fixtures.resilience[pair.scenario]?.expectedStatus;
   index++;
   return {runId:run.id,commit:run.commit,variant:run.contextGuidance?.value??null,piVersion:series.piVersion,
    sessionId:"session-"+index,receiptDigest:index.toString(16).padStart(64,"0"),
    inputDigest:"b".repeat(64),toolsDigest:"c".repeat(64),permissionsDigest:"d".repeat(64),oracleDigest:"e".repeat(64),
    platform:"linux",nodeVersion:"24.0.0",model:"fixture/model",effort:"fixture",workerCount:2,
    outcome:terminal??"completed",oraclePassed:true,escapedCriticalDefects:0,durationMs:100,totalTokens:terminal?null:50,
    billedUsdMicros:null,dependentStarted:terminal?false:null,delivered:terminal?false:null,retryObserved:terminal?false:null,
    restartObserved:terminal?true:null,repeatAfterRestart:terminal?false:null};
  })));
 return {schema:"asen.r5-observations/v1",candidateSha:SHA,source:"sintetico",observations};
}
test("clasifica las cuatro series sin convertir coherencia sintética en aceptación",()=>{
 const report=reportR5Evidence(dataset());
 assert.deepEqual(report.series.map(s=>[s.id,s.nominal.length,s.resilience.length]),[
  ["guia-contexto-interna",9,6],["equivalencia-externa",9,6]]);
 assert.ok(report.series.every(s=>[...s.nominal,...s.resilience].every(p=>!p.blockers.length)));
 assert.ok(report.series.every(s=>s.nominal.every(p=>p.arms.every(a=>a.billedUsdMicros===null))));
 assert.equal(report.authenticityVerified,false);
 assert.equal(report.authorizedToExecute,false);
 assert.equal(report.globalFull,false);
});
test("conserva faltantes y umbrales distintos de nominal y resiliencia",()=>{
 const data=dataset();
 const removed=data.observations.shift();
 data.observations.find(r=>r.runId===plan.r5.series[0].nominalPairs[1].runs[0].id).totalTokens=null;
 data.observations.find(r=>r.runId===plan.r5.series[0].resiliencePairs[0].runs[0].id).restartObserved=null;
 const [internal,external]=reportR5Evidence(data).series;
 assert.ok(internal.nominal[0].blockers.includes("faltan-recibos"));
 assert.ok(internal.nominal[0].arms.some(a=>a.id===removed.runId&&a.outcome===null));
 assert.ok(internal.nominal[1].blockers.includes("tiempo-o-tokens-desconocidos"));
 assert.ok(internal.resilience[0].blockers.some(x=>x.startsWith("resiliencia-no-demostrada")));
 assert.ok(external.resilience.every(p=>!p.blockers.length));
});
test("mismo SHA no sustituye variante, y el comparador no admite un modelo distinto",()=>{
 let data=dataset();
 data.observations[0].variant="incorrecta";
 assert.throws(()=>reportR5Evidence(data),/no coinciden/);
 data=dataset();
 data.observations[0].model="fixture/otro";
 assert.ok(reportR5Evidence(data).series[0].nominal[0].blockers.includes("no-comparable:model"));
});
test("dos valores desconocidos no hacen comparable un contexto",()=>{
 const data=dataset();
 const pair=plan.r5.series[0].nominalPairs[0];
 for(const row of data.observations.filter(r=>pair.runs.some(run=>run.id===r.runId))){
  row.model="unknown";row.effort="desconocido";row.nodeVersion="UNKNOWN";
 }
 assert.deepEqual(reportR5Evidence(data).series[0].nominal[0].blockers,
  ["valor-efectivo-desconocido:model","valor-efectivo-desconocido:effort","valor-efectivo-desconocido:nodeVersion"]);
});
test("no reutiliza una sesión o un recibo entre clases o series",()=>{
 for(const key of ["sessionId","receiptDigest"]){
  const data=dataset();
  data.observations.at(-1)[key]=data.observations[0][key];
  assert.throws(()=>reportR5Evidence(data),/reutilizados/);
 }
});
test("no escoge una mayoría cuando cambian fixture y oráculo entre repeticiones",()=>{
 const data=dataset(),pair=plan.r5.series[0].nominalPairs[1];
 for(const row of data.observations.filter(r=>pair.runs.some(run=>run.id===r.runId))){
  row.inputDigest="f".repeat(64);row.oracleDigest="1".repeat(64);
 }
 const report=reportR5Evidence(data);
 const [internal,external]=report.series;
 assert.equal(internal.nominal.filter(p=>p.scenario===pair.scenario).length,3);
 for(const row of internal.nominal.filter(p=>p.scenario===pair.scenario)){
  assert.equal(row.status,"bloqueado");
  assert.deepEqual(row.blockers,["repeticiones-no-comparables:inputDigest","repeticiones-no-comparables:oracleDigest"]);
 }
 assert.ok(internal.nominal.filter(p=>p.scenario!==pair.scenario).every(p=>!p.blockers.length));
 assert.ok([...internal.resilience,...external.nominal,...external.resilience].every(p=>!p.blockers.length));
 assert.deepEqual(reportR5Evidence({...data,observations:[...data.observations].reverse()}),report);
});
test("la deriva de entorno también invalida las tres repeticiones de resiliencia",()=>{
 const data=dataset(),pair=plan.r5.series[1].resiliencePairs[1];
 for(const row of data.observations.filter(r=>pair.runs.some(run=>run.id===r.runId)))row.platform="darwin";
 const report=reportR5Evidence(data).series[1];
 assert.ok(report.resilience.filter(p=>p.scenario===pair.scenario).every(p=>
  p.status==="bloqueado"&&p.blockers.includes("repeticiones-no-comparables:platform")));
 assert.ok(report.nominal.every(p=>!p.blockers.length));
});
test("la CLI opera por stdin, rechaza errores y nunca acredita el origen declarado",()=>{
 const script=fileURLToPath(new URL("../scripts/r5-e4-report.mjs",import.meta.url));
 const env=process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{};
 const data=dataset();data.source="evidencia-declarada";
 const ok=spawnSync(process.execPath,[script],{input:JSON.stringify(data),env,encoding:"utf8",timeout:5000});
 assert.equal(ok.status,0,ok.stderr);
 assert.equal(JSON.parse(ok.stdout).authenticityVerified,false);
 const partial=spawnSync(process.execPath,[script],{input:"{",env,encoding:"utf8",timeout:5000});
 assert.equal(partial.status,2);assert.equal(partial.stdout,"");assert.match(partial.stderr,/JSON/);
});
