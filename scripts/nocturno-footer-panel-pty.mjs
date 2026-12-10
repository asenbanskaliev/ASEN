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
assert.ok(host&&!extras.length,"Uso: nocturno-footer-panel-pty.mjs <anfitrión instalado>");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");

const dir=mkdtempSync(join(tmpdir(),"asen-pty-pie-"));
const project=join(dir,"proyecto-footer"),home=join(dir,"home"),piHome=join(home,"pi"),probe=join(dir,"probe.ts");
const chrome=join(home,".asen","t11-chrome.json"),ready=join(dir,"ready"),draftPath=join(dir,"draft");
const shutdown=join(dir,"quit"),receipt=join(dir,"receipt"),frame=createPtyScreen(160,32);
const events=[];
let child,exit,exitCode=1;
const stopOwnedChild=()=>{
 if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch(error){
  if(error?.code!=="ESRCH")console.error("No se pudo detener el Pi del fixture:",error?.code);
 }
};
try{
 mkdirSync(project);mkdirSync(piHome,{recursive:true});mkdirSync(join(home,".asen"));
 writeFileSync(join(piHome,"settings.json"),JSON.stringify({quietStartup:true})+"\n");
 writeFileSync(chrome,JSON.stringify({schema:1,header:"top",surface:"transparent",footer:"panel"}));
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
  PI_CODING_AGENT_DIR:piHome,ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor",
  GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(home,"gitconfig")};
 const git=(...args)=>execFileSync("git",["--no-optional-locks","-C",project,...args],{env,encoding:"utf8",timeout:10_000}).trim();
 git("init","-q","-b","demo");writeFileSync(join(project,"README.md"),"Proyecto de ejemplo.\n");
 git("add","README.md");git("-c","user.name=ASEN Demo","-c","user.email=demo@example.invalid","commit","-qm","Proyecto de ejemplo");
 const head=git("rev-parse","HEAD");
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
export default function(pi){
 let calls=0,timer;
 function deny(){calls++;throw Error("La prueba del pie no admite modelos");}
 pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
 pi.on("session_start",(_event,ctx)=>{
  ctx.ui.setStatus("tercero:aviso","AVISO externo del fixture");
  let previous;timer=setInterval(()=>{
   if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();return;}
   const next=ctx.ui.getEditorText();
   if(next!==previous){previous=next;writeFileSync(${JSON.stringify(draftPath)},JSON.stringify(next));}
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
  {cwd:project,env,cols:160,rows:32,name:"xterm-256color"});
 child.onData(chunk=>frame.feed(chunk));child.onExit(value=>{exit=value;});
 const wait=async(test,message,deadline=12_000)=>{
  const until=Date.now()+deadline;
  while(Date.now()<until){if(test())return;if(exit)break;await delay(60);}
  assert.fail(message+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 const draft=async expected=>wait(()=>{
  try{return JSON.parse(readFileSync(draftPath,"utf8"))===expected;}catch{return false;}
 },"El editor perdió el borrador o el cursor");
 const footer=()=>frame.lines().slice(-5).join("\n");
 const hasNative=()=>/\/128k \(auto\)/u.test(footer());
 const hasForeign=()=>footer().includes("AVISO externo del fixture");
 const statusFooter=value=>child.write("/asen-customize footer "+value+"\r");
 await wait(()=>existsSync(ready),"Pi no llegó a session_start",20_000);
 await wait(()=>frame.find("Sesión ›")?.x>105&&hasForeign()&&!hasNative(),"No se trasladó el pie informativo al lateral");
 assert.doesNotMatch(footer(),/hijos no disponibles|\/asen-panel/u,"El pie no repite diagnóstico rutinario ni el acceso del panel");
 events.push("pi18-sesion-en-lateral-y-aviso-ajeno-visible");
 child.write("/asen-mode yolo\r");
 await wait(()=>footer().includes("modo YOLO")&&hasForeign(),"El traslado ocultó un modo de permiso o aviso ajeno");
 events.push("modo-y-aviso-vivos");
 statusFooter("native");
 await wait(()=>hasNative()&&!frame.find("SESIÓN · demo"),"No se recuperó exactamente el pie nativo");
 events.push("preferencia-native-reversible");
 const beforeAuto=frame.mark();
 statusFooter("auto");
 await wait(()=>!Object.hasOwn(JSON.parse(readFileSync(chrome,"utf8")),"footer")&&
  frame.find('"source": "saved"',beforeAuto),
  "No se observó la confirmación de guardado de Auto en la terminal");
 // Forzar un frame distinto después de completar el comando; un footer
 // conservado desde la preferencia anterior no satisface este oráculo.
 const autoFrame=frame.mark();
 frame.resize(158,32);child.resize(158,32);
 await wait(()=>{
  const native=frame.find("/128k (auto)",autoFrame);
  const external=frame.find("AVISO externo del fixture",autoFrame);
  return !!native&&native.y>=28&&!!external&&external.y>=28&&
   hasNative()&&hasForeign()&&!frame.find("SESIÓN · demo");
 },"Auto no preservó el pie y aviso externos en el nuevo frame");
 events.push("auto-con-tercero-no-sustituye");
 statusFooter("panel");
 await wait(()=>frame.find("Sesión ›")?.x>105&&hasForeign()&&!hasNative(),"No se restauró la preferencia del panel");

 child.write("borrador-ASEN$");await draft("borrador-ASEN$");
 child.write("\x1b[D");await delay(140);
 frame.resize(58,32);child.resize(58,32);
 await wait(()=>!frame.find("Sesión ›")&&hasForeign()&&!hasNative(),"La terminal angosta perdió el aviso o dibujó un lateral falso");
 child.write("\x1bw");
 await wait(()=>frame.find("[s Sesión]"),"No aparece la acción Sesión en la hoja angosta");
 child.write("s");
 await wait(()=>frame.find("Sesión ASEN · solo lectura")&&frame.find("Rama: demo")&&frame.find("Modelo elegido: openai/gpt-4o"),
  "El detalle angosto no conserva información de sesión");
 assert.ok(frame.lines().some(line=>/Contexto: (?:\?|\d+%)\/128K/u.test(line)),
  "La ventana de contexto del detalle debe mostrarse como 128K");
 assert.ok(!frame.find("Coste informado"),"La sesión sin modelo no tiene factura ni coste observado");
 child.write("\x1b");await wait(()=>!frame.find("Sesión ASEN · solo lectura"),"Esc no devolvió el editor desde Sesión");
 child.write("Z");await draft("borrador-ASENZ$");
 events.push("sesion-angosta-teclado-restaura-borrador");
 assert.equal(git("rev-parse","HEAD"),head);assert.equal(git("status","--porcelain=v1"),"");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:shutdown});
 assert.equal(readFileSync(receipt,"utf8"),"0");exitCode=0;
}catch(error){
 console.error("Nocturno pie → sesión",events,frame.lines().filter(line=>line.trim()).slice(-30));
 console.error(error);
}finally{
 if(child&&!exit)stopOwnedChild();
 try{
  const cleanup=await Promise.race([rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
   delay(3500,false,{ref:false})]);
  if(!cleanup)throw Error("La limpieza excedió 3500 ms");
 }catch(error){exitCode=1;console.error("Falló la limpieza",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,
 events,modelCalls:0}));
await Promise.race([
 Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),
 delay(1000)
]);
process.exit(exitCode);
