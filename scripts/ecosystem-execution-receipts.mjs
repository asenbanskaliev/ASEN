import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {constants,tmpdir} from "node:os";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {planPiSupportMatrix,validateCellObservation} from "./pi-support-matrix.mjs";
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");

const summaryNames=["tests","pass","fail","cancelled","skipped"];
const spawnErrorCodes=new Set(["ETIMEDOUT","ENOBUFS","ENOENT","EACCES","EPERM","EINVAL","EMFILE","ENFILE","ENOMEM","EAGAIN","E2BIG"]);
const selections={
 positive:"factory waits for initialized public inventories then registers one collision-free extension",
 negative:"command and tool collisions stop every registration before host mutation",
 failure:"partial host registration remains inert and requires a controlled Pi reload",
 recovery:"preflight rejection retries on a later session after the collision is removed",
};

function summarizeTap(result){
 const stdout=typeof result.stdout==="string"?result.stdout:"";
 const counts=Object.fromEntries(summaryNames.map(name=>[name,[]]));
 const seen=Object.fromEntries(Object.keys(selections).map(kind=>[kind,[]]));
 let topLevelPassed=0,topLevelFailed=0;
 for(const line of stdout.split(/\r?\n/u)){
  const summary=/^# (tests|pass|fail|cancelled|skipped) (0|[1-9]\d{0,8})$/u.exec(line);
  if(summary){
   const entries=counts[summary[1]];
   if(entries.length<2)entries.push(Number(summary[2])); // Sólo distinguir ausente, único y duplicado.
  }
  const subtest=/^(ok|not ok) \d+ - (.+)$/u.exec(line);
  if(!subtest)continue;
  const passed=subtest[1]==="ok";
  if(passed)topLevelPassed++;else topLevelFailed++;
  const kind=Object.keys(selections).find(key=>selections[key]===subtest[2]);
  if(kind&&seen[kind].length<2)seen[kind].push(passed);
 }
 return {counts,seen,topLevelPassed,topLevelFailed,stdout};
}

function failureDetail(result,tap,durationMs){
 // No conservar nombres de prueba arbitrarios, stderr ni propiedades del
 // error que puedan contener rutas, variables, argumentos o secretos.
 const {signal,error}=result;
 return {
  status:Number.isInteger(result.status)?result.status:null,
  signal:typeof signal==="string"&&Object.hasOwn(constants.signals,signal)?signal:null,
  errorCode:error===undefined?null:spawnErrorCodes.has(error?.code)?error.code:"UNKNOWN",
  ...(Number.isFinite(durationMs)?{durationMs:Math.round(durationMs)}:{}),
  stdoutBytes:Buffer.byteLength(tap.stdout),stderrBytes:typeof result.stderr==="string"?Buffer.byteLength(result.stderr):0,
  topLevelPassed:tap.topLevelPassed,topLevelFailed:tap.topLevelFailed,
  summary:Object.fromEntries(summaryNames.map(name=>[name,
   tap.counts[name].length===1?tap.counts[name][0]:tap.counts[name].length===0?null:"duplicate"
  ])),
 };
}

function requireTapSuccess(result,tap,durationMs){
 const fail=reason=>{throw Error(`Evidencia TAP no admitida (${reason}): ${JSON.stringify(failureDetail(result,tap,durationMs))}`);};
 if(result.status!==0||result.signal!==null||result.error!==undefined)fail("el proceso no terminó normalmente con éxito");
 if(summaryNames.some(name=>tap.counts[name].length!==1))fail("resumen incompleto o duplicado");
 const total=tap.counts.tests[0];
 if(total===0||tap.counts.pass[0]!==total||["fail","cancelled","skipped"].some(name=>tap.counts[name][0]!==0))
  fail("la suite no completó todas las pruebas sin fallos ni omisiones");
 return total;
}

export function admitTapResult(result){
 return requireTapSuccess(result,summarizeTap(result));
}

export function collectPreflightReceipts(run=spawnSync){
 const args=["--import","tsx","--test","--test-reporter=tap","tests/pi-host-preflight.test.ts"];
 const home=mkdtempSync(join(tmpdir(),"asen-ecosystem-preflight-"));
 let result,durationMs,cleanupFailed=false;
 try{
  const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
   TMPDIR:home,TEMP:home,TMP:home,PI_CODING_AGENT_DIR:join(home,"pi"),ASEN_NO_SKILL_REGISTRY:"1"};
  // Las cuatro afirmaciones provienen de esta misma suite. Una sola ejecución,
  // sin reintentos, tiene 120 s de plazo (antes: cuatro ejecuciones de 60 s).
  const start=performance.now();
  result=run(process.execPath,args,{env,encoding:"utf8",timeout:120_000,maxBuffer:4*1024*1024});
  durationMs=performance.now()-start;
 }finally{
  try{rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
  catch{cleanupFailed=true;} // Conservar un diagnóstico anterior del proceso.
 }
 const tap=summarizeTap(result);
 const total=requireTapSuccess(result,tap,durationMs);
 if(cleanupFailed)throw Error("Evidencia TAP no admitida (no se pudo limpiar el entorno efímero)");
 for(const [kind,seen] of Object.entries(tap.seen)){
  if(seen.length!==1||seen[0]!==true)
   throw Error(`Evidencia TAP no admitida (falta un subtest PASS exacto: ${kind}): ${JSON.stringify(failureDetail(result,tap,durationMs))}`);
 }
 const command=`node ${args.join(" ")}`,log=tap.stdout;
 return Object.entries(selections).map(([kind,subtest])=>({kind,command,log,
  observation:`Ejecución compartida de preflight: ${total} pruebas completadas; subtest PASS exacto: ${subtest}`}));
}

export function main({output=process.argv[2],matrix=process.argv[3],candidate=process.env.ASEN_EXPECTED_SHA}={}){
 assert.match(candidate??"",/^[a-f0-9]{40}$/);
 assert.equal(execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),candidate);
 assert.ok(output&&matrix,"Usage: ecosystem-execution-receipts.mjs <output> <matrix-directory>");
 const out=resolve(output);
 const sourceBytes=readFileSync(new URL("../registry/parity/ecosystem-sources-v1.json",import.meta.url));
 const sourceCommit=JSON.parse(sourceBytes).commit;
 const emit=(kind,executionClass,command,observation,log)=>{
  const record={id:`ECO-02A-${process.platform}-${kind}`,candidate,sourceCommit,kind,class:executionClass,
   command,observation,result:"PASS",sourceManifestSha256:sha256(sourceBytes),logSha256:sha256(log)};
  writeFileSync(join(out,`${kind}.log`),log);
  writeFileSync(join(out,`${kind}.json`),JSON.stringify(record,null,2)+"\n");
 };
 const receipts=collectPreflightReceipts(),cells=[];
 const planned=planPiSupportMatrix().filter(item=>item.platform===process.platform),versions=[...new Set(planned.map(item=>item.version))];
 for(const {version,mode} of planned){
  const bytes=readFileSync(join(resolve(matrix),`${process.platform}-${version}-${mode}.json`));
  const cell=JSON.parse(bytes);
  assert.equal(cell.candidate,candidate);assert.equal(cell.sourceCommit,sourceCommit);assert.equal(cell.result,"PASS");
  assert.equal(cell.version,version);assert.equal(cell.mode,mode);assert.equal(cell.platform,process.platform);
  validateCellObservation(cell,cell.observation);
  assert.equal(sha256(readFileSync(join(resolve(matrix),`${cell.id}.log`))),cell.observation.logSha256);
  assert.equal(cell.observation.exitCode,0);assert.equal(cell.observation.signal,null);
  assert.equal(cell.observation.timedOut,false);assert.equal(cell.observation.modelCalls,0);
  cells.push({id:cell.id,sha256:sha256(bytes)});
 }
 const platform={linux:"linux",win32:"windows",darwin:"macos"}[process.platform];assert.ok(platform);
 // Sólo emitir recibos después de admitir todos los subtests y celdas.
 mkdirSync(out,{recursive:true});
 for(const {kind,command,observation,log} of receipts)
  emit(kind,"DETERMINISTIC_EXECUTION",command,observation,log);
 const log=JSON.stringify(cells,null,2)+"\n";
 emit(platform,"OS_RUNTIME","npm run verify:pi-matrix",`${planned.length} packed real-host cells on this operating system completed with natural exit and no model calls`,log);
 emit("pi-host","REAL_PI_HOST","npm run verify:pi-matrix",`Pi ${versions.join(" and ")} in four public modes; bounded lifecycle sample, not complete behavior parity`,log);
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{main();}catch(error){console.error(error);process.exitCode=1;}
}
