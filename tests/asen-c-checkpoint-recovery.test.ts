import assert from "node:assert/strict";
import test from "node:test";
import {assertNativeReviewCheckpointProgress,readNativeReviewMetrics,nativeReviewCheckpointStatus,hasIncompatibleNativeReviewCheckpoint,restoreNativeIntegrationReview,canResumeUnstartedDualReview,markNativeDualReviewPending} from "../src/runtime/lifecycle/native-integration-review.js";
import {loadReceiptSigningKey} from "../src/evidence/review-receipt.js";
import {createHash,createHmac} from "node:crypto";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

const hash="a".repeat(64);
const base={schema:"asen.native-review/v1",key:"candidate",policyHash:hash,receiptSignature:hash} as const;
const judge={route:"nvidia/judge-a",evidence:"provider-response-match" as const,verdict:"pass" as const};

test("G06 no convierte una revisión doble interrumpida en una revisión recuperable",()=>{
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-reviewed",attemptStarted:true,judges:[judge]} as any),/incompleto|inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-pending",attemptStarted:false,judges:[judge]} as any),/incompleto|inválido/u);
});

test("G06 conserva únicamente los dos estados recuperables completos",()=>{
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...base,phase:"joint-tests-reviewed",judges:[]} as any));
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-reviewed",attemptStarted:true,judges:[judge,{...judge,route:"nvidia/judge-b"}],findingsCount:0} as any));
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-reviewed",judges:[judge,{...judge,route:"nvidia/judge-b"}],findingsCount:0} as any),"los terminales históricos siguen siendo legibles");
});

test("G05 conserva un intento iniciado como bloqueo recuperable, sin repetir jueces",()=>{
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-pending",attemptStarted:true,judges:[]} as any));
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-pending",attemptStarted:true,judges:[judge]} as any));
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-pending",attemptStarted:true,judges:[judge,{...judge,route:"nvidia/judge-b"}]} as any));
});

test("G06 conserva la firma autenticada del recibo en checkpoints recuperables",()=>{
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,receiptSignature:"hmac-sha256-incorrecto",phase:"dual-pending",attemptStarted:false,judges:[]} as any),/inválido/u);
 for(const signature of [hash,hash.toUpperCase(),"hmac-sha256:"+hash,"hmac-sha256:"+hash.toUpperCase()]){
  assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...base,receiptSignature:signature,phase:"dual-pending",attemptStarted:false,judges:[]} as any));
 }
 for(const signature of ["HMAC-SHA256:"+hash,"hmac-sha256:"+"g".repeat(64),"hmac-sha256:"+hash.slice(1)]){
  assert.throws(()=>assertNativeReviewCheckpointProgress({...base,receiptSignature:signature,phase:"dual-pending",attemptStarted:false,judges:[]} as any),/inválido/u);
 }
});

test("G06 rechaza recibos y referencias Fix que no estén ligados de forma exacta",()=>{
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,receiptSignature:null,phase:"dual-pending",attemptStarted:false,judges:[]} as any),/inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-findings",attemptStarted:true,judges:[judge,{...judge,route:"nvidia/judge-b",verdict:"fail"}],findingsCount:1,fixProposalId:"no-firmado"} as any),/inválido/u);
});

test("G04 exige dos jueces distintos y estados coherentes con sus dictámenes",()=>{
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-reviewed",attemptStarted:true,judges:[judge,judge],findingsCount:0} as any),/inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-reviewed",attemptStarted:true,judges:[judge,{...judge,route:"nvidia/judge-b",verdict:"fail"}],findingsCount:0} as any),/inválido/u);
 // Ambos jueces pueden dar pass con hallazgos leves: conservarlos, nunca aprobar el candidato.
 const findings={...base,phase:"dual-findings",attemptStarted:true,judges:[judge,{...judge,route:"nvidia/judge-b"}]};
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...findings,findingsCount:1} as any));
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...findings,judges:[judge,{...judge,route:"nvidia/judge-b",verdict:"fail"}],findingsCount:1} as any));
 assert.throws(()=>assertNativeReviewCheckpointProgress({...findings,findingsCount:0} as any),/inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress(findings as any),/inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress({...findings,phase:"dual-reviewed",findingsCount:1} as any),/inválido/u);
});


test("G04 admite pendientes históricos solo para inspección, sin inventar dictámenes",()=>{
 for(const judges of [[],[judge],[judge,{...judge,route:"nvidia/judge-b"}]]){
  assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-pending",judges} as any));
 }
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-pending",judges:[{...judge,verdict:undefined}]} as any),/incompleto|inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-pending",attemptStarted:null,judges:[]} as any),/incompleto|inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress({...base,phase:"dual-pending",judges:[judge,judge]} as any),/inválido/u);
});


test("G05 rechaza identidades equivalentes y métricas imposibles en dictámenes persistidos",()=>{
 const pending={...base,phase:"dual-pending",attemptStarted:true} as const;
 assert.throws(()=>assertNativeReviewCheckpointProgress({...pending,judges:[judge,{...judge,route:"nvidia/nvidia/judge-a"}]} as any),/inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress({...pending,judges:[{...judge,route:"nvidia/../x"}]} as any),/inválido/u);
 const usage={input:12,output:4,total:16,costUsd:null,billingVerified:false};
 assert.doesNotThrow(()=>assertNativeReviewCheckpointProgress({...pending,judges:[{...judge,usage,elapsedMs:0}]} as any));
 for(const bad of [{...usage,input:-1},{...usage,output:"4"},{...usage,total:Infinity},{...usage,costUsd:-1},{...usage,billingVerified:true}])assert.throws(()=>assertNativeReviewCheckpointProgress({...pending,judges:[{...judge,usage:bad}]} as any),/inválido/u);
 assert.throws(()=>assertNativeReviewCheckpointProgress({...pending,judges:[{...judge,elapsedMs:-1}]} as any),/inválido/u);
});

test("G05 conserva diagnóstico de registros v1 firmados incompatibles, sin tratarlos como dictámenes válidos",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"asen-g05-checkpoint-")),projectId=join(dir,"project"),sessionId="sesion";
 try{
  const signingKey=await loadReceiptSigningKey(dir),commit="a".repeat(40),tree="b".repeat(40);
  async function save(batchId:string,session:string,judges:readonly unknown[],validMac=true){
   const key=JSON.stringify([batchId,projectId,commit,tree,session]);
   const body=JSON.stringify({...base,key,phase:"dual-reviewed",attemptStarted:true,findingsCount:0,judges});
   const mac=validMac?createHmac("sha256",signingKey).update("asen.native-review/v1\0"+body).digest("hex"):"0".repeat(64);
   const name="native-review-"+createHash("sha256").update(key).digest("hex")+".json";
   await writeFile(join(dir,name),JSON.stringify({body,mac}),{mode:0o600});
  }
  const equivalent=[judge,{...judge,route:"nvidia/nvidia/judge-a"}];
  await save("duplicado",sessionId,equivalent);
  await save("consumo",sessionId,[judge,{...judge,route:"nvidia/judge-b",usage:{input:1,output:2,total:3,costUsd:0,billingVerified:true}}]);
  await save("valido",sessionId,[judge,{...judge,route:"nvidia/judge-b"}]);
  await save("otra-sesion","otra",equivalent);
  await save("firma-invalida",sessionId,equivalent,false);
  const metrics=await readNativeReviewMetrics(dir,{projectId,sessionId});
  assert.deepEqual(metrics.reviews.map(row=>row.batchId),["valido"]);
  assert.equal(metrics.unavailable,3);
  assert.equal(metrics.billingVerified,false);
  const input=(batchId:string)=>({candidate:{batchId,repository:projectId,commit,tree},sessionId,storageDir:dir,
   todos:{list:async()=>{throw Error("No consultar política con registro incompatible");}},
   receipts:{readReceiptState:async()=>{throw Error("No consultar recibos con registro incompatible");}}
  } as unknown as Parameters<typeof nativeReviewCheckpointStatus>[0]);
  for(const batchId of ["duplicado","consumo"]){
   assert.equal(await hasIncompatibleNativeReviewCheckpoint(input(batchId)),true);
   assert.equal(await nativeReviewCheckpointStatus(input(batchId)),"incompatible-v1");
   await assert.rejects(()=>restoreNativeIntegrationReview(input(batchId)),/Checkpoint v1 incompatible/u);
   await assert.rejects(()=>canResumeUnstartedDualReview(input(batchId)),/Checkpoint v1 incompatible/u);
   await assert.rejects(()=>markNativeDualReviewPending(input(batchId)),/Checkpoint v1 incompatible/u);
  }
  // Una recuperación completada no necesita reconstruir la política de raíces planificadas.
  assert.equal(await hasIncompatibleNativeReviewCheckpoint(input("valido")),false);
  assert.equal(await hasIncompatibleNativeReviewCheckpoint(input("ausente")),false);
  await assert.rejects(()=>hasIncompatibleNativeReviewCheckpoint(input("firma-invalida")),/sin firma válida/u);
  await assert.rejects(()=>nativeReviewCheckpointStatus(input("firma-invalida")),/sin firma válida/u);
  assert.equal(await nativeReviewCheckpointStatus(input("ausente")),"absent");
  assert.deepEqual(metrics.blockedHistorical.map(row=>row.batchId).sort(),["consumo","duplicado"]);
  for(const row of metrics.blockedHistorical){
   assert.equal(row.reason,"incompatible-v1");assert.equal(row.acceptance,"not-accepted");
   assert.equal(row.autoRetry,false);assert.equal(row.autoMerge,false);
   assert.equal("judges" in row,false);assert.equal("usage" in row,false);
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});
