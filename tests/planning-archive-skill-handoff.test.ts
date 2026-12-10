import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

const skill=(name:string)=>readFile(new URL(`../skills/asen-${name}/SKILL.md`,import.meta.url),"utf8");
const output=(text:string)=>text.split("## Output Contract")[1]?.split("## References")[0]??"";

test("propuesta, especificación y tareas conservan la trazabilidad disponible sin inventar identificadores",async()=>{
 const [proposal,specification,tasks]=await Promise.all(["proposal","specification","tasks"].map(skill));
 assert.match(proposal!,/A proposal grants no write authority/u);
 assert.match(output(proposal!),/success criteria, preserving their existing references when available/u);
 assert.match(specification!,/Map each scenario to a future verification obligation/u);
 assert.match(output(specification!),/links to existing success criteria when available/u);
 assert.match(specification!,/Do not invent missing identifiers/u);
 assert.match(output(tasks!),/rollback boundary and verification obligation per unit/u);
 assert.match(output(tasks!),/existing scenario references when available/u);
 assert.match(tasks!,/A task plan grants no dispatch or write authority/u);
});

test("archivar conserva el candidato y su evidencia sin reemplazar aceptación, entrega o fusión",async()=>{
 const archive=await skill("archive");
 assert.match(archive,/Verification is not valid for final candidate \| Block archive/u);
 assert.match(archive,/Destructive synchronization requires explicit authorization/u);
 assert.match(archive,/Archived evidence is immutable audit history/u);
 assert.match(archive,/Archiving does not grant acceptance, delivery, or merge authority/u);
 assert.match(archive,/Preserve existing references that link historical evidence to the exact candidate/u);
 assert.match(output(archive),/unresolved closure items/u);
});
