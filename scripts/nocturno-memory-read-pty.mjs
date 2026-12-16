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
assert.ok(host&&!extras.length,"Uso: nocturno-memory-read-pty.mjs <anfitrión instalado>");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const asen=join(modules,"asen"),pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");
const packagedSource=execFileSync("git",["-C",repo,"ls-files","-z","--","src/","extensions/","themes/","skills/"],{encoding:"utf8",timeout:10_000}).split("\0").filter(Boolean);
assert.ok(packagedSource.includes("extensions/asen.ts")&&packagedSource.includes("src/memory/sqlite-store.ts"));
for(const name of packagedSource)assert.ok(readFileSync(join(asen,name)).equals(readFileSync(join(repo,name))),`El paquete instalado difiere del candidato en ${name}`);


const dir=mkdtempSync(join(tmpdir(),"asen-pty-memoria-")),cols=110,rows=32;
const project=join(dir,"consultas"),home=join(dir,"home"),piHome=join(home,"pi"),state=join(home,".asen");
const probe=join(dir,"probe.ts"),ready=join(dir,"ready"),seeded=join(dir,"seeded"),shutdown=join(dir,"quit"),receipt=join(dir,"receipt");
const frame=createPtyScreen(cols,rows),commands=[];
const quitAt=Date.now()+80_000;
const captureDir=process.env.ASEN_MEMORY_CAPTURE_DIR;
let child,exit,exitCode=1,ansi="";
const capture=(name)=>{if(captureDir)writeFileSync(join(captureDir,name+".ansi"),ansi,{mode:0o600});};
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
 const storeUrl=pathToFileURL(join(asen,"src","memory","sqlite-store.ts")).href;
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
import {realpath} from "node:fs/promises";
import {join} from "node:path";
import {SqliteMemoryStore} from ${JSON.stringify(storeUrl)};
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
   const projectId=await realpath(ctx.cwd),sessionId="banco-pi";
   const state=${JSON.stringify(state)};
   const store=new SqliteMemoryStore(join(state,"memory.db"));
   try{
    store.registerSession(projectId,sessionId);
    store.importProject({version:1,projectId,relations:[],summaries:[],observations:[{
     id:"recuerdo-pty",projectId,sessionId,kind:"decision",title:"Granate · Regla de guardia",scope:"project",
     content:[
      "Granate encabeza la nota.",
      "",
      "DECISIÓN",
      "La guardia comienza a las 08:15, hora local del equipo.",
      "Antes de confirmar el horario, consulta el calendario de turnos.",
      "",
      "EXCEPCIONES",
      "Si hay festivo, consulta el relevo. No des por válida la última semana.",
      "Si el calendario no está disponible, marca el horario como provisional.",
      "",
      "POR QUÉ SE GUARDÓ",
      "Evita confundir el horario habitual con la cobertura provisional.",
      "",
      "Este recuerdo de ejemplo pertenece sólo al proyecto de la prueba.",
      "",
      "ANEXO DE PRUEBA DE PAGINACIÓN",
      "Anexo con texto neutro. ".repeat(86),
      "Código final: ZULU-731.",
     ].join("\\n"),
     createdAt:"2026-01-03T00:00:00.000Z",
    }]});
    store.registerSession("proyecto-ajeno","ajena");
    store.addObservation({projectId:"proyecto-ajeno",sessionId:"ajena",
     kind:"decision",title:"Granate ajeno",content:"No mostrar este ID en el host.",scope:"project"});
   }finally{store.close();}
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
 child.onData(chunk=>{frame.feed(chunk);if(captureDir){ansi+=chunk;assert.ok(ansi.length<2_000_000);}});child.onExit(value=>{exit=value;});
 const wait=async(test,message,deadline=8000)=>{
  const until=Math.min(quitAt,Date.now()+deadline);
  while(Date.now()<until){if(test())return;if(exit)break;await delay(60);}
  assert.fail(message+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 await wait(()=>existsSync(ready)&&frame.find("› Mensaje"),"No inició Pi en Nocturno",20_000);
 child.write("/nocturno-prueba-sembrar\r");
 await wait(()=>existsSync(seeded),"No se sembró el diario del fixture");
 // SHM contiene marcas de lectores WAL y cambia incluso en consultas.
 // El DB, WAL y demás diarios deben conservar sus bytes.
 const snapshot=()=>leaf([...contents(state).filter(file=>file!==join(state,"memory.db-shm")),join(piHome,"settings.json")]);
 const before=snapshot();
 const expect=async(value,notice)=>wait(()=>frame.find(value),notice);
 child.write("/asen-memory\r");
 await expect("Buscar recuerdos","No se abrió Datos · Memoria");
 capture("01-datos-memoria");
 child.write("\x1b[B");
 child.write("\r");
 await expect("Buscar en la memoria del proyecto","La acción de Datos no abrió el editor de búsqueda");
 child.write("granate");
 child.write("\r");
 await expect("1 coincidencia","No se vio la lista acotada del proyecto");
 assert.equal(frame.find("Granate ajeno"),undefined);
 capture("02-resultados-memoria");
 child.write("\r");
 await expect("Granate encabeza la nota.","No se abrió la nota elegida");
 assert.equal(frame.find("ZULU-731"),undefined,"La primera página no puede exceder su cota");
 await expect("Intro · Siguiente","No hay navegación directa a la siguiente página");
 capture("03-recuerdo-abierto");
 child.write("\r");
 await expect("ZULU-731.","No se leyó el final de la nota en la segunda página");
 child.write("\x1b");await expect("1 coincidencia","Esc no devolvió a los resultados");
 const click=async(label)=>{
  const at=frame.find(label);assert.ok(at);
  const x=at.x+1,y=at.y;
  child.write(`\x1b[<0;${x};${y}M`);await delay(80);
  child.write(`\x1b[<0;${x};${y}m`);
 };
 await click("Granate · Regla de guardia");
 await expect("Granate encabeza la nota.","El clic real no abrió el recuerdo");
 await click("Siguiente");
 await expect("ZULU-731.","El clic real no abrió la página siguiente");
 child.write("\x1b");await expect("1 coincidencia","No volvió al índice de memoria");
 child.write("\x1b");await wait(()=>!frame.find("Memoria · Buscar")&&frame.find("› Mensaje"),"No volvió al compositor tras el clic");
 commands.push("Datos > buscar > abrir > leer página siguiente");
 assert.deepEqual(snapshot(),before,"Las consultas no deben persistir ni modificar preferencias o diarios");
 assert.equal(git("rev-parse","HEAD"),head);assert.equal(git("status","--porcelain=v1"),"");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:shutdown});
 assert.deepEqual(JSON.parse(readFileSync(receipt,"utf8")),{calls:0,unintended:0});
 exitCode=0;
}catch(error){console.error("Memoria Nocturno",commands,frame.lines().filter(line=>line.trim()).slice(-40));console.error(error);}
finally{
 if(child&&!exit)stopOwnedChild();
 try{
  const cleanup=await Promise.race([rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
   delay(3500,false,{ref:false})]);
  if(!cleanup)throw Error("La limpieza excedió 3500 ms");
 }catch(error){exitCode=1;console.error("Falló la limpieza",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,
 dimensions:{cols,rows},commands,keyboardAndMouse:true,modelCalls:0,paletteDispatches:0,gitUnchanged:true,persistenceUnchanged:true}));
await Promise.race([Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),delay(1000)]);
process.exit(exitCode);
