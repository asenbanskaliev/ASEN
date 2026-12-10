import assert from "node:assert/strict";
import test from "node:test";
import {visibleWidth} from "@earendil-works/pi-tui";
import {ASEN_PANEL_SECTIONS} from "../src/runtime/ui/ide-panel.js";
import {createNativeWorkPanel} from "../src/runtime/ui/native-work-panel.js";
import {layoutNocturnoPanelHeading,renderNocturnoPanelPath} from "../src/runtime/ui/nocturno-panel-style.js";

test("Los seis títulos conservan la señal de plegado y un icono de una celda cuando cabe",()=>{
 const icons=new Set<string>();
 for(const section of ASEN_PANEL_SECTIONS){
  const summary="12 observados · hijos ?";
  const wide=layoutNocturnoPanelHeading({section,summary,width:48});
  assert.equal(wide.title,"▾ "+section);
  assert.equal(visibleWidth(wide.icon),2,"espacio + una celda de icono");
  icons.add(wide.icon);
  assert.equal(wide.summary,summary);
  assert.equal(visibleWidth(wide.title+wide.icon+wide.gap+wide.summary),48);
  const folded=layoutNocturnoPanelHeading({section,summary,width:40,folded:true});
  assert.equal(folded.title,"▸ "+section);
  assert.equal(folded.icon,"");
  assert.equal(folded.summary,summary);
 }
 assert.equal(icons.size,6);
});

test("El ancho útil de la hoja da prioridad a texto, contadores y Volver",()=>{
 const panel=createNativeWorkPanel({todos:[],jobs:[],agents:[],todosObserved:true},{
  requestRender(){},close(){},terminalRows:()=>32,availableRows:()=>11,openProfiles(){},openSession(){},pointer:true,
 });
 for(const width of [160,105,58,42]){
  const lines=panel.render(width);
  assert.equal(lines.length<=11,true);
  assert.match(lines[0]!,/^Panel · TODOS.*\[Esc · Volver\]$/u);
  const row=lines.find(line=>line.includes("▾ TODOS"))!;
  assert.match(row,/0\/0/u);
  if(width>42)assert.match(row,/▾ TODOS ≡/u);
  else assert.doesNotMatch(row,/≡/u);
  assert.ok(lines.every(line=>visibleWidth(line)<=width));
 }
 assert.match(panel.render(58)[0]!,/\[s Sesión\]/u);
 assert.ok(panel.render(42)[0]!.includes("Volver"));
 panel.dispose();
});

test("La ficha lateral conserva una ruta corta, no modela un segundo contexto",()=>{
 assert.equal(renderNocturnoPanelPath("/tmp/agenda/turno",48),"  Ruta …/agenda/turno");
 assert.equal(renderNocturnoPanelPath("C:\\work\\rama",48),"  Ruta …/work/rama");
 const narrow=renderNocturnoPanelPath("/tmp/📅/transportes-2026",18);
 assert.ok(visibleWidth(narrow)<=18);
 assert.doesNotMatch(narrow,/\/tmp\/|Contexto|Modelo/u);
});
