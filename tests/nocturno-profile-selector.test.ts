import assert from "node:assert/strict";
import test from "node:test";
import {visibleWidth} from "@earendil-works/pi-tui";
import {createNocturnoProfileSelector,type ProfileSelectorChoice} from "../src/runtime/ui/nocturno-profile-selector.js";

function fixture(options:{available?:boolean;names?:string[];session?:string}={}){
 const completed:(ProfileSelectorChoice|undefined)[]=[];
 let width=160,height=32,valid=true;
 const ui=createNocturnoProfileSelector({
  names:options.names??["Inicial","Temporal"],available:options.available??true,
  defaultName:"Inicial",session:options.session??"Temporal",
  theme:{fg:(_,v)=>v,bg:(_,v)=>v,bold:v=>v},keys:{matches:()=>false},
  rows:()=>height,current:()=>valid,redraw:()=>ui.render(width),complete:value=>completed.push(value),
 });
 return {ui,completed,expire:()=>valid=false,resize:(w:number,h:number)=>{width=w;height=h;return ui.render(w);},
  key:(...keys:string[])=>keys.forEach(k=>ui.handleInput(k))};
}
test("Distingue ambos ámbitos y abrir el perfil seleccionado no aplica nada",()=>{
 const f=fixture();
 const overview=f.resize(160,32).join("\n");
 assert.match(overview,/Esta sesión: Temporal.*\n Predeterminado: Inicial/u);
 f.key("\r");
 assert.match(f.ui.render(160).join("\n"),/Perfil global · Temporal/u);
 assert.deepEqual(f.completed,[]);
 f.key("\r");
 assert.deepEqual(f.completed,[{kind:"session",name:"Temporal"}]);
});
test("Editar y hacer predeterminado son resultados distintos y explícitos",()=>{
 const editor=fixture();editor.resize(42,14);editor.key("\r","\u001b[B","\r");
 assert.deepEqual(editor.completed,[{kind:"edit",name:"Temporal"}]);
 const def=fixture();def.resize(42,14);def.key("\r","\u001b[B","\u001b[B","\r");
 assert.deepEqual(def.completed,[{kind:"default",name:"Temporal"}]);
});
test("Escape conserva el perfil; no activa por pulsación ni por contexto obsoleto",()=>{
 const f=fixture();f.resize(58,15);f.key("\r","\u001b[B");
 const click=(type:"press"|"click")=>f.ui.handleMouse({type,button:"left",x:4,y:5} as Parameters<typeof f.ui.handleMouse>[0]);
 assert.deepEqual(click("press"),{handled:true,render:false});
 assert.deepEqual(f.completed,[]);
 f.expire();click("click");f.key("\r");
 assert.deepEqual(f.completed,[undefined]);
 const g=fixture();g.resize(58,15);g.key("\r","\u001b","\u001b");
 assert.deepEqual(g.completed,[undefined]);
});
test("Sin inventario no inventa perfiles o predeterminado; opciones sigue accesible",()=>{
 const f=fixture({available:false});
 const lines=f.resize(58,15).join("\n");
 assert.match(lines,/Predeterminado: No disponible/u);
 assert.match(lines,/Otras opciones/u);
 f.key("\r");assert.deepEqual(f.completed,[{kind:"options"}]);
});
test("Los tamaños extremos no desbordan y los perfiles largos siguen separando ámbitos",()=>{
 const f=fixture({names:["a".repeat(64),"Inicial","Temporal"]});
 for(const [w,h] of [[160,32],[105,32],[58,15],[42,14],[14,5],[1,1]] as const){
  const lines=f.resize(w,h);
  assert.equal(lines.length,h);
  assert.ok(lines.every(line=>visibleWidth(line)===w));
 }
 f.key("\r");assert.deepEqual(f.completed,[]);
});

test("Orquestador tiene acceso separado de Editar y no modifica la sesión al abrir su ficha",()=>{
 for(const [w,h] of [[160,32],[105,32],[58,15],[42,14]] as const){
  const f=fixture();
  f.resize(w,h);f.key("\r");
  assert.match(f.ui.render(w).join("\n"),/Editar perfil[\s\S]*Orquestador/u);
  assert.deepEqual(f.completed,[]);
  f.key("\u001b[B","\u001b[B","\u001b[B","\r");
  assert.deepEqual(f.completed,[{kind:"orchestrator",name:"Temporal"}]);
 }
});
