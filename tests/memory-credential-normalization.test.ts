import assert from "node:assert/strict";
import test from "node:test";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {MemoryLibrary} from "../src/memory/library.js";
import {readLocalMemoryPage} from "../src/memory/read-page.js";
import {likelyMemoryCredential} from "../src/memory/privacy.js";

test("privacidad de memoria: credenciales JSON y controles que ocultan la asignación",()=>{
 for(const example of [
  '{"password":"synthetic-fixture-only"}',
  '"api_key" : "synthetic-fixture-only"',
  "api_key\u202a=synthetic-fixture-only",
  "api_\u200dkey=synthetic-fixture-only",
  "access_token\u202e=synthetic-fixture-only",
 ])assert.equal(likelyMemoryCredential(example),true,example);
 assert.equal(likelyMemoryCredential("El horario fue verificado en el calendario."),false);
});

test("una lectura y búsqueda explícitas no exponen un texto reservado importado",()=>{
 const db=new SqliteMemoryStore(":memory:");
 try{
  db.registerSession("A","s");
  db.importProject({version:1,projectId:"A",sessions:[{projectId:"A",sessionId:"s",rootSessionId:"s",status:"live"}],
   observations:[{
    id:"reservada",projectId:"A",sessionId:"s",kind:"decision",title:"api_key\u202a=synthetic-fixture-title",
    content:'Alondra {"password":"x7"}',scope:"project",createdAt:"2026-01-03T00:00:00.000Z",
   }],relations:[],summaries:[],deletions:[]});
  const search=db.searchPreviews("A","alondra",{matchMode:"any",preferMatch:true});
  assert.equal(search[0]?.title,"Recuerdo");
  assert.equal(search[0]?.preview,"[Vista previa reservada]");
  assert.equal(readLocalMemoryPage(new MemoryLibrary(db,"A"),"reservada"),undefined);
  assert.doesNotMatch(JSON.stringify(search),/synthetic-fixture|x7/u);
 }finally{db.close();}
});

test("fuzz reproducible: variantes UTF-8 no convierten una credencial sintética en vista previa",()=>{
 const db=new SqliteMemoryStore(":memory:");
 try{
  db.registerSession("A","s");
  let seed=0x9e3779b9;
  const next=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;};
  const formats=["\u200d","\u2066","\u202a","\u202e","\u000f","\u200e","\u2069"];
  const labels=["password","api_key","access_token"];
  const common={projectId:"A",sessionId:"s",kind:"decision",title:"Nota normal",scope:"project",createdAt:"2026-01-03T00:00:00.000Z"} as const;
  const observations=Array.from({length:300},(_,i)=>{
   const label=labels[next()%labels.length]!;
   const marker=`synthetic-fuzz-${i}`;
   const offset=next()%(label.length+1),format=formats[next()%formats.length]!;
   const hidden=label.slice(0,offset)+format+label.slice(offset);
   return {...common,id:`fuzz-${i}`,content:`fixture${i} Titular { "${hidden}" : "${marker}" }`};
  });
  db.importProject({version:1,projectId:"A",observations,relations:[],summaries:[]});
  const library=new MemoryLibrary(db,"A");
  for(let i=0;i<observations.length;i++){
   const [preview]=db.searchPreviews("A",`fixture${i}`,{matchMode:"any",preferMatch:true});
   assert.equal(preview?.preview,"[Vista previa reservada]",`semilla 0x9e3779b9, caso ${i}`);
   assert.equal(readLocalMemoryPage(library,`fuzz-${i}`),undefined);
  }
 }finally{db.close();}
});

test("una etiqueta seguida por espacios no es una credencial",()=>{
 assert.equal(likelyMemoryCredential("api_key"+" ".repeat(120_000)+" texto sin asignación"),false);
 assert.equal(likelyMemoryCredential('password'+" ".repeat(120_000)+'" : "abcdefgh"'),true);
});
