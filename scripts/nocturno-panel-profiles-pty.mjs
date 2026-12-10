import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";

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
const frame=mode==="mouse"?createPtyScreen(160,42):null;
let child,exit,exitCode=1,screen="",point,sgrNegotiationObserved=null;
const stopOwnedChild=()=>{
 // El cierre nativo síncrono de node-pty puede bloquear ConPTY cuando falla
 // el ensayo. La señal del SO se dirige sólo al PID de nuestro propio Pi.
 if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch(error){
  if(error?.code!=="ESRCH")console.error("No se pudo detener el Pi del fixture:",error?.code);
 }
};
const resize=(width,height)=>{frame?.resize(width,height);child.resize(width,height);};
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
 child.onData(chunk=>{screen+=chunk;frame?.feed(chunk);});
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
  await wait(()=>frame.find("▾ Plan")&&frame.find("▾ Agentes"),
   "No aparecieron las secciones del lateral en el arranque fullscreen a 160 columnas");
  await wait(()=>frame.find("▾ Plan ≡")&&frame.find("▾ Agentes ◇"),
   "Los iconos del lateral no conservaron los títulos visibles");
  events.push("lateral-visible-a-160");
  const shrunk=frame.mark();resize(105,42);
  await wait(()=>frame.find("[Panel]",shrunk)?.y>20&&!frame.find("▾ Plan")&&!frame.find("▾ Agentes"),
   "No se observó el botón junto al editor sin lateral al estrechar la terminal");
  entry=frame.find("[Panel]",shrunk);
  assert.ok(entry&&entry.y>20,"El acceso visible debe estar junto al editor");
  assert.equal(frame.find("▾ Plan"),undefined);
  assert.equal(frame.find("▾ Agentes"),undefined);
  events.push("sin-lateral-a-105");
 }
 const openedFrom=screen.length,openedFrame=frame?.mark();
 if(entry){
  send(0,entry.x+2,entry.y,"M");await delay(200);
  assert.equal(frame.find(label,openedFrame),undefined,"Pulsar sin completar el clic no debe abrir");
  send(0,entry.x+2,entry.y,"m");
 }else child.write("\x1bw");
 await wait(()=>frame?frame.find(label,openedFrame):strip(screen.slice(openedFrom)).includes(label),
  "El botón Perfiles no apareció en el panel");
 if(entry)events.push("clic-en-panel-junto-al-editor");
 const onset=screen.length;
 if(mode==="mouse"){
  // ConPTY puede enviar título y botones en fragmentos separados. No
  // admitimos el frame apenas llega Perfiles: deben verse los tres controles.
  await wait(()=>frame.find("Panel · TODOS",openedFrame)&&frame.find(label,openedFrame)&&frame.find(returnLabel,openedFrame),
   "La cabecera y sus controles deben ocupar una fila observable");
  const title=frame.find("Panel · TODOS",openedFrame);
  point=frame.find(label,openedFrame);
  const back=frame.find(returnLabel,openedFrame);
  assert.ok(title&&point&&back,"La cabecera y sus controles deben ocupar una fila observable");
  assert.deepEqual(title,{x:1,y:1},"la hoja ocupa la esquina superior izquierda");
  assert.equal(point.y,title.y);assert.equal(back.y,title.y);
  assert.equal(back.x+returnLabel.length-1,105,"Volver acaba al borde derecho de la hoja de ancho completo");
  sgrNegotiationObserved=/\x1b\[\?(?:\d+;)*1006(?:;\d+)*h/u.test(screen.slice(0,openedFrom));
  // ConPTY puede consumir el control DEC de activación en vez de copiarlo.
  // Se conservan las comprobaciones de extremo a extremo: el clic SGR
  // abrió la hoja en el punto observado y los clics/rueda siguientes deben funcionar.
  if(process.platform!=="win32")assert.equal(sgrNegotiationObserved,true,"Pi no activó informes de ratón SGR");
  await wait(()=>frame.find("▾ TODOS ≡",openedFrame),"La hoja de 105 no dibujó la marca del título");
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
  const reopened=frame.mark();child.write("\x1bw");
  await wait(()=>frame.find(returnLabel,reopened),"No se reabrió la hoja");
  const resized=frame.mark();resize(58,15);
  await wait(()=>{
   const back=frame.find(returnLabel,resized),editor=frame.find("borrador-ASEN2$",resized);
   return back?.y===1&&back.x+returnLabel.length-1===58&&editor?.y>8;
  },"El resize no conservó la cabecera completa y la región del editor");
  events.push("resize-58x15-con-editor-visible");
  const scrolled=frame.mark();
  for(let i=0;i<5;i++){send(65,5,4,"M");await delay(80);}
  await wait(()=>frame.find("▾ INTEGRATIONS",scrolled),"La rueda no mostró la sección inferior");
  events.push("rueda-desplaza-la-hoja");
  const integrations=frame.find("▾ INTEGRATIONS",scrolled);
  assert.ok(integrations&&integrations.y>1&&integrations.y<=8);
  const folded=frame.mark();await click(integrations.x+2,integrations.y);
  await wait(()=>frame.find("▸ INTEGRATIONS",folded),"El clic no plegó la sección visible");
  events.push("clic-pliega-cabecera-visible");
  const back=frame.find(returnLabel,resized);
  assert.ok(back&&back.y===1&&back.x+returnLabel.length-1===58);
  const closed=screen.length;await click(back.x+6,back.y);
  await wait(()=>strip(screen.slice(closed)).includes("ASEN work panel closed (read-only)."),"Volver no cerró la hoja");
  child.write("3");await draft("borrador-ASEN23$");
  events.push("volver-clicable-restaura-foco-y-cursor");

  const narrow=frame.mark();resize(42,14);
  await wait(()=>frame.find("borrador-ASEN23$",narrow)?.y>7,"El borrador no sobrevivió al ancho mínimo");
  const openedNarrow=frame.mark();child.write("\x1bw");
  await wait(()=>{
   const back=frame.find(returnLabel,openedNarrow);
   const title=frame.find("Panel · TODOS",openedNarrow);
   return title?.x===1&&title.y===1&&back?.y===1&&back.x+returnLabel.length-1===42&&
    frame.find("▾ TODOS",openedNarrow)?.y===2;
  },"La hoja de 42 columnas no conservó la cabecera, el título y Volver");
  assert.doesNotMatch(frame.lines()[1]??"",/≡/u,"En ancho mínimo se retira la marca, no la etiqueta");
  assert.ok(frame.find("borrador-ASEN23$")?.y>7,"El editor permanece visible bajo la hoja");
  child.write("\x1b");
  await wait(()=>!frame.find(returnLabel),"Escape no cerró la hoja mínima");
  child.write("4");await draft("borrador-ASEN234$");
  events.push("hoja-42x14-sin-iconos-y-escape-devuelve-editor");

  const readyForPage=frame.mark();resize(105,30);
  await wait(()=>frame.find("[Panel]",readyForPage)&&frame.find("borrador-ASEN234$",readyForPage),
   "El botón del panel y el borrador deben verse antes de abrir la página");
  const panelButton=frame.find("[Panel]",readyForPage);
  assert.ok(panelButton);
  await click(panelButton.x+2,panelButton.y);
  await wait(()=>frame.find(returnLabel)?.y===1&&frame.find("Abrir Integraciones"),"No apareció el acceso a Integraciones");
  const integrationLink=frame.find("Abrir Integraciones");
  assert.ok(integrationLink);
  await click(integrationLink.x+3,integrationLink.y);
  await wait(()=>frame.find("Integraciones")?.y===1&&frame.find("Intro Abrir")&&!frame.find("borrador-ASEN234$"),
   "La portada no ocultó el borrador del chat");
  assert.ok(!frame.find("› Mensaje")&&!frame.find("ASEN · Nocturno"),"No pueden verse editor ni logo detrás");
  const tools=frame.find("Herramientas");assert.ok(tools);
  await click(tools.x+2,tools.y);
  await wait(()=>frame.find("Integraciones / Herramientas"),"La opción de ratón no abrió Herramientas");
  child.write("\x1b");
  await wait(()=>frame.find("Intro Abrir"),"Esc no recuperó la portada");
  child.write("\x1b");
  await wait(()=>frame.find("borrador-ASEN234$"),"El chat no reapareció");
  child.write("5");await draft("borrador-ASEN2345$");
  events.push("página-integraciones-opaca-cliqueable-sin-perder-cursor");
 }
 assert.equal(readFileSync(profiles,"utf8"),bytes);
 events.push("perfil-global-intacto");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:shutdown});
 assert.equal(readFileSync(receipt,"utf8"),"0");exitCode=0;
}catch(error){
 console.error("Nocturno Panel → Perfiles",mode,events,point,strip(screen).slice(-2000));
 if(frame)console.error("Últimas celdas observadas (fila 1 y pie):",frame.lines().filter((_,i,rows)=>i===0||i>=rows.length-8));
 console.error(error);
}finally{
 if(child&&!exit)stopOwnedChild();
 try{
  const cleanup=await Promise.race([
   rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
   delay(3500,false,{ref:false})
  ]);
  if(!cleanup)throw Error("La limpieza excedió 3500 ms");
 }catch(error){exitCode=1;console.error("Falló la limpieza",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,input:mode,events,sgrNegotiationObserved,modelCalls:0}));
await Promise.race([
 Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),
 delay(1000)
]);
process.exit(exitCode);
