import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {createPtyScreen} from "./pi-pty-screen-cells.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {requestGracefulPtyExit} from "./t10-pty-shutdown.mjs";

const host=process.argv[2];assert.ok(host,"Uso: nocturno-skills-pty.mjs <anfitrión instalado>");
const modules=join(resolve(host),"node_modules"),piRoot=join(modules,"@earendil-works","pi-coding-agent");
const asen=join(modules,"asen"),pi=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.version,"1.8.0");
const head=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8",timeout:10000}).trim();
if(process.env.ASEN_EXPECTED_SHA)assert.equal(head,process.env.ASEN_EXPECTED_SHA);

const targetPaths=["extensions/asen.ts","src/runtime/ui/nocturno-skills-page.ts","src/skills/discovery.ts","src/skills/generated-registry.ts","src/skills/incremental-audit.ts"];
for(const relative of targetPaths)assert.deepEqual(readFileSync(join(asen,relative)),readFileSync(relative),"El paquete no contiene el corte: "+relative);
// La API nativa resuelve el alias /var de macOS y nombres DOS 8.3 como RUNNER~1 en Windows.
// Pi recibe la misma raíz física que observa el escáner asíncrono de ASEN.
const root=realpathSync.native(mkdtempSync(join(tmpdir(),"asen-pty-skills-"))),project=join(root,"repo"),home=join(root,"home"),piHome=join(home,"pi");
const ready=join(root,"ready"),receipt=join(root,"receipt"),shutdown=join(root,"shutdown"),probe=join(root,"probe.ts");
let child,exit,cols=120,rows=28,frame=createPtyScreen(cols,rows),exitCode=1,phase="preparación";
// ConPTY puede bloquear el cierre nativo o dejar un trabajador reteniendo el bucle.
// Solo terminamos por PID nuestro Pi efímero cuando el ensayo ya ha fallado.
const stopOwnedChild=()=>{if(child&&!exit)try{process.kill(child.pid,"SIGKILL");}catch{/* Sólo el fixture. */}};
const scenarios=[];
const bytes=file=>createHash("sha256").update(readFileSync(file)).digest("hex");
try{
 mkdirSync(project);mkdirSync(piHome,{recursive:true});
 writeFileSync(join(piHome,"settings.json"),JSON.stringify({quietStartup:true}));
 const makeSkill=(prefix,name,body,manual=false)=>{
  const destination=join(prefix,name,"SKILL.md");mkdirSync(dirname(destination),{recursive:true});
  writeFileSync(destination,`---\nname: ${name}\ndescription: ${body}\n${manual?"disable-model-invocation: true\n":""}---\n${body}\n`);return destination;
 };
 const projectSkills=join(project,"skills");
 const shadow=makeSkill(projectSkills,"auditar-horarios","Variante del proyecto en catálogo");
 const user=realpathSync.native(makeSkill(join(home,".agents","skills"),"auditar-horarios","Variante del usuario activada en Pi",true));
 const catalog=makeSkill(projectSkills,"solo-catalogo","No cargada por Pi");
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,PI_CODING_AGENT_DIR:piHome,
  ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color",COLORTERM:"truecolor",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(home,"gitconfig")};
 const git=(...args)=>execFileSync("git",["--no-optional-locks","-C",project,...args],{env,encoding:"utf8",timeout:10000}).trim();
 git("init","-q","-b","ejemplo");git("add","skills");git("-c","user.name=ASEN","-c","user.email=demo@example.invalid","commit","-qm","Datos del ensayo");
 const originalHead=git("rev-parse","HEAD");
 writeFileSync(probe,`import {existsSync,writeFileSync} from "node:fs";
 export default function(pi){
  let turns=0,provider=0,timer;
  pi.on("before_agent_start",()=>{turns++;throw Error("No se permiten turnos");});
  pi.on("before_provider_request",()=>{provider++;throw Error("No se permiten proveedores");});
  pi.on("session_start",(_e,ctx)=>{timer=setInterval(()=>{if(existsSync(${JSON.stringify(shutdown)})){clearInterval(timer);ctx.shutdown();}},60);writeFileSync(${JSON.stringify(ready)},"ready");});
  pi.on("session_shutdown",()=>{clearInterval(timer);writeFileSync(${JSON.stringify(receipt)},JSON.stringify({turns,provider}));});
 }`);
 prepareDarwinPtyHelper();
 const pty=await import("node-pty");
 child=pty.spawn(process.execPath,[join(piRoot,typeof pi.bin==="string"?pi.bin:pi.bin.pi),
  "--no-extensions","--extension",join(asen,"extensions","asen.ts"),"--extension",probe,
  "--no-skills","--skill",user,"--no-builtin-tools","--tui-mode","fullscreen","--provider","openai","--model","gpt-4o"],
  {cwd:project,env,cols,rows,name:"xterm-256color"});
 child.onData(chunk=>frame.feed(chunk));child.onExit(value=>{exit=value;});
 const wait=async(test,message,ms=8000)=>{const end=Date.now()+ms;while(Date.now()<end){if(test())return;if(exit)break;await delay(60);}assert.fail(message);};
 phase="arranque";
 await wait(()=>existsSync(ready)&&frame.find("› Mensaje"),"No inició Nocturno Pi 1.8",18000);
 phase="catálogo";
 child.write("/asen-skill-registry refresh\r");
 await wait(()=>frame.find("ASEN skill registry refreshed:"),"No se regeneró el catálogo sintético");
 const snapshot=[shadow,user,catalog,join(project,".asen","skill-registry.md"),join(project,".asen","skill-registry.cache.json"),join(piHome,"settings.json")];
 const before=snapshot.map(bytes);
 phase="ficha inicial";
 child.write("/asen-skill-registry browse auditar-horarios\r");
 await wait(()=>["Skills · Pi","Sólo manual","Duplicado"].every(s=>frame.find(s)),"No se observó skill manual y duplicado");
 assert.ok(!frame.find("› Mensaje"),"La página no ocultó el compositor");
 assert.ok(frame.find("Ruta Pi:")&&frame.find("Ruta catálogo:"));
 scenarios.push("manual-duplicada-y-catalogo");
 child.write("\x1b");await wait(()=>!frame.find("Skills · Pi")&&frame.find("› Mensaje"),"Esc no recuperó el editor");
 phase="integraciones";
 child.write("/asen-integrations skills\r");await wait(()=>frame.find("Skills · Pi"),"No abrió Skills desde Integraciones");
 child.write("solo-catalogo");await wait(()=>frame.find("Buscar › solo-catalogo")&&frame.find("Sin ruta Pi")&&frame.find("Sólo catálogo"),"No filtró por nombre");
 child.write("\r");await delay(200);assert.ok(frame.find("Buscar › solo-catalogo"),"Intro salió para una skill sin ruta Pi");
 child.write("\x1b");await wait(()=>!frame.find("Skills · Pi")&&frame.find("› Mensaje"),"Esc no recuperó el editor");
 scenarios.push("catalogo-no-insertable-y-escape");
 child.write("/asen-skill-registry browse auditar-horarios\r");await wait(()=>frame.find("Ruta Pi:"),"No abrió la ficha para preparar el borrador");
 child.write("\r");await wait(()=>!frame.find("Skills · Pi")&&frame.find("/skill:auditar-horarios"),"No quedó el comando en el borrador nativo");
 scenarios.push("borrador-sin-enviar");
 child.write("\x15");await wait(()=>!frame.find("/skill:auditar-horarios"),"No se limpió el borrador anterior");
 cols=58;rows=15;frame.resize(cols,rows);child.resize(cols,rows);
 child.write("/asen-skill-registry browse auditar-horarios\r");
 await wait(()=>frame.find("Sólo manual")&&frame.find("Ruta Pi:"),"No se adaptó biblioteca a 58×15");
 const at=frame.find("Sólo manual");assert.ok(at);
 child.write(`\x1b[<0;${at.x+1};${at.y}M`);await delay(80);
 child.write(`\x1b[<0;${at.x+1};${at.y}m`);
 await wait(()=>!frame.find("Skills · Pi")&&frame.find("/skill:auditar-horarios"),"El ratón no preparó el borrador");
 scenarios.push("raton-y-58x15");
 child.write("\x15");await wait(()=>!frame.find("/skill:auditar-horarios"),"No se limpió el borrador tras el ratón");
 cols=120;rows=28;frame.resize(cols,rows);child.resize(cols,rows);
 phase="auditoría incremental";
 const audit=async(marker)=>{
  const mark=frame.mark();child.write("/asen-skill-registry audit\r");
  await wait(()=>frame.find(marker,mark),"No aparecieron los resultados de la auditoría");
 };
 await audit("analizadas=2 · reutilizadas=0");
 await audit("analizadas=0 · reutilizadas=2");
 scenarios.push("auditoria-incremental");


 phase="verificación de persistencia";
 assert.deepEqual(snapshot.map(bytes),before);
 assert.equal(git("rev-parse","HEAD"),originalHead);
 assert.ok(git("status","--porcelain").split(/\r?\n/u).every(line=>!line||line==="?? .asen/"));
 phase="cierre nativo de Pi";
 await requestGracefulPtyExit({child:{onExit:fn=>child.onExit(fn),kill:stopOwnedChild},shutdownFile:shutdown});
 assert.deepEqual(JSON.parse(readFileSync(receipt,"utf8")),{turns:0,provider:0});
 exitCode=0;
}catch(error){console.error("Skills Nocturno:",phase,scenarios,frame.lines().filter(line=>line.trim()).slice(-28));console.error(error);}
finally{
 stopOwnedChild();
 try{
  const cleanup=await Promise.race([rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:120}).then(()=>true),
   delay(3500,false,{ref:false})]);
  if(!cleanup)throw Error("La limpieza excedió 3500 ms");
 }catch(error){exitCode=1;console.error("Falló la limpieza de Skills:",error);}
}
if(exitCode===0)console.log(JSON.stringify({result:"PASS",head,pi:pi.version,platform:process.platform,scenarios,modelCalls:0,persistedChanges:0}));
// No dejar que un trabajador de ConPTY retenga el verificador tras cerrar Pi.
await Promise.race([Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve)))),delay(1000)]);
process.exit(exitCode);
