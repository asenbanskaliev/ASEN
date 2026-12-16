import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {readActiveMemoryRelations,readOlderMemoryPage} from "../src/memory/read-index.js";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import type {MemoryKind} from "../src/memory/types.js";

const old="2025-01-01T04:30:00.001Z",newer="2026-01-01T04:30:00.001Z",cutoff="2025-09-01T00:00:00.000Z";
const digest=(file:string)=>createHash("sha256").update(readFileSync(file)).digest("hex");
function fixture():{file:string;store:SqliteMemoryStore;close:()=>void}{
 const dir=mkdtempSync(join(tmpdir(),"asen-lectura-indice-")),file=join(dir,"memory.db"),store=new SqliteMemoryStore(file);
 store.registerSession("A","sa");store.registerSession("B","sb");
 return {file,store,close:()=>{store.close();rmSync(dir,{recursive:true,force:true});}};
}
function item(store:SqliteMemoryStore,id:string,{projectId="A",kind="decision",createdAt=old,title="Nota de diseño",scope="project"}:{projectId?:string;kind?:MemoryKind;createdAt?:string;title?:string;scope?:string}={}):void{
 store.importProject({version:1,projectId,relations:[],summaries:[],observations:[{
  id,projectId,sessionId:projectId==="A"?"sa":"sb",kind,title,createdAt,scope,content:"CUERPO-NUNCA-INDEXADO",
 }]});
}

test("el historial muestra sólo títulos acotados del proyecto y pagina por fecha e identidad",()=>{
 const {file,store,close}=fixture();
 try{
  for(const id of ["a","b","c","d","e"])item(store,id);
  item(store,"fecha-corte",{createdAt:cutoff});item(store,"reciente",{createdAt:newer});
  item(store,"ajena",{projectId:"B"});item(store,"personal",{scope:"personal"});
  item(store,"prompt",{kind:"prompt"});item(store,"borrado");
  item(store,"secreto",{title:"api_key=synthetic-fixture-123456"});
  store.deleteObservation("borrado","A");store.setPinned("d",true);
  const bytes=digest(file),db=new DatabaseSync(file,{readOnly:true});
  try{
   assert.throws(()=>readOlderMemoryPage(db,"",cutoff),/Proyecto/u);
   assert.throws(()=>readOlderMemoryPage(db,"A",cutoff,{limit:21}),/Límite/u);
   assert.throws(()=>readOlderMemoryPage(db,"A","2025-00-99T00:00:00.000Z"),/Fecha/u);
   const p=readOlderMemoryPage(db,"A",cutoff,{limit:2});
   assert.deepEqual(p.entries.map(x=>[x.id,x.title,x.pinned]),[["secreto","Recuerdo",false],["e","Nota de diseño",false]]);
   assert.deepEqual(p.next,{id:"e",createdAt:old});
   const q=readOlderMemoryPage(db,"A",cutoff,{cursor:p.next!,limit:2});
   assert.deepEqual(q.entries.map(x=>x.id),["d","c"]);assert.equal(q.entries[0]!.pinned,true);
   const r=readOlderMemoryPage(db,"A",cutoff,{cursor:q.next!,limit:2});
   assert.deepEqual(r.entries.map(x=>x.id),["b","a"]);assert.equal(r.next,undefined);
   for(const x of [p,q,r])assert.doesNotMatch(JSON.stringify(x),/CUERPO-NUNCA-INDEXADO|synthetic-fixture/u);
  }finally{db.close();}
  assert.equal(digest(file),bytes);
 }finally{close();}
});

test("las relaciones muestran únicamente extremos activos, conservan dirección y marca real de revisión",()=>{
 const {file,store,close}=fixture();
 try{
  for(const id of ["central","opuesta","vigente","suave","duro","personal","no-conflicto"])item(store,id);
  item(store,"ajena",{projectId:"B"});
  const link=(sourceId:string,targetId:string,relation:"conflicts_with"|"supersedes"|"not_conflict")=>store.addRelation({id:sourceId+"-"+targetId,sourceId,targetId,relation,expectedProject:"A"});
  link("central","opuesta","conflicts_with");
  const checked=link("vigente","central","supersedes");
  store.markRelationReviewed(checked.id,"A");
  link("central","suave","conflicts_with");link("central","duro","conflicts_with");
  link("central","personal","supersedes");link("central","no-conflicto","not_conflict");
  store.deleteObservation("suave","A");store.deleteObservation("duro","A",true);
  store.updateObservation({id:"personal",expectedProject:"A",scope:"personal"});
  const db=new DatabaseSync(file,{readOnly:true});
  try{
   const views=readActiveMemoryRelations(db,"A","central");
   assert.deepEqual(views.map(x=>[x.otherId,x.direction,x.relation,x.reviewed]).sort(),[
    ["opuesta","outgoing","conflicts_with",false],["vigente","incoming","supersedes",true],
   ]);
   assert.equal(readActiveMemoryRelations(db,"A","central",1).length,1);
   assert.throws(()=>readActiveMemoryRelations(db,"A","central",9),/Límite/u);
   assert.deepEqual(readActiveMemoryRelations(db,"B","central"),[]);
   assert.deepEqual(readActiveMemoryRelations(db,"A","duro"),[]);
   store.deleteObservation("central","A");
   assert.deepEqual(readActiveMemoryRelations(db,"A","central"),[]);
  }finally{db.close();}
 }finally{close();}
});

test("la página devuelve como máximo veinte títulos y un cursor, sin generar otro historial",()=>{
 const {file,store,close}=fixture();
 try{
  store.importProject({version:1,projectId:"A",relations:[],summaries:[],observations:Array.from({length:85},(_,i)=>({
   id:`nota-${String(i).padStart(3,"0")}`,projectId:"A",sessionId:"sa",kind:"observation",title:"A".repeat(400),createdAt:old,content:"Cuerpo sintético",
  }))});
  const db=new DatabaseSync(file,{readOnly:true});
  try{
   const first=readOlderMemoryPage(db,"A",cutoff,{limit:20});
   assert.equal(first.entries.length,20);
   assert.equal(first.entries[0]!.id,"nota-084");
   assert.ok(first.entries.every(e=>e.title==="Recuerdo"));
   assert.deepEqual(first.next,{id:"nota-065",createdAt:old});
   assert.throws(()=>readOlderMemoryPage(db,"A",cutoff,{cursor:{id:"nota-065",createdAt:cutoff}}),/cursor/u);
  }finally{db.close();}
 }finally{close();}
});
