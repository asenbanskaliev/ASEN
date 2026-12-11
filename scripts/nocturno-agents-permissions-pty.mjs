import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [host,output,...extra]=process.argv.slice(2);
assert.ok(host&&output&&!extra.length,"Uso: <Pi empaquetado> <carpeta de salida>");
const repo=fileURLToPath(new URL("../",import.meta.url));
const sha=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8"}).trim();
assert.equal(sha,process.env.ASEN_EXPECTED_SHA);
execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"]);
const destination=resolve(output),modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const asen=join(modules,"asen"),pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");
const lab=realpathSync.native(mkdtempSync(join(tmpdir(),"asen-pty-agentes-permisos-")));
const project=join(lab,"Proyecto-demo"),home=join(lab,"home"),state=join(home,".asen");
const probe=join(lab,"sonda.mjs"),ready=join(lab,"ready"),seed=join(lab,"seed"),stop=join(lab,"stop"),receipt=join(lab,"receipt");
const frame=createPtyScreen(160,32);
let child,exit,stream="";
const kill=()=>{if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch{/* Sólo la PTY propia. */}};
try{
 mkdirSync(project);mkdirSync(state,{recursive:true,mode:0o700});mkdirSync(destination,{recursive:true});
 writeFileSync(probe,`import {existsSync,writeFileSync,realpathSync} from "node:fs";
import {PersistentAgentStore} from ${JSON.stringify(pathToFileURL(join(asen,"src/runtime/agents/agent-store.ts")).href)};
export default function(pi){
 let calls=0,timer;
 const deny=()=>{calls++;throw Error("La captura no admite modelos");};
 pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
 pi.on("session_start",(_e,ctx)=>{timer=setInterval(()=>{if(existsSync(${JSON.stringify(stop)})){clearInterval(timer);ctx.shutdown();}},55);writeFileSync(${JSON.stringify(ready)},"ok");});
 pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},String(calls));});
 pi.registerCommand("asen-foto-sembrar",{
  handler:async(_args,ctx)=>{
   const {store}=await PersistentAgentStore.open(${JSON.stringify(join(state,"agents.json"))});
   const repository=realpathSync.native(ctx.cwd),isolationKey=ctx.sessionManager.getSessionId(),owner={kind:"user",id:"demo"};
   for(const [id,role,model,outcome] of [
    ["exploracion-demo","explorer","nvidia/modelo-demo","running"],
    ["revision-demo","reviewer","nvidia/revisor-demo","failed"],
    ["verificacion-demo","verifier","nvidia/verificador-demo","cancelled"],
   ]){
    await store.enqueue({id,role,model,prompt:"datos de ejemplo, no ejecutar",repository,isolationKey},owner);
    if(outcome==="running")await store.running(id);
    if(outcome==="failed")await store.failed(id,"prueba de interfaz");
    if(outcome==="cancelled")await store.cancelled(id,"prueba de interfaz");
   }
   writeFileSync(${JSON.stringify(seed)},"ok");
  }
 });
}`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,PI_CODING_AGENT_DIR:join(home,"pi"),
  ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor"};
 child=pty.spawn(process.execPath,[join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi),"--offline","--no-extensions",
  "--extension",join(asen,"extensions","asen.ts"),"--extension",probe,"--no-skills","--no-builtin-tools","--tui-mode","fullscreen",
  "--provider","openai","--model","gpt-4o"],{cwd:project,env,cols:160,rows:32,name:"xterm-256color"});
 child.onData(chunk=>{stream+=chunk;frame.feed(chunk);});child.onExit(value=>{exit=value;});
 const wait=async(test,message,deadline=12_000)=>{
  const until=Date.now()+deadline;while(Date.now()<until&&!exit){if(test())return;await delay(60);}
  assert.fail(message+"\n"+frame.lines().filter(line=>line.trim()).slice(-28).join("\n"));
 };
 const has=(...labels)=>labels.every(label=>frame.find(label));
 await wait(()=>existsSync(ready)&&has("› Mensaje"),"No inició Pi",20_000);
 child.write("/asen-foto-sembrar\r");await wait(()=>existsSync(seed),"No se prepararon los datos de ejemplo");
 child.write("/asen-agent-inspect\r");
 await wait(()=>has("SELECCIONADO","exploracion-demo","Modelo solicitado: nvidia/modelo-demo","Tokens y coste: no observados"),"No abrió el inspector dividido");
 writeFileSync(join(destination,"agentes.ansi"),stream,{mode:0o600});
 child.write("\x1b");await wait(()=>has("› Mensaje")&&!has("SELECCIONADO"),"Agentes no devolvió el editor");
 child.write("/asen-agent-follow exploracion-demo\r");
 await wait(()=>has("Agentes · Diario","No hay avisos para este agente")&&!has("› Mensaje"),"No abrió el diario vacío del agente");
 writeFileSync(join(destination,"agentes-diario.ansi"),stream,{mode:0o600});
 child.write("\x1b");await wait(()=>has("› Mensaje")&&!has("Agentes · Diario"),"Diario no devolvió el editor");
 child.write("/asen-mode menu\r");
 await wait(()=>has("Permisos · Sesión","Actual: Normal","Super YOLO","Auto ·")&&!has("› Mensaje"),"No abrió Permisos a pantalla completa");
 writeFileSync(join(destination,"permisos.ansi"),stream,{mode:0o600});
 const resized=frame.mark();
 frame.resize(42,18);child.resize(42,18);
 await wait(()=>frame.find("Super YOLO",resized)&&!has("› Mensaje"),"No ajustó Permisos a 42 columnas");
 child.write("\x1b[B");await delay(90);child.write("\x1b[B");await delay(90);child.write("\r");
 await wait(()=>has("Normal → YOLO","Cambiar sólo esta sesión","› Cancelar","Aplicar a esta sesión")&&!has("› Mensaje"),"La selección no pidió confirmación aparte");
 writeFileSync(join(destination,"permisos-confirmar-42x18.ansi"),stream,{mode:0o600});
 child.write("\r");await wait(()=>has("› Mensaje")&&!has("Cambiar sólo esta sesión"),"La confirmación predeterminada no canceló");
 child.write("/asen-yolo menu\r");await wait(()=>has("Actual: Normal"),"Cancelar alteró el modo de sesión");
 child.write("\x1b");await wait(()=>has("› Mensaje")&&!has("Permisos · Sesión"),"Esc no cerró Permisos");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill},shutdownFile:stop});
 assert.equal(readFileSync(receipt,"utf8"),"0");
 console.log(JSON.stringify({result:"PASS",head:sha,pi:pi.version,platform:process.platform,modelCalls:0,
  agentsSplit:true,permissionCancelPreservesNormal:true,captures:["agentes.ansi","agentes-diario.ansi","permisos.ansi","permisos-confirmar-42x18.ansi"]}));
}finally{kill();await rm(lab,{recursive:true,force:true,maxRetries:4,retryDelay:120});}
