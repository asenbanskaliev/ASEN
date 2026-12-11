import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [host,version,mode="legacy",...extra]=process.argv.slice(2);
assert.ok(host&&version==="1.8.0"&&["legacy","editor"].includes(mode)&&!extra.length,"Uso: node <guion> <anfitrión instalado> 1.8.0 [legacy|editor]");
const modules=join(resolve(host),"node_modules");
const piRoot=join(modules,"@earendil-works","pi-coding-agent");
const pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,version);
const binary=join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi);
const extension=join(modules,"asen","extensions","asen.ts");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});

const dir=mkdtempSync(join(tmpdir(),"asen-nocturno-perfiles-"));
const project=join(dir,"project"),home=join(dir,"home"),probe=join(dir,"probe.ts");
const ready=join(dir,"ready"),draftPath=join(dir,"draft"),shutdown=join(dir,"quit"),receipt=join(dir,"receipt");
const state=join(home,".asen"),profiles=join(state,"profiles.json"),layout=join(state,"t11-layout.json");
const bytes=JSON.stringify({schema:"asen.runtime-profiles/v1",active:"Inicial",
 profiles:[{name:"Inicial",routes:{}},{name:"Temporal",routes:mode==="editor"?{explorer:{model:"openai/gpt-4o"}}:{}}]})+"\n";
const events=[];
const frame=mode==="editor"?createPtyScreen(160,42):null;
let child,exit,screen="",exitCode=1,canonicalization=null;
const strip=text=>text.replace(/\x1b\][^\x07]*\x07/gu,"").replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu,"");
let sgrNegotiationObserved=false;
try{
 mkdirSync(project);mkdirSync(state,{recursive:true,mode:0o700});
 writeFileSync(profiles,bytes);
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
  PI_CODING_AGENT_DIR:join(home,"pi"),ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor"};
 writeFileSync(probe,`import {existsSync,realpathSync,writeFileSync} from "node:fs";
 import {realpath} from "node:fs/promises";
 import path from "node:path";
 export default function(pi){
  let calls=0,timer;
  function deny(){calls++;throw Error("La prueba visual no admite modelos");}
  pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
  pi.on("session_start",async(_event,ctx)=>{
   const cwd=path.resolve(ctx.cwd),native=path.normalize(realpathSync.native(cwd));
   let asyncMatchesNativeSync=null,legacyMatchesNativeSync=null;
   try{asyncMatchesNativeSync=path.normalize(await realpath(cwd))===native;}catch{}
   try{legacyMatchesNativeSync=path.normalize(realpathSync(cwd))===native;}catch{}
   const canonicalization={asyncMatchesNativeSync,legacyMatchesNativeSync};
   let previous;
   timer=setInterval(()=>{
    if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();return;}
    const current=ctx.ui.getEditorText();
    if(current!==previous){previous=current;writeFileSync(${JSON.stringify(draftPath)},JSON.stringify(current));}
   },60);
   writeFileSync(${JSON.stringify(ready)},JSON.stringify(canonicalization));
  });
  pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},String(calls));});
 }`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[binary,"--no-extensions","--extension",extension,"--extension",probe,
  "--no-skills","--no-builtin-tools","--tui-mode",mode==="editor"?"fullscreen":"regular","--provider","openai","--model","gpt-4o"],
  {cwd:project,env,cols:frame?160:120,rows:42,name:"xterm-256color"});
 child.onData(chunk=>{screen+=chunk;frame?.feed(chunk);});
 child.onExit(value=>{exit=value;});

 const wait=async(test,label,deadline=9_000)=>{
  const until=Date.now()+deadline;
  while(Date.now()<until){if(test())return;if(exit)break;await delay(60);}
  assert.fail(label+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 const key=async(input,...markers)=>{
  const start=screen.length;
  child.write(input);
  await wait(()=>markers.every(marker=>strip(screen.slice(start)).includes(marker)),"No apareció: "+markers.join(" / "));
 };
 const down=async(count)=>{
  for(let i=0;i<count;i++){child.write("\x1b[B");await delay(70);}
 };
 const openSettings=async()=>{
  await key("/asen-profiles\r","ASEN profiles");
  await down(8);
  await key("\r","ASEN visual settings","presentation only","Panel density");
  await key("\r","ASEN density","comfortable","compact");
 };
 await wait(()=>{
  // La PTY y el fichero pueden ser observados antes de completar la escritura.
  try{canonicalization=JSON.parse(readFileSync(ready,"utf8"));return true;}catch{return false;}
 },"Pi no llegó a session_start",20_000);
 await delay(500);
 if(frame){
  await key("/asen-profiles\r","Perfiles · Grafito","Esta sesión:","Predeterminado: Inicial");
  await down(1);
  await key("\r","Perfil global · Temporal","Usar en esta sesión","Hacer predeterminado");
  assert.equal(readFileSync(profiles,"utf8"),bytes);
  await key("\r",'"active": "Temporal"','"source": "explicit-session"');
 }else{
  await key("/asen-profiles\r","ASEN profiles","Use this session");
  await key("\r","Select saved profile","Profile: Temporal");
  await down(1);
  await key("\r",'"active": "Temporal"','"source": "explicit-session"');
 }
 assert.equal(readFileSync(profiles,"utf8"),bytes);
 events.push("perfil-aplicado-solo-a-la-sesion");

 if(frame){
  const has=(...text)=>text.every(marker=>frame.find(marker));
  const leaked=()=>["PI Shell","▾ TODOS","› Mensaje","[Panel]","128k (auto)","/asen-panel","borrador-perfiles$","explicit-session"].filter(marker=>frame.find(marker));
  const assertFullPage=async label=>wait(()=>leaked().length===0,"Se dibujó chat por detrás de "+label);
  const openEditor=async()=>{
   await key("/asen-profiles\r","Perfiles · Grafito","Esta sesión: Temporal","Predeterminado: Inicial");
   await assertFullPage("el selector");
   await key("\r","Perfil global · Temporal","Editar perfil");
   await assertFullPage("las acciones del perfil");
   await down(1);child.write("\r");
   await wait(()=>has("Perfiles / Editar","Global · Temporal","[Guardar]","[Cancelar]"),"No abrió la ficha Perfiles");
   if(process.env.ASEN_PROFILE_CAPTURE_FILE&&!existsSync(process.env.ASEN_PROFILE_CAPTURE_FILE)){
    await wait(()=>has("Orquestador en uso","RUTAS POR ROL","MODELO","ESFUERZO"),"No se observó el Orquestador y la matriz real de Perfiles");
    writeFileSync(process.env.ASEN_PROFILE_CAPTURE_FILE,screen,{flag:"wx",mode:0o600});
   }
  };
  const openModel=async()=>{
   child.write("\t");await delay(120);child.write("\r");
   await wait(()=>has("Modelo del catálogo","Buscar:"),"No abrió el catálogo en la ficha");
   await assertFullPage("el catálogo");
  };
  const changeModel=async()=>{
   await openModel();child.write("openai/gpt-4.1-mini");
   await wait(()=>has("openai/gpt-4.1-mini"),"No se encontró el modelo en el catálogo local");
   child.write("\r");
   await wait(()=>has("Cambios sin guardar","Explorador: openai/gpt-4o → openai/gpt-4.1-mini"),"No se vio la diferencia local antes de guardar");
  };
  const resized=async(cols,rows)=>{
   const previous=frame.mark();frame.resize(cols,rows);child.resize(cols,rows);
   await wait(()=>frame.find("Perfiles / Editar",previous)&&has("[Guardar]","[Cancelar]")&&
    (cols<96||has("PERFIL GUARDADO","SESIÓN ACTUAL")),"No se recompuso la ficha a "+cols+" columnas");
   await assertFullPage("la ficha a "+cols+" columnas");
   const back=frame.find("[Esc · Volver]"),save=frame.find("[Guardar]"),cancel=frame.find("[Cancelar]");
   assert.equal(back?.y,1,"Volver permanece en la barra superior");
   assert.equal(save?.y,rows-1,"Guardar permanece en el penúltimo renglón");
   assert.equal(cancel?.y,save?.y);
   if(cols>=96){
    const saved=frame.find("PERFIL GUARDADO"),session=frame.find("SESIÓN ACTUAL");
    assert.ok(saved&&session,"La ficha ancha debe mostrar ambos encabezados");
    assert.equal(saved.y,session.y);
   }else assert.equal(frame.find("SESIÓN ACTUAL"),undefined,"A ancho estrecho la ficha se vuelve una columna");

  };
  sgrNegotiationObserved=/\x1b\[\?(?:\d+;)*1006(?:;\d+)*h/u.test(screen);
  // ConPTY puede consumir el control DEC de activación. En Windows, el
  // oráculo sigue siendo el efecto real de pulsar y soltar en cada control.
  if(process.platform!=="win32")assert.equal(sgrNegotiationObserved,true,"Pi no negoció el ratón SGR");
  await openEditor();
  assert.ok(has("Ruta en sesión: openai/gpt-4o"),"La ruta efectiva de sesión no se mostró");
  for(const [cols,rows] of [[105,32],[58,18],[42,14],[160,42]])await resized(cols,rows);
  events.push("pagina-opaca-sin-chat-logo-editor-lateral-ni-pie-a-160-105-58-42");
  await changeModel();
  const cancel=frame.find("[Cancelar]");
  assert.ok(cancel);
  const sgr=(code,x,y,end)=>"\x1b[<"+code+";"+x+";"+y+end;
  child.write(sgr(0,cancel.x+1,cancel.y,"M"));await delay(80);
  assert.ok(has("Cambios sin guardar"),"Presionar el ratón no debe cancelar");
  child.write(sgr(0,cancel.x+1,cancel.y,"m"));
  await wait(()=>!frame.find("Perfiles / Editar"),"El clic en Cancelar no cerró la ficha");
  assert.equal(readFileSync(profiles,"utf8"),bytes);
  events.push("clic-cancelar-descarta-borrador");
  await openEditor();await changeModel();
  await down(3);await key("\r",'"saved": true');
  const persisted=JSON.parse(readFileSync(profiles,"utf8"));
  assert.equal(persisted.active,"Inicial");
  assert.equal(persisted.profiles.find(row=>row.name==="Temporal").routes.explorer.model,"openai/gpt-4.1-mini");
  await key("/asen-profiles show\r",'"active": "Temporal"','"source": "explicit-session"');
  events.push("guardar-por-teclado-preserva-global-y-sesion-capturada");
  await openEditor();
  assert.ok(has("Ruta en sesión: openai/gpt-4o","openai/gpt-4.1-mini"),"El guardado alteró la ruta de sesión o la ficha no separó ambas");
  await openModel();child.write("openai/gpt-4o-mini");
  await wait(()=>has("openai/gpt-4o-mini"),"No se encontró el segundo modelo");
  child.write("\r");await wait(()=>has("Cambios sin guardar"),"Sin borrador para probar CAS");
  const competing=JSON.stringify({...persisted,profiles:persisted.profiles.map(row=>row.name==="Temporal"?{...row,mode:"full-delegation"}:row)});
  writeFileSync(profiles,competing);
  await down(3);
  const beforeConflict=screen.length;
  child.write("\r");
  // Pi puede partir el aviso entre dos líneas físicas de terminal. Exigir
  // el rechazo, no un fragmento cuyo espacio depende del ancho del mensaje.
  await wait(()=>/El perfil guardado cambió\.\s+Vuelve a abrir la ficha;\s+no se guardó el\s+borrador\./u
   .test(strip(screen.slice(beforeConflict))),"No se informó de que el borrador no se guardó");
  assert.equal(readFileSync(profiles,"utf8"),competing);
  events.push("cas-rechaza-cambio-concurrente-sin-sobrescribir");
  const draft=async expected=>wait(()=>{
   try{return JSON.parse(readFileSync(draftPath,"utf8"))===expected;}catch{return false;}
  },"No se restauró el borrador esperado");
  child.write("borrador-perfiles$");await draft("borrador-perfiles$");
  child.write("\x1b[D");await delay(100);
  const beforeResize=frame.mark();
  frame.resize(105,42);child.resize(105,42);
  // ConPTY puede repartir un repintado (cabecera, widget, editor) entre callbacks.
  // El botón real es el de la fila inmediatamente anterior al compositor, no
  // una coincidencia parcial de la cabecera ni una celda heredada del resize.
  const layout=()=>{
   const hit=frame.find("[Panel]",beforeResize),editor=frame.find("› Mensaje",beforeResize);
   if(hit&&editor&&hit.y===editor.y-1&&frame.find("borrador-perfiles$",beforeResize)&&!frame.find("▾ Plan"))return hit;
  };
  await wait(()=>!!layout(),"No se repintó el Panel junto al compositor sin lateral");
  await wait(()=>layout()?.y>20,"El acceso al panel quedó en la cabecera o el frame no se asentó");
  await delay(240);
  const opener=layout();
  assert.ok(opener,"No se conservó el control Panel al terminar el repintado");
  const openedFrame=frame.mark();
  child.write(sgr(0,opener.x+2,opener.y,"M"));await delay(80);
  assert.equal(frame.find("[e Editar perfiles]",openedFrame),undefined,"Presionar el acceso no debe abrir el panel");
  child.write(sgr(0,opener.x+2,opener.y,"m"));
  await wait(()=>frame.find("Panel · TODOS",openedFrame)&&frame.find("[p Perfiles]",openedFrame)&&frame.find("[e Editar perfiles]",openedFrame),
   "No se mostró la entrada independiente en el panel tras clic en "+JSON.stringify(opener));
  const entry=frame.find("[e Editar perfiles]");
  child.write(sgr(0,entry.x+1,entry.y,"M"));await delay(80);
  assert.ok(has("[p Perfiles]","[e Editar perfiles]"));
  child.write(sgr(0,entry.x+1,entry.y,"m"));
  await wait(()=>has("Edit saved profile scope"),"El clic en Editar no abrió la selección de ámbito");
  await key("\r","Edit existing saved profile","Profile: Temporal");
  await down(1);child.write("\r");
  await wait(()=>has("Perfiles / Editar","Global · Temporal"),"El panel no alcanzó la ficha");
  await assertFullPage("la ficha con borrador conservado");
  child.write("\x1b");await wait(()=>!frame.find("Perfiles / Editar"),"Escape no cerró la ficha");
  await draft("borrador-perfiles$");
  child.write("!");await draft("borrador-perfiles!$");
  assert.equal(readFileSync(profiles,"utf8"),competing);
  events.push("clic-editar-desde-panel-devuelve-borrador-y-cursor-sin-escribir");

  // Hacer predeterminado exige un clic en su acción específica. Navegar,
  // abrir una ficha y pulsar (sin release) no escribe; usar en sesión no es lo mismo.
  child.write("\x05");child.write("\x15");await draft("");
  await key("/asen-profiles\r","Perfiles · Grafito","Esta sesión: Temporal","Predeterminado: Inicial");
  await key("\r","Perfil global · Temporal","Hacer predeterminado");
  const defaultAction=frame.find("Hacer predeterminado");
  assert.ok(defaultAction);
  child.write(sgr(0,defaultAction.x+1,defaultAction.y,"M"));await delay(80);
  assert.equal(readFileSync(profiles,"utf8"),competing);
  child.write(sgr(0,defaultAction.x+1,defaultAction.y,"m"));
  await wait(()=>JSON.parse(readFileSync(profiles,"utf8")).active==="Temporal","El clic explícito no ajustó el predeterminado");
  await key("/asen-profiles show\r",'"active": "Temporal"','"source": "explicit-session"');
  events.push("predeterminado-exige-accion-separada-y-no-recaptura-sesion");


 }else{
  await openSettings();
  await key("\x1b",'"cancelled": true');
  assert.equal(existsSync(layout),false);
  events.push("escape-no-persiste-ajustes");

  await openSettings();
  await down(1);
  await key("\r",'"density": "compact"','"scope": "user"');
  assert.deepEqual(JSON.parse(readFileSync(layout,"utf8")),{schema:1,position:"auto",density:"compact"});
  assert.equal(readFileSync(profiles,"utf8"),bytes);
  events.push("densidad-guardada-sin-cambiar-el-perfil-global");
  await key("/asen-profiles show\r",'"active": "Temporal"','"source": "explicit-session"');
  events.push("inspeccion-confirma-el-perfil-de-sesion");
 }
 await requestGracefulPtyExit({child,shutdownFile:shutdown});
 assert.equal(readFileSync(receipt,"utf8"),"0");
 exitCode=0;
}catch(error){
 console.error("Nocturno Perfiles → Sesión → Ajustes",events,canonicalization,strip(screen).slice(-2600));
 console.error(error);
}finally{
 if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch{/* Limpieza de un fallo, nunca PASS. */}
 try{rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:120});}
 catch(error){exitCode=1;console.error("Falló la limpieza del recorrido de Perfiles",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,input:frame?"keyboard-and-sgr-mouse":"keyboard",events,canonicalization,...(frame?{sgrNegotiationObserved}:{}),modelCalls:0}));
// ConPTY puede retener manejadores también después de un fallo. El estado
// cero exige cierre natural del hijo, verificaciones y limpieza correctos.
await Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve))));
process.exit(exitCode);
