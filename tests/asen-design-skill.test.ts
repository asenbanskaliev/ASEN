import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {auditSkillDocument} from "../src/skills/document.js";
import {selectSkills} from "../src/skills/registry.js";

const path=new URL("../skills/asen-design/SKILL.md",import.meta.url);
test("asen-design conserva el contrato y distingue arquitectura, terminal y crítica de sólo lectura",async()=>{
 const raw=await readFile(path,"utf8");
 const document=auditSkillDocument(raw,{directoryName:"asen-design"});
 assert.deepEqual(document.issues,[]);
 assert.equal(document.metadata?.name,"asen-design");
 assert.ok(document.metadata&&document.metadata.description.length<=160);
 assert.match(document.metadata.description,/technical design.*Pi terminal design.*diseño de pantalla en Pi/u);
 assert.match(raw,/Architecture-only.*skip terminal captures/u);
 assert.match(raw,/New or redesigned Pi surface.*compare alternatives/u);
 assert.match(raw,/critique only.*Keep critique read-only/u);
 assert.match(raw,/grants no implementation permission/u);
 assert.match(raw,/fail-closed tests/u);
 assert.match(raw,/repository\/ref and state boundaries/u);
 assert.deepEqual(selectSkills({phase:"design"}).map(x=>x.id),["asen-phase-protocol","asen-design"]);
 assert.ok(!selectSkills({phase:"docs"}).some(x=>x.id==="asen-design"));
 assert.ok(!selectSkills({phase:"explore"}).some(x=>x.id==="asen-design"));
});
test("la guía local pide evidencia real y protege el editor en todos los anchos",async()=>{
 const ref="references/terminal-pi.md";
 assert.ok((await readFile(path,"utf8")).includes("]("+ref+")"));
 const guide=await readFile(new URL(ref,path),"utf8");
 for(const n of ["160","105","58","42"])assert.match(guide,new RegExp("\\b"+n+"\\b","u"));
 assert.match(guide,/PTY real/u);
 assert.match(guide,/mockup no acredita comportamiento/u);
 assert.match(guide,/tres alternativas/u);
 assert.match(guide,/tres retoques/u);
 assert.match(guide,/Escape vuelve con punto de inserción y borrador intactos/u);
 assert.match(guide,/Si hay autorización para implementar/u);
 for(const script of ["nocturno-gallery-pty.mjs","nocturno-panel-profiles-pty.mjs"]){
  assert.ok(guide.includes(script));
  assert.ok((await readFile(new URL("../scripts/"+script,import.meta.url))).length>0);
 }
});
