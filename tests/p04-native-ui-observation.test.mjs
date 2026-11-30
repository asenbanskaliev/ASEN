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
