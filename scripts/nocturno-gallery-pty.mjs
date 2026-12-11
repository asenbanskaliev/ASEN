import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [host,output,wide="160"]=process.argv.slice(2);
assert.ok(host&&output&&["160","105","58","42"].includes(wide),"Uso: <Pi empaquetado> <carpeta de salida> [160|105|58|42]");
const cols=Number(wide),rows=cols<=58?24:32;
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8"}).trim();
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"]);
const destination=resolve(output);
mkdirSync(destination,{recursive:true});
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const asen=join(modules,"asen"),pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");
const {SessionManager}=await import(pathToFileURL(join(piRoot,"dist/index.js")).href);
const lab=mkdtempSync(join(tmpdir(),"asen-galeria-")),project=join(lab,"proyecto-demo"),home=join(lab,"home"),piHome=join(home,"pi"),state=join(home,".asen");
const probe=join(lab,"sonda.mjs"),ready=join(lab,"ready"),seeded=join(lab,"seed"),stop=join(lab,"stop"),receipt=join(lab,"receipt");
const frame=createPtyScreen(cols,rows),pages=[],missing=[];
let child,exit,screen="";
const kill=()=>{if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch{/* Sólo el fixture. */}};
const sessionText="¿Qué podemos cerrar del proyecto sin perder evidencia?";
const responseText="Primero comprueba la revisión y después valida el resultado en el panel.";
const newDraft="Revisa el flujo antes de cerrar";
try{
 mkdirSync(project);mkdirSync(piHome,{recursive:true,mode:0o700});mkdirSync(state,{recursive:true,mode:0o700});
 mkdirSync(join(lab,"sessions"));
 const prefs=JSON.stringify({quietStartup:true})+"\n";
 writeFileSync(join(piHome,"settings.json"),prefs);
 const profiles=JSON.stringify({schema:"asen.runtime-profiles/v1",active:"Revision",profiles:[{name:"Revision",routes:{}}]})+"\n";
 writeFileSync(join(state,"profiles.json"),profiles,{mode:0o600});
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,PI_CODING_AGENT_DIR:piHome,
  ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor",
  GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(home,"gitconfig")};
 const git=(...args)=>execFileSync("git",["--no-optional-locks","-C",project,...args],{env,encoding:"utf8",timeout:10_000}).trim();
 const doc=join(project,"README.md"),change="Proyecto de ejemplo.\n\nComplementar la evidencia de revisión.\n";
 git("init","-q","-b","demo");writeFileSync(doc,"Proyecto de ejemplo.\n");
 git("add","README.md");git("-c","user.name=ASEN Demo","-c","user.email=demo@example.invalid","commit","-qm","Proyecto de ejemplo");
 const head=git("rev-parse","HEAD");writeFileSync(doc,change);
 const initialGit=git("status","--porcelain=v1");
 const session=SessionManager.create(project,join(lab,"sessions")),now=Date.now();
 session.appendMessage({role:"user",content:sessionText,timestamp:now});
 session.appendMessage({role:"assistant",content:[{type:"text",text:responseText}],api:"openai-completions",
  provider:"openai",model:"gpt-4o",stopReason:"stop",timestamp:now+1,
  usage:{input:128_500,output:9200,cacheRead:0,cacheWrite:0,totalTokens:137_700,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
 session.appendThinkingLevelChange("off");
 const sessionFile=session.getSessionFile();
 const store=pathToFileURL(join(asen,"src/runtime/lifecycle/todo-store.ts")).href;
 const jobsStore=pathToFileURL(join(asen,"src/runtime/agents/background-job-journal.ts")).href;
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
import {realpath} from "node:fs/promises";
import {join} from "node:path";
import {SessionTodoStore} from ${JSON.stringify(store)};
import {BackgroundJobJournal} from ${JSON.stringify(jobsStore)};
export default function(pi){
 let calls=0,timer;
 const deny=()=>{calls++;throw Error("La galería no admite llamadas a modelos");};
 pi.on("project_trust",()=>({trusted:"yes",remember:false}));
 pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
 pi.on("session_start",(_event,ctx)=>{
  clearInterval(timer);
  timer=setInterval(()=>{if(existsSync(${JSON.stringify(stop)})){clearInterval(timer);ctx.shutdown();}},60);
  writeFileSync(${JSON.stringify(ready)},"listo");
 });
 pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},String(calls));});
 pi.registerCommand("galeria-sembrar",{
  description:"Escribe datos de ejemplo exclusivamente en el HOME temporal.",
  handler:async(_args,ctx)=>{
   const owner={sessionId:ctx.sessionManager.getSessionId(),projectId:await realpath(ctx.cwd)};
   const home=${JSON.stringify(state)};
   const todos=await SessionTodoStore.openProjectScoped(join(home,"todos"),join(home,"todos.json"));
   await todos.add("Comprobar el último recibo",owner);
   const item=await todos.add("Validar la recuperación",owner);
   await todos.update(item.taskId,owner,1,"running");await todos.update(item.taskId,owner,2,"done");
   const date=new Date().toISOString();
   new BackgroundJobJournal(join(home,"background-jobs.json")).record({
    ...owner,id:"ejemplo-galeria",mode:"background",command:"NO-MOSTRAR-ORDEN",state:"completed",
    createdAt:date,updatedAt:date,exitCode:0,eventCount:11,
    tail:Array.from({length:11},(_,i)=>i===10?"Última línea del trabajo":"Línea anterior "+i),deliveryState:"enqueued",
   });
   writeFileSync(${JSON.stringify(seeded)},"sí");
  }
 });
}`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi),
  "--offline","--no-extensions","--extension",join(asen,"extensions","asen.ts"),"--extension",probe,
  "--no-skills","--no-builtin-tools","--tui-mode","fullscreen","--provider","openai","--model","gpt-4o",
  "--session",sessionFile],{cwd:project,env,cols,rows,name:"xterm-256color"});
 child.onData(chunk=>{screen+=chunk;frame.feed(chunk);});child.onExit(value=>{exit=value;});
 const wait=async(test,milliseconds=5000)=>{
  const until=Date.now()+milliseconds;
  while(Date.now()<until&&!exit){if(test())return true;await delay(60);}
  return false;
 };
 function capture(id,title,markers){
  assert.ok(markers.every(label=>frame.find(label)));
  const captureFile=id+".ansi";
  writeFileSync(join(destination,captureFile),screen);
  pages.push({id,title,captureFile,markers,cols,rows});
  console.log("Capturada:",title);
 }
 const editorReady=()=>frame.find("› Mensaje")&&!frame.find("Panel · TODOS")&&!frame.find("› Buscar");
 const back=async()=>{
  for(let tries=0;tries<4&&!editorReady()&&!exit;tries++){
   child.write("\x1b");await delay(250);
  }
  return !!editorReady();
 };
 const step=async(id,title,input,markers,full=true,follow=[])=>{
  if(!await back()){missing.push({id,title,reason:"El editor no estaba disponible"});return false;}
  const at=frame.mark();
  child.write(input+"\r");
  for(const [keys,marker] of follow){
   if(!await wait(()=>frame.find(marker,at))){missing.push({id,title,reason:"Falta el estado previo: "+marker});await back();return false;}
   child.write(keys);await delay(220);
  }
  if(!await wait(()=>markers.every(m=>frame.find(m,at))&&(!full||!frame.find("› Mensaje")))){
   missing.push({id,title,reason:"No se observó su pantalla",observed:frame.lines().filter(line=>line.trim()).slice(0,8)});
   console.warn("Sin captura:",title,frame.lines().filter(line=>line.trim()).slice(0,5));await back();return false;
  }
  await delay(100);
  capture(id,title,markers);
  if(!await back())missing.push({id,title,reason:"La salida no devolvió el editor"});
  return true;
 };
 const reply="Primero comprueba la revisión",question="¿Qué podemos cerrar del proyecto";
 assert.ok(await wait(()=>existsSync(ready)&&frame.find("› Mensaje")&&frame.find(reply),35000),
  "No inició la conversación: "+JSON.stringify({exit,bytes:screen.length,frame:frame.lines().filter(line=>line.trim())}));
 capture("02-conversacion","Conversación",["Tú",question,reply,"› Mensaje"]);
 assert.ok(await step("22-uso-observado","Uso observado de ejemplo","/asen-usage",
  ["Uso de esta sesión Pi","Entrada 128,5K · Salida 9,2K","Tab Sección"]),"Uso no mostró el resumen antes de abrir la ficha");

 child.write("/new\r");
 assert.ok(await wait(()=>frame.find("¿Qué quieres hacer?")&&frame.find("› Mensaje"),25000),"No se abrió Inicio");
 child.write(newDraft);
 assert.ok(await wait(()=>frame.find(newDraft)));
 capture("01-inicio","Inicio y editor",["Orquestador","› Mensaje",newDraft]);
 child.write("\x15");await delay(160);
 child.write("/galeria-sembrar\r");
 assert.ok(await wait(()=>existsSync(seeded)));
 await step("03-panel","Panel de trabajo","/asen-panel",["Panel · TODOS","Abrir Plan"],false);
 await step("04-plan","Plan","/asen-panel todos",["Plan · solo lectura","Siguiente: Comprobar","Cerradas"]);
 await step("05-agentes","Agentes","/asen-panel agents",["Actividad · solo lectura","Agentes"]);
 await step("06-trabajos","Trabajos","/asen-panel jobs",["Actividad · solo lectura","Trabajos"]);
 const journalPath=join(state,"background-jobs.json"),jobsBefore=readFileSync(journalPath);
 const jobsMark=frame.mark();
 frame.resize(42,9);child.resize(42,9);
 child.write("/asen-panel jobs\r");
 assert.ok(await wait(()=>frame.find("Actividad · solo lectura",jobsMark)&&frame.find("ejemplo-galeria",jobsMark)),
  "Trabajos no mostró el registro histórico a 42×9");
 child.write("\r");
 assert.ok(await wait(()=>frame.find("Última línea del trabajo",jobsMark)), "La salida reciente no es visible tras un solo Intro a 42×9");
 assert.ok(!frame.find("NO-MOSTRAR-ORDEN"));
 assert.deepEqual(readFileSync(journalPath),jobsBefore);
 assert.ok(await back(),"Consultar la salida no devolvió el editor");
 frame.resize(cols,rows);child.resize(cols,rows);
 await step("07-cambios","Cambios","/asen-changes-view",["Cambios · solo lectura","README.md"]);
 await step("08-revision","Revisión","/asen-panel review",["Revisión · solo lectura"]);
 await step("09-integraciones","Integraciones","/asen-integrations",["Integraciones","Conexión: sin verificar"]);
 await step("10-integraciones-comandos","Inventario de comandos","/asen-integrations comandos",[cols===42?"Comandos":"Integraciones / Comandos"]);
 const filterStart=frame.mark();
 child.write("/asen-integrations comandos\r");
 assert.ok(await wait(()=>frame.find("Comandos",filterStart)),"No abrió el inventario a filtrar");
 for(const key of ["/","a","s","e","n"]){child.write(key);await delay(60);}
 assert.ok(await wait(()=>frame.find("Buscar › asen",filterStart)),"No mostró el filtro de Integraciones");
 child.write("\x1b[6~");await delay(180);
 assert.ok(frame.find("Buscar › asen")&&frame.find("Tab")&&frame.find("Esc Atrás"),"El filtro o los controles desaparecieron al recorrer el inventario");
 capture("23-integraciones-filtro","Integraciones con filtro fijo",["Buscar › asen","Esc Atrás"]);
 assert.ok(await back(),"No volvió al editor desde el filtro");

 await step("11-integraciones-herramientas","Inventario de herramientas","/asen-integrations herramientas",[cols===42?"Herramientas":"Integraciones / Herramientas"]);
 await step("12-integraciones-perfiles","Rutas de perfiles","/asen-integrations perfiles",[cols===42?"Perfiles":"Integraciones / Perfiles"]);
 await step("13-habilidades","Habilidades","/asen-integrations skills",["Skills · Pi","Buscar"]);
 await step("14-perfiles","Perfiles","/asen-profiles",["Perfiles · Grafito","Esta sesión:","Predeterminado:"]);
 await step("15-editor-perfiles","Editar perfil","/asen-profiles",["Perfiles / Editar"],true,[
  ["\r","Perfiles · Grafito"],["\x1b[B\r","Editar perfil"],
 ]);
 await step("16-sesion","Sesión","/asen-panel session",[cols===42?"Sesión ASEN · solo lectur":"Sesión ASEN · solo lectura","Modelo elegido"]);
 await step("17-ajustes","Ajustes","/asen-customize",["Ajustes · Apariencia","Posición del panel"]);
 await step("18-memoria","Memoria","/asen-memory",["Datos · solo lectura","Memoria del proyecto","Tab Sección"]);
 await step("19-historial","Historial","/asen-history",["Datos · solo lectura","Historial del proyecto","Tab Sección"]);
 await step("20-uso","Uso","/asen-usage",["Datos · solo lectura","Uso de esta sesión Pi","Tab Sección"]);
 await step("21-paleta","Paleta de comandos","/asen-palette",["Paleta de comandos","› Buscar","No ejecuta"]);
 assert.equal(git("rev-parse","HEAD"),head);assert.equal(git("status","--porcelain=v1"),initialGit);
 assert.equal(readFileSync(doc,"utf8"),change);
 assert.equal(readFileSync(join(state,"profiles.json"),"utf8"),profiles);
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill},shutdownFile:stop});
 assert.equal(readFileSync(receipt,"utf8"),"0");
 writeFileSync(join(destination,"manifest.json"),JSON.stringify({sha,pi:pi.version,platform:process.platform,modelCalls:0,pages,missing},null,2)+"\n");
 console.log(JSON.stringify({sha,captured:pages.length,missing:missing.map(m=>m.id),modelCalls:0}));
 if(missing.length)process.exitCode=2;
}finally{kill();await rm(lab,{recursive:true,force:true,maxRetries:5,retryDelay:120});}
