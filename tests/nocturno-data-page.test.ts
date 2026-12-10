import test from "node:test";
import assert from "node:assert/strict";
import {visibleWidth} from "@earendil-works/pi-tui";
import {createNocturnoInspectionPage} from "../src/runtime/ui/nocturno-inspection-page.js";
import {projectNocturnoData,type NocturnoDataFacts} from "../src/runtime/ui/nocturno-data-page.js";

test("Datos distingue fuentes no observadas de valores cero",()=>{
 const unknown=projectNocturnoData({});
 assert.deepEqual(unknown.groups.map(group=>group.summary),["Proyecto · no observado","Proyecto · no observado","No observado"]);
 const zero=projectNocturnoData({history:{entries:0,retention:200,enabled:false},memory:{observations:0,summaries:0},
  localUsage:{counters:{sessions:0,commands:0,agentRuns:0,blockedToolAttempts:0}}},"usage");
 assert.equal(zero.initial,2);
 assert.deepEqual(zero.groups.map(group=>group.summary),["Proyecto · 0 entradas","Proyecto · 0 recuerdos","ASEN local · contadores observados"]);
 assert.ok(zero.groups[0].rows[0]?.lines.includes("Captura: deshabilitada"));
 assert.ok(zero.groups[2]?.rows[1]?.lines.includes("Ejecuciones de agentes: 0"));
 assert.ok(zero.groups[2]?.rows[0]?.lines.includes("Tokens de entrada: no observado"));
});

test("Datos no propaga contenido ajeno y separa consumo, coste y facturación",()=>{
 const trap={get text():never{return assert.fail("no leer textos privados");},get title():never{return assert.fail("no leer títulos privados");}};
 const input={history:Object.assign(Object.create(trap),{entries:2,retention:10,enabled:true}),
  memory:Object.assign(Object.create(trap),{observations:1,summaries:0}),
  sessionUsage:{input:120,output:21,cacheRead:0,cacheWrite:0,partial:true,reportedUsd:25},
 } satisfies NocturnoDataFacts;
 const page=projectNocturnoData(input);
 const serialized=JSON.stringify(page);
 assert.match(serialized,/uso parcial|Tokens de entrada: 120/u);
 assert.match(serialized,/Coste informado: no observado/u);
 assert.doesNotMatch(serialized,/25 USD/u);
 assert.match(serialized,/Facturación: no verificada/u);
 const complete=projectNocturnoData({...input,sessionUsage:{...input.sessionUsage,partial:false,reportedUsd:0}});
 assert.match(JSON.stringify(complete),/Coste informado: 0 USD; no es una factura/u);
 assert.match(JSON.stringify(projectNocturnoData({history:{entries:NaN,retention:-1,enabled:false}})),/Entradas guardadas: no observado/u);
});

test("Datos reutiliza el visor opaco al cambiar pestaña, seleccionar y estrechar",()=>{
 let height=25,current=true,closed=0;
 const view=createNocturnoInspectionPage(projectNocturnoData({}, "memory"),{
  theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},keys:{matches:(data,key)=>data==="\r"&&key==="tui.select.confirm"},
  rows:()=>height,current:()=>current,redraw(){},close:()=>closed++,
 });
 const render=(columns:number)=>{
  const lines=view.render(columns);
  assert.equal(lines.length,height);
  assert.ok(lines.every(row=>visibleWidth(row)===columns));
  return lines.join("\n");
 };
 assert.match(render(160),/\[Memoria\]/u);
 view.handleInput("\r");
 assert.match(render(105),/No se muestran títulos ni contenido/u);
 height=14;
 assert.match(render(42),/Recuerdos activos: no observado/u);
 view.handleInput("\t");
 assert.match(render(58),/\[Uso\]/u);
 view.handleInput("\x1b[Z");
 assert.match(render(58),/Recuerdos activos: no observado/u);
 view.handleInput("\x1b");view.handleInput("\x1b");
 assert.equal(closed,1);
 current=false;
 assert.doesNotMatch(render(42),/Recuerdos activos/u);
});
