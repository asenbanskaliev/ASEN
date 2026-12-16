import assert from "node:assert/strict";
import test from "node:test";
import {visibleWidth} from "../src/runtime/responsive-layout.js";
import {
 createNocturnoFirstMessagePage,firstMessageDraft,firstMessageModelState
} from "../src/runtime/ui/nocturno-first-message.js";
import {renderNocturnoWelcome} from "../src/runtime/ui/nocturno-welcome.js";

const plain={
 bg:(_color:string,value:string)=>value,fg:(_color:string,value:string)=>value,bold:(value:string)=>value,
};
const bindings={"tui.select.cancel":"\u001b","tui.select.confirm":"\r","tui.select.down":"\u001b[B","tui.select.up":"\u001b[A"} as const;
function fixture(){
 let current=true,rows=18,draws=0;
 const completed:unknown[]=[];
 const page=createNocturnoFirstMessagePage({
  current:()=>current,theme:plain,rows:()=>rows,requestRender:()=>draws++,
  keys:{matches:(data,action)=>data===bindings[action as keyof typeof bindings]},complete:(id)=>completed.push(id),
  modelState:()=>firstMessageModelState(undefined),
 });
 return {page,completed,setCurrent:(value:boolean)=>current=value,setRows:(value:number)=>rows=value,draws:()=>draws};
}

test("estado local: una selección de Pi nunca afirma conexión",()=>{
 assert.equal(firstMessageModelState({id:"gpt-4o",provider:"openai"}),"selected");
 for(const value of [undefined,null,"gpt-4o",{},[],{id:"",provider:"a"},{id:"unknown",provider:"unknown"}])
  assert.equal(firstMessageModelState(value),"unknown");
 assert.match(fixture().page.render(42).join("\n"),/Modelo no observado; usa \/model\./u);
});

test("la pantalla es opaca a 42 y 58, con aviso antes de la acción",()=>{
 for(const columns of [42,58]){
  const rows=fixture().page.render(columns);
  assert.equal(rows.length,18);
  assert.ok(rows.every(row=>visibleWidth(row)===columns));
  assert.match(rows[0]!,/Primer mensaje.*Esc · Volver/u);
  assert.match(rows[3]!,/Podrás revisarlo/u);
  assert.match(rows[8]!,/› Resume este proyecto/u);
  assert.match(rows[17]!,/Intro Preparar/u);
 }
});

test("navegar no selecciona; Intro prepara únicamente la opción elegida",()=>{
 const f=fixture();
 f.page.handleInput("\r");assert.deepEqual(f.completed,[]);
 f.page.render(42);
 f.page.handleInput("\u001b[B");assert.equal(f.draws(),1);assert.deepEqual(f.completed,[]);
 assert.match(f.page.render(58)[9]!,/› Propón un plan/u);
 f.page.handleInput("\r");f.page.handleInput("\r");
 assert.deepEqual(f.completed,["plan"]);
 assert.equal(firstMessageDraft(f.completed[0],""),"Propón un plan antes de modificar archivos.");
});

test("cancelar, redimensionar a un área insuficiente o cambiar de sesión no prepara nada",()=>{
 let f=fixture();f.page.render(42);f.page.handleInput("\u001b");f.page.handleInput("\r");
 assert.deepEqual(f.completed,[undefined]);
 f=fixture();f.page.render(58);f.setRows(8);assert.match(f.page.render(42)[1]!,/Amplía el terminal/u);
 f.page.handleInput("\r");assert.deepEqual(f.completed,[]);
 f.setRows(18);f.page.render(42);f.setCurrent(false);f.page.handleInput("\r");
 assert.deepEqual(f.completed,[undefined]);
});

test("el resultado preserva todo borrador previo y rechaza variantes no listadas",()=>{
 assert.equal(firstMessageDraft("resume",""),"Resume este proyecto sin modificar archivos.");
 for(const before of [" ","otro borrador","\n"])
  assert.equal(firstMessageDraft("resume",before),undefined);
 for(const id of ["back",undefined,"/model","Resume este proyecto"])
  assert.equal(firstMessageDraft(id,""),undefined);
});

test("la bienvenida sólo anuncia el acceso cuando el comando está registrado",()=>{
 const session={mode:"tui",hasUI:true,isChild:false,sessionId:"inicial",reason:"startup",freshStartup:true,readEntries:()=>[]};
 for(const columns of [42,58]){
  assert.ok(renderNocturnoWelcome(session,{columns,availableCommands:["asen-help"]}).join("\n").includes("/asen-help inicio"));
  assert.ok(!renderNocturnoWelcome({...session,reason:"resume"},{columns,availableCommands:["asen-help"]}).length);
  assert.ok(!renderNocturnoWelcome(session,{columns,availableCommands:[]}).join("\n").includes("/asen-help inicio"));
 }
});
