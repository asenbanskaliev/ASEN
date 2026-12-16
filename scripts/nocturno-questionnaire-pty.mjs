import assert from "node:assert/strict";
import {existsSync,mkdtempSync,mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const [piPath,asenPath]=process.argv.slice(2);
assert.ok(piPath&&asenPath,"Uso: node scripts/nocturno-questionnaire-pty.mjs <paquete pi> <paquete asen>");
const pi=resolve(piPath),asen=resolve(asenPath);
const metadata=JSON.parse(readFileSync(join(pi,"package.json"),"utf8"));
assert.equal(metadata.version,"1.8.0");
prepareDarwinPtyHelper();
const pty=await import("node-pty");
const root=mkdtempSync(join(tmpdir(),"asen-cuestionario-"));
const agent=join(root,"pi"),project=join(root,"proyecto"),probe=join(root,"probe.ts");
const observed=join(root,"evidencia.jsonl"),shutdown=join(root,"shutdown");
const cols=58,rows=24,frame=createPtyScreen(cols,rows),j=JSON.stringify;
const source=pathToFileURL(join(asen,"src/interaction/pi-tools.ts")).href;
const receipts=()=>existsSync(observed)?readFileSync(observed,"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
let child,exit,raw="";
const stop=()=>{if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch{}};
try{
 mkdirSync(agent);mkdirSync(project);
 writeFileSync(join(agent,"settings.json"),JSON.stringify({quietStartup:true}));
 writeFileSync(probe,`import {appendFileSync,existsSync} from "node:fs";
 import {registerInteractionTools} from ${j(source)};
 export default function(pi){
  let timer,calls=0;
  const receipt=value=>appendFileSync(${j(observed)},JSON.stringify(value)+"\\n");
  const deny=()=>{calls++;throw Error("La prueba no ejecuta modelos");};
  pi.on("before_agent_start",deny);
  pi.on("before_provider_request",deny);
  pi.on("project_trust",()=>({trusted:"yes",remember:false}));
  pi.on("session_start",(_event,ctx)=>{receipt({phase:"inicio"});timer=setInterval(()=>{if(existsSync(${j(shutdown)})){clearInterval(timer);ctx.shutdown();}},60)});
  pi.on("session_shutdown",()=>{clearInterval(timer);receipt({phase:"cierre",calls});});
  const capture=(timeout)=>{
   let question;
   registerInteractionTools({registerTool(tool){if(tool.name==="asen_ask_question")question=tool;}},timeout);
   return question;
  };
  const regular=capture(10000),slow=capture(900),tool=capture(10000);
  const params={questions:[{header:"Plan",question:"¿Qué quieres revisar?",multiSelect:true,options:[
   {label:"Windows",description:"Revisión del paquete"},
   {label:"Linux",description:"Ensayo sin conexión",preview:"Vista previa de Linux"},
  ]}]};
  pi.registerCommand("nocturno-pregunta-prueba",{handler:async(argument,ctx)=>{
   const selected=argument==="timeout"?slow:argument==="cancelar"?tool:regular;
   const result=await selected.execute("fixture",params,undefined,undefined,ctx);
   receipt({phase:argument,details:result.details,modelCalls:calls});
  }});
 }`);
 const env={...createPiVerifierEnvironment(process.env),HOME:root,USERPROFILE:root,
  PI_CODING_AGENT_DIR:agent,ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor"};
 child=pty.spawn(process.execPath,[join(pi,metadata.bin.pi),"--no-session","--no-extensions",
  "--extension",join(asen,"extensions","asen.ts"),"--extension",probe,"--no-skills","--no-builtin-tools",
  "--tui-mode","fullscreen","--provider","openai","--model","gpt-4o"],{cwd:project,env,cols,rows,name:"xterm-256color"});
 child.onData(chunk=>{raw=(raw+chunk).slice(-4096);frame.feed(chunk);});
 child.onExit(data=>{exit=data;});
 const wait=async(fn,label)=>{
  for(let i=0;i<(label==="Pi no inició"?600:200)&&!exit;i++){const value=fn();if(value)return value;await delay(60);}
  assert.fail(label+"\n"+frame.lines().join("\n")+"\n"+raw.replace(/[\x00-\x1f]/g," ")+"\n"+JSON.stringify(exit));
 };
 const send=(key)=>child.write(key);
 const menu=()=>frame.find("Cuestionario")&&frame.find("› [ ] Windows")&&frame.find("Tab Detalles");
 await wait(()=>receipts().some(r=>r.phase==="inicio")&&frame.find("Orquestador"),"Pi no inició");await delay(350);
 send("/nocturno-pregunta-prueba enviar\r");
 await wait(menu,"No apareció el cuestionario Grafito");
 assert.equal(!!frame.find("Orquestador"),false,"El cuestionario no deja visible el chat");
 send(" ");await wait(()=>frame.find("› [x] Windows"),"No se marcó Windows");
 send("\x1b[B");await wait(()=>frame.find("› [ ] Linux"),"Mover foco no conserva la opción falsa");
 send("\t");await wait(()=>frame.find("Vista previa de Linux"),"Tab no mostró los detalles");
 send("\t");await wait(()=>frame.find("› [ ] Linux"),"Tab no restauró el foco");
 send(" ");await wait(()=>frame.find("› [x] Linux"),"No se marcó Linux");
 assert.equal(receipts().some(r=>r.phase==="enviar"),false,"No se confirma al marcar todas");
 frame.resize(42,18);child.resize(42,18);
 await wait(()=>frame.find("2 marcadas")&&frame.find("› [x] Linux"),"El resize perdió foco o marcas");
 send("\x1b[B");await wait(()=>frame.find("› Confirmar selección (2)"),"No se pudo enfocar Confirmar");
 send("\r");
 const confirmed=await wait(()=>receipts().find(r=>r.phase==="enviar"),"No llegó respuesta explícita");
 assert.deepEqual(confirmed.details.answers[0].selected,["Windows","Linux"]);assert.equal(confirmed.modelCalls,0);
 assert.equal(confirmed.details.status,"answered");assert.equal("authority" in confirmed.details,false);
 await wait(()=>frame.find("Orquestador"),"No se devolvió la vista");
 send("/nocturno-pregunta-prueba cancelar\r");
 await wait(menu,"No se reabrió limpio");send(" ");
 await wait(()=>frame.find("› [x] Windows"),"No se marcó antes de cancelar");
 send("\x1b");assert.deepEqual((await wait(()=>receipts().find(r=>r.phase==="cancelar"),"Esc no canceló")).details,{status:"cancelled"});
 await wait(()=>frame.find("Orquestador"),"Esc no devolvió la vista");
 send("/nocturno-pregunta-prueba timeout\r");
 await wait(menu,"No se abrió el diálogo para timeout");
 const timed=await wait(()=>receipts().find(r=>r.phase==="timeout"),"El timeout no cerró el diálogo");
 assert.deepEqual(timed.details,{status:"timeout"});
 await wait(()=>frame.find("Orquestador"),"El timeout no devolvió la vista");
 send("Borrador intacto");await wait(()=>frame.find("Borrador intacto"),"No se recuperó el editor");
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stop},shutdownFile:shutdown});
 assert.equal(receipts().find(r=>r.phase==="cierre").calls,0);
 console.log(JSON.stringify({pi:"1.8.0",ancho:[58,42],confirmacionExplicita:true,escape:true,timeout:true,editorDevuelto:true,modelCalls:0}));
}finally{stop();await rm(root,{force:true,recursive:true});}
