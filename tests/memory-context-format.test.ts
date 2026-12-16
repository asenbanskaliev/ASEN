import assert from "node:assert/strict";
import test from "node:test";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";import {createMemoryContext} from "../src/memory/context.js";
test("context keeps pinned separate, excludes other projects, and supports compact caps",()=>{const db=new SqliteMemoryStore(":memory:");try{const a=createMemoryContext(db,{explicit:"A"},"sa"),b=createMemoryContext(db,{explicit:"B"},"sb");a.remember({id:"old",kind:"observation",title:"Old",content:"old body",createdAt:"1"});a.remember({id:"pin",kind:"decision",title:"Pinned",content:"pin body",createdAt:"2"});db.setPinned("pin",true);b.remember({id:"other",kind:"decision",title:"Other",content:"secret other",createdAt:"3"});const out=a.formatContext({observations:1,compact:true});assert.match(out,/### Pinned/);assert.match(out,/\*\*pin\*\*/);assert.match(out,/### Recent Observations/);assert.match(out,/\*\*old\*\*/);assert.doesNotMatch(out,/pin body|old body|secret other|\*\*other\*\*/);}finally{db.close();}});
test("context maxBytes is UTF-8 safe and explicit",()=>{const db=new SqliteMemoryStore(":memory:");try{const a=createMemoryContext(db,{explicit:"A"},"sa");a.remember({id:"x",kind:"observation",title:"X",content:"😀".repeat(100),createdAt:"1"});const out=a.formatContext({maxBytes:80});assert.ok(Buffer.byteLength(out,"utf8")<=80);assert.ok(!out.includes("�"));assert.ok(out.endsWith("\n[truncated]\n"));}finally{db.close();}});

test("cada presupuesto en bytes conserva UTF-8 válido, incluido un corte dentro de un emoji",()=>{
 const db=new SqliteMemoryStore(":memory:");
 try{
  const a=createMemoryContext(db,{explicit:"A"},"sa");
  a.remember({id:"x",kind:"observation",title:"Título",content:"€🧭ñ😀".repeat(90),createdAt:"1"});
  const full=a.formatContext();
  for(let maxBytes=1;maxBytes<=Buffer.byteLength(full);maxBytes++){
   const out=a.formatContext({maxBytes});
   assert.ok(Buffer.byteLength(out)<=maxBytes,`cota ${maxBytes}`);
   assert.doesNotMatch(out,/\uFFFD/u,`UTF-8 con cota ${maxBytes}`);
   assert.ok(full.startsWith(out.replace(/\n\[truncated\]\n$/u,"")),`prefijo con cota ${maxBytes}`);
  }
 }finally{db.close();}
});
