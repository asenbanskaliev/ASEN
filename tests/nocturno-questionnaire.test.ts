import test from "node:test";
import assert from "node:assert/strict";
import {visibleWidth} from "@earendil-works/pi-tui";
import {askUser} from "../src/interaction/ask-user.js";
import {createNocturnoQuestionnaire} from "../src/runtime/ui/nocturno-questionnaire.js";

function fixture(width=42,height=18){
 const controller=new AbortController(),answers:(readonly number[]|undefined)[]=[];
 const page=createNocturnoQuestionnaire({title:"Entorno: ¿Qué podemos probar?",options:[{label:"Windows",description:"Revisión manual"},
  {label:"Linux",description:"Prueba offline"}],signal:controller.signal,rows:()=>height,requestRender:()=>{},
  complete:value=>answers.push(value),theme:{fg:(_c:string,s:string)=>s,bg:(_c:string,s:string)=>s,bold:(s:string)=>s}});
 return {page,controller,answers,draw:()=>page.render(width)};
}

test("Grafito separa foco, marca y confirmación; marcar todo no responde",()=>{
 const {page,draw,answers}=fixture();
 assert.match(draw().join("\n"),/› \[ \] Windows/);
 page.handleInput("\x1b[B");assert.match(draw().join("\n"),/› \[ \] Linux/);
 page.handleInput(" ");assert.match(draw().join("\n"),/› \[x\] Linux/);
 page.handleInput("\x1b[A");page.handleInput("\r");
 assert.match(draw().join("\n"),/› \[x\] Windows/);
 assert.equal(answers.length,0);
 page.handleInput("\x1b[B");page.handleInput("\x1b[B");
 assert.match(draw().join("\n"),/› Confirmar selección \(2\)/);
 page.handleInput("\r");page.handleInput("\r");
 assert.deepEqual(answers,[[0,1]]);
});

test("Grafito cierra por Esc, abort y dispose sin enviar marcas",()=>{
 for(const exit of ["esc","abort","dispose"]){
  const {page,draw,controller,answers}=fixture();draw();page.handleInput(" ");
  if(exit==="esc")page.handleInput("\x1b");else if(exit==="abort")controller.abort();else page.dispose();
  page.handleInput("\r");assert.deepEqual(answers,[undefined]);
 }
});

test("página opaca con anchura exacta, detalles legibles y sin controles proporcionados por el modelo",()=>{
 for(const width of [42,58,105]){
  const {page,draw}=fixture(width);assert.ok(draw().every(x=>visibleWidth(x)===width));assert.equal(draw().length,18);
  assert.match(draw().join("\n"),/Revisión manual/);
  page.handleInput("\x1b[B");assert.match(draw().join("\n"),/Prueba offline/);
 }
});

const params={questions:[{header:"Plan",question:"Qué revisar",options:[{label:"Windows",description:"A"},{label:"Linux",description:"B"}],multiSelect:true}]};
test("texto de entrada conserva datos pero no inyecta controles; los detalles no confirman",()=>{
 const controller=new AbortController();let completed=0;
 const page=createNocturnoQuestionnaire({title:"Plan: x\u009by",options:[{label:"\u202eWindows",description:"A".repeat(240)+"\u0085final",preview:"⸻".repeat(255)},
  {label:"Linux",description:"Prueba offline"}],signal:controller.signal,rows:()=>12,requestRender:()=>{},
  complete:()=>{completed++;},theme:{fg:(_c:string,s:string)=>s,bg:(_c:string,s:string)=>s,bold:(s:string)=>s}});
 const assertPlain=(screen:string[])=>{
  assert.ok(screen.every(line=>visibleWidth(line)===42));
  assert.doesNotMatch(screen.join(""),/[\p{Cc}\p{Cf}]/u);
 };
 assertPlain(page.render(42));page.handleInput("\t");assertPlain(page.render(42));
 page.handleInput("\x1b[B");page.handleInput("\r");assert.equal(completed,0);
 page.handleInput("\x1b");assert.equal(completed,1);
});

test("núcleo conserva orden, no autoridad y rechaza índices ambiguos o extraños",async()=>{
 const ui={select:async()=>{throw Error("La TUI editorial no usa el diálogo RPC.");}};
 for(const answer of [[1,0],[0,0],[2],[NaN],undefined]){
  const result=await askUser("question",params,{hasUI:true,ui,chooseMultiple:async()=>answer});
  if(answer===undefined)assert.deepEqual(result,{status:"cancelled"});
  else if(answer[0]===1){assert.equal(result.status,"answered");assert.match(JSON.stringify(result),/"selected":\["Windows","Linux"\]/);assert.ok(!("authority" in result));}
  else assert.deepEqual(result,{status:"invalid_response"});
 }
});

test("timeout domina una respuesta editorial tardía; la UI vuelve a estar disponible",async()=>{
 const ui={select:async()=>undefined};
 const result=await askUser("question",params,{hasUI:true,ui,chooseMultiple:async(_t,_l,{signal})=>
  new Promise(resolve=>signal.addEventListener("abort",()=>resolve([0,1]),{once:true}))},undefined,10);
 assert.deepEqual(result,{status:"timeout"});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(await askUser("question",params,{hasUI:true,ui}),{status:"cancelled"});
});
