import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [host,...extras]=process.argv.slice(2);
assert.ok(host&&!extras.length,"Uso: nocturno-changes-page-pty.mjs <anfitrión instalado>");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");
const root=mkdtempSync(join(tmpdir(),"asen-pty-changes-page-")),home=join(root,"home"),project=join(root,"repo"),linked=join(root,"tarea-activa");
const ready=join(root,"ready"),draft=join(root,"draft"),quit=join(root,"quit"),receipt=join(root,"receipt"),probe=join(root,"probe.ts");
const frame=createPtyScreen(160,36),events=[];
let child,exit,exitCode=1,screen="";
const capture=process.env.ASEN_CHANGES_CAPTURE_FILE;
const stopOwnedChild=()=>{if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch(error){
 if(error?.code!=="ESRCH")console.error("No se pudo detener el Pi del fixture:",error?.code);
}};
try{
 mkdirSync(home);mkdirSync(project);
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,TERM:"xterm-256color",
  PI_CODING_AGENT_DIR:join(home,"pi"),ASEN_NO_SKILL_REGISTRY:"1",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(home,"gitconfig")};
 const git=(...args)=>execFileSync("git",["-C",project,...args],{env,encoding:"utf8",timeout:10_000});
 git("init","-q");
 const sub=["src","directorio-con-un-nombre-muy-largo","nivel-interno"];
 const relative=[...sub,"seguimiento.txt"].join("/");
 mkdirSync(join(project,...sub),{recursive:true});
 const file=join(project,...sub,"seguimiento.txt");
 const original=Array.from({length:35},(_,i)=>i===0?"línea original":"contexto sin cambios "+(i+1));
 writeFileSync(file,original.join("\n")+"\n");git("add",relative);
 git("-c","user.name=ASEN","-c","user.email=fixture@example.invalid","commit","-qm","Base de laboratorio");
 const changed=[...original];changed[0]="línea nueva de auditoría";changed[24]="línea del segundo bloque";
 writeFileSync(file,changed.join("\n")+"\n");
 git("worktree","add","--detach","-q",linked,"HEAD");
 const linkedFile=join(linked,...sub,"seguimiento.txt");
 const linkedLines=[...original];linkedLines[0]="línea del worktree enlazado";writeFileSync(linkedFile,linkedLines.join("\n")+"\n");
 const gitState=()=>[git("rev-parse","HEAD"),git("status","--porcelain=v1"),git("diff","--binary"),readFileSync(file,"utf8"),
  git("-C",linked,"rev-parse","HEAD"),git("-C",linked,"status","--porcelain=v1"),git("-C",linked,"diff","--binary"),readFileSync(linkedFile,"utf8")];
 const before=gitState();
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
export default function(pi){
 let timer,calls=0;
 function deny(){calls++;throw Error("La prueba no admite llamar modelos");}
 pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
 pi.on("project_trust",()=>({trusted:"yes",remember:false}));
 pi.on("session_start",(_e,ctx)=>{
  let old;timer=setInterval(()=>{
   if(existsSync(${JSON.stringify(quit)})){clearInterval(timer);ctx.shutdown();return;}
   const value=ctx.ui.getEditorText();
   if(value!==old){old=value;writeFileSync(${JSON.stringify(draft)},JSON.stringify(value));}
  },60);
  writeFileSync(${JSON.stringify(ready)},"ready");
 });
 pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},String(calls));});
}`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi),
  "--no-extensions","--extension",join(modules,"asen","extensions","asen.ts"),"--extension",probe,
  "--no-skills","--no-builtin-tools","--tui-mode","fullscreen","--provider","openai","--model","gpt-4o"],
  {cwd:project,env,cols:160,rows:36,name:"xterm-256color"});
 child.onData(chunk=>{if(capture)screen+=chunk;frame.feed(chunk);});child.onExit(value=>{exit=value;});
 const wait=async(test,label,timeout=10_000)=>{
  const deadline=Date.now()+timeout;
  while(!exit&&Date.now()<deadline){const result=test();if(result)return result;await delay(60);}
  assert.fail(label+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 const draftIs=expect=>wait(()=>{try{return JSON.parse(readFileSync(draft,"utf8"))===expect;}catch{return false;}},"No se conservó el borrador "+expect);
 const key=async(input,marker)=>{const at=frame.mark();child.write(input);return wait(()=>frame.find(marker,at),"No apareció «"+marker+"»");};
 await wait(()=>existsSync(ready),"Pi no llegó a session_start",20_000);
 await delay(350);child.write("borrador-ASEN$");await draftIs("borrador-ASEN$");child.write("\x1b[D");await delay(90);
 await key("\x1bw","Panel · TODOS");
 for(const section of ["JOBS","AGENTS","CHANGES"])await key("\t","Panel · "+section);
 await key("\r","Cambios · solo lectura");
 await wait(()=>frame.find("Tab cambiar foco")?.y===36&&!frame.find("borrador-ASEN$")&&!frame.find("› Mensaje")&&!frame.find("PI Shell"),
  "La capa completa debe cubrir el editor y la marca sin tocar el borrador");
 const point=await wait(()=>frame.find("seguimiento.txt [repo]"),"No se dibujó el archivo observado y su raíz");
 assert.ok(point.y>=3&&frame.lines()[point.y-1]?.includes("#1"));
 assert.ok(frame.find("Elige un archivo"),"El panel ancho debe ofrecer la vista previa al lado del índice");
 const click=(target,suffix)=>child.write(`\x1b[<0;${target.x+1};${target.y}${suffix}`);
 const linkedPoint=await wait(()=>frame.find("seguimiento.txt [tarea-activa]"),"No se observó el worktree enlazado");
 assert.ok(frame.lines()[linkedPoint.y-1]?.includes("#2"));
 click(linkedPoint,"M");await delay(90);click(linkedPoint,"m");
 await wait(()=>frame.find("+línea del worktree enlazado"),"El diff no correspondió a la raíz seleccionada");
 events.push("misma-ruta-en-worktrees-separados");
 click(point,"M");await delay(160);assert.ok(!frame.find("+línea nueva de auditoría"),"Pulsar no debe leer el diff");
 click(point,"m");await wait(()=>frame.find("+línea nueva de auditoría"),"El clic no abrió el diff");events.push("clic-ancho-una-vista");
 assert.ok(frame.find("seguimiento.txt")&&frame.find("+línea nueva de auditoría"));
 await key("]","@@ -1,4 +1,4 @@");
 await key("]","@@ -22,7 +22,7 @@");
 await key("l","25 │ +línea del segundo bloque");
 await key("l","+línea del segundo bloque");
 assert.equal(frame.find("25 │ +línea del segundo bloque"),undefined);
 await key("[","@@ -1,4 +1,4 @@");
 events.push("bloques-y-numeros-alternables-sin-escrituras");

 frame.resize(75,28);child.resize(75,28);
 await wait(()=>frame.find("Esc volver al índice")&&frame.find("+línea nueva de auditoría"),"Resize no conservó la vista estrecha");
 await key("\x1b","Intro ver");await key("\r","+línea nueva de auditoría");await key("\x1b","Intro ver");
 const short=frame.mark();
 frame.resize(42,18);child.resize(42,18);
 await wait(()=>frame.find("seguimiento.txt [repo]",short)&&frame.find("seguimiento.txt [tarea-activa]",short),"El índice estrecho ocultó el archivo o su carpeta");
 child.write("\x1b[B");await key("\r","+línea del worktree enlazado");
 await wait(()=>frame.find("Esc Índice")&&frame.lines()[1]?.includes("#2"),"La vista estrecha perdió el origen o la salida");
 if(capture)writeFileSync(capture,screen,{flag:"wx",mode:0o600});
 await key("\x1b","Intro ver");
 events.push("raiz-y-archivo-largo-visibles-a-42");
 await key("\x1b","borrador-ASEN$");child.write("1");await draftIs("borrador-ASEN1$");
 events.push("teclado-estrecho-devuelve-borrador-y-cursor");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:quit});
 assert.equal(readFileSync(receipt,"utf8"),"0");assert.deepEqual(gitState(),before);exitCode=0;
}catch(error){console.error("Nocturno Cambios",events,frame.lines().filter(line=>line.trim()).slice(-36));console.error(error);}
finally{
 if(child&&!exit)stopOwnedChild();
 try{if(!await Promise.race([rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),delay(3500,false,{ref:false})]))
  throw Error("La limpieza excedió 3500 ms");}
 catch(error){exitCode=1;console.error(error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,events,modelCalls:0}));
await Promise.race([
 Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),delay(1000)
]);
process.exit(exitCode);
