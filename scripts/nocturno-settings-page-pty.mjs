import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {readdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [host,...extras]=process.argv.slice(2);
assert.ok(host&&!extras.length,"Uso: nocturno-settings-page-pty.mjs <anfitrión instalado>");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");

const dir=realpathSync.native(mkdtempSync(join(tmpdir(),"asen-pty-ajustes-")));
const project=join(dir,"proyecto-ajustes"),home=join(dir,"home"),piHome=join(home,"pi"),probe=join(dir,"probe.ts");
const state=join(home,".asen"),settings=join(piHome,"settings.json"),layout=join(state,"t11-layout.json"),chrome=join(state,"t11-chrome.json");
const ready=join(dir,"ready"),draftPath=join(dir,"draft"),shutdown=join(dir,"quit"),receipt=join(dir,"receipt"),frame=createPtyScreen(105,32);
let child,exit,exitCode=1,screen="";
const events=[];
const stopOwnedChild=()=>{if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch{/* Sólo el PID efímero. */}};
try{
 mkdirSync(project);mkdirSync(piHome,{recursive:true});mkdirSync(state);
 const settingsBytes=JSON.stringify({quietStartup:true})+"\n";
 const chromeBytes=JSON.stringify({schema:1,header:"top",surface:"transparent",footer:"panel"});
 writeFileSync(settings,settingsBytes);writeFileSync(chrome,chromeBytes);
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
  PI_CODING_AGENT_DIR:piHome,ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor",
  GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(home,"gitconfig")};
 const git=(...args)=>execFileSync("git",["--no-optional-locks","-C",project,...args],{env,encoding:"utf8",timeout:10_000}).trim();
 git("init","-q","-b","ejemplo");writeFileSync(join(project,"README.md"),"Proyecto de ejemplo.\n");
 git("add","README.md");git("-c","user.name=ASEN Demo","-c","user.email=demo@example.invalid","commit","-qm","Proyecto de ejemplo");
 const head=git("rev-parse","HEAD");
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
export default function(pi){
 let calls=0,timer,foreignDisposals=0;
 function deny(){calls++;throw Error("La prueba de Ajustes no admite modelos");}
 pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
 pi.on("session_start",(_event,ctx)=>{
  clearInterval(timer);let previous;
  timer=setInterval(()=>{
   if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();return;}
   const next=ctx.ui.getEditorText();
   if(next!==previous){previous=next;writeFileSync(${JSON.stringify(draftPath)},JSON.stringify(next));}
  },60);
  writeFileSync(${JSON.stringify(ready)},"ready");
 });
 pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},JSON.stringify({calls,foreignDisposals}));});
 pi.registerCommand("nocturno-prueba-retirar-cabecera",{handler:async(args,ctx)=>{
  if(args==="externa")ctx.ui.setFooter(()=>({render:()=>["Pie externo observado"],invalidate(){},dispose(){foreignDisposals++;}}));
  ctx.ui.setHeader(undefined);
 }});
}`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi),
  "--no-extensions","--extension",join(modules,"asen","extensions","asen.ts"),"--extension",probe,
  "--no-skills","--no-builtin-tools","--tui-mode","fullscreen","--provider","openai","--model","gpt-4o"],
  {cwd:project,env,cols:105,rows:32,name:"xterm-256color"});
 child.onData(chunk=>{screen+=chunk;frame.feed(chunk);});child.onExit(value=>{exit=value;});
 const wait=async(test,message,deadline=12_000)=>{
  const until=Date.now()+deadline;
  while(Date.now()<until){if(test())return;if(exit)break;await delay(60);}
  assert.fail(message+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 const draft=async expected=>wait(()=>{
  try{return JSON.parse(readFileSync(draftPath,"utf8"))===expected;}catch{return false;}
 },"El editor no recuperó el foco");
 const choose=(button,x,y,end)=>child.write("\x1b[<"+button+";"+x+";"+y+end);
 const click=async point=>{choose(0,point.x+1,point.y,"M");await delay(80);choose(0,point.x+1,point.y,"m");};
 const hasNative=()=>/\/128k \(auto\)/u.test(frame.lines().slice(-5).join("\n"));
 await wait(()=>existsSync(ready)&&frame.find("› Mensaje")&&frame.find("Orquestador")?.y===1&&!hasNative(),"No inició ASEN con el pie trasladado",20_000);
 const settingsBefore=readFileSync(settings,"utf8"); // Pi puede registrar su versión al arrancar.
 child.write("/asen-customize\r");
 await wait(()=>frame.find("Ajustes · Apariencia")?.y===1&&frame.find("Posición del panel")&&frame.find("Intro Abrir")?.y===32,
  "No se abrió Ajustes a pantalla completa desde el comando real");
 assert.ok(!frame.find("› Mensaje")&&!frame.find("PI Shell"),"No se cubrió toda la conversación");
 if(process.env.ASEN_VISUAL_CAPTURE_DIR)writeFileSync(join(process.env.ASEN_VISUAL_CAPTURE_DIR,"ajustes-105x32.ansi"),screen);
 events.push("ajustes-a-pantalla-completa-105");
 const compact=frame.mark();
 frame.resize(58,26);child.resize(58,26);
 await wait(()=>frame.find("Intro Abrir",compact)?.y===26&&frame.find("Ajustes · Apariencia"),"Ajustes no se reajustó a 58");
 assert.ok(!frame.find("› Mensaje"));
 for(let i=0;i<2;i++){child.write("\x1b[B");await delay(60);}
 await wait(()=>frame.find("› Densidad del panel"),"El teclado no alcanzó Densidad");
 child.write("\r");
 await wait(()=>frame.find("Compacta")&&frame.find("Intro Revisar"),"Densidad no mostró sus opciones");
 const point=frame.find("Compacta");
 choose(0,point.x+1,point.y,"M");await delay(170);
 assert.ok(!frame.find("Guardar cambio")&&!existsSync(layout),"Una pulsación no debe confirmar ni guardar");
 choose(0,point.x+1,point.y,"m");
 await wait(()=>frame.find("Guardar cambio")&&frame.find("Cómoda → Compacta"),"El clic no abrió la confirmación");
 assert.ok(!existsSync(layout),"Elegir Compacta no autoriza guardar");
 child.write("\x1b");
 await wait(()=>frame.find("Intro Revisar")&&!frame.find("Guardar cambio"),"Esc no canceló la confirmación");
 assert.ok(!existsSync(layout));
 await click(frame.find("Compacta"));
 await wait(()=>frame.find("Guardar cambio"),"No se volvió a abrir la confirmación");
 child.write("\r");
 await wait(()=>existsSync(layout)&&frame.find("Densidad del panel: Compacta")&&frame.find("guardado"),
  "Confirmar no guardó la densidad visual");
 assert.deepEqual(JSON.parse(readFileSync(layout,"utf8")),{schema:1,position:"auto",density:"compact"});
 assert.equal(readFileSync(chrome,"utf8"),chromeBytes);
 assert.equal(readFileSync(settings,"utf8"),settingsBefore);
 if(process.env.ASEN_VISUAL_CAPTURE_DIR)writeFileSync(join(process.env.ASEN_VISUAL_CAPTURE_DIR,"ajustes-58x26-guardado.ansi"),screen);
 events.push("teclado-clic-cancelar-y-guardar-58");
 const layoutBeforeDoctor=readFileSync(layout,"utf8");
 await wait(()=>frame.find("Diagnosticar"),"Ajustes no muestra el diagnóstico explícito");
 const doctor=frame.find("Diagnosticar");
 choose(0,doctor.x+1,doctor.y,"M");await delay(170);
 assert.ok(!frame.find("Ajustes · Diagnóstico"),"Presionar no abre el diagnóstico");
 choose(0,doctor.x+1,doctor.y,"m");
 await wait(()=>frame.find("Ajustes · Diagnóstico")&&frame.find("Identificación de Pi: Correcto")&&frame.find("Registro de skills observado: Aviso"),
  "Diagnosticar no mostró los estados locales observados");
 frame.resize(42,15);child.resize(42,15);
 await wait(()=>frame.find("Registro de skills observado: Aviso"),"Diagnóstico no se reajustó a 42");
 assert.equal(readFileSync(layout,"utf8"),layoutBeforeDoctor);assert.equal(readFileSync(chrome,"utf8"),chromeBytes);
 assert.equal(readFileSync(settings,"utf8"),settingsBefore);
 child.write("\x1b");await wait(()=>frame.find("Ajustes · Apariencia")&&!frame.find("Ajustes · Diagnóstico"),"Esc no devolvió Ajustes");
 frame.resize(58,26);child.resize(58,26);
 events.push("diagnostico-local-solo-lectura-raton-58-y-42");
 child.write("\x1b");
 await wait(()=>frame.find("› Mensaje")&&!frame.find("Ajustes · Apariencia"),"Esc no devolvió el editor");
 child.write("Vuelve el foco");await draft("Vuelve el foco");
 child.write("\x01");child.write("\x0b");await draft("");
 const preferences=async()=>await Promise.all((await readdir(state,{withFileTypes:true}))
  .filter(entry=>entry.isFile()).sort((a,b)=>a.name.localeCompare(b.name))
  .map(entry=>[entry.name,readFileSync(join(state,entry.name),"utf8")]));
 const beforeChoices=await preferences();
 const enterSettings=async()=>{
  child.write("/asen-customize\r");
  await wait(()=>frame.find("Ajustes · Apariencia")&&!frame.find("› Mensaje"),"No se pudo reabrir Ajustes");
 };
 await enterSettings();
 await wait(()=>frame.find("Estilo de respuesta"),"Ajustes no muestra Estilo de respuesta");
 await click(frame.find("Estilo de respuesta"));
 await wait(()=>frame.find("Sencillo · Lo esencial sin jerga")&&frame.find("Intro Revisar"),"La selección no explica el estilo antes de elegir");
 await click(frame.find("Sencillo · Lo esencial sin jerga"));
 await wait(()=>frame.find("Guardar cambio"),"El estilo no solicitó confirmación antes de guardar");
 child.write("\x1b");await wait(()=>frame.find("Intro Revisar"),"No se canceló el cambio de estilo");
 child.write("\x1b");await wait(()=>frame.find("Ajustes · Apariencia"),"El estilo no volvió a Ajustes");
 await wait(()=>frame.find("Permisos de la sesión"),"Ajustes no muestra el acceso a Permisos");
 await click(frame.find("Permisos de la sesión"));
 await wait(()=>frame.find("Permisos · Sesión")&&frame.find("Actual: Normal"),"No abrió Permisos desde Ajustes");
 const beforePermissionResize=frame.mark();
 frame.resize(42,18);child.resize(42,18);
 await wait(()=>frame.find("Super YOLO",beforePermissionResize)&&!frame.find("› Mensaje"),"No se adaptó Permisos a 42 columnas");
 for(let i=0;i<2;i++){child.write("\x1b[B");await delay(90);}
 child.write("\r");
 await wait(()=>frame.find("Normal → YOLO")&&frame.find("› Cancelar")&&frame.find("Aplicar a esta sesión"),
  "Permisos no mostró alcance y cancelación predeterminada");
 child.write("\x1b[B");
 await wait(()=>frame.find("› Aplicar a esta sesión"),"El teclado no alcanzó Aplicar");
 const markShort=frame.mark();
 frame.resize(32,8);child.resize(32,8);
 await wait(()=>frame.find("Permisos · Confirmar",markShort)&&frame.find("[Esc]",markShort)&&
  frame.find("Amplía para leer y confirmar",markShort)&&!frame.find("Aplicar a esta sesión"),"Permisos no bloqueó un aviso que no cabe");
 if(process.env.ASEN_VISUAL_CAPTURE_DIR)writeFileSync(join(process.env.ASEN_VISUAL_CAPTURE_DIR,"permisos-32x8-bloqueado.ansi"),screen);
 child.write("\r");
 await delay(120);
 assert.ok(frame.find("Amplía para leer y confirmar")&&!frame.find("› Mensaje"),"Intro salió del bloqueo por tamaño");
 const recoveredPermissionFrame=frame.mark();
 frame.resize(42,18);child.resize(42,18);
 await wait(()=>frame.find("› Cancelar",recoveredPermissionFrame)&&frame.find("Aplicar a esta sesión"),"Al volver a caber, Permisos no recuperó Cancelar");
 if(process.env.ASEN_VISUAL_CAPTURE_DIR)writeFileSync(join(process.env.ASEN_VISUAL_CAPTURE_DIR,"permisos-42x18-cancelar.ansi"),screen);
 child.write("\x1b");
 // Esc en la confirmación puede volver al selector, nunca aplicar el cambio.
 await wait(()=>!frame.find("Aplicar a esta sesión")&&(frame.find("Permisos · Sesión")||frame.find("› Mensaje")),"Esc no cerró la confirmación");
 if(frame.find("Permisos · Sesión"))child.write("\x1b");
 await wait(()=>frame.find("› Mensaje")&&!frame.find("Permisos · Sesión"),"Permisos no devolvió el editor");
 frame.resize(58,26);child.resize(58,26);
 child.write("/asen-mode status\r");
 await wait(()=>frame.find('"session": "normal"')&&frame.find('"savedDefault": "normal"'),"Cancelar alteró los permisos");
 child.write("borrador!$");await draft("borrador!$");
 child.write("\x1b[D");child.write("?");await draft("borrador!?$");
 child.write("\x01");child.write("\x0b");await draft("");
 assert.deepEqual(await preferences(),beforeChoices);
 assert.equal(readFileSync(settings,"utf8"),settingsBefore);
 events.push("estilo-explica-opciones-y-cancela","permisos-desde-ajustes-cancela-a-42-sin-escrituras","permisos-oculto-a-32-vuelve-a-cancelar");
 const history=join(state,"history.json");
 const entry={id:"propio",sessionId:"prueba",projectId:realpathSync.native(project),text:"PRIVADO-FIXTURE-NO-MOSTRAR",
  createdAt:"2026-12-10T12:00:00.000Z",redacted:true};
 const historyBytes=JSON.stringify({schema:"asen.history/v1",revision:1,policy:{enabled:false,maxEntries:20},
  entries:[entry,{...entry,id:"ajeno",projectId:"proyecto-ajeno"}],tombstones:[]});
 writeFileSync(history,historyBytes,{mode:0o600});
 child.write("/asen-history\r");
 await wait(()=>frame.find("Datos · solo lectura")&&frame.find("[Historial]")&&frame.find("1 entrada · captura desactivada"),
  "Datos no mostró sólo el contador del proyecto propio");
 assert.ok(!frame.find("› Mensaje")&&!frame.find("PRIVADO-FIXTURE"));
 child.write("\r");
 await wait(()=>frame.find("Entradas guardadas: 1")&&frame.find("Límite de retención: 20"),"Historial no mostró metadatos");
 child.write("\t");
 await wait(()=>frame.find("[Memoria]"),"Datos no cambió a Memoria");
 child.write("\t");
 await wait(()=>frame.find("[Uso]"),"Datos no cambió a Uso");
 assert.ok(!frame.find("PRIVADO-FIXTURE"));
 child.write("\x1b");await wait(()=>frame.find("› Mensaje"),"Datos no devolvió el editor");
 for(const [command,label] of [["asen-memory","[Memoria]"],["asen-usage","[Uso]"]]){
  child.write("/"+command+"\r");
  await wait(()=>frame.find("Datos · solo lectura")&&frame.find(label),"No abre la pestaña desde /"+command);
  child.write("\x1b");await wait(()=>frame.find("› Mensaje"),"Datos perdió el foco desde /"+command);
 }
 assert.equal(readFileSync(history,"utf8"),historyBytes);
 events.push("datos-privados-no-salen-del-almacen");
 child.write("/nocturno-prueba-retirar-cabecera\r");
 await wait(()=>hasNative(),"Retirar la cabecera ASEN no devolvió el pie nativo");
 events.push("retirar-cabecera-devuelve-pie-propio");
 child.write("/new\r");
 await wait(()=>frame.find("New session started")&&frame.find("Orquestador")&&!hasNative(),"La sesión nueva no volvió a vincular el pie");
 child.write("/nocturno-prueba-retirar-cabecera externa\r");
 await wait(()=>frame.find("Pie externo observado")&&!hasNative(),"Retirar cabecera sobreescribió el pie de terceros");
 events.push("retirar-cabecera-preserva-pie-ajeno");
 assert.equal(git("rev-parse","HEAD"),head);assert.equal(git("status","--porcelain=v1"),"");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:shutdown});
 const report=JSON.parse(readFileSync(receipt,"utf8"));
 assert.equal(report.calls,0);exitCode=0;
}catch(error){console.error("Ajustes Nocturno",events,frame.lines().filter(line=>line.trim()).slice(-32));console.error(error);}
finally{
 if(child&&!exit)stopOwnedChild();
 try{
  const cleanup=await Promise.race([rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
   delay(3500,false,{ref:false})]);
  if(!cleanup)throw Error("La limpieza excedió 3500 ms");
 }catch(error){exitCode=1;console.error("Falló la limpieza",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,events,modelCalls:0}));
await Promise.race([Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),delay(1000)]);
process.exit(exitCode);
