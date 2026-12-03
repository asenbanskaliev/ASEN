import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
test("P04 retira trabajos de consumo y eventos de etiqueta",()=>{
 for(const path of [".github/workflows/p04-dual-real-recovery.yml",".github/workflows/p04-writer-real-github.yml"]){
  const text=read(path);
  assert.doesNotMatch(text,/secrets\.|NVIDIA_API_KEY|pull_request:|types:\s*\[labeled\]|ensayo-real:/u);
  assert.doesNotMatch(text,/P04_DUAL_REAL:\s*["']?1/u);
  assert.match(text,/contents: read/u);
 }
});
test("P04 conserva los lanzadores históricos cerrados",()=>{
 const dual=read("scripts/p04-two-real-writers.mjs"),single=read("scripts/p04-writer-real-github.ts");
 assert.match(dual,/assert\.ok\(process\.env\.P04_DUAL_REAL!=="1"&&!process\.env\.NVIDIA_API_KEY/u);
 assert.match(single,/function exigirEnsayoNoRetirado\(\):void\{throw Error\(/u);
 const guard=single.indexOf("exigirEnsayoNoRetirado();"),model=single.indexOf("const model=");
 assert.ok(guard>=0&&model>=0&&guard<model);
});

test("P04 no carga una extensión desde un directorio temporal con credenciales",()=>{
 const manual=read("scripts/p04-ensayo-humano.mjs");
 assert.doesNotMatch(manual,/\bspawn\s*\(|process\.env\.NVIDIA_API_KEY/u);
 assert.match(manual,/action==='abrir'\|\|action==='reabrir'\)throw Error/u);
});
