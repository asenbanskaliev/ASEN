import assert from "node:assert/strict";
import test from "node:test";
import {visibleWidth} from "@earendil-works/pi-tui";
import {createNocturnoProfileEditor,profileEditorModelLabel} from "../src/runtime/ui/nocturno-profile-editor.js";
import type {RuntimeProfile} from "../src/runtime/lifecycle/profiles.js";

function fixture(){
 const profile:RuntimeProfile={name:"Proyecto",routes:{explorer:{model:"openai/gpt-4o",thinking:"low"},worker:{model:"local/private"}}};
 const output:(RuntimeProfile|undefined)[]=[];
 let width=105,rows=22,current=true;
 const ui=createNocturnoProfileEditor({
  scope:"Global",profile,orchestratorModel:"openai/gpt-4o",roles:["explorer","worker"],effective:new Map([["explorer","openai/gpt-4o · sesión"]]),
  catalog:[{value:"openai/gpt-4o",efforts:["low"]},{value:"openai/gpt-4.1",efforts:["high"]},{value:"file://entrada/privada",efforts:[]}],
  availableRows:()=>rows,pointer:true,theme:{fg:(_,text)=>text,bg:(_,text)=>text,bold:text=>text},
  keys:{matches:(data,action)=>data==={"tui.select.confirm":"\r","tui.select.down":"\x1b[B","tui.select.up":"\x1b[A","tui.editor.deleteCharBackward":"\x7f"}[action as string]},
  current:()=>current,complete:value=>output.push(value),render:()=>{ui.render(width);},
 });
 const key=(...keys:string[])=>keys.forEach(key=>ui.handleInput(key));
 return {ui,key,output,profile,resize:(w:number,h:number)=>{width=w;rows=h;return ui.render(w);},stale:()=>{current=false;}};
}
test("Nocturno separa ruta de sesión y borrador y no altera datos hasta Guardar",()=>{
 const f=fixture();
 assert.match(f.resize(105,22).join("\n"),/Ruta en sesión: openai\/gpt-4o · sesión/u);
 f.key("\t","\r","gpt-4.1","\r");
 assert.match(f.ui.render(105).join("\n"),/Explorador +openai\/gpt-4.1/u);
 assert.match(f.ui.render(105).join("\n"),/Ruta en sesión: openai\/gpt-4o/u);
 f.key("\t","\r","\x1b[B","\r","\t","\t","\r");
 assert.deepEqual(f.output,[{name:"Proyecto",routes:{explorer:{model:"openai/gpt-4.1",thinking:"high"},worker:{model:"local/private"}}}]);
 assert.equal(f.profile.routes.explorer?.model,"openai/gpt-4o");
});
test("Ficha adapta anchura/altura, nunca trunca botones hasta el modo sólo Escape",()=>{
 const f=fixture();
 for(const [w,h] of [[160,42],[105,42],[58,15],[42,8]] as const){
  const lines=f.resize(w,h);
  assert.ok(lines.length<=h);
  assert.ok(lines.every(line=>visibleWidth(line)===w));
  assert.match(lines.join("\n"),/\[Guardar\] +\[Cancelar\]/u);
 }
 assert.equal(f.resize(18,3).length,2);
});
test("Cancelar o invalidar el contexto descarta cambios y un clic no equivale a pulsar",()=>{
 const f=fixture();f.resize(58,15);
 f.key("\t","\r","gpt-4.1","\r");
 const button=f.ui.render(58).findIndex(line=>line.includes("[Cancelar]"));
 f.ui.handleMouse({type:"press",button:"left",x:15,y:button} as Parameters<typeof f.ui.handleMouse>[0]);
 assert.deepEqual(f.output,[]);
 f.ui.handleMouse({type:"click",button:"left",x:15,y:button} as Parameters<typeof f.ui.handleMouse>[0]);
 assert.deepEqual(f.output,[undefined]);
 const g=fixture();g.resize(58,15);g.key("\t","\r","gpt-4.1","\r","\t","\t","\t");g.stale();g.key("\r");
 assert.deepEqual(g.output,[undefined]);
});
test("Resguarda identificadores no acreditados incluso ante enlaces de catálogo",()=>{
 const catalog=new Set(["file://secret","../secreto","openai/gpt-4o","local/../../dato"]);
 for(const raw of ["file://secret","../secreto","local/../../dato","local/no-catalogado"])
  assert.equal(profileEditorModelLabel(raw,catalog),"Identificador no mostrado");
 assert.equal(profileEditorModelLabel("openai/gpt-4o",catalog),"openai/gpt-4o");
});
test("Inspector ancho no recibe clics de edición; la ficha fija las acciones y se apila cuando se estrecha",()=>{
 const f=fixture();
 for(const [w,h] of [[160,42],[105,32],[58,18],[42,14]] as const){
  const grid=f.resize(w,h);
  assert.match(grid[0]!,/Perfiles \/ Editar.*\[Esc · Volver\]/u);
  assert.match(grid[h-2]!,/\[Guardar\] +\[Cancelar\]/u);
  if(w>=96){
   assert.match(grid[2]!,/PERFIL GUARDADO.*SESIÓN ACTUAL/u);
   const id=grid.findIndex(line=>line.includes("[m Modelo]"));
   assert.ok(id>=0);
   assert.equal(f.ui.handleMouse({type:"click",button:"left",x:w-10,y:id} as Parameters<typeof f.ui.handleMouse>[0]),undefined);
   assert.ok(!f.ui.render(w).some(line=>line.includes("Modelo del catálogo")));
  }else{
   assert.ok(!grid.some(line=>line.includes(" │ ")));
   assert.ok(grid.some(line=>line.includes("Ruta en sesión:")));
  }
 }
 const top=f.ui.render(42)[0]!;
 const back=top.indexOf("[Esc");
 assert.ok(back>0);
 const click=(type:"press"|"click")=>f.ui.handleMouse({type,button:"left",x:back+1,y:0} as Parameters<typeof f.ui.handleMouse>[0]);
 click("press");assert.deepEqual(f.output,[]);
 click("click");assert.deepEqual(f.output,[undefined]);
});
test("Ficha por roles contrasta el antes y después y conserva cambios al estrechar",()=>{
 const f=fixture();
 const wide=f.resize(105,22);
 assert.match(wide.join("\n"),/RUTAS POR ROL.*ANTES → DESPUÉS/u);
 assert.match(wide.join("\n"),/Explorador +openai\/gpt-4o/u);
 assert.match(wide.join("\n"),/Orquestador en uso: openai\/gpt-4o/u);
 assert.equal(wide.filter(line=>/Explorador/u.test(line)).length,1,"El rol ya no se duplica en la cabecera ancha");
 assert.doesNotMatch(wide.join("\n"),/local\/private/u);
 f.key("\t","\r","gpt-4.1","\r");
 for(const [w,h] of [[160,32],[105,32],[58,15],[42,14]] as const){
  const lines=f.resize(w,h).join("\n");
  assert.match(lines,/Explorador: openai\/gpt-4o →/u);
  assert.match(lines,/Cambios sin guardar/u);
  assert.deepEqual(f.output,[]);
 }
 f.key("\u001b");assert.deepEqual(f.output,[undefined]);
});

test("La matriz abre la celda de esfuerzo sin guardar ni usar el perfil",()=>{
 const f=fixture(),screen=f.resize(105,22);
 assert.match(screen.join("\n"),/RUTAS POR ROL +MODELO +ESFUERZO/u);
 const y=screen.findIndex(line=>line.includes("Explorador")&&line.includes("openai/gpt-4o")&&line.includes("low"));
 assert.ok(y>0);
 const press={button:"left",x:60,y} as const;
 f.ui.handleMouse({...press,type:"press"} as Parameters<typeof f.ui.handleMouse>[0]);
 assert.doesNotMatch(f.ui.render(105).join("\n"),/Esfuerzo declarado/u);
 f.ui.handleMouse({...press,type:"click"} as Parameters<typeof f.ui.handleMouse>[0]);
 assert.match(f.ui.render(105).join("\n"),/Esfuerzo declarado/u);
 f.key("\x1b[A","\r");
 assert.match(f.ui.render(105).join("\n"),/Cambios sin guardar/u);
 assert.equal(f.profile.routes.explorer?.thinking,"low");
 assert.deepEqual(f.output,[]);
 f.key("\x1b");assert.deepEqual(f.output,[undefined]);
});

test("El Orquestador se edita por separado sin activar ni cambiar prioridad",()=>{
 const f=fixture();
 const wide=f.resize(160,30).join("\n");
 for(const cue of ["Orquestador en uso: openai/gpt-4o","o Orquestador","m Modelo","e Esfuerzo","Fast: ASEN no cambia la prioridad"])assert.ok(wide.includes(cue),cue);
 assert.match(wide,/Orquestador · Sin fijar/u);
 f.key("o","m","gpt-4.1","\r","e","\x1b[B","\r");
 assert.match(f.ui.render(160).join("\n"),/Orquestador · openai\/gpt-4.1/u);
 assert.match(f.ui.render(160).join("\n"),/Orquestador en uso: openai\/gpt-4o/u);
 assert.equal(f.profile.routes.orchestrator,undefined);
 assert.equal(f.output.length,0);
 f.key("s");
 assert.deepEqual(f.output[0]?.routes.orchestrator,{model:"openai/gpt-4.1",thinking:"high"});
 assert.deepEqual(f.output[0]?.routes.explorer,f.profile.routes.explorer);
});

test("Perfiles distingue la sesión de la edición y separa las rutas sin mover el pie",()=>{
 const f=fixture();
 for(const [w,h] of [[160,42],[105,32]] as const){
  const grid=f.resize(w,h);
  assert.match(grid[2]!,/PERFIL GUARDADO.*SESIÓN ACTUAL.*SOLO LECTURA/u);
  const y=grid.findIndex(row=>row.includes("RUTAS POR ROL"));
  assert.equal(y,8);
  assert.match(grid[y-1]!,/─{80,}/u);
  assert.match(grid[h-2]!,/\[Guardar\] +\[Cancelar\]/u);
 }
 for(const [w,h] of [[58,15],[42,14]] as const){
  const grid=f.resize(w,h);
  assert.ok(grid.some(line=>line.includes("Ruta en sesión:")));
  assert.ok(!grid.some(line=>line.includes(" │ ")));
  assert.match(grid[h-2]!,/\[Guardar\] +\[Cancelar\]/u);
 }
 assert.equal(f.output.length,0);
});
