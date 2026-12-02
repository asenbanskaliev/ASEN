import test from "node:test";
import assert from "node:assert/strict";
import {observeP04Ui,observePlanNotification,sameP04PhysicalPath} from "../scripts/p04-native-ui-observation.mjs";
test("P04 conserva la respuesta y el receptor reales de Pi",async()=>{
 let calls=0;const ui={async confirm(){assert.equal(this,ui);calls++;return false;},notify(){assert.equal(this,ui);return 42;}};
 const original=ui.confirm;const report={};const restore=observeP04Ui(ui,fields=>Object.assign(report,fields));
 assert.equal(await ui.confirm("Autorizar las dos escrituras ODD exactas de este lote?"),false);
 assert.equal(calls,1);assert.equal(report.writerBatchConfirmed,false);assert.equal(report.writerBatchConfirmedAnswered,true);
 assert.equal(ui.notify(JSON.stringify({status:"declined",started:[],blockers:[]})),42);
 assert.equal(report.supervisorDeclined,true);restore();assert.equal(ui.confirm,original);
});
test("P04 clasifica sin copiar rutas, mensajes o secretos",()=>{
 const fields=observePlanNotification(JSON.stringify({supervisedLaunch:{status:"partial-needs-review",started:[],blockers:["id: Worker dispatch blocked or ambiguous; inspect persisted Todo/Agent records","private-secret"]}}));
 assert.equal(fields.dispatchBlocked,true);assert.equal(fields.unclassifiedBlocker,true);assert.equal(fields.twoAdmitted,false);
 assert.ok(!JSON.stringify(fields).includes("private-secret"));
 assert.deepEqual(observePlanNotification("private-secret"),{});
 assert.deepEqual(observePlanNotification(JSON.stringify({status:"started"})),{});
});

test("P04 reconoce solo códigos de bloqueo conocidos",()=>{
 const message=code=>JSON.stringify({status:"partial-needs-review",started:[],blockers:[],dispatchBlockCode:code});
 assert.equal(observePlanNotification(message("candidate-identity")).dispatchCode_candidate_identity,true);
 assert.equal(observePlanNotification(message("worker-consent")).dispatchCode_worker_consent,true);
 assert.ok(!JSON.stringify(observePlanNotification(message("secret-token"))).includes("secret-token"));
});

test("P04 un fallo del testigo no cambia confirmación ni notificación",async()=>{
 const ui={async confirm(){return true;},notify(){return 42;}};
 const restore=observeP04Ui(ui,()=>{throw Error("disco");});
 assert.equal(await ui.confirm("Autorizar las dos escrituras ODD exactas de este lote?"),true);
 assert.throws(()=>restore.assertRecorded(),/observation failed/);restore();
 const notifyObserver=observeP04Ui(ui,()=>{throw Error("disco");});
 assert.equal(ui.notify(JSON.stringify({status:"started",started:[],blockers:[]})),42);
 assert.throws(()=>notifyObserver.assertRecorded(),/observation failed/);notifyObserver();
});

test("P04 distingue objetos físicos incluso cuando cambia solo la grafía",async()=>{
 const {mkdtemp,mkdir,rm}=await import("node:fs/promises"),{tmpdir}=await import("node:os"),{join}=await import("node:path");
 const base=await mkdtemp(join(tmpdir(),"p04-identidad-"));
 try{
  const a=join(base,"Raiz"),b=join(base,"RAIZ"),other=join(base,"Otra");
  await mkdir(a);await mkdir(other);
  assert.equal(sameP04PhysicalPath(a,a),true);
  assert.equal(sameP04PhysicalPath(a,other),false);
  assert.equal(sameP04PhysicalPath(a,join(base,"ausente")),false);
  try{await mkdir(b);}catch(error){if(error.code!=="EEXIST")throw error;assert.equal(sameP04PhysicalPath(a,b),true);return;}
  assert.equal(sameP04PhysicalPath(a,b),false);
 }finally{await rm(base,{recursive:true,force:true});}
});

const expectedTitles=["Preparar dos carpetas Git aisladas?","Preparar sesiones hijas Pi sin iniciar modelos?","Autorizar las dos escrituras ODD exactas de este lote?"];
test("P04 solo acredita tres respuestas afirmativas en orden y sin diálogos pendientes",async()=>{
 let release;
 const ui={confirm(title){return title==="adicional"?new Promise(resolve=>{release=resolve;}):Promise.resolve(true);},notify(){}};
 const report={},restore=observeP04Ui(ui,fields=>Object.assign(report,fields));
 try{
  for(const [index,title] of expectedTitles.entries()){
   assert.equal(await ui.confirm(title),true);
   assert.equal(report.confirmationsComplete,index===2);
  }
  const extra=ui.confirm("adicional");
  assert.equal(report.unexpectedDialog,true);assert.equal(report.confirmationsComplete,false);
  release(false);assert.equal(await extra,false);assert.equal(report.confirmationsComplete,false);
 }finally{restore();}
});
test("P04 rechaza confirmaciones repetidas, fuera de orden, negativas y solapadas",async()=>{
 for(const sequence of [[0,0,1,2],[1,0,2],[0,1,2,2]]){
  const report={},ui={async confirm(){return true;},notify(){}},restore=observeP04Ui(ui,fields=>Object.assign(report,fields));
  try{for(const index of sequence)assert.equal(await ui.confirm(expectedTitles[index]),true);assert.equal(report.unexpectedDialog,true);assert.equal(report.confirmationsComplete,false);}finally{restore();}
 }
 for(const rejected of [false,true]){
  const report={},ui={async confirm(title){if(title===expectedTitles[1]){if(rejected)throw Error("cancelado");return false;}return true;},notify(){}},restore=observeP04Ui(ui,fields=>Object.assign(report,fields));
  try{
   await ui.confirm(expectedTitles[0]);
   if(rejected)await assert.rejects(ui.confirm(expectedTitles[1]),/cancelado/);else assert.equal(await ui.confirm(expectedTitles[1]),false);
   await ui.confirm(expectedTitles[2]);assert.equal(report.confirmationsComplete,false);
  }finally{restore();}
 }
 const pending=[],report={},ui={confirm(){return new Promise(resolve=>pending.push(resolve));},notify(){}},restore=observeP04Ui(ui,fields=>Object.assign(report,fields));
 try{
  const first=ui.confirm(expectedTitles[0]),second=ui.confirm(expectedTitles[1]);
  assert.equal(report.unexpectedDialog,true);assert.equal(report.confirmationsComplete,false);
  pending[0](true);pending[1](true);await Promise.all([first,second]);
  const third=ui.confirm(expectedTitles[2]);pending[2](true);await third;
  assert.equal(report.confirmationsComplete,false);
 }finally{restore();}
});

test("P04 reconoce ambas causas de reserva consumida sin perder ninguna",()=>{
 const messages=["Supervisor intent already claimed or journal unavailable; inspect child Todos and agents, no replay","Supervisor batch already claimed: inspect durable child Todos and Agents; never retry"];
 for(const blockers of [[messages[0]],[messages[1]],messages,["privado: "+messages[1]]]){
  const result=observePlanNotification(JSON.stringify({status:"blocked",started:[],blockers}));
  assert.equal(result.claimBlocked,true);assert.equal(result.unclassifiedBlocker,false);assert.equal(result.twoAdmitted,false);assert.ok(!JSON.stringify(result).includes("privado"));
 }
 const empty=observePlanNotification(JSON.stringify({status:"blocked",started:[],blockers:[]}));assert.equal(empty.claimBlocked,false);
});

test("P04 distingue el primer diálogo pendiente de una notificación con el mismo título",async()=>{
 let answer;const report={},ui={confirm(){return new Promise(resolve=>{answer=resolve;});},notify(){}},restore=observeP04Ui(ui,fields=>Object.assign(report,fields));
 try{
  ui.notify(expectedTitles[0]);assert.notEqual(report.firstConfirmationPending,true);
  const pending=ui.confirm(expectedTitles[0]);assert.equal(report.firstConfirmationPending,true);assert.notEqual(report.worktreeConfirmedAnswered,true);
  answer(false);assert.equal(await pending,false);assert.equal(report.firstConfirmationPending,false);assert.equal(report.worktreeConfirmedAnswered,true);
 }finally{restore();}
});

// Distinguir la entrada real al tercer confirm de la detección de su renderizado.
test("P04 identifica el tercer consentimiento pendiente sin concederlo",async()=>{
 let answer;const report={},ui={confirm(title){return title===expectedTitles[2]?new Promise(resolve=>{answer=resolve;}):Promise.resolve(true);},notify(){}},restore=observeP04Ui(ui,fields=>Object.assign(report,fields));
 try{
  await ui.confirm(expectedTitles[0]);await ui.confirm(expectedTitles[1]);
  assert.equal(report.writerConfirmationPending,false);
  ui.notify(expectedTitles[2]);assert.equal(report.writerConfirmationPending,false);
  const third=ui.confirm(expectedTitles[2]);
  assert.equal(report.writerConfirmationPending,true);assert.equal(report.confirmationsComplete,false);assert.notEqual(report.writerBatchConfirmedAnswered,true);
  answer(false);assert.equal(await third,false);
  assert.equal(report.writerConfirmationPending,false);assert.equal(report.confirmationsComplete,false);
 }finally{restore();}
});
