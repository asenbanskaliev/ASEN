import assert from "node:assert/strict";
import {test} from "node:test";
import {classifyWriterFailure,writerExitReceipt} from "../scripts/p04-writer-diagnostics.mjs";

test("Clasifica fallos sin publicar mensajes ni códigos libres",()=>{
 const secret="secreto-de-prueba";
 assert.equal(classifyWriterFailure(new assert.AssertionError({message:secret})),"assertion-failed");
 assert.equal(classifyWriterFailure(new SyntaxError(secret)),"invalid-json");
 assert.equal(classifyWriterFailure(Object.assign(new Error(secret),{code:"EACCES"})),"system-EACCES");
 assert.equal(classifyWriterFailure(Object.assign(new Error(secret),{code:secret})),"unexpected-error");
 assert.equal(classifyWriterFailure(secret),"unexpected-error");
});
test("Distingue salida normal, error y señal sin texto libre",()=>{
 assert.deepEqual(writerExitReceipt(0,null),{event:"exit",code:0,signal:null});
 assert.deepEqual(writerExitReceipt(1,null),{event:"exit",code:1,signal:null});
 assert.deepEqual(writerExitReceipt(null,"SIGKILL"),{event:"exit",code:null,signal:"SIGKILL"});
 assert.deepEqual(writerExitReceipt(999,"secreto"),{event:"exit",code:null,signal:"unknown"});
});

test("Lee el código una sola vez y conserva el fallo si el acceso lanza",()=>{
 let reads=0;
 const changing=Object.defineProperty(new Error("privado"),"code",{get(){return ++reads===1?"EACCES":"privado";}});
 assert.equal(classifyWriterFailure(changing),"system-EACCES");
 assert.equal(reads,1);
 const throwing=Object.defineProperty(new Error("privado"),"code",{get(){throw Error("privado");}});
 assert.equal(classifyWriterFailure(throwing),"unexpected-error");
});
