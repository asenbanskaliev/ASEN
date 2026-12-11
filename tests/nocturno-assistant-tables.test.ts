import assert from "node:assert/strict";
import test from "node:test";
import type {MarkdownTransformer,MarkdownTransformContext} from "@earendil-works/pi-coding-agent";
import {Markdown,visibleWidth,type MarkdownTheme} from "@earendil-works/pi-tui";
import {renderNocturnoAssistantTables as render,installNocturnoAssistantTables} from "../src/runtime/ui/nocturno-assistant-tables.js";

const ctx:MarkdownTransformContext={messageType:"assistant",isStreaming:false,availableWidth:40};
const table="| Acción | Estado | Pruebas | Motivo |\n|---|---|---:|---|\n| Instalación Windows | Bloqueada | — | Falta una ejecución |\n| Linux | Verificada | 18/18 | Sin incidencias |\n| Reversión | Pendiente | 0/2 | Falta probar restauración |";
const wrapped="**No publiques todavía.**\n\n"+table+"\n\n**Siguiente paso:** ejecutar la prueba.";

test("fichas conservan los campos, el orden y la distinción entre ausencia y cero",()=>{
 const r=render(wrapped,ctx);
 assert.notEqual(r,wrapped);
 assert.ok(r.startsWith("**No publiques todavía.**\n\n**Acción: Instalación Windows**"));
 assert.ok(r.endsWith("**Siguiente paso:** ejecutar la prueba."));
 assert.match(r,/Estado: Bloqueada · Pruebas: —/u);
 assert.match(r,/\*\*Acción: Linux\*\*[\s\S]+Pruebas: 18\/18[\s\S]+\*\*Acción: Reversión\*\*[\s\S]+Pruebas: 0\/2/u);
 assert.match(r,/Motivo: Falta probar restauración/u);
 assert.equal(render(r,ctx),r);
});

test("en ancho, en streaming y en otras superficies conserva texto exacto",()=>{
 for(const patch of [{availableWidth:100},{availableWidth:23},{availableWidth:NaN},{isStreaming:true},{messageType:"user" as const},{messageType:"assistant-thinking" as const}]){
  assert.equal(render(wrapped,{...ctx,...patch}),wrapped);
 }
});

test("no altera tablas ricas, incompletas ni tablas dentro de citas o ejemplos",()=>{
 const cases=[
  table.replace("Bloqueada","[Bloqueada](https://example.test)"),
  table.replace("Bloqueada","`Bloqueada`"),
  table.replace("Bloqueada","**Bloqueada**"),
  table.replace("| Reversión | Pendiente | 0/2 | Falta probar restauración |","| Reversión | Pendiente |"),
  table.replace("Falta una ejecución","Falta\\| ejecutar"),
  table.replace("Pruebas | Motivo","Pruebas | Pruebas"),
  "```md\n"+table+"\n```",
  table.split("\n").map(line=>"> "+line).join("\n"),
  table.replaceAll("\n","\r\n"),
  table.replace("Bloqueada","Bloqueada\u202e"),
  table+"\n"+"x".repeat(25_000),
 ];
 for(const item of cases)assert.equal(render(item,ctx),item);
});

test("usa el ancho real de Pi con acentos y caracteres anchos, sin recortar contenido",()=>{
 const size=42,source=table.replace("Linux","測試 café").replace("Sin incidencias","sin revés");
 const id=(s:string)=>s;
 const theme=Object.fromEntries(["heading","link","linkUrl","code","codeBlock","codeBlockBorder","quote","quoteBorder","hr","listBullet","bold","italic","underline","strikethrough","dim"].map(k=>[k,id])) as unknown as MarkdownTheme;
 const lines=new Markdown(render(source,ctx),1,0,theme).render(size);
 assert.ok(lines.every(line=>visibleWidth(line)<=size));
 assert.match(lines.join("\n"),/測試 café/u);
 assert.match(lines.join("\n"),/sin revés/u);
});

test("el registro público sólo presenta el formato en Nocturno y sin tocar otras superficies",()=>{
 let transform:MarkdownTransformer|undefined,theme:string|undefined;
 installNocturnoAssistantTables({registerMarkdownTransformer(fn,options){
  transform=fn;assert.deepEqual(options,{messageTypes:["user","assistant"]});
 }},()=>theme);
 assert.ok(transform);assert.equal(transform(table,ctx),table);
 theme="ASEN-Nocturno";assert.notEqual(transform(table,ctx),table);
 theme="system";assert.equal(transform(table,ctx),table);
 assert.equal(transform("Texto",{...ctx,messageType:"user"}),"**›** Texto");
});
