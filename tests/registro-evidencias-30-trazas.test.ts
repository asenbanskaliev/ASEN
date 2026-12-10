import assert from "node:assert/strict";
import {existsSync,readFileSync} from "node:fs";
import test from "node:test";

const matrixPath=new URL("../MATRIZ-30-OBJETIVOS.md",import.meta.url);
const registryPath=new URL("../docs/registro-evidencias-30.md",import.meta.url);
const matrix=readFileSync(matrixPath,"utf8"),registry=readFileSync(registryPath,"utf8");

function section(text:string,heading:string){
 const marker="\n## "+heading+"\n",start=text.indexOf(marker);
 assert.ok(start>=0,"No se encontró la sección "+heading);
 return text.slice(start+marker.length).split("\n## ")[0]??"";
}
function ids(text:string){
 return [...text.matchAll(/^\|\s*((?:A)?\d{2})\s*\|/gmu)].map(row=>row[1]!);
}
const expected=[
 ...ids(section(matrix,"18 objetivos originales")),
 ...ids(section(matrix,"12 puntos adicionales")).map(id=>"A"+id),
];
function assertCorrespondence(candidate:string){
 assert.equal(expected.length,30);
 assert.equal(new Set(expected).size,30);
 assert.deepEqual(ids(section(candidate,"Matriz de trazabilidad")),expected);
}
const pilot=[
 {id:"09",front:"A",fixture:"../scripts/r4-model-fallback.mjs"},
 {id:"13",front:"B",fixture:"../tests/r3-fix-signed-consent-red-green.test.ts"},
 {id:"18",front:"C",fixture:"../scripts/pi-support-matrix.mjs"},
] as const;
function assertPilot(candidate:string){
 const rows=section(candidate,"Matriz de trazabilidad").split("\n");
 for(const {id,front,fixture} of pilot){
  const row=rows.find(line=>line.startsWith("| "+id+" |"));
  assert.ok(row,`Falta la fila ${id}`);
  const owner="../COORDINACION-CIERRE-30.md";
  assert.ok(row.includes(`[Frente ${front}](${owner})`),`Frente sin enlace en ${id}`);
  assert.ok(row.includes(`[Caso](${fixture})`),`Caso sin enlace exacto en ${id}`);
  for(const path of [owner,fixture])assert.ok(existsSync(new URL(path,registryPath)),`Destino ausente: ${path}`);
 }
}
test("el registro activo conserva exactamente los 18+12 objetivos de la matriz",()=>{
 assertCorrespondence(registry);
 for(const changed of [
  registry.replace(/^\| 09 \|.*$/mu,""),
  registry.replace(/^\| 18 \|/mu,"| 17 |"),
  registry.replace(/^\| A12 \|/mu,"| A13 |"),
 ])assert.throws(()=>assertCorrespondence(changed));
});
test("el piloto de trazabilidad enlaza la responsabilidad y el caso desde las filas existentes",()=>{
 assertPilot(registry);
 assert.throws(()=>assertPilot(registry.replace("[Frente B]","[Frente A]")),/Frente sin enlace en 13/u);
 assert.throws(()=>assertPilot(registry.replace("[Caso](../scripts/pi-support-matrix.mjs)","[Caso](../scripts/missing.mjs)")),/Caso sin enlace exacto en 18/u);
});
