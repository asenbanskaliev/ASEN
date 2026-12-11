import assert from "node:assert/strict";
import test from "node:test";
import {visibleWidth,type TuiMouseEvent} from "@earendil-works/pi-tui";
import {createNocturnoPermissionsPage} from "../src/runtime/ui/nocturno-permissions-page.js";

function fixture(auto=false){
 let height=18,live=true;const values:unknown[]=[];
 const page=createNocturnoPermissionsPage({
  active:"normal",saved:"yolo",malformedDefault:false,auto,rows:()=>height,current:()=>live,
  theme:{bg:(_role,text)=>text,fg:(_role,text)=>text,bold:text=>text},
  keys:{matches:(key,action)=>action===("tui.select."+key)},
  redraw:()=>{},complete:value=>values.push(value),
 });
 return {page,values,resize:(rows:number)=>height=rows,expire:()=>live=false,render:(columns=58)=>page.render(columns).join("\n")};
}

test("Permisos distingue modo actual y predeterminado y cubre la pantalla",()=>{
 const f=fixture();
 for(const [w,h] of [[160,32],[105,20],[58,18],[42,14],[1,1]] as const){
  f.resize(h);const grid=f.page.render(w);assert.equal(grid.length,h);assert.ok(grid.every(row=>visibleWidth(row)===w));
 }
 f.resize(18);assert.match(f.render(),/Actual: Normal/);assert.match(f.render(),/Predeterminado: YOLO/);
 f.page.handleInput("down");assert.match(f.render(),/Sin revisor/);
 f.page.handleInput("confirm");assert.deepEqual(f.values,[]);
});

test("Elegir no aplica; confirmar arranca en Cancelar y exige una acción distinta",()=>{
 const f=fixture();f.render();f.page.handleInput("down");f.page.handleInput("down");f.page.handleInput("confirm");
 const confirm=f.render(42);assert.match(confirm,/Normal → YOLO/);assert.match(confirm,/Writer/);
 assert.match(confirm,/› Cancelar/);assert.deepEqual(f.values,[]);
 f.page.handleInput("confirm");assert.deepEqual(f.values,[undefined]);

 const g=fixture();g.render();g.page.handleInput("down");g.page.handleInput("down");g.page.handleInput("confirm");
 g.render();g.page.handleInput("down");g.page.handleInput("confirm");assert.deepEqual(g.values,["yolo"]);
});

test("No aplica con contexto cambiado o detalle oculto por el tamaño",()=>{
 for(const expire of [false,true]){
  const f=fixture(true);f.render();f.page.handleInput("down");f.page.handleInput("confirm");f.render();
  f.page.handleInput("down");if(expire)f.expire();else{f.resize(5);assert.doesNotMatch(f.render(29),/Aplicar a esta sesión/);}
  f.page.handleInput("confirm");
  assert.deepEqual(f.values,expire?[undefined]:[]);
 }
});

test("Ratón: pulsar no confirma y un clic sólo abre la revisión del modo",()=>{
 const f=fixture();const lines=f.page.render(105);const y=lines.findIndex(row=>row.includes("YOLO · Entregas"));
 assert.ok(y>=0);
 const mouse=(type:"press"|"click")=>f.page.handleMouse({x:4,y,type,button:"left"} as TuiMouseEvent);
 mouse("press");assert.doesNotMatch(f.render(105),/Normal → YOLO/);
 mouse("click");assert.match(f.render(105),/Normal → YOLO/);assert.deepEqual(f.values,[]);
});
