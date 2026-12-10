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

const [host,mode="fullscreen",capture,...extra]=process.argv.slice(2);
assert.ok(host&&["fullscreen","regular"].includes(mode)&&!extra.length,
 "Uso: nocturno-command-bar-pty.mjs <anfitrión instalado> [fullscreen|regular] [fichero ANSI opcional]");
assert.ok(!capture||mode==="fullscreen");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
assert.match(process.env.ASEN_EXPECTED_SHA??"",/^[a-f0-9]{40}$/u);
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});

const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");
const extension=join(modules,"asen","extensions","asen.ts");
const dir=mkdtempSync(join(tmpdir(),"asen-pty-barra-"));
const project=join(dir,"proyecto-demo"),home=join(dir,"home"),piHome=join(home,"pi"),probe=join(dir,"probe.ts");
const ready=join(dir,"ready"),draftPath=join(dir,"draft"),shutdown=join(dir,"quit"),receipt=join(dir,"receipt");
const chrome=join(home,".asen","t11-chrome.json");
const draftText="Revisar el proyecto y las tareas pendientes";
const columns=mode==="fullscreen"?160:105,rows=32;
const frame=mode==="fullscreen"?createPtyScreen(columns,rows):null;
const strip=text=>text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu,"").replace(/\x1b\][^\x07]*\x07/gu,"");
const events=[];
let child,exit,exitCode=1,screen="",wideCapture="";
const stopOwnedChild=()=>{
 if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch(error){
  if(error?.code!=="ESRCH")console.error("No se pudo detener el Pi del fixture:",error?.code);
 }
};

try{
 mkdirSync(project);mkdirSync(piHome,{recursive:true});
 writeFileSync(join(piHome,"settings.json"),JSON.stringify({quietStartup:true})+"\n");
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
  PI_CODING_AGENT_DIR:piHome,ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor",
  GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(home,"gitconfig")};
 const git=(...args)=>execFileSync("git",["--no-optional-locks","-C",project,...args],{env,encoding:"utf8",timeout:10_000}).trim();
 git("init","-q","-b","demo");writeFileSync(join(project,"README.md"),"Proyecto de ejemplo.\n");
 git("add","README.md");git("-c","user.name=ASEN Demo","-c","user.email=demo@example.invalid","commit","-qm","Proyecto de ejemplo");
 const head=git("rev-parse","HEAD");
 assert.equal(git("status","--porcelain=v1"),"");
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
export default function(pi){
 let calls=0,timer;
 function deny(){calls++;throw Error("La prueba de la barra no admite modelos");}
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
 pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},String(calls));});
}`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi),
  "--no-extensions","--extension",extension,"--extension",probe,"--no-skills","--no-builtin-tools",
  "--tui-mode",mode,"--provider","openai","--model","gpt-4o"],{cwd:project,env,cols:columns,rows,name:"xterm-256color"});
 child.onData(chunk=>{screen+=chunk;frame?.feed(chunk);});
 child.onExit(value=>{exit=value;});
 const wait=async(test,message,deadline=12_000)=>{
  const until=Date.now()+deadline;
  while(Date.now()<until){const result=test();if(result)return result;if(exit)break;await delay(60);}
  assert.fail(message+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 const draft=async expect=>wait(()=>{
  try{return JSON.parse(readFileSync(draftPath,"utf8"))===expect;}catch{return false;}
 },"El editor perdió el borrador o el cursor");
 const preference=()=>{try{return JSON.parse(readFileSync(chrome,"utf8"));}catch{return undefined;}};
 const settings=kind=>child.write("/asen-customize header "+kind+"\r");
 await wait(()=>existsSync(ready),"Pi no llegó a session_start",20_000);

 if(frame){
  const assertBar=async(cols,after=0)=>{
   const rows=()=>frame.lines();
   const {model,line,footer}=await wait(()=>{
    const model=frame.find("Modelo ",after);
    if(!model||model.y>2)return false;
    const visible=rows(),line=visible[model.y-1],footer=visible.slice(-3);
    return /proyecto-demo/u.test(line)&&/rama demo/u.test(line)&&
     /(?:Ctx|Contexto) 0%/u.test(line)&&/Modelo (?:openai|ope…)\/(?:gpt-4o|gp…4o)/u.test(line)&&
     (cols!==160||/◈ Modelo .* │ /u.test(line))&&
     (line.match(/\brama\b/gu)??[]).length===1&&(line.match(/\bModelo\b/gu)??[]).length===1&&
     (line.match(/\b(?:Ctx|Contexto)\b/gu)??[]).length===1&&
     footer.some(row=>row.includes("gpt-4o"))&&!/modelo openai\/gpt-4o|selected openai\/gpt-4o|coste\/uso/iu.test(footer.join("\n"))&&
     {model,line,footer};
   },"No apareció una cabecera completa y coherente a "+cols+" columnas");
   assert.ok(model.y<=2,"La barra debe ir antes de la conversación");
   assert.match(line,/proyecto-demo/u);
   if(cols===160)assert.match(line,/◈ Modelo .* │ /u,"El grupo de modelo debe llevar un icono y estar separado");
   assert.match(line,/rama demo/u);
   assert.match(line,/(?:Ctx|Contexto) 0%/u);
   assert.equal((line.match(/\brama\b/gu)??[]).length,1);
   assert.equal((line.match(/\bModelo\b/gu)??[]).length,1);
   assert.match(line,/Modelo (?:openai|ope…)\/(?:gpt-4o|gp…4o)/u);
   assert.equal((line.match(/\b(?:Ctx|Contexto)\b/gu)??[]).length,1);
   assert.ok(footer.some(row=>row.includes("gpt-4o")),"Pi conserva su pie y modelo nativos");
   assert.doesNotMatch(footer.join("\n"),/modelo openai\/gpt-4o|selected openai\/gpt-4o|coste\/uso/iu);
   events.push("top-"+cols+"-sin-estado-ASEN-duplicado");
  };
  await assertBar(160);
  assert.equal(preference(),undefined,"Instalar la barra no escribe el ajuste de posición");
  child.write("/new\r");
  await wait(()=>frame.find("¿Qué quieres hacer?"),"No se dibujó la bienvenida tras /new");
  await wait(()=>frame.find("▾ TODOS")&&frame.find("▾ AGENTS"),"No apareció el lateral real a 160 columnas");
  child.write(draftText);
  await draft(draftText);
  await wait(()=>frame.find(draftText),"No se dibujó el borrador a 160 columnas");
  const model=frame.find("Modelo openai/gpt-4o");
  assert.ok(model&&model.y<frame.find(draftText).y);
  wideCapture=screen;
  events.push("lateral-chat-y-cabecera-visibles");
  child.write("\x1b[D");await delay(140);
  for(const width of [105,58]){
   const at=frame.mark();frame.resize(width,rows);child.resize(width,rows);
   await assertBar(width,at);
   await draft(draftText);
  }
  child.write("X");await draft(draftText.slice(0,-1)+"X"+draftText.at(-1));
  events.push("resize-devuelve-borrador-y-cursor");
  child.write("\x1b[C\x15");await draft("");
  const widened=frame.mark();frame.resize(105,rows);child.resize(105,rows);
  await assertBar(105,widened);
  for(const kind of ["split","below-input"]){
   settings(kind);
   await wait(()=>preference()?.header===kind&&frame.lines().slice(-8).some(line=>line.includes("Pi 1.8.0")),
    "No se recolocaron los detalles bajo el editor: "+kind);
   assert.ok(!frame.lines().slice(0,2).some(line=>/\bModelo\b/u.test(line)));
   assert.equal(frame.lines().slice(0,2).some(line=>line.includes("π ASEN")),kind==="split");
   await wait(()=>frame.lines().slice(-3).some(line=>line.includes("modelo openai/gpt-4o")),
    "El estado anterior no se recuperó al recolocar: "+kind);
   events.push(kind+"-anterior-conservado");
  }
  const returning=frame.mark();settings("top");await assertBar(105,returning);
  assert.equal(preference()?.header,"top");
  assert.equal(preference()?.surface,"transparent");
  events.push("top-restaurado-sin-cambiar-superficie");
 }else{
  await wait(()=>strip(screen).includes("Pi 1.8.0")&&strip(screen).includes("modelo openai/gpt-4o"),
   "El modo regular no conservó la cabecera y el estado anteriores");
  assert.doesNotMatch(strip(screen),/Modelo openai\/gpt-4o/u);
  assert.equal(preference(),undefined);
  events.push("regular-no-activa-la-barra");
 }

 assert.equal(git("rev-parse","HEAD"),head);assert.equal(git("status","--porcelain=v1"),"");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:shutdown});
 assert.equal(readFileSync(receipt,"utf8"),"0");
 if(capture)writeFileSync(capture,wideCapture);
 exitCode=0;
}catch(error){
 console.error("Nocturno barra superior",mode,events,frame?.lines().filter(line=>line.trim()).slice(-34)??strip(screen).slice(-2000));
 console.error(error);
}finally{
 if(child&&!exit)stopOwnedChild();
 try{
  const cleanup=await Promise.race([rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
   delay(3500,false,{ref:false})]);
  if(!cleanup)throw Error("La limpieza excedió 3500 ms");
 }catch(error){exitCode=1;console.error("Falló la limpieza",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,input:mode,
 terminal:[columns,rows],events,modelCalls:0}));
await Promise.race([
 Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),
 delay(1000)
]);
process.exit(exitCode);
