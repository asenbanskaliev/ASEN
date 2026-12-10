import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {curatedRevision} from "../src/memory/curated-note.js";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import type {MemoryItem} from "../src/memory/types.js";
import {readMemoryReviewCandidates} from "../src/memory/review-queue.js";

test("la bandeja sólo sugiere notas viejas exactas del ámbito, sin cuerpos ni mutaciones",()=>{
 const dir=mkdtempSync(join(tmpdir(),"asen-revisables-")),path=join(dir,"memory.db");
 const store=new SqliteMemoryStore(path),reader=new DatabaseSync(path,{readOnly:true});
 const now=new Date("2026-07-01T10:00:00.000Z"),clock=(days:number)=>new Date(now.getTime()-days*86_400_000).toISOString();
 try{
  store.registerSession("A","sa");store.registerSession("B","sb");
  const add=(projectId:string,overrides:Partial<MemoryItem>&Pick<MemoryItem,"id">):MemoryItem=>({
   projectId,sessionId:projectId==="A"?"sa":"sb",kind:"decision",title:"Regla de prueba",content:"CUERPO-NO-LEER",
   createdAt:clock(200),scope:"project",...overrides,
  });
  store.importProject({version:1,projectId:"A",relations:[],summaries:[],observations:[
   add("A",{id:"exacta-decision",createdAt:clock(180)}),
   add("A",{id:"exacta-observacion",kind:"observation",createdAt:clock(90),pinned:true}),
   add("A",{id:"antigua-observacion",kind:"observation",createdAt:clock(96),title:"Horario de guardia"}),
   add("A",{id:"no-caducada",kind:"observation",createdAt:clock(89)}),
   add("A",{id:"recien-editada",updatedAt:clock(0)}),
   add("A",{id:"personal",scope:"personal"}),
   add("A",{id:"global",scope:"global"}),
   add("A",{id:"resumen",kind:"summary"}),
   add("A",{id:"borrada"}),
   add("A",{id:"borrada-duro"}),
   add("A",{id:"no-fecha",createdAt:"1"}),
   add("A",{id:"imposible",createdAt:"2025-02-30T00:00:00.000Z"}),
   add("A",{id:"control",title:"\u001b[0mCalendario\u202e"}),
   add("A",{id:"sensible",title:"api_key=synthetic-fixture-123456"}),
  ]});
  store.importProject({version:1,projectId:"B",relations:[],summaries:[],observations:[add("B",{id:"ajena"})]});
  store.deleteObservation("borrada","A");store.deleteObservation("borrada-duro","A",true);
  const original=store.exportProject("A");
  const result=readMemoryReviewCandidates(reader,"A",{now,limit:20});
  assert.deepEqual(result.map(x=>x.id),["control","recien-editada","sensible","antigua-observacion","exacta-decision","exacta-observacion"]);
  assert.equal(result.at(-1)?.pinned,true);
  assert.equal(result.at(-1)?.reviewAfter,now.toISOString());
  assert.equal(result.find(x=>x.id==="sensible")?.title,"Recuerdo");
  assert.doesNotMatch(JSON.stringify(result),/CUERPO-NO-LEER|synthetic-fixture|\\u001b|\u202e/u);
  assert.deepEqual(readMemoryReviewCandidates(reader,"A",{now,limit:2}),result.slice(0,2));
  assert.deepEqual(readMemoryReviewCandidates(reader,"C",{now}),[]);
  assert.deepEqual(store.exportProject("A"),original);
  for(const limit of [0,21,3.2,NaN])assert.throws(()=>readMemoryReviewCandidates(reader,"A",{now,limit}),/Límite/u);
  assert.throws(()=>readMemoryReviewCandidates(reader," ",{now}),/no verificado/u);
  assert.throws(()=>readMemoryReviewCandidates(reader,"A",{now:new Date(NaN)}),/Fecha/u);
 }finally{reader.close();store.close();rmSync(dir,{recursive:true,force:true});}
});


test("la comprobación confirma una versión exacta y un cambio material la devuelve a revisión",()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  store.registerSession("P","s");store.registerSession("ajeno","ajena");
  store.importProject({version:1,projectId:"P",relations:[],summaries:[],observations:[{
   id:"old-note",projectId:"P",sessionId:"s",kind:"decision",title:"Regla principal",
   content:"Texto vigente de la nota.",scope:"project",createdAt:"2025-01-08T00:00:00.000Z",
  }]});
  const old=store.get("old-note")!,version=curatedRevision(old);
  assert.deepEqual(store.reviewCandidates("P").map(x=>x.id),["old-note"]);
  assert.throws(()=>store.markMemoryReviewed("P","ajena",old.id,version),/nota cambió/u);
  store.markMemoryReviewed("P","s",old.id,version);
  assert.deepEqual(store.reviewCandidates("P"),[]);
  assert.deepEqual(store.get(old.id),old);
  store.updateObservation({id:old.id,expectedProject:"P",content:"Texto cambiado de la nota."});
  assert.deepEqual(store.reviewCandidates("P").map(x=>x.id),["old-note"]);
  assert.throws(()=>store.markMemoryReviewed("P","s",old.id,version),/nota cambió/u);
  store.deleteObservation(old.id,"P",true);
  assert.deepEqual(store.reviewCandidates("P"),[]);
 }finally{store.close();}
});
