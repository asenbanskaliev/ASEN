import assert from "node:assert/strict";
import test from "node:test";
import {stripVTControlCharacters} from "node:util";
import {CURSOR_MARKER,visibleWidth,type KeybindingsManager} from "@earendil-works/pi-tui";
import {createNocturnoProfileOperation} from "../src/runtime/ui/nocturno-profile-operation.js";

const theme={
 bg:(_:string,value:string)=>"\x1b[48;2;29;35;50m"+value+"\x1b[49m",
 fg:(_:string,value:string)=>"\x1b[38;2;164;203;255m"+value+"\x1b[39m",
 bold:(value:string)=>"\x1b[1m"+value+"\x1b[22m",
};
const keys:Pick<KeybindingsManager,"matches">={matches:(data,action)=>
 ({intro:"tui.select.confirm",down:"tui.select.down",up:"tui.select.up"} as Record<string,string>)[data]===action};
function fixture(){
 const values:(string|undefined)[]=[];
 let valid=true,rows=22;
 return {values,resize:(count:number)=>{rows=count;},expire:()=>{valid=false;},options:{
  title:"Perfiles / Operación",description:"El alcance se muestra antes de guardar. No cambia la sesión.",
  theme,keys,rows:()=>rows,current:()=>valid,redraw:()=>{},complete:(value:string|undefined)=>values.push(value),
 }};
}
test("Una operación cubre la pantalla; la primera opción de borrar cancela",()=>{
 for(const [w,h] of [[160,42],[105,32],[58,18],[42,14],[1,1]] as const){
  const f=fixture();f.resize(h);
  const c=createNocturnoProfileOperation({...f.options,choices:[{id:"Back",label:"Volver sin cambios"},{id:"Delete confirmed",label:"Borrar perfil definitivamente"}]});
  const screen=c.render(w);
  assert.equal(screen.length,h);assert.ok(screen.every(row=>visibleWidth(row)===w));
  c.handleInput("intro");assert.deepEqual(f.values,h===1?[]:["Back"]);
 }
});
test("La opción visible conserva su identidad; un clic obsoleto no la confirma",()=>{
 const f=fixture(),c=createNocturnoProfileOperation({...f.options,choices:[{id:"Back",label:"Volver"},{id:"Save profile",label:"Guardar perfil"}]});
 c.render(105);c.handleInput("down");c.handleInput("intro");assert.deepEqual(f.values,[]);
 c.render(42);c.handleInput("intro");assert.deepEqual(f.values,["Save profile"]);
 const other=fixture(),d=createNocturnoProfileOperation({...other.options,choices:[{id:"Back",label:"Volver"}]});
 d.render(42);other.expire();d.handleInput("intro");assert.deepEqual(other.values,[undefined]);
});
test("Nombre de perfil: Intro devuelve el texto, Esc lo descarta",()=>{
 for(const accept of [true,false]){
  const f=fixture(),c=createNocturnoProfileOperation({...f.options,input:{placeholder:"Nombre del perfil"}});
  c.focused=true;assert.ok(c.render(58).some(row=>stripVTControlCharacters(row.replaceAll(CURSOR_MARKER,"")).includes("ombre del perfil")));
  c.handleInput("P");c.handleInput("2");c.handleInput(accept?"intro":"\x1b");
  assert.deepEqual(f.values,[accept?"P2":undefined]);
 }
});

test("No ofrece una confirmación si no puede mostrar todo el alcance",()=>{
 const f=fixture();f.resize(5);
 const c=createNocturnoProfileOperation({...f.options,descriptionRequired:true,
  choices:[{id:"Back",label:"Volver sin cambios"},{id:"Delete confirmed",label:"Borrar perfil definitivamente"}]});
 const rows=c.render(42);
 assert.match(rows[1]!,/Amplía el terminal/u);
 assert.ok(rows.every(row=>!row.includes("Borrar")));
 c.handleInput("down");c.handleInput("intro");assert.deepEqual(f.values,[]);
 c.handleInput("\x1b");assert.deepEqual(f.values,[undefined]);
});
