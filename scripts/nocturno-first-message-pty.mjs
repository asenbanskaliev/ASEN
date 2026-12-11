import assert from "node:assert/strict";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [piPath,asenPath,...extras]=process.argv.slice(2);
assert.ok(piPath&&asenPath&&!extras.length,"Uso: nocturno-first-message-pty.mjs <paquete-Pi-1.8.0> <paquete-ASEN>");
const pi=resolve(piPath),asen=resolve(asenPath);
const metadata=JSON.parse(readFileSync(join(pi,"package.json"),"utf8"));
assert.equal(metadata.version,"1.8.0");
prepareDarwinPtyHelper();
const pty=await import("node-pty");

for(const columns of [42,58]){
 const dir=mkdtempSync(join(tmpdir(),"asen-primer-mensaje-"));
 const project=join(dir,"proyecto"),agent=join(dir,"agente"),settings=join(agent,"settings.json");
 const observed=join(dir,"observed.jsonl"),probe=join(dir,"probe.ts"),shutdown=join(dir,"shutdown");
 const frame=createPtyScreen(columns,24);
 let child,exit,raw="";
 const stop=()=>{if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch{/* Sólo el fixture. */}};
 try{
  mkdirSync(project);mkdirSync(agent);
  const preference=JSON.stringify({quietStartup:true,lastChangelogVersion:metadata.version},null,2);
  writeFileSync(settings,preference);
  writeFileSync(probe,`import {appendFileSync,existsSync} from "node:fs";
export default function(pi){
 let timer,calls=0;
 const record=(ctx,phase)=>appendFileSync(${JSON.stringify(observed)},JSON.stringify({
  phase,draft:ctx.ui.getEditorText(),calls,messages:ctx.sessionManager.getEntries().filter(x=>x.type==="message").length
 })+"\\n");
 const deny=()=>{calls++;throw Error("La prueba de primer mensaje no admite modelos");};
 pi.on("project_trust",()=>({trusted:"yes",remember:false}));
 pi.on("before_agent_start",deny);
 pi.on("before_provider_request",deny);
 pi.on("session_start",(_event,ctx)=>{
  clearInterval(timer);record(ctx,"inicio");
  timer=setInterval(()=>{if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();}},60);
 });
 pi.on("session_shutdown",()=>{clearInterval(timer);});
 pi.registerShortcut("f9",{description:"Observar borrador del fixture",handler:async ctx=>{
  record(ctx,"borrador");ctx.ui.setEditorText("");
 }});
 pi.registerShortcut("f10",{description:"Simular borrador que llega mientras la página está abierta",handler:async ctx=>{
  setTimeout(()=>ctx.ui.setEditorText("Borrador ya existente"),500);
 }});
}`);
  const env={...createPiVerifierEnvironment(process.env),HOME:dir,USERPROFILE:dir,
   PI_CODING_AGENT_DIR:agent,ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor"};
  child=pty.spawn(process.execPath,[join(pi,metadata.bin.pi),"--no-extensions","--extension",join(asen,"extensions","asen.ts"),
   "--extension",probe,"--no-skills","--no-builtin-tools","--tui-mode","fullscreen",
   "--provider","openai","--model","gpt-4o"],{cwd:project,env,cols:columns,rows:24,name:"xterm-256color"});
  child.onData(chunk=>{raw=(raw+chunk).slice(-6000);frame.feed(chunk);});
  child.onExit(data=>{exit=data;});
  const read=()=>existsSync(observed)?readFileSync(observed,"utf8").trim().split("\n").filter(Boolean).map(row=>JSON.parse(row)):[];
  async function wait(predicate,reason){
   const deadline=Date.now()+14000;
   while(!exit&&Date.now()<deadline){
    const value=predicate();
    if(value)return value;
    await delay(55);
   }
   assert.fail(reason+"\n"+frame.lines().join("\n")+(frame.lines().some(Boolean)?"":"\n"+raw));
  }
  await wait(()=>read().some(x=>x.phase==="inicio")&&frame.find("/asen-help inicio"),"No se anunció el acceso de la sesión nueva");
  const open=async()=>{
   child.write("/asen-help inicio\r");
   await wait(()=>frame.find("Primer mensaje")?.y===1&&frame.find("› Resume este proyecto"),"No abrió el inicio a página completa");
   assert.ok(!frame.find("Orquestador")&&!frame.find("PI Shell")&&!frame.find("› Mensaje"));
   assert.ok(frame.find("Conexión del modelo sin comprobar"));
  };
  const draft=async expected=>{
   const index=read().filter(x=>x.phase==="borrador").length;
   child.write("\x1b[20~");
   const row=await wait(()=>read().filter(x=>x.phase==="borrador")[index],"No se pudo leer el borrador sin enviarlo");
   assert.deepEqual(row,{phase:"borrador",draft:expected,calls:0,messages:0});
  };
  await open();child.write("\x1b");
  await wait(()=>!frame.find("Podrás revisarlo antes")&&frame.find("Orquestador"),"Esc no devolvió el editor");
  await draft("");
  await open();child.write("\x1b[B");
  await wait(()=>frame.find("› Propón un plan"),"El primer movimiento no llegó");
  child.write("\x1b[B");
  await wait(()=>frame.find("› Volver"),"No se pudo seleccionar la fila Volver");
  const back=frame.mark();
  child.write("\r");
  await wait(()=>!frame.find("Podrás revisarlo antes")&&frame.find("Orquestador"),"La fila Volver no devolvió el editor");
  await draft("");
  assert.ok(!frame.find("Se conservó tu borrador",back),"Volver no debe anunciar un borrador inexistente");
  await open();child.write("\x1b[B");
  await wait(()=>frame.find("› Propón un plan"),"La flecha no movió el foco");
  child.write("\r");
  await wait(()=>frame.find("Propón un plan antes de modificar"),"La elección no dejó texto en el editor");
  await draft("Propón un plan antes de modificar archivos.");
  child.write("\x1b[21~");
  await open();await delay(600);child.write("\r");
  await draft("Borrador ya existente");
  assert.equal(readFileSync(settings,"utf8"),preference);
  await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stop},shutdownFile:shutdown});
  console.log(JSON.stringify({pi:"1.8.0",platform:process.platform,columns,opaque:true,cancel:true,draftOnly:true,existingDraftRetained:true,settingsUnchanged:true,messages:0,modelCalls:0}));
 }finally{stop();await rm(dir,{recursive:true,force:true});}
}
