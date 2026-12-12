import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const repo=fileURLToPath(new URL("../",import.meta.url));
const [host,version,...extra]=process.argv.slice(2);
assert.ok(!extra.length&&Boolean(host)===Boolean(version),"Se requieren juntos el anfitrión instalado y su versión exacta");
if(version)assert.match(version,/^\d+\.\d+\.\d+$/u);
const modules=join(host?resolve(host):repo,"node_modules");
const extension=join(host?join(modules,"asen"):repo,"extensions","asen.ts");
const piRoot=join(modules,"@earendil-works","pi-coding-agent");
const pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
if(version)assert.equal(pi.version,version);
const binary=join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi);
const expected=process.env.ASEN_EXPECTED_SHA;
let checkoutHead=null;
if(expected!==undefined){
 assert.match(expected,/^[a-f0-9]{40}$/u);
 checkoutHead=execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8",timeout:10_000}).trim();
 assert.equal(checkoutHead,expected);
 execFileSync("git",["-C",repo,"diff","--exit-code","HEAD"],{stdio:"pipe",timeout:10_000});
 if(!host){
  // Este carril importa el checkout directamente. Un archivo local que no
  // pertenece al SHA no puede entrar en el árbol de código ni de recursos.
  const untracked=execFileSync("git",["-C",repo,"ls-files","--others","-z","--",
   "extensions","src","scripts","skills","themes","registry","odd","docs"],
   {encoding:"utf8",timeout:10_000,maxBuffer:1024*1024});
  assert.equal(untracked.length,0,"El checkout local contiene fuentes o recursos no ligados al SHA");
 }
}
const dir=mkdtempSync(join(tmpdir(),"asen-nocturno-chat-"));
const project=join(dir,"project"),home=join(dir,"home"),probe=join(dir,"probe.ts");
const ready=join(dir,"ready"),snapshot=join(dir,"snapshot"),shutdown=join(dir,"quit"),receipt=join(dir,"receipt");
const file=join(project,"seguimiento.txt"),source="segunda línea de prueba\n";
const beforeDraft="borrador-ASEN$";
let child,exit,screen="";
const events=[];
try{
 mkdirSync(project);mkdirSync(home,{mode:0o700});
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
  PI_CODING_AGENT_DIR:join(home,"pi"),ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",
  GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(home,"gitconfig")};
 const git=(...args)=>execFileSync("git",["--no-optional-locks","-C",project,...args],{env,encoding:"utf8",timeout:10_000}).trim();
 git("init","-q");writeFileSync(file,"línea original\n");git("add","seguimiento.txt");
 git("-c","user.name=ASEN Test","-c","user.email=asen@example.invalid","commit","-qm","fixture");
 writeFileSync(file,source);
 const baseline={commit:git("rev-parse","HEAD"),status:git("status","--porcelain=v1"),patch:git("diff","--binary")};
 assert.match(baseline.status,/^M\s+seguimiento\.txt$/u);
 assert.ok(baseline.patch.includes("+segunda línea de prueba"));

 // El test observa el editor público de Pi; toda edición y navegación se envía por la PTY.
 writeFileSync(probe,[
  'import {existsSync,writeFileSync} from "node:fs";',
  'export default function(pi){',
  ' let calls=0,timer;',
  ' function deny(){calls++;throw Error("La prueba de Nocturno no admite modelos");}',
  ' pi.on("before_agent_start",deny);pi.on("before_provider_request",deny);',
  ' pi.on("session_start",(_event,ctx)=>{',
  '  let previous;',
  '  timer=setInterval(()=>{',
  '   if(existsSync('+JSON.stringify(shutdown)+')){clearInterval(timer);ctx.shutdown();return;}',
  '   const current=ctx.ui.getEditorText();',
  '   if(current!==previous){previous=current;writeFileSync('+JSON.stringify(snapshot)+',JSON.stringify(current));}',
  '  },60);',
  '  writeFileSync('+JSON.stringify(ready)+',"ready");',
  ' });',
  ' pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync('+JSON.stringify(receipt)+',String(calls));});',
  '}'
 ].join("\n")+"\n");
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[binary,"--no-extensions","--extension",extension,"--extension",probe,
  "--no-skills","--no-builtin-tools","--provider","openai","--model","gpt-4o",
  ...(pi.version==="1.8.0"?["--tui-mode","regular"]:[])],
  {cwd:project,env,cols:120,rows:36,name:"xterm-256color"});
 child.onData(chunk=>{screen+=chunk;});
 child.onExit(value=>{exit=value;});

 const wait=async(test,label,deadline=10_000)=>{
  const until=Date.now()+deadline;
  while(Date.now()<until){if(test())return;if(exit)break;await delay(60);}
  assert.fail(label+(exit?" (Pi salió: "+JSON.stringify(exit)+")":""));
 };
 const draft=async expectedText=>wait(()=>{
  try{return JSON.parse(readFileSync(snapshot,"utf8"))===expectedText;}catch{return false;}
 },"El editor no recuperó el texto y posición esperados: "+expectedText);
 const strip=text=>text.replace(/\x1b\][^\x07]*\x07/gu,"").replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu,"");
 const command=async(key,marker)=>{
  const start=screen.length;
  child.write(key);
  await wait(()=>strip(screen.slice(start)).includes(marker),"No apareció en la terminal: "+marker);
 };
 await wait(()=>existsSync(ready),"Pi no llegó a session_start",20_000);
 await delay(500);
 child.write(beforeDraft);
 await draft(beforeDraft);
 child.write("\x1b[D");
 await delay(160);
 await command("\x1bw","Panel · TODOS");events.push("panel-desde-chat");
 child.write("\x1b");await delay(300);child.write("1");
 await draft("borrador-ASEN1$");events.push("escape-devuelve-editor-y-cursor");

 await command("\x1bw","Panel · TODOS");
 for(const section of ["JOBS","AGENTS","CHANGES"])await command("\t","Panel · "+section);
 await command("\r","ASEN changed files (read-only)");events.push("selector-de-cambios-solo-lectura");
 await command("\r","Read-only diff against HEAD; no editor or commit is opened");events.push("diff-solo-lectura");
 child.write("2");await draft("borrador-ASEN12$");events.push("diff-devuelve-editor-y-cursor");
 await requestGracefulPtyExit({child,shutdownFile:shutdown});
 assert.equal(readFileSync(receipt,"utf8"),"0");
 assert.equal(readFileSync(file,"utf8"),source);
 assert.deepEqual({commit:git("rev-parse","HEAD"),status:git("status","--porcelain=v1"),patch:git("diff","--binary")},baseline);
 // Un anfitrión externo puede contener otro paquete. Sólo el consumidor
 // que verifica su artefacto exacto puede atribuirle el SHA del candidato.
 console.log(JSON.stringify({result:"PASS",head:host?null:checkoutHead,checkoutHead,
  pi:pi.version,platform:process.platform,events,modelCalls:0}));
}catch(error){
 console.error("Nocturno Chat → Panel → Cambios",events,screen.replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu," ").match(/.{0,30}(?:Git diff|read-only|CHANGES|could not).{0,70}/giu)?.slice(-22));
 throw error;
}finally{
 if(child&&!exit)try{child.kill();}catch{/* Limpieza de un fallo, nunca PASS. */}
 rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:120});
}

// Igual que en la matriz PTY: cerrar el controlador sólo después de validar
// el cierre natural del hijo. ConPTY puede retener manejadores del controlador.
await Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve))));
process.exit(0);
