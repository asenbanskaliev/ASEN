import assert from "node:assert/strict";
import test from "node:test";
import {SessionManager} from "@earendil-works/pi-coding-agent";
import {visibleWidth} from "../src/runtime/responsive-layout.js";
import {
 canShowNocturnoWelcome,renderNocturnoMark,renderNocturnoWelcome,type NocturnoWelcomeSession
} from "../src/runtime/ui/nocturno-welcome.js";

const own:NocturnoWelcomeSession={mode:"tui",hasUI:true,isChild:false,sessionId:"sesion-1",reason:"new",readEntries:()=>[]};
const commands=["asen-panel","asen-profiles","asen-commands"];

test("bienvenida Nocturno: sólo sesión TUI propia, nueva y probadamente vacía",()=>{
 assert.equal(canShowNocturnoWelcome(own),true);
 assert.equal(canShowNocturnoWelcome({...own,reason:"startup",freshStartup:true}),true);
 for(const values of [
  {mode:"rpc"},{mode:"json"},{mode:"print"},{hasUI:false},{isChild:true},{isChild:undefined},
  {sessionId:" "},{reason:"resume",freshStartup:true},{reason:"fork"},{reason:"reload"},{reason:"startup"},
  {reason:undefined},{readEntries:undefined},{readEntries:()=>undefined},{readEntries:()=>({length:0})},
  {readEntries:()=>[{type:"message",message:{role:"user"}}]},{readEntries:()=>{throw Error("host sin historial");}},
 ] as const){
  assert.equal(canShowNocturnoWelcome({...own,...values}),false);
  assert.deepEqual(renderNocturnoWelcome({...own,...values},{columns:96,availableCommands:commands}),[]);
 }
});

test("acepta los metadatos iniciales reales de Pi sin tratar una sesión reanudada como nueva",()=>{
 const manager=SessionManager.inMemory(process.cwd());
 const readEntries=()=>manager.getEntries();
 const session={...own,sessionId:manager.getSessionId(),readEntries};
 manager.appendModelChange("fixture","local");
 manager.appendThinkingLevelChange("off");
 assert.deepEqual(readEntries().map(entry=>entry.type),["model_change","thinking_level_change"]);
 assert.equal(canShowNocturnoWelcome(session),true);
 assert.ok(renderNocturnoWelcome(session,{columns:96}).includes("¿Qué quieres hacer?"));
 assert.equal(canShowNocturnoWelcome({...session,reason:"resume"}),false);
 manager.appendMessage({role:"user",content:"Ejemplo de conversación",timestamp:0});
 assert.equal(canShowNocturnoWelcome(session),false);
 assert.deepEqual(renderNocturnoWelcome(session,{columns:96}),[]);
});

test("no presume que una entrada desconocida o malformada sea metadato de arranque",()=>{
 for(const entry of [null,undefined,"model_change",{},[],{type:"custom_message"},{type:"unknown"}]){
  assert.equal(canShowNocturnoWelcome({...own,readEntries:()=>[{type:"thinking_level_change"},entry]}),false);
 }
});

test("respeta el ancho y la altura sin cortar nombres de comandos",()=>{
 for(const columns of [24,31,48,80,140,200])for(const maxRows of [2,3,4,6,40]){
  const lines=renderNocturnoWelcome(own,{columns,maxRows,availableCommands:commands});
  assert.ok(lines.includes("¿Qué quieres hacer?"));
  assert.ok(lines.length<=Math.min(maxRows,6));
  assert.ok(lines.every(row=>visibleWidth(row)<=columns&&!row.includes("\u001b")));
  const shown=lines.flatMap(row=>row.match(/\/asen-[a-z]+/gu)??[]);
  assert.ok(shown.length>=1);
  assert.ok(shown.every(action=>commands.includes(action.slice(1))));
 }
 for(const layout of [{columns:23},{columns:100,maxRows:1},{columns:100,maxRows:Number.NaN},{columns:Infinity}]){
  assert.deepEqual(renderNocturnoWelcome(own,layout),[]);
 }
});

test("muestra ejemplos pasivos y sólo los comandos registrados de la lista permitida",()=>{
 const lines=renderNocturnoWelcome(own,{columns:96,availableCommands:["asen-commands","externo","asen-commands"]});
 assert.ok(lines.some(line=>line.includes("Explora el proyecto")));
 assert.ok(lines.some(line=>line.includes("ASEN · Nocturno")));
 assert.equal(lines.filter(line=>line.includes("/asen-commands")).length,1);
 assert.ok(lines.every(line=>!line.includes("externo")&&!line.includes("/asen-panel")));
 assert.ok(renderNocturnoWelcome(own,{columns:96}).every(line=>!line.includes("/asen-")));
});

test("prioriza accesos completos al redimensionar y no arrastra filas de la vista anterior",()=>{
 const render=(columns:number,maxRows:number)=>renderNocturnoWelcome(own,{columns,maxRows,availableCommands:commands});
 const first=render(100,6);
 assert.deepEqual(render(24,2),["¿Qué quieres hacer?","/asen-panel"]);
 assert.deepEqual(render(24,3),["¿Qué quieres hacer?","/asen-panel","/asen-profiles"]);
 assert.deepEqual(render(24,4),["¿Qué quieres hacer?","/asen-panel","/asen-profiles","/asen-commands"]);
 let state=0x5e46bc90;
 for(let i=0;i<256;i++){
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  const columns=16+((state>>>8)%180),maxRows=1+(state%9);
  const rows=render(columns,maxRows);
  assert.ok(rows.length<=Math.min(maxRows,6));
  assert.ok(rows.every(row=>visibleWidth(row)<=columns));
  if(columns>=24&&maxRows>=4)assert.ok(commands.every(command=>rows.some(row=>row.includes("/"+command))));
 }
 assert.deepEqual(render(100,6),first);
});


test("firma propia vertical en terminal ancha y compacta si falta espacio",()=>{
 const wide=renderNocturnoMark(100,6);
 assert.equal(wide.length,3);
 assert.match(wide.join("\n"),/ASEN · Nocturno/u);
 assert.ok(wide.every(line=>visibleWidth(line)<=100));
 assert.deepEqual(renderNocturnoMark(40,6),["ASEN · Nocturno"]);
 assert.deepEqual(renderNocturnoMark(100,2),["ASEN · Nocturno"]);
 assert.deepEqual(renderNocturnoMark(23,6),[]);
 const startup=renderNocturnoWelcome({...own,reason:"startup",freshStartup:true},{columns:96});
 assert.deepEqual(startup,wide,"el inicio fresco sólo se identifica; no abre una segunda bienvenida");
 assert.ok(!startup.includes("¿Qué quieres hacer?"));
});
