import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [host,mode,...extra]=process.argv.slice(2);
assert.ok(host&&["mouse","keyboard"].includes(mode)&&!extra.length,
 "Uso: node <guion> <anfitrión instalado> <mouse|keyboard>");
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.ok(mode==="mouse"?pi.version==="1.8.0":["1.6.0","1.8.0"].includes(pi.version));
const binary=join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi);
const extension=join(modules,"asen","extensions","asen.ts");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});

const dir=mkdtempSync(join(tmpdir(),"asen-pty-consulta-perfiles-"));
const project=join(dir,"project"),home=join(dir,"home"),probe=join(dir,"probe.ts");
const ready=join(dir,"ready"),draftPath=join(dir,"draft"),shutdown=join(dir,"quit"),receipt=join(dir,"receipt");
const state=join(home,".asen"),profiles=join(state,"profiles.json"),events=[];
const bytes=JSON.stringify({schema:"asen.runtime-profiles/v1",active:"Inicial",
 profiles:[{name:"Inicial",routes:{}},{name:"Temporal",routes:{}}]})+"\n";
const strip=text=>text.replace(/\x1b\][^\x07]*\x07/gu,"").replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu,"");
const label="[p Perfiles]",returnLabel="[Esc · Volver]",consultation="ASEN Perfiles · solo lectura";
// Pi fullscreen actualiza las filas con una posición absoluta CSI y;1H.
function findRenderedRow(raw,search){
 const cells=raw.split(/\x1b\[(\d+);1H/gu);
 let match;
 for(let i=1;i<cells.length;i+=2){
  const line=strip(cells[i+1]),index=line.indexOf(search);
  if(index<0)continue;
  const lead=line.slice(0,index);
  // Estos tres controles tienen prefijo local en ASCII o separadores de una celda.
  assert.match(lead,/^[\x20-\x7e·▾▸]*$/u,"El prefijo del control cambió la geometría del ensayo");
  match={x:index+1,y:Number(cells[i]),line};
 }
 return match;
}
let child,exit,exitCode=1,screen="",point;
try{
 mkdirSync(project);mkdirSync(state,{recursive:true,mode:0o700});
 writeFileSync(profiles,bytes);
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
  PI_CODING_AGENT_DIR:join(home,"pi"),ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color"};
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
 export default function(pi){
  let calls=0,timer;
  function deny(){calls++;throw Error("La prueba visual no admite modelos");}
  pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
  pi.on("session_start",(_event,ctx)=>{
   let previous;
   timer=setInterval(()=>{
    if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();return;}
    const current=ctx.ui.getEditorText();
    if(current!==previous){previous=current;writeFileSync(${JSON.stringify(draftPath)},JSON.stringify(current));}
   },60);
   writeFileSync(${JSON.stringify(ready)},"ready");
  });
  pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},String(calls));});
 }`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[binary,"--no-extensions","--extension",extension,"--extension",probe,
  "--no-skills","--no-builtin-tools","--tui-mode",mode==="mouse"?"fullscreen":"regular","--provider","openai","--model","gpt-4o"],
  {cwd:project,env,cols:mode==="mouse"?160:120,rows:42,name:"xterm-256color"});
 child.onData(chunk=>{screen+=chunk;});
 child.onExit(value=>{exit=value;});

 const wait=async(test,message,deadline=9000)=>{
  const until=Date.now()+deadline;
  while(Date.now()<until){if(test())return;if(exit)break;await delay(60);}
  assert.fail(message+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 const draft=async expected=>wait(()=>{
  try{return JSON.parse(readFileSync(draftPath,"utf8"))===expected;}catch{return false;}
 },"El editor no recuperó el borrador y foco esperados");
 await wait(()=>existsSync(ready),"Pi no llegó a session_start",20_000);
 await delay(500);
 child.write("borrador-ASEN$");await draft("borrador-ASEN$");
 child.write("\x1b[D");await delay(140);
 const send=(b,x,y,end)=>child.write(`\x1b[<${b};${x};${y}${end}`);
 const click=async(x,y)=>{send(0,x,y,"M");await delay(80);send(0,x,y,"m");};
 let entry;
 if(mode==="mouse"){
  await wait(()=>strip(screen).includes("▾ TODOS")&&strip(screen).includes("▾ AGENTS"),
   "No aparecieron las secciones del lateral en el arranque fullscreen a 160 columnas");
  events.push("lateral-visible-a-160");
  const shrunk=screen.length;child.resize(105,42);
  await wait(()=>!!findRenderedRow(screen.slice(shrunk),"[Panel]"),
   "No se observó el botón junto al editor al estrechar la terminal");
  entry=findRenderedRow(screen.slice(shrunk),"[Panel]");
  assert.ok(entry&&entry.y>20,"El acceso visible debe estar junto al editor");
  assert.doesNotMatch(strip(screen.slice(shrunk)),/▾ (TODOS|AGENTS)/u);
  events.push("sin-lateral-a-105");
 }
 const openedFrom=screen.length;
 if(entry){
  send(0,entry.x+2,entry.y,"M");await delay(200);
  assert.ok(!strip(screen.slice(openedFrom)).includes(label),"Pulsar sin completar el clic no debe abrir");
  send(0,entry.x+2,entry.y,"m");
 }else child.write("\x1bw");
 await wait(()=>strip(screen.slice(openedFrom)).includes(label),"El botón Perfiles no apareció en el panel");
 if(entry)events.push("clic-en-panel-junto-al-editor");
 const onset=screen.length;
 if(mode==="mouse"){
  const frame=screen.slice(openedFrom);
  const title=findRenderedRow(frame,"Panel · TODOS");
  point=findRenderedRow(frame,label);
  const back=findRenderedRow(frame,returnLabel);
  assert.ok(title&&point&&back,"La cabecera y sus controles deben ocupar una fila observable");
  assert.equal(title.y,1,"la hoja y su límite superior están acoplados");
  assert.equal(point.y,title.y);assert.equal(back.y,title.y);
  assert.equal(back.x+returnLabel.length-1,105,"Volver acaba al borde derecho de la hoja de ancho completo");
  assert.match(screen.slice(0,openedFrom),/\x1b\[\?1006h/u,"Pi no activó informes de ratón SGR");
  events.push("hoja-acoplada-a-la-primera-fila");
  const x=point.x+3,y=point.y;
  send(0,x,y,"M");await delay(250);
  assert.ok(!strip(screen.slice(onset)).includes(consultation),"La pulsación sola activó la consulta");
  send(32,x+14,y,"M");send(0,x+14,y,"m");await delay(250);
  assert.ok(!strip(screen.slice(onset)).includes(consultation),"Arrastrar sobre el botón activó la consulta");
  events.push("pulsacion-y-arrastre-no-abren");
  await click(x,y);
 }else child.write("p");
 await wait(()=>{
  const result=strip(screen.slice(onset));
  return result.includes(consultation)&&result.includes("Predeterminado guardado: Inicial")&&result.includes("Perfiles guardados: 2");
 },"La consulta de perfiles no se abrió con datos observados");
 events.push(mode==="mouse"?"clic-sgr-en-el-boton-visible":"teclado-regular");
 child.write("2");await draft("borrador-ASEN2$");
 events.push("foco-y-cursor-devueltos-al-editor");
 if(mode==="mouse"){
  const reopened=screen.length;child.write("\x1bw");
  await wait(()=>!!findRenderedRow(screen.slice(reopened),returnLabel),"No se reabrió la hoja");
  const resized=screen.length;child.resize(58,15);
  await wait(()=>{
   const back=findRenderedRow(screen.slice(resized),returnLabel);
   return back?.y===1&&back.x+returnLabel.length-1===58&&
    strip(screen.slice(resized)).includes("borrador-ASEN2$");
  },"El resize no conservó la cabecera completa y la región del editor");
  events.push("resize-58x15-con-editor-visible");
  const scrolled=screen.length;
  for(let i=0;i<5;i++){send(65,5,4,"M");await delay(80);}
  await wait(()=>!!findRenderedRow(screen.slice(scrolled),"▾ INTEGRATIONS"),"La rueda no mostró la sección inferior");
  events.push("rueda-desplaza-la-hoja");
  const integrations=findRenderedRow(screen.slice(scrolled),"▾ INTEGRATIONS");
  assert.ok(integrations&&integrations.y>1&&integrations.y<=8);
  const folded=screen.length;await click(integrations.x+2,integrations.y);
  await wait(()=>!!findRenderedRow(screen.slice(folded),"▸ INTEGRATIONS"),"El clic no plegó la sección visible");
  events.push("clic-pliega-cabecera-visible");
  const back=findRenderedRow(screen.slice(resized),returnLabel);
  assert.ok(back&&back.y===1&&back.x+returnLabel.length-1===58);
  const closed=screen.length;await click(back.x+6,back.y);
  await wait(()=>strip(screen.slice(closed)).includes("ASEN work panel closed (read-only)."),"Volver no cerró la hoja");
  child.write("3");await draft("borrador-ASEN23$");
  events.push("volver-clicable-restaura-foco-y-cursor");
 }
 assert.equal(readFileSync(profiles,"utf8"),bytes);
 events.push("perfil-global-intacto");
 await requestGracefulPtyExit({child,shutdownFile:shutdown});
 assert.equal(readFileSync(receipt,"utf8"),"0");exitCode=0;
}catch(error){
 console.error("Nocturno Panel → Perfiles",mode,events,point,strip(screen).slice(-2000));
 console.error(error);
}finally{
 if(child&&!exit)try{child.kill();}catch{/* Limpieza de un fallo, nunca PASS. */}
 try{rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:120});}
 catch(error){exitCode=1;console.error("Falló la limpieza",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,input:mode,events,modelCalls:0}));
await Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve))));
process.exit(exitCode);
