import assert from "node:assert/strict";
import {mkdtemp,mkdir,rm,writeFile,realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import test from "node:test";
import {auditSkillDocument} from "../src/skills/document.js";
import {auditProjectSkillDocuments,createIncrementalSkillAudit,SKILL_AUDIT_BYTES} from "../src/skills/incremental-audit.js";

const sample=(name:string,description="Trigger: usar esto")=>`---\nname: ${name}\ndescription: "${description}"\nlicense: MIT\nmetadata:\n  author: ASEN\n  version: "1.0"\n---\n## Activation Contract\nTexto\n`;
const row=(name:string,body=sample(name))=>({file:path.resolve("skills",name,"SKILL.md"),body});
test("concordancia de la auditoría en cambios, altas, bajas, renombre y nueva regla",()=>{
 const run=createIncrementalSkillAudit(),a=row("alfa"),b=row("beta");
 const cases=[
  {docs:[a,b],analyzed:2}, {docs:[a,b],analyzed:0},
  {docs:[a,row("beta",sample("otro"))],analyzed:1},
  {docs:[a,b],analyzed:1}, {docs:[a,b,row("nueva")],analyzed:1},
  {docs:[a,b],analyzed:0}, {docs:[a,{...b,file:row("renombrada").file}],analyzed:1},
  {docs:[a,b],analyzed:2,rules:"v2"}, {docs:[a,b],analyzed:2,rules:"v2",full:true},
 ];
 for(const {docs,analyzed,rules="v1",full} of cases){
  const result=run(docs,{rules,full:full??false});
  assert.equal(result.analyzed,analyzed);assert.equal(result.reused,docs.length-analyzed);
  assert.deepEqual(result.rows,docs.map(doc=>({file:doc.file,report:auditSkillDocument(doc.body,{directoryName:path.basename(path.dirname(doc.file))})})));
  result.rows[0]!.report.issues.length=0;
 }
 assert.equal(run([a,b],{rules:"v2"}).rows[0]!.report.issues.length>0,true);
 assert.throws(()=>run([a,a],{rules:"v2"}),/duplicada/u);
 assert.equal(run([a,b],{rules:"v2"}).reused,2,"un intento inválido no cambia la caché");
});
test("un archivo de apoyo borrado se detecta incluso con acierto de caché",async t=>{
 const temp=await mkdtemp(path.join(tmpdir(),"asen-audit-incremental-"));t.after(()=>rm(temp,{recursive:true,force:true}));
 const root=await realpath(temp),dir=path.join(root,"skills","alfa"),p=path.join(dir,"references","guia.md");
 await mkdir(path.dirname(p),{recursive:true});await writeFile(p,"ejemplo");
 await writeFile(path.join(dir,"SKILL.md"),sample("alfa")+"[Guía](references/guia.md)\n");
 const run=createIncrementalSkillAudit(),first=await auditProjectSkillDocuments(root,run);
 assert.equal(first.state,"observed");assert.equal(first.analyzed,1);assert.equal(first.references,0);
 await rm(p);
 await mkdir(path.join(root,"references"));await writeFile(path.join(root,"references","guia.md"),"No es el destino de la skill.");
 const warm=await auditProjectSkillDocuments(root,run),full=await auditProjectSkillDocuments(root,run,true);
 assert.equal(warm.reused,1);assert.equal(warm.references,1);assert.equal(full.reused,0);
 assert.deepEqual(warm.findings,full.findings);assert.ok(warm.findings?.some(row=>row.code==="unresolved-local-reference"));
 await writeFile(path.join(dir,"SKILL.md"),"a".repeat(SKILL_AUDIT_BYTES+1));
 const limited=await auditProjectSkillDocuments(root,run);
 assert.equal(limited.state,"partial");assert.equal(limited.withheld,1);
 await writeFile(path.join(dir,"SKILL.md"),sample("alfa")+Array.from({length:41},(_,i)=>"`references/ref-"+i+".md`").join("\n"));
 const refsLimited=await auditProjectSkillDocuments(root,run);
 assert.equal(refsLimited.state,"partial");assert.ok(refsLimited.findings?.some(row=>row.code==="reference-limit"));
});
test("fuzzing incremental: 160 rondas editadas y eliminadas conservan cada diagnóstico",()=>{
 const run=createIncrementalSkillAudit();let seed=817;
 const step=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 let docs=Array.from({length:12},(_,i)=>row("caso-"+i));
 for(let pass=0;pass<160;pass++){
  const index=step()%docs.length,entry=docs[index]!;
  const suffix=["\u202e","😀","---","[nota](references/no.md)","e\u0301","\r\n"][step()%6];
  docs=docs.map((d,i)=>i===index?{...entry,body:entry.body+suffix}:d);
  if(pass%11===0){docs=docs.slice(1);docs.push(row("nueva-"+pass));}
  const out=run(docs,{rules:"v"+Math.floor(pass/40)});
  assert.deepEqual(out.rows,docs.map(({file,body})=>({file,report:auditSkillDocument(body,{directoryName:path.basename(path.dirname(file))})})));
 }
});
