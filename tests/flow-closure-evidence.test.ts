import test from "node:test";
import assert from "node:assert/strict";
import {auditFlowPoints16to18,inspectFlow17,inspectComparison16,inspectPiMatrix18,selectPiMatrixVersion,comparePiVersions,
 isPiMatrixReceiptPath,type PiMatrixEvidence,type FlowEndToEndWitness} from "../src/runtime/agents/flow-closure-evidence.js";
import type {AgentFlowSeriesPair} from "../src/review/agent-flow-series-comparison.js";

const sha="a".repeat(40),reference="ce64a9a708e50c0ca899c8023140e63f29f293e1";
const mkMatrix=(version="1.2.0"):PiMatrixEvidence[]=>["linux","win32","darwin"].flatMap(platform=>
 ["tui","rpc","json","print"].map(mode=>({
  id:platform+"-"+version+"-"+mode,platform:platform as PiMatrixEvidence["platform"],
  mode:mode as PiMatrixEvidence["mode"],version,
  candidate:sha,artifactSha256:"c".repeat(64),result:"PASS" as const,
  observation:{mode,hasUI:mode==="tui",commands:["asen"],
   tools:["asen_ask_choice","ask_user_choice","ask_user_question"],
   modelCalls:0,shutdownObserved:true,exitCode:0,signal:null,
   timedOut:false,keyboardCommandObserved:mode==="tui"}
 })));
test("18 exige las 12 celdas reales y nunca infiere capacidad de Writer autónomo",()=>{
 const result=inspectPiMatrix18(sha,mkMatrix());
 assert.equal(result.status,"evidence-ready-for-independent-audit");
 assert.equal(result.cellsObserved,12);
 assert.equal(result.authenticatedWriterSupported,false);
 assert.equal(result.autonomousChildLaunchProven,false);
 assert.equal(result.globalFull,false);
});
test("18 acepta una matriz completa de Pi 1.6.0 y rechaza mezclar versiones",()=>{
 const modern=inspectPiMatrix18(sha,mkMatrix("1.6.0"));
 assert.equal(modern.status,"evidence-ready-for-independent-audit");
 assert.equal(modern.cellsObserved,12);
 const mixed=inspectPiMatrix18(sha,mkMatrix("1.6.0").map((row,index)=>
  index===0?{...row,version:"1.2.0",id:"linux-1.2.0-"+row.mode}:row));
 assert.equal(mixed.status,"blocked");
 assert.ok(mixed.blockers.includes("La matriz Pi debe usar una única versión soportada"));
 assert.equal(isPiMatrixReceiptPath("matrix-evidence/win32-1.6.0-rpc.json"),true);
});

test("18 admite exactamente Pi 1.8.0 sin declarar aceptación ni capacidades de escritura",()=>{
 const report=auditFlowPoints16to18({sha,matrix:mkMatrix("1.8.0"),flow:null,pairs:null});
 assert.equal(report.point18.status,"evidence-ready-for-independent-audit");
 assert.equal(report.point18.piVersion,"1.8.0");
 assert.equal(report.point18.cellsObserved,12);
 for(const point of [report.point16,report.point17,report.point18]){
  assert.equal(point.accepted,false);
  assert.equal(point.evidenceOnly,true);
 }
 assert.equal(report.point16.status,"blocked");
 assert.equal(report.point17.status,"blocked");
 assert.equal(report.point18.authenticatedWriterSupported,false);
 assert.equal(report.point18.autonomousChildLaunchProven,false);
 assert.equal(report.globalFull,false);
 assert.equal(isPiMatrixReceiptPath("asen-pi18-Windows-"+sha+"/win32-1.8.0-rpc.json"),true);
 for(const version of ["1.8","1.8.1","1.80.0"])assert.equal(isPiMatrixReceiptPath("win32-"+version+"-rpc.json"),false);
});

test("18 exige la versión explícita completa y no subsana huecos con el carril histórico",()=>{
 const reference=mkMatrix("1.8.0"),legacy=mkMatrix("1.6.0");
 const missing=selectPiMatrixVersion([...legacy,...reference.slice(1)],"1.8.0");
 assert.equal(missing.version,"1.8.0");
 assert.equal(missing.cells.length,11);
 assert.equal(inspectPiMatrix18(sha,missing.cells).status,"blocked");
 assert.equal(selectPiMatrixVersion(legacy,"1.8.0").version,null);
 assert.equal(selectPiMatrixVersion([...legacy,...reference]).version,"1.8.0");
 const mixed=inspectPiMatrix18(sha,[...reference.slice(1),legacy[0]!]);
 assert.equal(mixed.status,"blocked");
 assert.equal(mixed.piVersion,null);
 const invalid=[
  {...reference[0]!,candidate:"b".repeat(40)},
  {...reference[0]!,artifactSha256:"d".repeat(64)},
  {...reference[0]!,artifactSha256:["c".repeat(64)] as unknown as string},
  {...reference[0]!,observation:{...reference[0]!.observation!,keyboardCommandObserved:false}},
 ];
 for(const cell of invalid){
  const report=inspectPiMatrix18(sha,[cell,...reference.slice(1)]);
  assert.equal(report.status,"blocked");
  assert.equal(report.accepted,false);
 }
});

test("18 bloquea versiones equivocadas, ausencias, duplicados y datos de salida falsos",()=>{
 const rows=mkMatrix();
 const changed=[
  rows.slice(1),
  [...rows.slice(0,11),rows[0]!],
  rows.map((row,i)=>i===0?{...row,candidate:"b".repeat(40)}:row),
  rows.map((row,i)=>i===0?{...row,version:"1.5.2"}:row),
  rows.map((row,i)=>i===0?{...row,result:"SKIP" as const}:row),
  rows.map((row,i)=>i===0?{...row,observation:{...row.observation!,modelCalls:1}}:row),
  rows.map((row,i)=>i===0?{...row,observation:{...row.observation!,shutdownObserved:false}}:row),
 ];
 for(const candidate of changed)assert.equal(inspectPiMatrix18(sha,candidate).status,"blocked");
});
const writer=(id:"a"|"b")=>({
 taskId:"tarea-"+id,sessionId:"sesion-"+id,worktree:"trabajo-"+id,
 modelActual:"nvidia/modelo-"+id,candidateSha:sha,
 authorizedPaths:["src/"+id+".ts"],changedPaths:["src/"+id+".ts"],
 startedAtMs:id==="a"?100:200,completedAtMs:id==="a"?400:500,
 piProcessObserved:true,providerReceiptObserved:true,humanGrantVerified:true,
 testsPassed:true,nativeWriteObserved:true
});
const flow=():FlowEndToEndWitness=>({
 candidateSha:sha,githubRunId:"44755907429",writers:[writer("a"),writer("b")],
 review:{modelA:"nvidia/revisor-a",modelB:"nvidia/revisor-b",
  judgeAReceiptObserved:true,judgeBReceiptObserved:true,
  verdictA:"pass",verdictB:"pass",unresolvedFindings:0},
 joinedTestsPassed:true,exactCandidateChecked:true,
 humanAcceptanceVerified:true,automaticMerge:false
});
test("17 recibe solo una propuesta de auditoría, jamás aceptación automática",()=>{
 const result=inspectFlow17(sha,flow());
 assert.equal(result.status,"evidence-ready-for-independent-audit");
 assert.equal(result.evidenceOnly,true);
 assert.equal(result.accepted,false);
 assert.equal(result.globalFull,false);
});
test("17 rechaza conflictos, permisos, ejecuciones sin solape y revisión incompleta",()=>{
 const ok=flow(),a=ok.writers[0]!,b=ok.writers[1]!;
 const rejected:FlowEndToEndWitness[]=[
  {...ok,writers:[a,{...b,sessionId:a.sessionId}]},
  {...ok,writers:[a,{...b,changedPaths:a.changedPaths}]},
  {...ok,writers:[a,{...b,authorizedPaths:a.authorizedPaths}]},
  {...ok,writers:[a,{...b,startedAtMs:500,completedAtMs:600}]},
  {...ok,writers:[a,{...b,humanGrantVerified:false}]},
  {...ok,writers:[a,{...b,nativeWriteObserved:false}]},
  {...ok,review:{...ok.review,judgeBReceiptObserved:false}},
  {...ok,review:{...ok.review,verdictA:"unknown"}},
  {...ok,humanAcceptanceVerified:false},
  {...ok,githubRunId:"no-es-real"},
  {...ok,writers:[{...a,humanGrantVerified:"false"} as unknown as FlowEndToEndWitness["writers"][number],b]},
  {...ok,writers:[{...a,providerReceiptObserved:"true"} as unknown as FlowEndToEndWitness["writers"][number],b]},
  {...ok,writers:[{...a,nativeWriteObserved:1} as unknown as FlowEndToEndWitness["writers"][number],b]},
  {...ok,writers:[{...a,authorizedPaths:null} as unknown as FlowEndToEndWitness["writers"][number],b]},
  {...ok,writers:[a,{...b,changedPaths:null} as unknown as FlowEndToEndWitness["writers"][number]]}
 ];
 assert.equal(inspectFlow17(sha,null).status,"blocked");
 for(const candidate of rejected)
  assert.equal(inspectFlow17(sha,candidate).status,"blocked");
});
test("17 bloquea pruebas parciales u omitidas aunque los escritores y revisores tengan recibos",()=>{
 const ok=flow(),[a,b]=ok.writers;
 assert.ok(a&&b);
 const {joinedTestsPassed:_omittedJoined,...omitted}=ok;
 const {testsPassed:_omittedWorkerTests,...workerOmitted}=a;
 for(const proof of [
  {...ok,joinedTestsPassed:false},omitted as FlowEndToEndWitness,
  {...ok,writers:[{...a,testsPassed:false},b]},
  {...ok,writers:[workerOmitted as FlowEndToEndWitness["writers"][number],b]},
 ] as const){
  const result=inspectFlow17(sha,proof);
  assert.equal(result.status,"blocked");assert.equal(result.accepted,false);assert.equal(result.globalFull,false);
 }
});
test("17 bloquea identidades de revisión desconocidas, duplicadas o del propio Writer",()=>{
 const ok=flow(),a=ok.writers[0]!,b=ok.writers[1]!;
 for(const [modelA,modelB] of [
  ["unknown",ok.review.modelB],["nvidia/unknown",ok.review.modelB],
  [a.modelActual,ok.review.modelB],[ok.review.modelA,b.modelActual],
  ["nvidia/nvidia/modelo-a",ok.review.modelB],
  [ok.review.modelA,"nvidia/nvidia/revisor-a"]
 ] as const){
  const result=inspectFlow17(sha,{...ok,review:{...ok.review,modelA,modelB}});
  assert.equal(result.status,"blocked",modelA+" / "+modelB);
  assert.equal(result.accepted,false);
 }
});
test("16 no confunde 18 recibos falsos o inexistentes con una comparación real",()=>{
 assert.equal(inspectComparison16(sha,null).status,"blocked");
 const malformed=[{scenario:"directo",repetition:1,asen:{commit:sha},
  reference:{commit:reference}}] as unknown as AgentFlowSeriesPair[];
 assert.equal(inspectComparison16(sha,malformed).status,"blocked");
 assert.equal(inspectComparison16(sha,[]).status,"blocked");
 for(const malformed of [{},false,{"0":{}}]){
  assert.equal(inspectComparison16(sha,malformed as unknown as AgentFlowSeriesPair[]).status,"blocked");
 }
});
test("informe conjunto 16-18 nunca declara finalizado sin verificación independiente",()=>{
 const report=auditFlowPoints16to18({sha,matrix:mkMatrix(),flow:null,pairs:null});
 assert.equal(report.point18.status,"evidence-ready-for-independent-audit");
 assert.equal(report.point17.status,"blocked");
 assert.equal(report.point16.status,"blocked");
 assert.equal(report.globalFull,false);
 assert.throws(()=>auditFlowPoints16to18({sha:"no-es-sha",matrix:[],flow:null,pairs:null}));
});

test("18 incluye win32 al leer los recibos del mismo candidato en CI",()=>{
 for(const platform of ["linux","win32","darwin"])
  for(const mode of ["tui","rpc","json","print"]){
   assert.equal(isPiMatrixReceiptPath(platform+"-1.2.0-"+mode+".json"),true);
   assert.equal(isPiMatrixReceiptPath("matrix-evidence/"+platform+"-1.2.0-"+mode+".json"),true);
  }
 for(const name of ["win-1.2.0-rpc.json","win32-1.5.2-rpc.json",
  "../../win32-1.2.0-rpc.json","win32-1.2.0-other.json",
  "linux-1.2.0-rpc.json.bak","windows-1.2.0-rpc.json",
  "win32-1X2X0-rpcZjson"])
  assert.equal(isPiMatrixReceiptPath(name),false,name);
});


test("la matriz se selecciona por versión y nunca mezcla celdas de dos versiones",()=>{
 const modern=mkMatrix("1.6.0"),legacy=mkMatrix("1.2.0");
 const together=[...legacy,...modern];
 const selected=selectPiMatrixVersion(together);
 assert.equal(selected.version,"1.6.0","con dos matrices completas se informa la mayor");
 assert.equal(selected.cells.length,12);
 assert.equal(inspectPiMatrix18(sha,selected.cells).status,"evidence-ready-for-independent-audit");
 const legacyOnly=selectPiMatrixVersion(together,"1.2.0");
 assert.equal(legacyOnly.version,"1.2.0");
 assert.equal(legacyOnly.cells[0]!.version,"1.2.0");
 const partial=selectPiMatrixVersion([...legacy,...modern.slice(0,6)]);
 assert.equal(partial.version,"1.2.0","una matriz incompleta no desplaza a la completa");
 const unknown=selectPiMatrixVersion(together,"9.9.9");
 assert.equal(unknown.version,null);
 assert.equal(unknown.cells.length,0);
});


test("las versiones se comparan numericamente, no como texto",()=>{
 assert.ok(comparePiVersions("1.10.0","1.6.0")>0,"1.10 es mayor que 1.6");
 assert.ok(comparePiVersions("1.2.0","1.6.0")<0);
 assert.equal(comparePiVersions("1.6.0","1.6.0"),0);
 assert.ok(comparePiVersions("2.0.0","1.99.99")>0);
});
