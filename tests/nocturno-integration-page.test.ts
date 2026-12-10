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
