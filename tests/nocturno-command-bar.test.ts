import assert from "node:assert/strict";
import test from "node:test";
import {stripTerminalSequences,visibleWidth} from "@earendil-works/pi-tui";
import {layoutNocturnoEditorialBar,paintNocturnoEditorialBar,renderNocturnoCommandBar,type NocturnoEditorialFacts,type NocturnoCommandBarFacts} from "../src/runtime/ui/nocturno-command-bar.js";
import {projectHostStatus} from "../src/runtime/ui/host-status-projection.js";

const host=projectHostStatus({
 model:{provider:"pi",id:"mini"},thinkingLevel:"low",
 getContextUsage:()=>({tokens:12000,contextWindow:64000,percent:18.75}),
},{role:"assistant",provider:"nvidia",responseModel:"nano"},()=>({compaction:{reserveTokens:16000}}));
const facts:NocturnoCommandBarFacts={project:"/tmp/Prueba",changes:{branch:"dev",files:2},hostStatus:host};

test("La barra ordena proyecto, rama, modelo elegido, respuesta observada y contexto",()=>{
 const line=renderNocturnoCommandBar(facts,140);
 const sections=["Prueba","rama dev","Modelo pi/mini","nvi","Contexto 19%","12K/64K"];
 let offset=-1;
 for(const section of sections){
  const next=line.indexOf(section,offset+1);
  assert.ok(next>offset,`Falta o está desordenado «${section}»: ${line}`);
  offset=next;
 }
 assert.match(line,/Respuesta nvidia\/nano|Resp\. nvi…\/nano/u);
 assert.doesNotMatch(line,/Coste/u);
 assert.doesNotMatch(line,/\/tmp\/|Trabajando|Pensando|Esperando/u);
 assert.ok(visibleWidth(line)<=140);
});

test("Ventana de contexto: K y M en la misma barra, sin cambiar la ocupación",()=>{
 const hostStatus=projectHostStatus({getContextUsage:()=>({tokens:128_500,contextWindow:1_200_000,percent:10.708})},
  undefined,()=>({}));
 const line=renderNocturnoCommandBar({hostStatus},105);
 assert.match(line,/Contexto 11%/u);
 assert.match(line,/Ventana 128,5K\/1,2M/u);
 assert.doesNotMatch(line,/128500|1200000/u);
});

test("Al estrechar no desaparecen el modelo, contexto o proyecto por un modelo largo",()=>{
 const long=projectHostStatus({
  model:{provider:"proveedor-oficial-extraordinariamente-largo",id:"familia-🤖-optimización-"+"A".repeat(90)},
  getContextUsage:()=>({tokens:51000,contextWindow:63000,percent:81}),
 },{role:"assistant",provider:"alterno",responseModel:"distinto"});
 for(const width of [140,105,58]){
  const line=renderNocturnoCommandBar({...facts,hostStatus:long},width);
  assert.ok(visibleWidth(line)<=width);
  assert.match(line,/Prueba/u);
  assert.match(line,/Modelo [^ ]+\/[^ ]+/u);
  assert.match(line,/! (Ctx|Contexto) 81%/u);
  assert.doesNotMatch(line,/A{25}/u);
  assert.doesNotMatch(line,/[\r\n]/u);
 }
 for(const width of [1,2,6,12,23]){
  const line=renderNocturnoCommandBar({...facts,hostStatus:long},width);
  assert.ok(visibleWidth(line)>0&&visibleWidth(line)<=width);
  assert.match(line,/!/u);
 }
});

test("Desconocido no es cero, no equivale a normal y no inventa la ejecución",()=>{
 const line=renderNocturnoCommandBar({hostStatus:projectHostStatus()},140);
 for(const label of ["Modelo ?","Respuesta ?","Contexto ?"])assert.ok(line.includes(label),line);
 assert.doesNotMatch(line,/0|Rama|Perfil|Esfuerzo|Ventana|Coste|Auto|YOLO|Normal|compact\. desact\./iu);
 const same=projectHostStatus({model:{provider:"pi",id:"m"}},{role:"assistant",provider:"pi",responseModel:"m"});
 assert.doesNotMatch(renderNocturnoCommandBar({hostStatus:same},105),/Resp/u);
 const selected=projectHostStatus({model:{provider:"pi",id:"m"}});
 assert.doesNotMatch(renderNocturnoCommandBar({hostStatus:selected},160),/Resp/u);
 const noChoice=projectHostStatus({}, {role:"assistant",provider:"pi",responseModel:"m"});
 const observed=renderNocturnoCommandBar({hostStatus:noChoice},105);
 assert.match(observed,/Modelo \?.*Respuesta pi\/m/u);
 const zero=renderNocturnoCommandBar({changes:{branch:"dev",files:0,lastInspected:true},
  hostStatus:projectHostStatus({getContextUsage:()=>({tokens:0,contextWindow:100,percent:0})})},140);
 assert.match(zero,/Últ\. rama dev ±0/u);
 assert.match(zero,/Contexto 0%/u);
});

test("El modo de riesgo y la presión real siguen visibles, con o sin color",()=>{
 const danger=projectHostStatus({
  model:{provider:"pi",id:"m"},getContextUsage:()=>({tokens:99000,contextWindow:100000,percent:99}),
 },undefined,()=>({}));
 const raw=renderNocturnoCommandBar({hostStatus:danger,permission:"super-yolo"},58);
 assert.match(raw,/^! SUPER-YOLO/u);
 assert.match(raw,/!! (Ctx|Contexto) 99%/u);
 assert.match(raw,/! (Comp\.|Compact\.) 100%/u);
 assert.match(renderNocturnoCommandBar({hostStatus:danger,permission:"super-yolo"},1),/^!$/u);
 const roles:string[]=[];
 const theme={
  fg(role:string,value:string){roles.push(role);return "\x1b[38;5;160m"+value+"\x1b[0m";},
  bold:(value:string)=>"\x1b[1m"+value+"\x1b[0m",
  bg:(_role:string,value:string)=>"\x1b[48;5;235m"+value+"\x1b[0m",
 };
 const styled=renderNocturnoCommandBar({hostStatus:danger,permission:"super-yolo"},58,{theme,surface:"tinted"});
 assert.equal(stripTerminalSequences(styled).trimEnd(),raw);
 assert.equal(visibleWidth(styled),58);
 assert.ok(roles.includes("error")&&roles.includes("warning")&&roles.includes("muted"));
});

test("Sanitiza secuencias ANSI/C1 y controles bidi preservando grafemas útiles",()=>{
 const dirty:NocturnoCommandBarFacts={project:"C:\\Equipo\\e\u0301👩‍💻",
  changes:{branch:"\x1b[31mfix\u009b0m\u202edemo\x1b]8;;https://example.invalid\x07",
   files:Number.NaN},
  hostStatus:{...host,selectedModel:{provider:"pi\x1b[0m",model:"界\u2066x\r\ny"}}};
 const rendered=renderNocturnoCommandBar(dirty,140);
 assert.match(rendered,/e\u0301👩‍💻/u);
 assert.match(rendered,/rama fix demo/u);
 assert.match(rendered,/Modelo pi\/界 x y/u);
 assert.doesNotMatch(rendered,/\x1b|\x07|\u202e|\u2066|\u009b|[\r\n]|example\.invalid|Equipo|NaN/u);
 assert.ok(visibleWidth(rendered)<=140);
});

test("Las abreviaturas de modelos distintos no se muestran como la misma identidad",()=>{
 const sameEnds="modelo-muy-largo-",suffix="-con-mismo-sufijo";
 const route=projectHostStatus({model:{provider:"pi",id:sameEnds+"A"+suffix}},
  {role:"assistant",provider:"pi",responseModel:sameEnds+"B"+suffix});
 const line=renderNocturnoCommandBar({project:"/tmp/ASEN",hostStatus:route,changes:{branch:"dev"}},58);
 assert.match(line,/Resp\. distinta/u);
 assert.equal(line.match(/ASEN/gu)?.length,1,"Proyecto ASEN no repite la marca");
 const branchOnly=renderNocturnoCommandBar({changes:{branch:"dev"}},105);
 assert.match(branchOnly,/rama dev/u);
 assert.doesNotMatch(branchOnly,/±/u,"La rama observada no implica un número de cambios");
});

test("Iconos de una celda agrupan la barra sin volver imprescindibles los símbolos",()=>{
 const wide=renderNocturnoCommandBar(facts,160);
 for(const label of ["◆ ASEN","↳ rama dev","◈ Modelo pi/mini","◔ Contexto 19%"])assert.ok(wide.includes(label),wide);
 assert.equal(wide.split(" │ ").length,3);
 for(const width of [38,49]){
  const narrow=renderNocturnoCommandBar(facts,width);
  assert.doesNotMatch(narrow,/[◆↳◈◔↪]/u);
  assert.match(narrow,/Mod(?:\.|elo) /u);
  assert.match(narrow,/(?:Ctx|Contexto) 19%/u);
  assert.ok(visibleWidth(narrow)<=width);
 }
});

test("Al variar el ancho y la longitud no se pierde la advertencia ni se parte una fila",()=>{
 let seed=0x6a5818;
 for(let i=0;i<240;i++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const width=1+((seed>>>8)%192);
  const name="feature/"+"界👩‍💻é".repeat((seed&15)+1);
  const line=renderNocturnoCommandBar({...facts,project:name,changes:{branch:name},permission:"super-yolo"},width);
  assert.match(line,/^!/u);
  assert.doesNotMatch(line,/\r|\n/u);
  assert.ok(visibleWidth(line)<=width,`${width}: ${line}`);
  if(width<50)assert.doesNotMatch(line,/[◆↳◈◔↪]/u);
 }
});

test("Un perfil que cabe tiene prioridad sobre los iconos de la barra",()=>{
 const hostStatus=projectHostStatus({model:{provider:"pi",id:"m"},
  getContextUsage:()=>({tokens:12000,contextWindow:64000,percent:18.75})});
 const line=renderNocturnoCommandBar({project:"ASEN",changes:{branch:"dev"},profile:"dev",hostStatus},52);
 assert.match(line,/Perfil dev/u);
 assert.ok(visibleWidth(line)<=52);
});

const editorial:NocturnoEditorialFacts={...facts,activity:"editing",profilesAvailable:true,panelAvailable:true};
test("Mando editorial: controles reales entre proyecto y estado; hace visible una ruta distinta",()=>{
 const layout=layoutNocturnoEditorialBar(editorial,110),line=paintNocturnoEditorialBar(layout);
 assert.match(line,/◆ Prueba ↳ dev +Orquestador ▾ +↪ nvidia\/nano +◐ Editando 19% ctx +12K\/64K +Panel ›/u);
 assert.doesNotMatch(line,/Esfuerzo|Ventana|Coste|\/tmp\//u);
 assert.deepEqual(layout.hits.map(hit=>hit.action),["profiles","panel"]);
 assert.equal(layout.hits.at(-1)?.to,110);
});
test("Mando editorial: al compactar sólo deja identidad, estado y navegación; no inventa contexto",()=>{
 for(const cols of [58,42]){
  const layout=layoutNocturnoEditorialBar({...editorial,activity:"ready"},cols),line=paintNocturnoEditorialBar(layout);
  assert.match(line,/^Prueba +Orquestador +Listo +Panel\s*$/u);
  assert.doesNotMatch(line,/dev|ctx|nano|◆|↳|▾|›/u);
  assert.equal(visibleWidth(line),cols);
 }
 const noData=paintNocturnoEditorialBar(layoutNocturnoEditorialBar({
  activity:"ready",profilesAvailable:false,panelAvailable:false,
 },105));
 assert.doesNotMatch(noData,/Orquestador|Panel|ctx|\?/u);
});
test("El rótulo Orquestador no obliga a cortar proyecto-demo a 42 columnas",()=>{
 const layout=layoutNocturnoEditorialBar({...editorial,project:"proyecto-demo",activity:"ready"},42);
 assert.match(paintNocturnoEditorialBar(layout),/^proyecto-demo +Orquestador +Listo +Panel\s*$/u);
 assert.deepEqual(layout.hits.map(hit=>hit.action),["profiles","panel"]);
});
test("Mando editorial: observaciones y seguridad tienen prioridad, incluso en terminales mínimas",()=>{
 const approval={...editorial,activity:"approval"} as const;
 assert.match(paintNocturnoEditorialBar(layoutNocturnoEditorialBar(approval,42)),/! Requiere aprobación/u);
 const high=projectHostStatus({getContextUsage:()=>({tokens:61000,contextWindow:64000,percent:95.31})},undefined,()=>({}));
 const alert={...approval,hostStatus:high,permission:"super-yolo"};
 const visible=paintNocturnoEditorialBar(layoutNocturnoEditorialBar(alert,58));
 assert.match(visible,/SUPER-YOLO/u);assert.match(visible,/aprobación/iu);assert.match(visible,/Ctx 95%/u);
 for(const width of [1,8,16,24])assert.match(paintNocturnoEditorialBar(layoutNocturnoEditorialBar(alert,width)),/!/u);
});
test("Mando editorial: los límites de clic coinciden con celdas, incluso con CJK, emoji y controles",()=>{
 const corpus=["単語","👩‍💻","a\u202Eb","a\u009b31mb","\x1b]0;no\x07e\u0301","G".repeat(220)];
 let runs=0;
 for(const project of corpus)for(let width=1;width<=160;width++){
  const layout=layoutNocturnoEditorialBar({...editorial,project},width),line=paintNocturnoEditorialBar(layout);
  assert.equal(visibleWidth(line),width);
  assert.doesNotMatch(line,/[\x00-\x1f\x7f-\x9f\u202e]/u);
  let previous=0;
  for(const hit of layout.hits){
   assert.ok(hit.from>=previous&&hit.to>hit.from&&hit.to<=width);
   const name=hit.action==="panel"?"Panel":"Orquestador";
   const x=line.indexOf(name);
   assert.ok(x>=0);
   assert.equal(visibleWidth(line.slice(0,x)),hit.from+1);
   previous=hit.to;
  }
  runs++;
 }
 assert.equal(runs,960);
});

test("Mando editorial: mientras el padre trabaja, el nombre del orquestador no ofrece cambiar el perfil",()=>{
 const layout=layoutNocturnoEditorialBar({...editorial,profileBusy:true},105);
 assert.match(paintNocturnoEditorialBar(layout),/Orquestador /u);
 assert.doesNotMatch(paintNocturnoEditorialBar(layout),/Orquestador ▾/u);
 assert.deepEqual(layout.hits.map(hit=>hit.action),["panel"]);
});

test("Mando editorial: muestra K/M con compactación apagada y cede espacio en estrecho",()=>{
 const hostStatus=projectHostStatus({getContextUsage:()=>({tokens:128_500,contextWindow:1_200_000,percent:10.708})},
  undefined,()=>({compaction:{enabled:false}}));
 for(const cols of [160,105,58,42]){
  const layout=layoutNocturnoEditorialBar({...editorial,hostStatus},cols),line=paintNocturnoEditorialBar(layout);
  if(cols>=105)assert.match(line,/11% ctx +128,5K\/1,2M/u);
  else assert.doesNotMatch(line,/128,5K|1,2M/u);
  assert.doesNotMatch(line,/128500|1200000/u);
  assert.equal(visibleWidth(line),cols);
  assert.deepEqual(layout.hits.map(hit=>hit.action),["profiles","panel"]);
 }
 const invalid=projectHostStatus({getContextUsage:()=>({tokens:null,contextWindow:1_200_000,percent:0})});
 const line=paintNocturnoEditorialBar(layoutNocturnoEditorialBar({...editorial,hostStatus:invalid},160));
 assert.doesNotMatch(line,/0% ctx|0\/1,2M/u);
});
