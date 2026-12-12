import assert from "node:assert/strict";
import test from "node:test";
import type {MarkdownTransformContext} from "@earendil-works/pi-coding-agent";
import {installNocturnoChatAuthor,renderNocturnoChatAuthor} from "../src/runtime/ui/nocturno-chat-author.js";

const user:MarkdownTransformContext={messageType:"user",isStreaming:false,availableWidth:80};
test("el marcador aparece en la primera línea del párrafo humano",()=>{
 const message="**Revisa los cambios**\n\n1. Comprueba café ☕.\n2. No escribas archivos.\n\n```text\ncontenido\n```";
 for(const width of [160,105,58,42,12]){
  const context={...user,availableWidth:width};
  const text=renderNocturnoChatAuthor(message,context);
  assert.equal(text,"**›** "+message);
  assert.equal(renderNocturnoChatAuthor(message,context),text);
  assert.equal((text.match(/\*\*›\*\*/gu)??[]).length,1);
 }
});

test("respuestas, actividad y avisos conservan su apariencia sin etiqueta",()=>{
 for(const messageType of ["assistant","assistant-thinking","custom","summary","changelog"] as const)
  for(const isStreaming of [true,false]){
   const original="# Resultado\n- Primera línea";
   assert.equal(renderNocturnoChatAuthor(original,{...user,messageType,isStreaming}),original);
  }
 assert.equal(renderNocturnoChatAuthor(" \n\t",user)," \n\t");
});

test("el registro público sólo afecta al usuario y el host antiguo conserva el chat nativo",()=>{
 const results:unknown[]=[];
 const host={registerMarkdownTransformer(transform:typeof renderNocturnoChatAuthor,options:unknown){
  assert.equal(this,host);results.push(options,transform("Texto",user));
 }};
 installNocturnoChatAuthor(host);
 assert.deepEqual(results,[{messageTypes:["user"]},"**›** Texto"]);
 assert.doesNotThrow(()=>installNocturnoChatAuthor({}));
 assert.doesNotThrow(()=>installNocturnoChatAuthor({registerMarkdownTransformer(){throw Error("API no disponible");}}));
});

test("un mensaje que empieza por un bloque conserva su estructura",()=>{
 for(const block of [
  "- lista\n- segunda línea","1. lista","~~~text\na\n~~~","    bloque",
  "> cita","# título","Título\n======","a | b\n--- | ---\n1 | 2",
  "   lista indentada","\n\nPárrafo separado",
 ]){
  assert.equal(renderNocturnoChatAuthor(block,user),"**›**\n\n"+block);
 }
 assert.equal(renderNocturnoChatAuthor("Texto",{...user,availableWidth:2}),"**›**\n\nTexto");
});
