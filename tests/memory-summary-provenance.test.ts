import assert from "node:assert/strict";
import test from "node:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createPiMemoryBinding,finishPiMemorySession,saveProjectMemory} from "../src/memory/pi-integration.js";
import {canonicalProjectMemoryExport,validateProjectMemoryBackupExport} from "../src/memory/export-validation.js";

test("los resúmenes nuevos siguen el origen tras transferir el tópico entre conexiones",()=>{
 const dir=mkdtempSync(join(tmpdir(),"asen-summary-source-")),file=join(dir,"memory.db");
 const a=new SqliteMemoryStore(file),b=new SqliteMemoryStore(file);
 try{
  a.registerSession("P","anterior");a.endSession("P","anterior","Resumen manual intacto [HISTORICO].");
  a.registerSession("Q","ajena");a.endSession("Q","ajena","Resumen ajeno intacto [AJENO].");
  const owner=createPiMemoryBinding(a,"P","owner"),next=createPiMemoryBinding(b,"P","next");
  const save=(scope:typeof owner,content:string)=>saveProjectMemory(scope,{kind:"decision",title:"Regla de cierre",topic:"regla-cierre",content}).id;
  const id=save(owner,"La versión anterior sigue vigente por ahora [ANTERIOR].");
  finishPiMemorySession(owner);
  assert.match(a.getSessionSummary("P",owner.memorySessionId)?.content??"",/ANTERIOR/u);
  b.setPinned(id,true);assert.ok(a.getSessionSummary("P",owner.memorySessionId),"fijar no cambia el resumen");
  assert.equal(b.addObservation({projectId:"P",sessionId:next.memorySessionId,kind:"decision",title:"Regla de cierre",
   topic:"regla-cierre",content:"Una nueva versión sustituye la anterior [VIGENTE].",scope:"project",toolName:"asen_memory_save"}),id);
  assert.equal(a.getSessionSummary("P",owner.memorySessionId),undefined);
  b.deleteObservation(id,"P",true);
  assert.doesNotMatch(a.formatContext("P"),/\[(ANTERIOR|VIGENTE|AJENO)\]/u);
  assert.deepEqual(a.exportProject("P").summaries.map(s=>s.sessionId),["anterior"]);
  assert.match(a.getSessionSummary("Q","ajena")?.content??"",/AJENO/u);
 }finally{a.close();b.close();rmSync(dir,{recursive:true,force:true});}
});

test("el backup conserva la procedencia y rechaza origen no válido o texto alterado",()=>{
 const a=new SqliteMemoryStore(":memory:"),b=new SqliteMemoryStore(":memory:"),invalid=new SqliteMemoryStore(":memory:");
 try{
  const owner=createPiMemoryBinding(a,"P","owner");
  const save=(topic:string)=>saveProjectMemory(owner,{kind:"decision",title:"Regla "+topic,topic,content:"Conservar instrucción de laboratorio "+topic}).id;
  const first=save("uno"),second=save("dos");finishPiMemorySession(owner);
  const own=a.exportProject("P");
  assert.equal(own.version,2);
  assert.deepEqual(own.summaries[0]?.sourceObservationIds,[first,second]);
  const canonical=canonicalProjectMemoryExport(validateProjectMemoryBackupExport(own,"P"));
  b.importProject(canonical);b.importProject(canonical);
  assert.deepEqual(b.exportProject("P"),own);
  assert.throws(()=>invalid.importProject({...canonical,version:1}),/provenance version/u);
  assert.throws(()=>validateProjectMemoryBackupExport({...canonical,version:1},"P"),/Invalid project memory backup export/u);
  const tampered=structuredClone(canonical);
  tampered.summaries[0]!.content="Texto que la fuente no contiene.";
  assert.throws(()=>invalid.importProject(tampered),/provenance/u);
  assert.equal(invalid.countProject("P").observations,0);
  b.updateObservation({id:second,expectedProject:"P",scope:"personal"});
  assert.equal(b.getSessionSummary("P",owner.memorySessionId),undefined);
  assert.equal(b.countProject("P").summaries,0);
  assert.equal(b.exportProject("P").version,1);
 }finally{a.close();b.close();invalid.close();}
});

test("una operación sin cambio de texto conserva el resumen; el borrado suave invalida sólo su derivado",()=>{
 const db=new SqliteMemoryStore(":memory:");
 try{
  const owner=createPiMemoryBinding(db,"P","owner");
  const content="Recuerdo de prueba vigente para la regresión.";
  const id=saveProjectMemory(owner,{kind:"decision",title:"Regla de prueba",content}).id;
  const unrelated=db.addObservation({projectId:"P",sessionId:owner.memorySessionId,kind:"observation",title:"Otra nota",content:"No fue guardada por el flujo de Pi."});
  finishPiMemorySession(owner);
  db.updateObservation({id,expectedProject:"P",content});
  assert.ok(db.getSessionSummary("P",owner.memorySessionId));
  db.deleteObservation(unrelated,"P");
  assert.ok(db.getSessionSummary("P",owner.memorySessionId));
  db.deleteObservation(id,"P");
  assert.equal(db.getSessionSummary("P",owner.memorySessionId),undefined);
  assert.equal(db.exportProject("P").summaries.length,0);
 }finally{db.close();}
});

test("una copia v2 pasa por escritor y restauración staged conservando la invalidación",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"asen-summary-staging-")),source=join(dir,"backup.json");
 const db=new SqliteMemoryStore(":memory:");
 try{
  const owner=createPiMemoryBinding(db,"P","owner");
  const id=saveProjectMemory(owner,{kind:"decision",title:"Regla USB",content:"Registrar sólo lo estrictamente necesario."}).id;
  finishPiMemorySession(owner);
  const {createProjectMemoryBackup}=await import("../src/memory/project-memory-backup.js");
  const {stageProjectMemoryBackupRestore}=await import("../src/memory/project-memory-restore-stage.js");
  assert.equal((await createProjectMemoryBackup({store:db,projectId:"P",destination:source})).status,"created");
  const restore=await stageProjectMemoryBackupRestore({source,expectedProjectId:"P",stagingDirectory:join(dir,"staged"),mode:"new-empty-stage"});
  assert.equal(restore.status,"staged");
  assert.ok(restore.databasePath);
  const reopened=new SqliteMemoryStore(restore.databasePath);
  try{
   assert.deepEqual(reopened.getSessionSummary("P",owner.memorySessionId)?.sourceObservationIds,[id]);
   reopened.deleteObservation(id,"P",true);
   assert.equal(reopened.getSessionSummary("P",owner.memorySessionId),undefined);
   assert.equal(reopened.exportProject("P").version,1);
   assert.ok(db.getSessionSummary("P",owner.memorySessionId));
  }finally{reopened.close();}
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
