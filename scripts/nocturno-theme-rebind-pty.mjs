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

const [piPath,asenPath,...extra]=process.argv.slice(2);
assert.ok(piPath&&asenPath&&!extra.length,"Uso: nocturno-theme-rebind-pty.mjs <paquete-Pi-1.8.0> <paquete-ASEN>");
const expected=process.env.ASEN_EXPECTED_SHA;
let head=null;
if(expected!==undefined){
 assert.match(expected,/^[a-f0-9]{40}$/u);
 const repo=fileURLToPath(new URL("../",import.meta.url));
 head=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
 assert.equal(head,expected);
 execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});
}
const pi=resolve(piPath),asen=resolve(asenPath);
const palette=JSON.parse(readFileSync(join(asen,"themes","ASEN-Nocturno.json"),"utf8"));
const accentHex=palette.vars[palette.colors.accent];
assert.match(accentHex,/^#[a-fA-F0-9]{6}$/u);
const accentAnsi="\u001b[38;2;"+accentHex.slice(1).match(/../gu).map(byte=>parseInt(byte,16)).join(";")+"m";
const metadata=JSON.parse(readFileSync(join(pi,"package.json"),"utf8"));
assert.equal(metadata.version,"1.8.0");
const cli=join(pi,metadata.bin.pi);
const {SessionManager}=await import(pathToFileURL(join(pi,metadata.exports["."].import)).href);
const strip=text=>text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu,"").replace(/\x1b\][^\x07]*\x07/gu,"");
prepareDarwinPtyHelper();
const pty=await import("node-pty");
const stopAt=Date.now()+95_000,receipts=[]; // El proceso padre puede imponer un límite adicional.
let exitCode=0;

for(const scenario of [
 {name:"implícito",expected:"ASEN-Nocturno"},
 {name:"Sistema explícito",setting:"system",expected:"system"},
 {name:"--use-theme",flag:"system",expected:"system"},
]){
 const root=mkdtempSync(join(tmpdir(),"asen-nocturno-rebind-"));
 const project=join(root,"project"),agent=join(root,"pi"),settings=join(agent,"settings.json");
 const observed=join(root,"observed.jsonl"),probe=join(root,"probe.ts"),shutdown=join(root,"shutdown");
 let child,exit,screen="";
 const frame=createPtyScreen(130,30);
 const stopOwnedChild=()=>{
  // El cierre síncrono de node-pty puede bloquear ConPTY. Sólo terminar el
  // proceso propio del fixture, exclusivamente tras fallo de la prueba.
  if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch(error){
   if(error?.code!=="ESRCH")console.error("No se pudo detener el Pi del fixture:",error?.code);
  }
 };
 try{
  mkdirSync(project);mkdirSync(agent);
  const preference={quietStartup:true,...(scenario.setting===undefined?{}:{theme:scenario.setting})};
  writeFileSync(settings,JSON.stringify(preference)+"\n");
  const seed=SessionManager.create(project,join(root,"sessions"));
  const userText="Conversación de ejemplo.\n\n- Primera línea: café.\n- Segunda línea: revisión.";
  const resultText=[
   "**Resultado de la revisión.**","",
   "| Acción | Estado | Pruebas | Motivo |","|---|---|---:|---|",
   "| Instalación Windows | Bloqueada | — | Falta una verificación de la ruta anterior |",
   "","No se han modificado archivos.",
  ].join("\n");
  const now=Date.now();
  const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,
   cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
  seed.appendMessage({role:"user",content:userText,timestamp:now});
  seed.appendMessage({role:"assistant",content:[{type:"text",text:resultText}],api:"openai-completions",
   provider:"openai",model:"gpt-4o",stopReason:"stop",usage,timestamp:now+1});
  const sessionFile=seed.getSessionFile();
  assert.ok(sessionFile&&existsSync(sessionFile));
  const readMessages=()=>readFileSync(sessionFile,"utf8").trim().split("\n").flatMap(line=>{
   const row=JSON.parse(line);
   return row.type==="message"?[row.message]:[];
  });
  const originalMessages=readMessages();
  writeFileSync(probe,`import {appendFileSync,existsSync} from "node:fs";
export default function(pi){
 let timer,calls=0,reason;
 function record(ctx,phase){
  appendFileSync(${JSON.stringify(observed)},JSON.stringify({
   phase,reason,theme:ctx.ui.theme.name,accent:ctx.ui.theme.fg("accent","sonda"),
   preference:pi.getSettings().theme??null,calls,composer:typeof ctx.ui.getEditorComponent()==="function"
  })+"\\n");
 }
 function deny(){calls++;throw Error("La prueba de Nocturno no admite modelos");}
 pi.on("project_trust",()=>({trusted:"yes",remember:false}));
 pi.on("before_agent_start",deny);
 pi.on("before_provider_request",deny);
 pi.on("session_start",(event,ctx)=>{
  clearInterval(timer);reason=event.reason;record(ctx,"inicio");
  timer=setInterval(()=>{if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();}},60);
 });
 pi.on("session_shutdown",(_event,ctx)=>{clearInterval(timer);record(ctx,"cierre");});
 pi.registerShortcut("f9",{description:"Observar borrador del fixture",handler:async(ctx)=>{
  appendFileSync(${JSON.stringify(observed)},JSON.stringify({phase:"borrador",text:ctx.ui.getEditorText(),calls})+"\\n");
  ctx.ui.setEditorText("");
 }});
 pi.registerCommand("nocturno-prueba-leer",{handler:async(_args,ctx)=>record(ctx,"visible")});
 pi.registerCommand("nocturno-prueba-reabrir",{handler:async(_args,ctx)=>{await ctx.switchSession(${JSON.stringify(sessionFile)});}});
}`);
  const env={...createPiVerifierEnvironment(process.env),HOME:root,USERPROFILE:root,
   PI_CODING_AGENT_DIR:agent,ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor"};
  child=pty.spawn(process.execPath,[cli,"--no-extensions","--extension",join(asen,"extensions","asen.ts"),
   "--extension",probe,"--no-skills","--no-builtin-tools","--tui-mode","fullscreen","--provider","openai","--model","gpt-4o",
   ...(scenario.flag?["--use-theme",scenario.flag]:[])],{cwd:project,env,cols:130,rows:30,name:"xterm-256color"});
  child.onData(chunk=>{screen=(screen+chunk).slice(-200_000);frame.feed(chunk);});
  child.onExit(result=>{exit=result;});
  const wait=async(check,label)=>{
   const deadline=Math.min(stopAt,Date.now()+15_000);
   while(!exit&&Date.now()<deadline){const result=check();if(result)return result;await delay(60);}
   assert.fail(`${scenario.name}: ${label}${exit?` (Pi salió: ${JSON.stringify(exit)})`:""}`);
  };
  const rows=()=>{
   try{return readFileSync(observed,"utf8").trim().split("\n").filter(Boolean).map(line=>JSON.parse(line));}
   catch{return [];}
  };
  const visible=async reason=>{
   child.write("/nocturno-prueba-leer\r");
   const row=await wait(()=>rows().find(item=>item.phase==="visible"&&item.reason===reason),`No se observó el tema visible (${reason})`);
   assert.equal(row.theme,scenario.expected,`${scenario.name}: se perdió el tema visible tras ${reason}`);
   assert.equal(row.preference,scenario.setting??null,"La sonda no debe observar una preferencia escrita");
   assert.equal(row.calls,0);
   assert.equal(row.composer,scenario.expected==="ASEN-Nocturno",`Editor inesperado tras ${reason}`);
   if(scenario.expected==="ASEN-Nocturno")assert.ok(row.accent.includes(accentAnsi),row.accent);
  };
  try{await wait(()=>rows().some(row=>row.phase==="inicio"&&row.reason==="startup"),"No inició Pi");}
  catch(error){console.error("Pantalla del anfitrión al arrancar:",strip(screen).slice(-1800));throw error;}
  await delay(350);
  await visible("startup");
  child.write("/new\r");
  await wait(()=>strip(screen).includes("✓ New session started"),"Pi no completó /new");
  if(scenario.name==="implícito"){
   await wait(()=>frame.find("¿Qué quieres hacer?"),"No apareció la bienvenida de sesión nueva");
   const shrink=frame.mark();
   frame.resize(84,12);child.resize(84,12);
   await wait(()=>frame.find("› Mensaje",shrink)&&!frame.find("¿Qué quieres hacer?")&&!frame.find("/asen-commands"),
    "La bienvenida conservó filas al reducir la altura");
   const expand=frame.mark();
   frame.resize(130,30);child.resize(130,30);
   await wait(()=>frame.find("¿Qué quieres hacer?",expand)&&frame.find("/asen-commands"),
    "La bienvenida elegible no se reajustó al restaurar la altura");
  }
  await visible("new");
  child.write("/nocturno-prueba-reabrir\r");
  await wait(()=>strip(screen).includes("Resumed session"),"Pi no completó la reapertura");
  await visible("resume");
  const checkChat=async(after=0)=>{
   await wait(()=>frame.find("Resultado de la revisión.",after)&&frame.find("› Conversación de ejemplo.",after),
    "No se dibujó la conversación y su etiqueta tras el repintado");
   const visibleRows=frame.lines();
   const user=visibleRows.findIndex(line=>line.includes("› Conversación de ejemplo."));
   const reply=visibleRows.findIndex(line=>line.includes("Resultado de la revisión."));
   assert.ok(user>=0&&user<reply,"El marcador se coloca en la misma línea del mensaje humano");
   assert.ok(!visibleRows.some(line=>line.trim()==="Tú"),"No añadir una fila de autor");
   assert.ok(!visibleRows.some(line=>line.trim()==="ASEN"),"La respuesta no necesita etiqueta de autor");
  };
  await checkChat();
  assert.ok(frame.find("┌")&&frame.find("Instalación Windows"),"En ancho se conserva la tabla nativa");
  const beforeNarrowChat=frame.mark();
  // El tema externo mantiene una rejilla más alta; reservar filas para ver también el mensaje humano.
  const narrowRows=scenario.expected==="ASEN-Nocturno"?26:34;
  frame.resize(58,narrowRows);child.resize(58,narrowRows);
  await checkChat(beforeNarrowChat);
  if(scenario.expected==="ASEN-Nocturno"){
   await wait(()=>frame.find("Acción: Instalación Windows")&&frame.find("Estado: Bloqueada")&&frame.find("Pruebas: —"),
    "No se adaptó la tabla a la ficha estrecha");
   const short=frame.mark();frame.resize(42,26);child.resize(42,26);
   await wait(()=>frame.find("Acción: Instalación Windows",short)&&frame.find("ruta anterior"),
    "La ficha de 42 columnas no conservó la acción y su motivo");
   const again=frame.mark();frame.resize(130,30);child.resize(130,30);
   await wait(()=>frame.find("┌",again)&&frame.find("Instalación Windows")&&!frame.find("Acción: Instalación Windows"),
    "Al ampliar no volvió la tabla nativa");
   frame.resize(58,26);child.resize(58,26);
  }else assert.ok(!frame.find("Acción: Instalación Windows"),"El tema explícito conserva la tabla");

  child.write("\x1b[200~Borrador café 👩‍💻\nSegunda A B\x1b[201~");
  await wait(()=>strip(screen).includes("Segunda A B"),"No se dibujó el borrador multilínea");
  child.write("\x1b[D%");
  child.write("\x1b[20~");
  const draft=await wait(()=>rows().find(row=>row.phase==="borrador"),"Pi no entregó el borrador con su atajo");
  assert.deepEqual(draft,{phase:"borrador",text:"Borrador café 👩‍💻\nSegunda A %B",calls:0});
  assert.equal(strip(screen).includes("› Mensaje"),scenario.expected==="ASEN-Nocturno");
  if(scenario.name==="implícito"){
   child.write("/asen-integrations\r");
   await wait(()=>frame.find("Conexión: sin verificar")&&frame.find("Intro Abrir")&&!frame.find("› Mensaje"),
    "No se dibujó la portada de Integraciones a 58 columnas");
   const isolated=()=>{
    assert.ok(!frame.find("› Mensaje")&&!frame.find("Resultado de la revisión.")&&!frame.find("Conversación de ejemplo."),
     "Una página no debe mostrar el editor ni la conversación de fondo");
    assert.ok(frame.find("[Esc · Volver]")?.y===1&&frame.find("Integraciones")?.y===1);
   };
   isolated();
   assert.ok(!frame.find("• asen-panel"),"La portada no expone las filas del inventario");
   frame.resize(105,32);child.resize(105,32);
   const resized=frame.mark();
   await wait(()=>frame.find("[Esc · Volver]",resized)?.x===92,"La página no cubrió el terminal tras redimensionar");
   isolated();
   child.write("\x1b[B");await delay(60);
   child.write("\x1b[B");await delay(60);
   child.write("\r");
   await wait(()=>frame.find("Integraciones / Perfiles")&&frame.find("Ejecución real: sin verificar"),
    "No se dibujó el detalle de Perfiles a 105 columnas");
   isolated();
   child.write("\x1b");
   await wait(()=>frame.find("Intro Abrir"),"Esc no volvió a la portada");
   child.write("\x1b");
   await wait(()=>frame.find("› Mensaje"),"Esc no devolvió el editor de Pi");
   await checkChat();
   const beforeReview=frame.mark();
   child.write("/asen-panel review\r");
   await wait(()=>frame.find("Revisión · solo lectura",beforeReview)?.y===1&&frame.find("Pendientes locales:")&&
    frame.find("Esc Salir")?.y===32,"No se dibujó la página opaca de Revisión a 105 columnas");
   assert.ok(!frame.find("› Mensaje")&&!frame.find("Resultado de la revisión.")&&!frame.find("Conversación de ejemplo."),
    "Revisión no debe mostrar el editor ni la conversación de fondo");
   child.write("\x1b");
   await wait(()=>frame.find("› Mensaje"),"Esc no devolvió el editor de Pi desde Revisión");
   await checkChat();
   child.write("Vuelve el foco");
   child.write("\x1b[20~");
   const restored=await wait(()=>rows().filter(row=>row.phase==="borrador")[1],"Revisión no devolvió el foco al editor");
   assert.deepEqual(restored,{phase:"borrador",text:"Vuelve el foco",calls:0});
   // Cada alias abre la página existente, sin lanzar las acciones del plan.
   child.write("/asen-panel todos\r");
   await wait(()=>frame.find("Plan · solo lectura")?.y===1&&frame.find("Tareas locales")&&frame.find("Esc Salir")?.y===32,
    "No se dibujó Plan desde /asen-panel todos");
   assert.ok(!frame.find("› Mensaje")&&!frame.find("Resultado de la revisión."));
   child.write("\x1b");
   await wait(()=>frame.find("› Mensaje"),"Plan no devolvió el editor");
   child.write("/asen-panel jobs\r");
   await wait(()=>frame.find("Actividad · solo lectura")?.y===1&&frame.find("[Trabajos]")&&frame.find("Tab Sección")?.y===32,
    "No se dibujó Actividad desde /asen-panel jobs");
   assert.ok(!frame.find("› Mensaje")&&!frame.find("Conversación de ejemplo."));
   child.write("\t");
   await wait(()=>frame.find("[Agentes]"),"Tab no abrió Agentes en la misma página");
   const compact=frame.mark();
   frame.resize(58,26);child.resize(58,26);
   await wait(()=>frame.find("Tab Sección",compact)?.y===26&&frame.find("[Agentes]"),"Actividad perdió la pestaña al estrechar");
   assert.ok(!frame.find("› Mensaje")&&!frame.find("Resultado de la revisión."));
   child.write("\x1b");
   await wait(()=>frame.find("› Mensaje"),"Actividad no devolvió el editor");
   await checkChat(compact);

  }

  assert.ok(Date.now()<stopAt,"La prueba PTY excedió su plazo total");
  await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},
   shutdownFile:shutdown,timeoutMs:Math.min(15_000,Math.max(1,stopAt-Date.now()))});
  assert.ok(rows().some(row=>row.phase==="cierre"&&row.reason==="resume"&&row.calls===0));
  const final=JSON.parse(readFileSync(settings,"utf8"));
  assert.equal(final.theme,scenario.setting,"El tema se aplica sólo en memoria, no a settings.json");
  assert.equal(final.quietStartup,preference.quietStartup);
  assert.deepEqual(readMessages(),originalMessages,"El historial conserva contenido y rol originales");
  receipts.push({scen:scenario.name,head,pi:"1.8.0",tui:"fullscreen",
   observed:rows().filter(row=>row.phase==="visible").map(({reason,theme})=>[reason,theme]),
   draftWithUnicodeAndCursor:true,userAuthorLabelOnly:true,historyUnchanged:true,composerObserved:scenario.expected==="ASEN-Nocturno",
   ...(scenario.name==="implícito"?{assistantTableAdaptsToWidth:true,integrationCoverAt58AndProfileDetailAt105:true,noChatBehindIntegrationPage:true,reviewFullscreenAndFocusRestored:true,welcomeHeightReflows:true,planAndActivityFullscreen:true}:{}),modelCalls:0,result:"PASS"});
 }catch(error){
  exitCode=1;console.error(frame.lines().join("\n"));console.error(error);
 }finally{
  if(child&&!exit)stopOwnedChild();
  try{
   const cleaned=await Promise.race([
    rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
    delay(3500,false,{ref:false})
   ]);
   if(!cleaned)throw Error("La limpieza excedió 3500 ms");
  }catch(error){exitCode=1;console.error("No se limpió el fixture Nocturno:",error?.code??error?.message);}
 }
 if(exitCode!==0)break;
}

if(exitCode===0)for(const receipt of receipts)console.log(JSON.stringify(receipt));
await Promise.race([
 Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),
 delay(1000)
]);
process.exit(exitCode);
