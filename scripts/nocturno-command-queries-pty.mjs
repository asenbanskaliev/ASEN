import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [host,...extras]=process.argv.slice(2);
assert.ok(host&&!extras.length,"Uso: nocturno-command-queries-pty.mjs <anfitrión instalado>");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const asen=join(modules,"asen"),pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");

const dir=mkdtempSync(join(tmpdir(),"asen-pty-consultas-")),cols=120,rows=42;
const project=join(dir,"consultas"),home=join(dir,"home"),piHome=join(home,"pi"),state=join(home,".asen");
const probe=join(dir,"probe.ts"),ready=join(dir,"ready"),seeded=join(dir,"seeded"),shutdown=join(dir,"quit"),receipt=join(dir,"receipt");
const frame=createPtyScreen(cols,rows),commands=[];
const quitAt=Date.now()+80_000;
let child,exit,exitCode=1;
const stopOwnedChild=()=>{if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch{/* Sólo el PID efímero. */}};
const leaf=files=>files.map(p=>[p,createHash("sha256").update(readFileSync(p)).digest("hex")]);
function contents(directory){
 if(!existsSync(directory))return [];
 const files=[];
 for(const entry of readdirSync(directory,{withFileTypes:true})){
  const path=join(directory,entry.name);
  if(entry.isDirectory())files.push(...contents(path));
  else if(entry.isFile())files.push(path);
  else throw Error("El estado del fixture contiene una entrada inesperada");
 }
 return files.sort();
}
try{
 mkdirSync(project);mkdirSync(piHome,{recursive:true});
 writeFileSync(join(piHome,"settings.json"),JSON.stringify({quietStartup:true})+"\n");
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
  PI_CODING_AGENT_DIR:piHome,ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor",
  GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(home,"gitconfig")};
 const git=(...args)=>execFileSync("git",["--no-optional-locks","-C",project,...args],{env,encoding:"utf8",timeout:10_000}).trim();
 git("init","-q","-b","ejemplo");writeFileSync(join(project,"README.md"),"Proyecto de ejemplo.\n");
 git("add","README.md");git("-c","user.name=ASEN Demo","-c","user.email=demo@example.invalid","commit","-qm","Proyecto de ejemplo");
 const head=git("rev-parse","HEAD");
 const storeUrl=pathToFileURL(join(asen,"src","runtime","lifecycle","todo-store.ts")).href;
 const agentStoreUrl=pathToFileURL(join(asen,"src","runtime","agents","agent-store.ts")).href;
 const agentJournalUrl=pathToFileURL(join(asen,"src","runtime","agents","agent-notification-journal.ts")).href;
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
import {realpath} from "node:fs/promises";
import {join} from "node:path";
import {SessionTodoStore} from ${JSON.stringify(storeUrl)};
import {PersistentAgentStore} from ${JSON.stringify(agentStoreUrl)};
import {AgentNotificationJournal} from ${JSON.stringify(agentJournalUrl)};
export default function(pi){
 let calls=0,unintended=0,timer;
 const deny=()=>{calls++;throw Error("La prueba de consultas no admite modelos");};
 pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
 pi.on("session_start",(_event,ctx)=>{
  timer=setInterval(()=>{if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();}},60);
  writeFileSync(${JSON.stringify(ready)},"ready");
 });
 pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},JSON.stringify({calls,unintended}));});
 pi.registerCommand("nocturno-prueba-sembrar",{
  description:"Prepara datos efímeros para los oráculos.",
  handler:async(_args,ctx)=>{
   const identity={sessionId:ctx.sessionManager.getSessionId(),projectId:await realpath(ctx.cwd)};
   const state=${JSON.stringify(state)};
   const store=await SessionTodoStore.openProjectScoped(join(state,"todos"),join(state,"todos.json"));
   const done=await store.add("Referencia archivada de prueba",identity);
   await store.update(done.taskId,identity,1,"running");await store.update(done.taskId,identity,2,"done");
   await store.add("Revisar el horario de prueba",identity);
   const cancelled=await store.add("No incluir esta tarea cancelada",identity);
   await store.update(cancelled.taskId,identity,1,"cancelled");
   await store.add("No divulgar tarea de otra sesión",{...identity,sessionId:"sesion-ajena"});
   const {store:agents}=await PersistentAgentStore.open(join(state,"agents.json"));
   const id="diario-prueba",agent={id,role:"explorer",prompt:"fixture terminal, no ejecutar",repository:identity.projectId,isolationKey:identity.sessionId};
   await agents.enqueue(agent,{kind:"user",id:"prueba"});
   await agents.failed(id,"agente efímero ya finalizado");
   const journal=new AgentNotificationJournal(join(state,"agent-notices.json"),()=>"2026-12-10T12:00:00.000Z");
   const own=await journal.record({...identity,id,state:"failed"});
   if(!await journal.claim(own.eventId,identity))throw Error("No se pudo preparar el aviso incierto");
   await journal.record({...identity,id,sessionId:"sesion-ajena",state:"completed"});
   writeFileSync(${JSON.stringify(seeded)},"sembrado");
  }
 });
 pi.registerCommand("aaa-nocturno-centinela",{
  description:"Una selección informativa de paleta no puede ejecutar este comando.",
  handler:()=>{unintended++;throw Error("La paleta despachó un comando");}
 });
}`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi),
  "--no-extensions","--extension",join(asen,"extensions","asen.ts"),"--extension",probe,
  "--no-skills","--no-builtin-tools","--tui-mode","fullscreen","--provider","openai","--model","gpt-4o"],
  {cwd:project,env,cols,rows,name:"xterm-256color"});
 child.onData(chunk=>frame.feed(chunk));child.onExit(value=>{exit=value;});
 const wait=async(test,message,deadline=8000)=>{
  const until=Math.min(quitAt,Date.now()+deadline);
  while(Date.now()<until){if(test())return;if(exit)break;await delay(60);}
  assert.fail(message+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 await wait(()=>existsSync(ready)&&frame.find("› Mensaje"),"No inició Pi en Nocturno",20_000);
 child.write("/nocturno-prueba-sembrar\r");
 await wait(()=>existsSync(seeded),"No se sembró el diario del fixture");
 const snapshot=()=>leaf([...contents(state),join(piHome,"settings.json")]);
 const before=snapshot();
 const query=async(command,visible,forbidden=[])=>{
  const mark=frame.mark();
  child.write(command+"\r");
  await wait(()=>visible.every(value=>frame.find(value,mark)),"No se vio la salida de "+command);
  for(const value of forbidden)assert.equal(frame.find(value,mark),undefined,"Salida inesperada de "+command);
  assert.ok(frame.find("› Mensaje"),"La notificación perdió el editor: "+command);
  commands.push(command);
 };
 await query("/asen-help asen-status",["/asen-status - Show bounded local ASEN status","This guide does not execute the command."]);
 await query("/asen-help zz-no-existe",['No exact registered command matches "zz-no-existe".']);
 await query("/asen-commands asen-help",['"name": "asen-help"','"implemented": true']);
 await query("/asen-status",["profile: default","workspace changes: 0","telemetry: disabled"]);
 await query("/asen-doctor",['"name": "pi-version"','"name": "telemetry-consent"']);
 await query("/asen-todos",["Revisar el horario de prueba","No incluir esta tarea cancelada"],
  ["No divulgar tarea de otra sesión","Referencia archivada de prueba"]);
 await query("/asen-todos history",["Referencia archivada de prueba"],["Revisar el horario de prueba","No divulgar tarea de otra sesión"]);
 await query("/asen-continue",["Pending work (no task was started)","unfinished tasks: 1","Revisar el horario de prueba"],
  ["No incluir esta tarea cancelada","No divulgar tarea de otra sesión","Referencia archivada de prueba"]);
 await query("/asen-banner",["no separate persisted preference is shipped"]);
 await query("/asen-presentation status",['"mode": "compact"']);
 await query("/asen-telemetry",["managed through asen-usage"]);
 await query("/asen",['"product": "ASEN"','"mode": "pi-native"']);
 await query("/asen-mode status",['"session": "normal"','"savedDefault": "normal"']);
 await query("/asen-language show",['"language":','/asen-language show']);
 await query("/asen-yolo status",['"session": "normal"','"boundary": "Primary-only mode']);
 await query("/asen-usage telemetry preview",["Local-only telemetry preview (nothing sent):"]);
 const page=async(command,title,markers,excluded=[])=>{
  child.write(command+"\r");
  await wait(()=>frame.find(title)&&markers.every(value=>frame.find(value))&&!frame.find("› Mensaje"),"No abrió la página de "+command);
  for(const label of excluded)assert.equal(frame.find(label),undefined,"Se mostró un aviso de otra sesión");
  child.write("\x1b");
  await wait(()=>!frame.find(title)&&frame.find("› Mensaje"),"La página no devolvió el editor: "+command);
  commands.push(command);
 };
 await page("/asen-stats --by-day","Uso · Estadísticas del proyecto",["Historial no disponible","No hay estadísticas disponibles"]);
 await page("/asen-flow-metrics","Uso · Flujo de agentes",["Conversación principal","Sin observar"]);
 await page("/asen-worktrees","Carpetas Git aisladas",["Cómo preparar un lote","No prepara carpetas"]);
 await page("/asen-worktrees review","Carpetas Git aisladas",["Vista previa de revisión","Cómo preparar un lote"]);
 await query("/asen-changes",["Current Git state (read-only; separate from session attribution):","— 0 changed"]);
 await query("/asen-agent-inspect agente-que-no-existe",["ASEN agent does not belong to this Pi session/project."]);
 for(let visit=0;visit<2;visit++){
  await page("/asen-agent-follow diario-prueba","Agentes · Diario",[
   "Últimos avisos","Estado del agente: Fallido","Aviso al Orquestador: entrega incierta",
   "No sabemos si Pi lo encoló.","No se reenvía automáticamente.",
  ],["Estado del agente: Terminado","Aviso al Orquestador: pendiente"]);
  assert.deepEqual(snapshot(),before,"Reabrir un aviso incierto no cambia el diario ni relanza el trabajo");
 }
 await query("/asen-job-inspect trabajo-que-no-existe",["ASEN job unavailable for this session/project."]);
 await query("/asen-research-probe",["Research probe is disabled by default;"]);

 const openPalette=async()=>{
  const mark=frame.mark();
  child.write("/asen-palette\r");
  await wait(()=>frame.find("› Buscar",mark),"No se abrió la paleta consultiva");
  await wait(()=>frame.find("Paleta de comandos",mark)?.y===1&&frame.find("› Buscar",mark)?.y===2&&
   frame.find("No ejecuta",mark)&&!frame.find("Orquestador")&&!frame.find("› Mensaje")&&!frame.find("PI Shell"),
   "La Paleta debe cubrir completamente el chat y el compositor");
 };
 await openPalette();
 child.write("aaa-nocturno-centinela");
 await wait(()=>frame.find("› aaa-nocturno-centinela")&&frame.find("/aaa-nocturno-centinela"),"La búsqueda no mostró el comando de prueba");
 child.write("\r");
 await wait(()=>frame.find("Nothing was executed.")&&!frame.find("› aaa-nocturno-centinela"),"La selección no entregó orientación manual");
 await openPalette();
 child.write("\x1b");
 await wait(()=>!frame.find("› Buscar")&&frame.find("› Mensaje"),"Escape no devolvió el editor desde la paleta");
 commands.push("/asen-palette");
 assert.deepEqual(snapshot(),before,"Las consultas no deben persistir ni modificar preferencias o diarios");
 assert.equal(git("rev-parse","HEAD"),head);assert.equal(git("status","--porcelain=v1"),"");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:shutdown});
 assert.deepEqual(JSON.parse(readFileSync(receipt,"utf8")),{calls:0,unintended:0});
 exitCode=0;
}catch(error){console.error("Consultas Nocturno",commands,frame.lines().filter(line=>line.trim()).slice(-40));console.error(error);}
finally{
 if(child&&!exit)stopOwnedChild();
 try{
  const cleanup=await Promise.race([rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
   delay(3500,false,{ref:false})]);
  if(!cleanup)throw Error("La limpieza excedió 3500 ms");
 }catch(error){exitCode=1;console.error("Falló la limpieza",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,
 commands,diaryVisits:2,modelCalls:0,paletteFullscreen:true,paletteDispatches:0,gitUnchanged:true,persistenceUnchanged:true}));
await Promise.race([Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),delay(1000)]);
process.exit(exitCode);
