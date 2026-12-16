import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {auditSkillDocument} from "../src/skills/document.js";
import {selectSkills,type SkillPhase} from "../src/skills/registry.js";

const ids=["asen-comment-writer","asen-collaboration-message","asen-issue-workflow","asen-doc-design"] as const;
type Id=typeof ids[number];
const read=(id:Id)=>readFile(new URL(`../skills/${id}/SKILL.md`,import.meta.url),"utf8");

test("Las cuatro guías mantienen los contratos de estilo y descubrimiento de ASEN",async()=>{
 for(const id of ids){
  const text=await read(id), audit=auditSkillDocument(text,{directoryName:id});
  assert.deepEqual(audit.issues,[],id);
  assert.ok(audit.bodyWordCount>=180&&audit.bodyWordCount<=450,id);
  const description=text.match(/^description: "(.+)"$/mu)?.[1];
  assert.ok(description&&description.length<=160,id);
 }
});

const fixtures:readonly {request:string;intent:SkillPhase;expected:readonly Id[]}[]=[
 {request:"Avisa al equipo de que la prueba de teclado está bloqueada",intent:"collaboration-message",expected:["asen-collaboration-message"]},
 {request:"Hand off the terminal reproduction to the next maintainer",intent:"collaboration-message",expected:["asen-collaboration-message"]},
 {request:"Abre una incidencia por pérdida del borrador",intent:"issue",expected:["asen-issue-workflow"]},
 {request:"Triage the existing issue and report its evidence",intent:"issue",expected:["asen-issue-workflow"]},
 {request:"Escribe una guía para revisar los cambios del panel",intent:"docs",expected:["asen-doc-design"]},
 {request:"Write onboarding for contributors reviewing terminal layouts",intent:"docs",expected:["asen-doc-design"]},
 {request:"Sólo investiga por qué falla el panel, no redactes nada",intent:"explore",expected:[]},
 {request:"Prepare an ordinary branch and PR",intent:"delivery-branch",expected:[]}
];

test("El registro real separa fases ya resueltas; las frases documentan la intención de los casos",()=>{
 for(const {request,intent,expected} of fixtures){
  const resolved=selectSkills({phase:intent}).map(x=>x.id);
  assert.deepEqual(ids.filter(id=>resolved.includes(id as (typeof resolved)[number])),expected,request);
 }
});

test("El contrato editorial separa borrador técnico, coordinación, acción remota y documentación",async()=>{
 const texts=await Promise.all(ids.map(read));
 const [comment,collab,issue,doc]=texts;
 assert.match(comment!,/fix request in Slack is a technical comment; a handoff without review feedback is a collaboration message/u);
 assert.match(comment!,/does not send anything/u);
 assert.match(collab!,/asen-comment-writer.*technical review feedback or issue replies/u);
 assert.match(collab!,/asen-issue-workflow.*issue operation/u);
 assert.match(issue!,/For wording alone, use the comment Skill; for posting the result, use this workflow/u);
 assert.match(issue!,/never retry an uncertain write/u);
 assert.match(doc!,/title that states the reader outcome/u);
 assert.match(doc!,/quick path with an observable result/u);
});
