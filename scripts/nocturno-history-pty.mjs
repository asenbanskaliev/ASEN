import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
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
assert.ok(host&&!extras.length,"Uso: nocturno-history-pty.mjs <anfitrión instalado>");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const asen=join(modules,"asen"),pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");
const packagedSource=execFileSync("git",["-C",repo,"ls-files","-z","--","src/","extensions/","themes/","skills/"],{encoding:"utf8",timeout:10_000}).split("\0").filter(Boolean);
assert.ok(packagedSource.includes("extensions/asen.ts")&&packagedSource.includes("src/runtime/lifecycle/history-command.ts"));
for(const name of packagedSource)assert.ok(readFileSync(join(asen,name)).equals(readFileSync(join(repo,name))),`El paquete instalado difiere del candidato en ${name}`);


// macOS entrega TMPDIR bajo /var, alias de /private/var; el lector privado
// rechaza ancestros enlazados. El fixture debe arrancar con su ruta física.
const dir=mkdtempSync(join(realpathSync(tmpdir()),"asen-pty-historial-")),cols=110,rows=32;
const project=join(dir,"consultas"),home=join(dir,"home"),piHome=join(home,"pi"),state=join(home,".asen");
const draftRequest=join(dir,"draft-request"),probe=join(dir,"probe.ts"),ready=join(dir,"ready"),seeded=join(dir,"seeded"),shutdown=join(dir,"quit"),receipt=join(dir,"receipt");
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
 const commandUrl=pathToFileURL(join(asen,"src","runtime","lifecycle","history-command.ts")).href;
 writeFileSync(probe,`import {existsSync,unlinkSync,writeFileSync} from "node:fs";
import {realpath} from "node:fs/promises";
import {join} from "node:path";
import {recordHistoryInput,runHistoryCommand} from ${JSON.stringify(commandUrl)};
export default function(pi){
 let calls=0,timer;
 const deny=()=>{calls++;throw Error("La prueba de Historial no admite modelos");};
 pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
 pi.on("session_start",(_event,ctx)=>{
  timer=setInterval(()=>{
   if(existsSync(${JSON.stringify(draftRequest)})){
    unlinkSync(${JSON.stringify(draftRequest)});
    ctx.ui.setEditorText("Borrador nuevo protegido");
   }
   if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();}
  },60);
  writeFileSync(${JSON.stringify(ready)},"ready");
 });
 pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},String(calls));});
 pi.registerCommand("nocturno-prueba-sembrar",{
  description:"Prepara datos efímeros para el oráculo.",
  handler:async(_args,ctx)=>{
   const projectId=await realpath(ctx.cwd),sessionId=ctx.sessionManager.getSessionId();
   const c={storePath:join(${JSON.stringify(state)},"history.json"),projectId,sessionId,hasUI:true,confirm:async()=>true};
   await runHistoryCommand("enable",c);
   await recordHistoryInput(c,"Granate · Ejemplo de horario de apoyo.\\nIncluye una segunda línea.");
   await recordHistoryInput({...c,projectId:"proyecto-ajeno"},"Granate ajeno no debe aparecer.");
   writeFileSync(${JSON.stringify(seeded)},"sembrado");
  }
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
 // SHM sólo conserva marcas efímeras de lectores WAL, igual que en prueba de Memoria.
 const snapshot=()=>leaf([...contents(state).filter(file=>file!==join(state,"memory.db-shm")),join(piHome,"settings.json")]);
 const before=snapshot();
 const expect=async(value,notice)=>wait(()=>frame.find(value),notice);
 const openHistory=async()=>{
  child.write("/asen-history\r");
  await expect("Buscar entradas del proyecto","No abrió Datos · Historial");
  child.write("\x1b[B\r");
  await expect("Buscar en Historial del proyecto","No abrió la búsqueda");
  child.write("granate\r");
  await expect("1 mostradas","No se vio la lista aislada del proyecto");
  assert.equal(frame.find("Granate ajeno"),undefined);
 };
 const click=async(label)=>{
  const at=frame.find(label);assert.ok(at);
  const x=at.x+1,y=at.y;
  child.write(`\x1b[<0;${x};${y}M`);await delay(80);
  child.write(`\x1b[<0;${x};${y}m`);
 };
 await openHistory();
 await click("Entrada 1");
 await expect("Granate · Ejemplo de horario","El clic real no abrió la vista previa");
 assert.equal(frame.find("Granate ajeno"),undefined);
 assert.ok(frame.find("Intro · Recuperar"),"No se mostró la acción explícita");
 child.write("\x1b");await expect("1 mostradas","Escape no volvió a resultados");
 child.write("\r");await expect("Intro · Recuperar","No volvió a la entrada por teclado");
 writeFileSync(draftRequest,"preparar");
 await wait(()=>!existsSync(draftRequest),"No se preparó el borrador protegido");
 child.write("\r");
 await expect("Borrador nuevo protegido","El borrador no sobrevivió al intento");
 await expect("el editor ya tiene un borrador","No se notificó la negativa segura");
 child.write("\x15");await wait(()=>!frame.find("Borrador nuevo protegido"),"No se limpió el borrador sintético");
 await openHistory();
 child.write("\r");await expect("Intro · Recuperar","No se abrió de nuevo la entrada");
 await click("Intro · Recuperar");
 await wait(()=>!frame.find("Historial · Vista previa")&&frame.find("› Mensaje")&&frame.find("Incluye una segunda línea."),"No se insertó el borrador en el editor");
 await expect("Entrada recuperada en el borrador, sin enviar.","No se observó el aviso de recuperación");
 commands.push("Datos > buscar > vista previa > recuperar");
 assert.deepEqual(snapshot(),before,"La consulta no debe mutar archivos");
 assert.equal(git("rev-parse","HEAD"),head);assert.equal(git("status","--porcelain=v1"),"");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:shutdown});
 assert.equal(readFileSync(receipt,"utf8"),"0");
 exitCode=0;
}catch(error){console.error("Historial Nocturno",commands,frame.lines().filter(line=>line.trim()).slice(-40));console.error(error);}
finally{
 if(child&&!exit)stopOwnedChild();
 try{
  const cleanup=await Promise.race([rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
   delay(3500,false,{ref:false})]);
  if(!cleanup)throw Error("La limpieza excedió 3500 ms");
 }catch(error){exitCode=1;console.error("Falló la limpieza",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,
 dimensions:{cols,rows},commands,keyboardAndMouse:true,modelCalls:0,gitUnchanged:true,persistenceUnchanged:true}));
await Promise.race([Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),delay(1000)]);
process.exit(exitCode);
