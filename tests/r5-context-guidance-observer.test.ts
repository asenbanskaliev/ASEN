import assert from "node:assert/strict";
import test from "node:test";
import {createAsenExtension} from "../extensions/asen.js";

test("la extensión observa la variante efectiva ya capturada sin modificar su selección",()=>{
 for(const variant of ["anterior","nueva"] as const){
  const observed:string[]=[],commands=new Set<string>();
  createAsenExtension({contextGuidanceVariant:variant,observeContextGuidanceVariant:effective=>observed.push(effective)})({
   registerCommand:(name)=>{commands.add(name);},
  });
  assert.deepEqual(observed,[variant]);assert.ok(commands.has("asen-status"));
 }
});
test("un observador que falle no cambia la disponibilidad de los comandos de ASEN",()=>{
 const commands=new Set<string>();
 assert.doesNotThrow(()=>createAsenExtension({contextGuidanceVariant:"nueva",observeContextGuidanceVariant:()=>{throw Error("observador fallido");}})({
  registerCommand:(name)=>{commands.add(name);},
 }));
 assert.ok(commands.has("asen"));assert.ok(commands.has("asen-status"));
});
