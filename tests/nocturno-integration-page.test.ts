import assert from "node:assert/strict";
import test from "node:test";
import type {TuiMouseEvent} from "@earendil-works/pi-tui";
import {inspectIntegrationProfiles} from "../src/runtime/ui/integration-profile-inspection.js";
import {createNocturnoIntegrationPage} from "../src/runtime/ui/nocturno-integration-page.js";
import {visibleWidth} from "../src/runtime/responsive-layout.js";

function fixture(){
 const inspection=inspectIntegrationProfiles({
  getCommands:()=>[],getAllTools:()=>Array.from({length:42},(_,i)=>({name:`tool-${i}`})),
 });
 let height=12,closed=0,current=true,rendered=0;
 const page=createNocturnoIntegrationPage(inspection,{
  theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},
  keys:{matches:(data,key)=>data===({
   "tui.select.down":"\x1b[B","tui.select.up":"\x1b[A","tui.select.confirm":"\r","tui.select.cancel":"\x1b"
  } as Record<string,string>)[key]},
  rows:()=>height,current:()=>current,redraw:()=>{rendered++;},close:()=>{closed++;},
 });
 const click=(x:number,y:number,type:TuiMouseEvent["type"]="click")=>
  page.handleMouse({x,y,screenX:x,screenY:y,width:58,height,type,button:"left",shift:false,alt:false,ctrl:false});
 return {page,click,closed:()=>closed,rendered:()=>rendered,setRows:(x:number)=>{height=x;},changeContext:()=>{current=false;}};
}

test("portada separa hechos, abre una sección por teclado y vuelve sin mostrar otra",()=>{
 const f=fixture(),{page}=f;
 const cover=page.render(58).join("\n");
 assert.match(cover,/Conexión: sin verificar/u);
 assert.match(cover,/Comandos +0 reportados/u);
 assert.match(cover,/Herramientas +≥32 · parcial/u);
 assert.doesNotMatch(cover,/tool-0/u);
 page.handleInput("\x1b[B");page.handleInput("\r");
 const detail=page.render(58).join("\n");
 assert.match(detail,/Integraciones \/ Herramientas/u);
 assert.match(detail,/tool-0/u);
 assert.doesNotMatch(detail,/Comandos/u);
 page.handleInput("\x1b[6~");
 const scrolled=page.render(58).join("\n");
 assert.notEqual(scrolled,detail);
 assert.match(scrolled,/Integraciones \/ Herramientas/u,"La cabecera no se desplaza");
 page.handleInput("\x1b");assert.match(page.render(58).join("\n"),/Intro Abrir/u);
 page.handleInput("\x1b");page.handleInput("\x1b");assert.equal(f.closed(),1);
});

test("pulsar/arrastrar no activa; sólo un clic sobre una fila dibujada abre la sección",()=>{
 const f=fixture();
 const row=f.page.render(58).findIndex(s=>s.includes("Herramientas"));
 assert.ok(row>0);
 f.click(4,row,"press");f.click(4,row,"drag");
 assert.doesNotMatch(f.page.render(58)[0]!,/\/ Herramientas/u);
 f.click(4,row);assert.match(f.page.render(58)[0]!,/\/ Herramientas/u);
 f.click(57,0);assert.match(f.page.render(58).join("\n"),/Intro Abrir/u);
});

test("la capa no desborda ningún tamaño y cancela ante un ámbito obsoleto",()=>{
 const f=fixture();
 for(const height of [1,2,4,8,14,24,44]){
  f.setRows(height);
  for(const columns of [1,8,14,26,42,58,105,160]){
   const rows=f.page.render(columns);
   assert.ok(rows.length<=height&&rows.every(row=>visibleWidth(row)<=columns),`${columns} × ${height}`);
  }
 }
 f.changeContext();
 assert.doesNotMatch(f.page.render(58).join("\n"),/Comandos|tool-0/u);
 f.page.handleInput("\r");
 assert.equal(f.closed(),1);
});

test("en ancho amplio se navega junto al detalle y el pie queda fijo al estrechar",()=>{
 const f=fixture();f.setRows(20);
 const cover=f.page.render(105);
 assert.match(cover[1]!,/EXPLORAR +│ +Resumen del inventario/u);
 assert.doesNotMatch(cover.join("\n"),/^─+$/mu,"El separador ya no ocupa una fila");
 assert.match(cover[19]!,/Intro Abrir/u);
 const toolsRow=cover.findIndex(row=>row.startsWith("   Herramientas"));
 assert.ok(toolsRow>0);
 f.click(48,toolsRow);
 assert.match(f.page.render(105)[0]!,/Integraciones +\[Esc/u,"La descripción no es un botón");
 f.click(7,toolsRow);
 const wide=f.page.render(105);
 assert.match(wide[0]!,/Integraciones \/ Herramientas/u);
 assert.match(wide.join("\n"),/EXPLORAR[\s\S]*tool-0/u);
 f.page.handleInput("\t");
 assert.match(f.page.render(105)[0]!,/Integraciones \/ Perfiles/u);
 f.setRows(12);
 const narrow=f.page.render(58);
 assert.match(narrow[0]!,/Integraciones \/ Perfiles/u);
 assert.doesNotMatch(narrow.join("\n"),/EXPLORAR|│/u);
 assert.match(narrow[11]!,/Cambiar sección/u);
});

test("Buscar herramientas filtra sólo el inventario observado y no abre un comando",()=>{
 const f=fixture(),{page}=f;
 page.render(58);page.handleInput("\x1b[B");page.handleInput("\r");page.render(58);
 page.handleInput("/");
 for(const key of "tool-23")page.handleInput(key);
 const filtered=page.render(58).join("\n");
 assert.match(filtered,/Buscar › tool-23/u);
 assert.match(filtered,/• tool-23/u);
 assert.doesNotMatch(filtered,/• tool-0/u);
 page.handleInput("\r");
 assert.match(page.render(58).join("\n"),/Conexión: sin verificar/u);
 page.handleInput("\x1b");
 assert.match(page.render(58).join("\n"),/• tool-0/u);
});

test("En 42 columnas se lee todo el aviso y el título de la sección",()=>{
 const {page}=fixture();
 assert.match(page.render(42)[1]!,/Conexión: sin verificar/u);
 page.handleInput("\x1b[B");page.handleInput("\r");
 const rows=page.render(42);
 assert.match(rows[0]!,/Herramientas +\[Esc/u);
 assert.match(rows[1]!,/Conexión: sin verificar/u);
});

test("Integraciones mantiene el filtro visible al desplazar y al estrechar, sin perder los atajos",()=>{
 const {page,setRows}=fixture();
 setRows(12);
 page.render(160);page.handleInput("\x1b[B");page.handleInput("\r");
 page.handleInput("/");page.handleInput("1");
 for(const w of [160,105,58,42]){
  page.render(w);
  page.handleInput("\x1b[B");page.handleInput("\x1b[6~");
  const rows=page.render(w);
  assert.match(rows.slice(0,4).join("\n"),/Buscar › 1/u);
  assert.match(rows.at(-1)!,/Tab .*sección · Esc Atrás/u);
  assert.ok(rows.length<=12&&rows.every(row=>visibleWidth(row)<=w));
  assert.doesNotMatch(rows.join("\n"),/• tool-0\b/u);
 }
 for(const h of [6,5,4]){
  setRows(h);
  const rows=page.render(42);
  assert.ok(rows.length<=h);
  assert.match(rows.join("\n"),/Buscar › 1/u);
 }
 page.handleInput("\x1b");
 assert.doesNotMatch(page.render(42).join("\n"),/Buscar ›/u);
});
