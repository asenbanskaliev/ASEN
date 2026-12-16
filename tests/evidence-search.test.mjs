import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {buildEvidenceIndex,loadEvidenceCorpus,planEvidenceAlias,retrieveEvidence} from "../scripts/evidence-search.mjs";

const fixture=JSON.parse(readFileSync(new URL("./fixtures/evidence-search-cases.json",import.meta.url),"utf8"));
test("la evaluación conserva los conjuntos congelados de 30 y 24 consultas",()=>{
 assert.equal(createHash("sha256").update(JSON.stringify(fixture.frozen)).digest("hex"),
  "6bfa6828a6280662097ee6f024b9b9cbaaf4ecac841e2416af6e807c742d2c28");
 assert.equal(createHash("sha256").update(JSON.stringify(fixture.holdout)).digest("hex"),
  "6a1b4294192d04097ba2c1630f0422cade6878b5f1a1dfd39b31e273544340d5");
});
test("sinónimos piden tres pistas, preservan consultas exactas y no eligen entre dos interpretaciones",()=>{
 const phrases=[
  "se interrumpió la sesión al modificar un archivo; comprobar el árbol de trabajo antes de repetir",
  "un recibo de pruebas antiguo sin firma certifica el árbol",
  "does a stale review survive process restart without fresh authorization",
 ];
 assert.deepEqual(phrases.map(q=>planEvidenceAlias(q).state),Array(3).fill("equivalencia"));
 for(const q of ["«recibo» sin firma de pruebas","'unsigned' test artifact","un recibo de pruebas sin firma con SHA 0123456","busca readReceiptState",
  "el recibo sin firma en src/evidence/receipt-verifier.ts","recibo sin firma, pruebas en node.ts"]){
  const literal=planEvidenceAlias(q).state;
  assert.ok(literal!=="equivalencia",q);
 }
 assert.equal(planEvidenceAlias("¿Qué opciones hay para reiniciar dictamen y autorización?").state,"requiere-aclaracion");
 assert.equal(planEvidenceAlias("interrupted write worktree restart review approval").state,"requiere-aclaracion");
 assert.equal(planEvidenceAlias("archivo, pruebas, sin más").state,"sin-equivalencia");
 assert.throws(()=>planEvidenceAlias("una\nconsulta"),/no válida/u);
 assert.throws(()=>planEvidenceAlias("🙂".repeat(300)),/no válida/u);
});
test("el carril opt-in no reemplaza resultados literales ni al tope de evidencia",()=>{
 const q="dead process left an uncertain edit; inspect the original checkout before proceeding";
 const files=Array.from({length:6},(_,i)=>({path:"src/runtime/lifecycle/legado-"+i+".ts",body:"dead process uncertain edit inspect original checkout proceeding "+i}));
 files.push({path:"src/runtime/lifecycle/interrupted-write-inspection.ts",body:"export function inspectInterruptedWrite(expectedRevision){ /* worktree */ }"});
 const index=buildEvidenceIndex(files);
 const before=retrieveEvidence(index,q),after=retrieveEvidence(index,q,{aliases:true});
 assert.equal(before.literal.length,6);
 assert.deepEqual(after.literal,before.literal);
 assert.ok(after.suggestions.some(row=>row.text.includes("inspectInterruptedWrite")));
 const big=buildEvidenceIndex([...files.slice(0,5),{path:files[5].path,body:"dead process uncertain edit inspect original checkout proceeding "+"x".repeat(1024)+"\n".repeat(1)},
  {path:files[6].path,body:"export function inspectInterruptedWrite expectedRevision worktree "+ "x".repeat(45*1024)}]);
 const limited=retrieveEvidence(big,q,{aliases:true});
 assert.ok(limited.resultBytes<=40*1024);assert.deepEqual(limited.literal,retrieveEvidence(big,q).literal);
});
test("la búsqueda Git lee sólo el commit solicitado y deja intactos directorio e índice",t=>{
 const cwd=mkdtempSync(join(tmpdir(),"asen-evidence-"));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
 const write=(file,content)=>writeFileSync(join(cwd,file),content);
 git("init","-q");mkdirSync(join(cwd,"src/evidence"),{recursive:true});mkdirSync(join(cwd,"privado"));
 write("src/evidence/entrada.ts","export const proof = 'primera';\n");
 write("privado/password.txt","No se puede incluir este canario\n");
 if(process.platform!=="win32")symlinkSync("../../privado/password.txt",join(cwd,"src/evidence/fuera.ts"));
 git("add",".");const commit=()=>git("-c","user.name=ASEN","-c","user.email=demo@example.invalid","commit","-qm","fixture");
 commit();const first=git("rev-parse","HEAD");
 write("src/evidence/entrada.ts","export const proof = 'segunda';\n");
 git("add","src/evidence/entrada.ts");commit();
 write("src/evidence/entrada.ts","export const proof = 'edicion sin commit';\n");
 write("src/evidence/invisible.ts","No rastreado");
 const status=git("status","--short");
 assert.deepEqual(loadEvidenceCorpus(cwd,first).files,[{path:"src/evidence/entrada.ts",body:"export const proof = 'primera';\n"}]);
 assert.match(loadEvidenceCorpus(cwd).files[0].body,/segunda/u);
 assert.equal(git("status","--short"),status);
 assert.throws(()=>loadEvidenceCorpus(cwd,"HEAD:src/evidence/entrada.ts"),/SHA completo/u);
});
test("fuzzing de 250 entradas no altera el carril literal ni supera el presupuesto",()=>{
 const index=buildEvidenceIndex([{path:"src/evidence/receipt-verifier.ts",body:"legacy unkeyed receipts certify receipt verifier\n"}]);
 const bits=["receipt","pruebas","firma","🙂","é","a","\u200d","{","'",":","–","\x1b","\u202e","unsigned","worktree"];
 let seed=44401;
 for(let i=0;i<250;i++){
  const sample=Array.from({length:i%29+1},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return bits[seed%bits.length];}).join(" ");
  if(/[\p{Cc}\p{Cf}]/u.test(sample)){assert.throws(()=>retrieveEvidence(index,sample,{aliases:true}),/no válida/u);continue;}
  const result=retrieveEvidence(index,sample,{aliases:true});
  assert.deepEqual(result.literal,retrieveEvidence(index,sample).literal);
  assert.ok(result.suggestions.length<=2&&result.resultBytes<=40*1024&&result.evidenceOnly);
 }
});
test("si se agota la cota del índice informa parcial y no amplía la consulta",()=>{
 const index=buildEvidenceIndex([{path:"src/evidence/denso.ts",body:"x\n".repeat(181_000)}]);
 assert.ok(index.limited);
 const result=retrieveEvidence(index,"unsigned test artifact",{aliases:true});
 assert.equal(result.indexPartial,true);
 assert.equal(result.consideration,"indice-parcial");
 assert.deepEqual(result.suggestions,[]);
});
