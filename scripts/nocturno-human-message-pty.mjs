import assert from "node:assert/strict";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const repo=fileURLToPath(new URL("../",import.meta.url));
const piRoot=resolve(process.argv[2]??join(repo,"node_modules/@earendil-works/pi-coding-agent"));
const metadata=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(metadata.version,"1.8.0","Se requiere Pi 1.8.0 exacto");
const bin=join(piRoot,typeof metadata.bin==="string"?metadata.bin:metadata.bin.pi);
const palette=JSON.parse(readFileSync(join(repo,"themes/ASEN-Nocturno.json"),"utf8"));
const {SessionManager}=await import(pathToFileURL(join(piRoot,"dist/index.js")).href);
const lab=mkdtempSync(join(tmpdir(),"asen-human-bubble-"));
prepareDarwinPtyHelper();
const pty=await import("node-pty");
const strip=line=>line.replace(/\x1b\][^\x07]*(?:\x07|$)/gu,"").replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu,"");
const userMark="PREGUNTA_HUMANA_918";
const replyMark="RESPUESTA_ASISTENTE_129";
const humanBg=palette.vars[palette.colors.userMessageBg];
assert.match(humanBg,/^#[a-fA-F0-9]{6}$/u);
const targeted="\x1b[48;2;"+humanBg.slice(1).match(/../gu).map(byte=>parseInt(byte,16)).join(";")+"m";

async function scenario(width,theme){
 const cwd=join(lab,`scenario-${width}-${theme??"nocturno"}`),home=join(cwd,"home"),sessionDir=join(cwd,"sessions");
 mkdirSync(sessionDir,{recursive:true});mkdirSync(home,{mode:0o700});
 const ready=join(cwd,"ready"),quit=join(cwd,"quit"),receipt=join(cwd,"receipt"),probe=join(cwd,"probe.mjs");
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";export default pi=>{
  let timer,calls=0;
  function deny(){calls++;throw Error("La prueba de Nocturno no admite modelos");}
  pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);
  pi.on("session_start",(_e,ctx)=>{writeFileSync(${JSON.stringify(ready)},"ready");
   timer=setInterval(()=>{if(existsSync(${JSON.stringify(quit)})){clearInterval(timer);ctx.shutdown();}},60);});
  pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},String(calls));});
 };`);
 const session=SessionManager.create(cwd,sessionDir),now=Date.now();
 session.appendMessage({role:"user",content:`${userMark}\n\nLínea de control para probar el bloque con té y ñ.`,timestamp:now});
 session.appendMessage({role:"assistant",content:[{type:"text",text:replyMark}],
  api:"openai-completions",provider:"openai",model:"gpt-4o",usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:"stop",timestamp:now+1});
 session.appendThinkingLevelChange("off");
 const original=readFileSync(session.getSessionFile(),"utf8");
 const child=pty.spawn(process.execPath,[bin,"--offline","--no-extensions","--extension",join(repo,"extensions/asen.ts"),
  "--extension",probe,"--no-skills","--no-builtin-tools","--no-context-files","--provider","openai","--model","gpt-4o",
  "--tui-mode","regular","--session",session.getSessionFile(),...(theme?["--use-theme",theme]:[])],{
  cwd,cols:width,rows:30,name:"xterm-256color",
  env:{...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,TERM:"xterm-256color",COLORTERM:"truecolor",
   PI_CODING_AGENT_DIR:join(home,"pi"),ASEN_NO_SKILL_REGISTRY:"1"}});
 let screen="",exit;
 child.onData(chunk=>{screen+=chunk;});child.onExit(value=>{exit=value;});
 try{
  for(let tries=0;tries<240&&!exit&&!(existsSync(ready)&&strip(screen).includes(replyMark));tries++)await delay(60);
  assert.ok(existsSync(ready),"Esperando arranque regular de Pi");
  assert.match(strip(screen),new RegExp(replyMark));
  const lines=screen.split(/\r?\n/u);
  const user=lines.find(line=>strip(line).includes(userMark)),assistant=lines.find(line=>strip(line).includes(replyMark));
  assert.ok(user&&assistant,"Pi muestra ambos mensajes");
  assert.ok(strip(user).includes("› "+userMark),"Marcador en la primera línea del mensaje");
  assert.ok(!lines.some(line=>strip(line).trim()==="Tú"),"Sin una fila separada para el autor");
  assert.equal(user.includes(targeted),!theme,"El fondo nuevo sólo se aplica al mensaje humano de Nocturno");
  assert.equal(assistant.includes(targeted),false,"Sin fondo humano sobre la respuesta");
  assert.doesNotMatch(strip(assistant),/\bTú\b|\bAsistente\b/u);
  await requestGracefulPtyExit({child,shutdownFile:quit});
  assert.equal(readFileSync(receipt,"utf8"),"0");
  assert.equal(readFileSync(session.getSessionFile(),"utf8"),original,"La presentación no cambia los mensajes históricos");
  return {width,theme:theme??"Nocturno",humanBg:theme?"no aplica":humanBg,marker:"› en línea",assistantUnchanged:true};
 }finally{if(!exit)try{child.kill();}catch{}}
}
try{
 const cases=[];
 for(const width of [160,58,42])cases.push(await scenario(width));
 cases.push(await scenario(58,"system"));
 console.log(JSON.stringify({pi:metadata.version,platform:process.platform,cases,modelCalls:0}));
}finally{rmSync(lab,{recursive:true,force:true,maxRetries:8,retryDelay:120});}
await Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve))));
process.exit(0);
