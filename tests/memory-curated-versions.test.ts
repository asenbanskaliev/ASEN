import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {curatedRevision,formatCuratedNote} from "../src/memory/curated-note.js";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createPiMemoryBinding,registerPiMemoryTools} from "../src/memory/pi-integration.js";

test("Pi conserva sólo cinco versiones anteriores, las consulta explícitamente y purga al olvidar",async()=>{
 const root=mkdtempSync(join(tmpdir(),"asen-versiones-"));
 const file=join(root,"memory.db"),store=new SqliteMemoryStore(file),other=new SqliteMemoryStore(file);
 try{
  const owner=createPiMemoryBinding(store,"proyecto","a"),foreign=createPiMemoryBinding(other,"ajeno","b");
  let session=owner;
  const handlers=new Map<string,(...args:any[])=>Promise<any>>();
  registerPiMemoryTools({registerTool(tool){handlers.set(tool.name,tool.execute as (...args:any[])=>Promise<any>);}},async()=>session);
  const call=(name:string,params:unknown)=>handlers.get("asen_memory_"+name)!("test",params,undefined,undefined,{});
  const first=await call("save",{kind:"decision",topic:"relevo-uno",title:"Regla del relevo",sections:{what:"REGISTRO_0",purpose:"Evitar errores de relevo",where:"Calendario de guardia"}});
  const id=first.details.id;
  for(let n=1;n<=7;n++){
   const read=await call("read",{id});
   await call("save",{id,revision:read.details.revision,sections:{what:`REGISTRO_${n}`}});
  }
  const now=await call("read",{id});
  assert.match(now.details.memory.content,/REGISTRO_7/u);
  assert.equal(now.details.versions,undefined);
  await call("save",{id,revision:now.details.revision,sections:{what:"REGISTRO_7"}});
  const listed=await call("read",{id,versions:true});
  assert.deepEqual(listed.details.versions.map((v:{number:number})=>v.number),[7,6,5,4,3]);
  assert.doesNotMatch(JSON.stringify(listed.details),/REGISTRO_/u);
  const older=await call("read",{id,version:4});
  assert.match(older.details.memory.content,/REGISTRO_3/u);
  assert.equal(older.details.revision,undefined);
  assert.equal(older.details.memory.historicalVersion,4);
  assert.deepEqual((await call("read",{id,version:2})).details,{found:false});
  assert.doesNotMatch(store.formatContext(owner.projectId),/REGISTRO_[0-6]/u);
  assert.doesNotMatch(JSON.stringify(store.exportProject(owner.projectId)),/REGISTRO_[0-6]/u);
  session=foreign;assert.deepEqual((await call("read",{id,versions:true})).details,{found:false});session=owner;
  other.deleteObservation(id,owner.projectId);
  assert.deepEqual((await call("read",{id,version:4})).details,{found:false});
  assert.deepEqual((await call("read",{id,versions:true})).details,{found:false});
  const count=other.listCuratedVersions(owner.projectId,id);
  assert.equal(count,undefined);
  const readonly=new DatabaseSync(file,{readOnly:true});
  try{assert.equal(readonly.prepare("SELECT COUNT(*) AS n FROM memory_curated_versions").get()?.n,0);}
  finally{readonly.close();}
 }finally{other.close();store.close();rmSync(root,{recursive:true,force:true});}
});

test("borrado suave, duro y cambio de ámbito retiran versiones; restaurar el ámbito no las recupera",()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  store.registerSession("P","s");
  for(const [index,operation] of ["soft","hard","personal"].entries()){
   const original=formatCuratedNote({what:"ANTES",purpose:"Motivo",where:"Proyecto",verification:"No verificado."});
   const next=original.replace("ANTES","DESPUÉS");
   const id=store.createCuratedObservation({projectId:"P",sessionId:"s",kind:"decision",title:"Regla "+index,
    topic:"regla-"+index,scope:"project",toolName:"asen_memory_save",content:original}).id;
   const version=curatedRevision(store.get(id)!);
   assert.equal(store.reviseCuratedObservation("P","s",id,version,next),true);
   assert.equal(store.readCuratedVersion("P",id,1)?.content,original);
   if(operation==="personal"){
    store.updateObservation({id,expectedProject:"P",scope:"personal"});
    assert.equal(store.readCuratedVersion("P",id,1),undefined);
    store.updateObservation({id,expectedProject:"P",scope:"project"});
    assert.deepEqual(store.listCuratedVersions("P",id),[]);
   }else{
    store.deleteObservation(id,"P",operation==="hard");
    assert.equal(store.listCuratedVersions("P",id),undefined);
   }
  }
 }finally{store.close();}
});
