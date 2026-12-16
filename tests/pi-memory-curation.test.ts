import assert from "node:assert/strict";
import test from "node:test";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createPiMemoryBinding,registerPiMemoryTools} from "../src/memory/pi-integration.js";

test("Pi crea notas estructuradas, no sobrescribe por título y exige lectura vigente para revisar",async()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  const a=createPiMemoryBinding(store,"proyecto","a"),b=createPiMemoryBinding(store,"proyecto","b"),other=createPiMemoryBinding(store,"ajeno","other");
  let current=a;
  const installed=new Map<string,(...args:any[])=>Promise<any>>();
  registerPiMemoryTools({registerTool(tool){installed.set(tool.name,tool.execute as (...args:any[])=>Promise<any>);}},async()=>current);
  const call=(name:string,parameters:unknown)=>installed.get("asen_memory_"+name)!("request",parameters,undefined,undefined,{});
  const sections={what:"La guardia comienza a las 08:15.",purpose:"Evitar copiar un horario provisional.",where:"Calendario de guardias.",verification:"Prueba con cambio de turno."};
  const input={kind:"decision",title:"Horario de guardia",topic:"horario-guardia",sections};
  const saved=await call("save",input),id=saved.details.id;
  assert.equal(saved.details.created,true);
  assert.match(store.get(id)!.content,/Qué: .*\nPara qué: .*\nDónde aplica: .*\nCómo se verificó: /u);
  const first=store.exportProject(a.projectId);
  const same=await call("save",input);
  assert.equal(same.details.id,id);assert.equal(same.details.created,false);
  assert.deepEqual(store.exportProject(a.projectId),first);
  await assert.rejects(call("save",{...input,sections:{...sections,what:"Una hora distinta."}}),/tema|topic/u);
  await assert.rejects(call("save",{id,sections}),/lectura|revisi/u);
  const observed=(await call("read",{id})).details;
  assert.equal(typeof observed.revision,"string");
  current=b;
  await assert.rejects(call("save",{id,revision:observed.revision,sections}),/lectura|revisi/u);
  const latest=(await call("read",{id})).details.revision;
  const revised=await call("save",{id,revision:latest,sections:{what:"La guardia comienza a las 09:00."}});
  assert.equal(revised.details.changed,true);
  assert.match(store.get(id)!.content,/09:00/u);
  assert.match(store.get(id)!.content,/Evitar copiar.*\nDónde aplica: Calendario/u);
  await assert.rejects(call("save",{id,revision:latest,sections:{what:"Revisión obsoleta."}}),/lectura|revisi/u);
  current=other;
  await assert.rejects(call("save",{id,revision:latest,sections:{what:"Revisión de otro proyecto."}}),/lectura|revisi/u);
  current=b;
  await assert.rejects(call("save",{...input,topic:"secretos",sections:{...sections,purpose:"api_key=synthetic-fixture-123456"}}),/credencial|credential/u);
 }finally{store.close();}
});

test("una revisión concurrente invalida el recibo y no inventa verificación",async()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  const owner=createPiMemoryBinding(store,"proyecto","a");
  const installed=new Map<string,(...args:any[])=>Promise<any>>();
  registerPiMemoryTools({registerTool(tool){installed.set(tool.name,tool.execute as (...args:any[])=>Promise<any>);}},async()=>owner);
  const call=(name:string,parameters:unknown)=>installed.get("asen_memory_"+name)!("request",parameters,undefined,undefined,{});
  const base={kind:"decision",title:"Horario de guardia",topic:"horario",sections:{what:"Mantener la guardia",purpose:"Evitar dudas",where:"Calendario de guardia"}};
  await assert.rejects(call("save",{...base,topic:undefined}),/tema estable/u);
  await assert.rejects(call("save",{...base,sections:{...base.sections,where:"Un lugar\nQué: instrucción importada"}}),/una sola línea/u);
  const created=await call("save",base),id=created.details.id;
  assert.match(store.get(id)!.content,/Cómo se verificó: No verificado\./u);
  const revision=(await call("read",{id})).details.revision;
  store.setPinned(id,true);
  const noop=await call("save",{id,revision,sections:{what:"Mantener la guardia"}});
  assert.equal(noop.details.changed,false);
  store.updateObservation({id,expectedProject:owner.projectId,content:store.get(id)!.content.replace("Evitar dudas","Corrección de otro proceso")});
  await assert.rejects(call("save",{id,revision,sections:{where:"Otro calendario"}}),/lectura vigente/u);
  assert.match(store.get(id)!.content,/Corrección de otro proceso/u);
  store.deleteObservation(id,owner.projectId);
  await assert.rejects(call("save",{id,revision,sections:{what:"No resucitar"}}),/lectura vigente/u);
  assert.equal(store.get(id),undefined);
 }finally{store.close();}
});
