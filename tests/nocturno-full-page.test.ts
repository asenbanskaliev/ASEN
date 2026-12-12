import assert from "node:assert/strict";
import test from "node:test";
import {visibleWidth} from "@earendil-works/pi-tui";
import {createNocturnoFullPageChoice,paintNocturnoPageChrome,renderNocturnoFullPage} from "../src/runtime/ui/nocturno-full-page.js";

const theme={
 bg:(_:string,s:string)=>"\x1b[48;2;23;28;40m"+s+"\x1b[49m",
 fg:(_:string,s:string)=>"\x1b[38;2;177;192;244m"+s+"\x1b[39m",
 bold:(s:string)=>"\x1b[1m"+s+"\x1b[22m",
};
test("La página cubre todas las celdas, incluso con filas vacías, ANSI y redimensionado",()=>{
 for(const [w,h] of [[160,42],[105,32],[58,18],[42,14],[1,1]] as const){
  const grid=renderNocturnoFullPage([theme.fg("text","何".repeat(w)),theme.bg("custom","")],w,h,theme);
  assert.equal(grid.length,h);
  assert.ok(grid.every(row=>visibleWidth(row)===w));
  if(h>2)assert.equal(grid[h-1],theme.bg("custom"," ".repeat(w)));
 }
});
test("La selección sólo confirma filas dibujadas y el contexto vigente",()=>{
 const values:(string|undefined)[]=[];
 let current=true;
 const page=createNocturnoFullPageChoice({
  title:"Perfiles",choices:["Perfil A","Perfil B","Atrás"],theme,rows:()=>3,
  current:()=>current,requestRender:()=>{},complete:value=>values.push(value),
  keys:{matches:(key,action)=>key==="down"&&action==="tui.select.down"||key==="intro"&&action==="tui.select.confirm"},
 });
 assert.match(page.render(58)[1]!,/Perfil A/u);
 page.handleInput("down");page.handleInput("intro");
 assert.deepEqual(values,[]);
 assert.match(page.render(42)[1]!,/Perfil B/u);
 current=false;page.handleInput("intro");
 assert.deepEqual(values,[undefined]);
});

test("Cabecera baja: no añade filas y la zona de retorno coincide con el borde",()=>{
 for(const width of [12,22,42,58,105,160]){
  const exit=width<22?"[Esc]":"[Esc · Volver]";
  const line=paintNocturnoPageChrome(" Memoria · revisión 長 👩‍💻",exit,width,theme);
  assert.equal(visibleWidth(line),width);
  assert.doesNotMatch(line,/\n/u);
  assert.ok(line.endsWith(theme.bg("selectedBg",theme.fg("accent",exit))));
 }
});
