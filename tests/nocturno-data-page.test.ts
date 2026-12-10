import test from "node:test";
import assert from "node:assert/strict";
import {KeybindingsManager,TUI_KEYBINDINGS,visibleWidth} from "@earendil-works/pi-tui";
import {createNocturnoInspectionPage} from "../src/runtime/ui/nocturno-inspection-page.js";
import {projectNocturnoData,type NocturnoDataFacts} from "../src/runtime/ui/nocturno-data-page.js";

test("Datos distingue fuentes no observadas de valores cero",()=>{
 const unknown=projectNocturnoData({});
 assert.deepEqual(unknown.groups.map(group=>group.summary),["Proyecto · no observado","Proyecto · no observado","No observado"]);
 const zero=projectNocturnoData({history:{entries:0,retention:200,enabled:false},memory:{observations:0,summaries:0},
  localUsage:{counters:{sessions:0,commands:0,agentRuns:0,blockedToolAttempts:0}}},"usage");
 assert.equal(zero.initial,2);
 assert.deepEqual(zero.groups.map(group=>group.summary),["Proyecto · 0 entradas","Proyecto · 0 recuerdos","ASEN local · contadores observados"]);
 assert.ok(zero.groups[0].rows[0]?.lines.includes("Captura: deshabilitada"));
 assert.ok(zero.groups[2]?.rows.find(row=>row.label==="Contadores locales ASEN")?.lines.includes("Ejecuciones de agentes: 0"));
 assert.ok(zero.groups[2]?.rows[0]?.lines.includes("Tokens de entrada: no observado"));
});

test("Datos no propaga contenido ajeno y separa consumo, coste y facturación",()=>{
 const trap={get text():never{return assert.fail("no leer textos privados");},get title():never{return assert.fail("no leer títulos privados");}};
 const input={history:Object.assign(Object.create(trap),{entries:2,retention:10,enabled:true}),
  memory:Object.assign(Object.create(trap),{observations:1,summaries:0}),
  sessionUsage:{input:120,output:21,cacheRead:0,cacheWrite:0,partial:true,reportedUsd:25},
 } satisfies NocturnoDataFacts;
 const page=projectNocturnoData(input);
 const serialized=JSON.stringify(page);
 assert.match(serialized,/uso parcial|Tokens de entrada: 120/u);
 assert.match(serialized,/Coste informado: no observado/u);
 assert.doesNotMatch(serialized,/25 USD/u);
 assert.match(serialized,/Facturación: no verificada/u);
 const complete=projectNocturnoData({...input,sessionUsage:{...input.sessionUsage,partial:false,reportedUsd:0}});
 assert.match(JSON.stringify(complete),/Coste informado: 0 USD; no es una factura/u);
 assert.match(JSON.stringify(projectNocturnoData({history:{entries:NaN,retention:-1,enabled:false}})),/Entradas guardadas: no observado/u);
});

test("Datos reutiliza el visor opaco al cambiar pestaña, seleccionar y estrechar",()=>{
 let height=25,current=true,closed=0;
 const view=createNocturnoInspectionPage(projectNocturnoData({}, "memory"),{
  theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},keys:new KeybindingsManager(TUI_KEYBINDINGS),
  rows:()=>height,current:()=>current,redraw(){},close:()=>closed++,
 });
 const render=(columns:number)=>{
  const lines=view.render(columns);
  assert.equal(lines.length,height);
  assert.ok(lines.every(row=>visibleWidth(row)===columns));
  return lines.join("\n");
 };
 assert.match(render(160),/\[Memoria\]/u);
 view.handleInput("\r");
 assert.match(render(105),/No se muestran títulos ni contenido/u);
 height=14;
 assert.match(render(42),/Recuerdos activos: no observado/u);
 view.handleInput("\t");
 assert.match(render(58),/\[Uso\]/u);
 view.handleInput("\x1b[Z");
 assert.match(render(58),/Recuerdos activos: no observado/u);
 view.handleInput("\x1b");view.handleInput("\x1b");
 assert.equal(closed,1);
 current=false;
 assert.doesNotMatch(render(42),/Recuerdos activos/u);
});

test("El visor aplica las teclas efectivas y no resucita asignaciones deshabilitadas",()=>{
 const view=createNocturnoInspectionPage({
  title:"Datos",groups:[
   {name:"Primera",summary:"Resumen",empty:"Vacía",rows:[
    {label:"Uno",lines:["Detalle primero"]},{label:"Dos",lines:["Detalle segundo"]},
   ]},
   {name:"Segunda",summary:"Resumen",empty:"Vacía",rows:[]},
  ],
 },{
  theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},
  keys:new KeybindingsManager(TUI_KEYBINDINGS,{
   "tui.select.up":[],"tui.select.down":"ctrl+n",
   "tui.select.confirm":"down","tui.input.tab":"ctrl+t",
  }),
  rows:()=>15,current:()=>true,redraw(){},close(){},
 });
 const render=()=>view.render(58).join("\n");
 const initial=render();assert.match(initial,/› Uno/u);
 for(const key of ["\x1b[A","\t","\r"])view.handleInput(key);
 assert.equal(render(),initial);
 view.handleInput("\x0e");assert.match(render(),/› Dos/u);
 view.handleInput("\x1b[A");assert.match(render(),/› Dos/u);
 view.handleInput("\x1b[B");assert.match(render(),/Detalle segundo/u);
 view.handleInput("\x14");assert.match(render(),/\[Segunda\]/u);
 view.handleInput("\x1b[Z");assert.match(render(),/Detalle segundo/u);
});

test("El visor sin gestor conserva las teclas estándar",()=>{
 const view=createNocturnoInspectionPage(projectNocturnoData({},"memory"),{
  theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},
  rows:()=>15,current:()=>true,redraw(){},close(){},
 });
 const render=()=>view.render(58).join("\n");
 assert.match(render(),/\[Memoria\]/u);
 view.handleInput("\t");assert.match(render(),/\[Uso\]/u);
 view.handleInput("\x1b[Z");assert.match(render(),/\[Memoria\]/u);
 view.handleInput("\r");assert.match(render(),/No se muestran títulos ni contenido/u);
});

test("Datos ofrece la búsqueda sólo por acción explícita y no activa un proyecto que cambió",()=>{
 const page=projectNocturnoData({memory:{observations:1,summaries:0}},"memory",true);
 const actions:string[]=[];
 let current=true,closes=0;
 const opt={theme:{fg:(_tone:string,s:string)=>s,bg:(_tone:string,s:string)=>s,bold:(s:string)=>s},
  keys:new KeybindingsManager(TUI_KEYBINDINGS),rows:()=>15,current:()=>current,redraw(){},close:()=>closes++,
  activate:(action:string)=>actions.push(action)};
 const first=createNocturnoInspectionPage(page,opt);
 assert.match(first.render(105).join("\n"),/Buscar recuerdos/u);
 assert.deepEqual(actions,[]);
 first.handleInput("\x1b[B");first.handleInput("\r");first.handleInput("\r");
 assert.deepEqual(actions,["search-memory"]);
 const second=createNocturnoInspectionPage(page,opt);
 second.render(105);second.handleInput("\x1b[B");current=false;second.handleInput("\r");
 assert.deepEqual(actions,["search-memory"]);
 assert.equal(closes,1);
});

test("una nota larga avanza directamente, deja todo el ancho para leer y vuelve con un solo Esc",()=>{
 const active={title:"Memoria",groups:[{name:"Recuerdo local",summary:"Regla",empty:"Sin nota",rows:[{
  label:"Regla",lines:["Un detalle que debe ocupar el ancho libre de la página."]
 }]}]} as const;
 let closes=0;const actions:string[]=[];
 let valid=true;
 const opts={theme:{fg:(_tone:string,text:string)=>text,bg:(_tone:string,text:string)=>text,bold:(s:string)=>s},
  keys:new KeybindingsManager(TUI_KEYBINDINGS,{"tui.select.confirm":"ctrl+n"}),
  rows:()=>15,current:()=>valid,redraw(){},close:()=>closes++,startInDetail:true,nextAction:"next",
  activate:(action:string)=>actions.push(action)};
 const a=createNocturnoInspectionPage(active,opts);
 const first=a.render(110);
 assert.match(first.join("\n"),/Un detalle que debe ocupar el ancho libre de la página\./u);
 assert.doesNotMatch(first.join("\n"),/│/u);
 assert.match(first.at(-1)!,/Siguiente/u);
 a.handleInput("\r");assert.deepEqual(actions,[]);
 a.handleInput("\x0e");a.handleInput("\x0e");
 assert.deepEqual(actions,["next"]);
 const b=createNocturnoInspectionPage(active,opts);
 assert.match(b.render(42).join("\n"),/Siguiente/u);b.handleInput("\x1b");assert.equal(closes,1);
 const c=createNocturnoInspectionPage(active,opts);c.render(58);valid=false;c.handleInput("\x0e");
 assert.deepEqual(actions,["next"]);assert.equal(closes,2);
});

test("Datos ofrece buscar Historial sin presentar registros en la portada",()=>{
 const view=projectNocturnoData({history:{entries:2,retention:10,enabled:true}},"history",false,true);
 const rows=view.groups[0].rows;
 assert.equal(rows[1]?.label,"Buscar entradas del proyecto");
 assert.equal(rows[1]?.action,"search-history");
 assert.deepEqual(rows[1]?.lines,[]);
 assert.equal(view.groups[1]?.rows.some(row=>row.action==="search-memory"),false);
 assert.equal(projectNocturnoData({},"history").groups[0].rows.some(row=>row.action==="search-history"),false);
});
