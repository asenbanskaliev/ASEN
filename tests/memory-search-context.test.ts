import assert from "node:assert/strict";
import test from "node:test";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createMemoryContext} from "../src/memory/context.js";

test("bounded search supports all/any terms and remains project scoped",()=>{
 const db=new SqliteMemoryStore(":memory:");try{
  const a=createMemoryContext(db,{explicit:"A"},"sa"),b=createMemoryContext(db,{explicit:"B"},"sb");
  a.remember({id:"a1",kind:"decision",content:"alpha beta gamma",createdAt:"1"});a.remember({id:"a2",kind:"decision",content:"alpha delta",createdAt:"2"});b.remember({id:"b1",kind:"decision",content:"alpha beta",createdAt:"3"});
  assert.deepEqual(a.searchWithOptions("alpha beta",{matchMode:"all"}).map(x=>x.id),["a1"]);
  assert.deepEqual(new Set(a.searchWithOptions("beta delta",{matchMode:"any"}).map(x=>x.id)),new Set(["a1","a2"]));
  assert.equal(a.searchWithOptions("alpha",{limit:1}).length,1);assert.deepEqual(a.searchWithOptions("   "),[]);
 }finally{db.close();}
});

test("search previews are unicode safe and capped at 300 characters",()=>{
 const db=new SqliteMemoryStore(":memory:");try{const c=createMemoryContext(db,{explicit:"P"},"s");c.remember({id:"p",kind:"summary",content:"needle "+ "😀".repeat(310),createdAt:"1"});const [r]=c.searchPreviews("needle");assert.ok(r);assert.equal(Array.from(r.preview).length,300);assert.equal(r.truncated,true);}finally{db.close();}
});

test("una búsqueda explícita puede mostrar una coincidencia tardía sin cambiar el ranking ni el ámbito",()=>{
 const db=new SqliteMemoryStore(":memory:");
 try{
  const a=createMemoryContext(db,{explicit:"A"},"sa"),b=createMemoryContext(db,{explicit:"B"},"sb");
  const prefix="Introducción y notas de la sesión. ".repeat(28);
  a.remember({id:"hit",kind:"decision",title:"Regla",content:prefix+"Azúcar código [TARDIO-731] en el cierre.",createdAt:"1"});
  a.remember({id:"short",kind:"decision",title:"Breve",content:"Azúcar: segundo dato.",createdAt:"2"});
  a.remember({id:"removed",kind:"decision",content:prefix+"Azúcar [BORRADA]",createdAt:"3"});
  b.remember({id:"foreign",kind:"decision",content:prefix+"Azúcar [AJENA]",createdAt:"4"});
  db.deleteObservation("removed","A");
  const previous=a.searchPreviews("azucar",{matchMode:"any",limit:5});
  const result=db.searchPreviews("A","azucar",{matchMode:"any",limit:5,preferMatch:true});
  assert.deepEqual(result.map(r=>r.id),previous.map(r=>r.id));
  assert.doesNotMatch(previous.find(r=>r.id==="hit")!.preview,/TARDIO-731/);
  const target=result.find(r=>r.id==="hit")!;
  assert.match(target.preview,/^….*Azúcar código \[TARDIO-731\]/u);
  assert.equal(target.truncated,true);
  assert.ok(Array.from(target.preview).length<=300);
  assert.deepEqual(result.find(r=>r.id==="short"),previous.find(r=>r.id==="short"));
  assert.deepEqual(new Set(result.map(r=>r.id)),new Set(["hit","short"]));
  assert.deepEqual(db.searchPreviews("A","   ",{matchMode:"any",preferMatch:true}),[]);
 }finally{db.close();}
});

test("el fragmento tardío no muestra credenciales importadas ni controles de terminal",()=>{
 const db=new SqliteMemoryStore(":memory:");
 try{
  db.registerSession("A","sa");
  const prefix="Introducción y notas de la sesión. ".repeat(28);
  db.addObservation({projectId:"A",sessionId:"sa",kind:"observation",title:"Credencial de prueba",content:prefix+"Azúcar api_key=synthetic-fixture-only",topic:"credencial"});
  db.addObservation({projectId:"A",sessionId:"sa",kind:"observation",title:"Control de prueba",content:prefix+"Azúcar \u001b[31m dato reservado",topic:"control"});
  db.addObservation({projectId:"A",sessionId:"sa",kind:"observation",title:"Alcance personal",content:prefix+"Azúcar [PRIVADA-TARDIA]",topic:"personal",scope:"personal"});
  const result=db.searchPreviews("A","azucar",{matchMode:"any",preferMatch:true});
  assert.equal(result.length,3);
  assert.ok(result.every(row=>!row.matchCentered));
  assert.doesNotMatch(JSON.stringify(result),/synthetic-fixture-only|u001b|dato reservado|PRIVADA-TARDIA/u);
 }finally{db.close();}
});
