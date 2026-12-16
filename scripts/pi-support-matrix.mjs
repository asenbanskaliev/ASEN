import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {existsSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {cleanupMatrixWorkspace} from "./pi-matrix-cleanup.mjs";
import {prepareLockedPiMatrixHost} from "./pi-matrix-install-lock.mjs";

const piPackageName="@earendil-works/pi-coding-agent";
const piInstallTimeoutMs=600_000;
const packageMetadata=()=>JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));

function compareVersions(left,right){
 const a=left.split(".").map(Number),b=right.split(".").map(Number);
 for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]-b[i];
 return 0;
}

export function piVersionAnchors(metadata=packageMetadata(),additionalVersions=[]){
 assert.ok(Array.isArray(additionalVersions)&&additionalVersions.length<=2,
  "Supplemental Pi versions must be bounded");
 const peerRange=metadata?.peerDependencies?.[piPackageName];
 const developmentRange=metadata?.devDependencies?.[piPackageName];
 const peerMatch=typeof peerRange==="string"&&/^>=(\d+\.\d+\.\d+)$/.exec(peerRange);
 const developmentMatch=typeof developmentRange==="string"&&/^\^(\d+\.\d+\.\d+)$/.exec(developmentRange);
 assert.ok(peerMatch,"Pi peer dependency must use an exact minimum without an upper bound");
 assert.ok(developmentMatch,"Pi development dependency must use a caret-pinned exact version");
 const minimum=peerMatch[1],development=developmentMatch[1];
 assert.ok(compareVersions(development,minimum)>=0,
  "Pi development version must be at or above the declared peer dependency floor");
 const valid=additionalVersions.map(version=>{
  assert.ok(typeof version==="string"&&/^\d+\.\d+\.\d+$/.test(version),
   "Supplemental Pi version must be exact");
  assert.ok(compareVersions(version,minimum)>=0,"Supplemental Pi version is below peer floor");
  return version;
 });
 return [...new Set([minimum,development,...valid])];
}

// Mantener la opción singular histórica y aceptar una lista acotada explícita.
export function supplementalPiVersions(env=process.env){
 const single=env.ASEN_PI_MATRIX_EXTRA_VERSION,multiple=env.ASEN_PI_MATRIX_EXTRA_VERSIONS;
 assert.ok(single===undefined||multiple===undefined,"No combinar las opciones de versiones adicionales de Pi");
 const raw=multiple??single;
 if(raw===undefined)return [];
 assert.ok(typeof raw==="string"&&raw.length>0,"Versiones adicionales de Pi vacías");
 const versions=multiple===undefined?[raw]:raw.split(",");
 piVersionAnchors(packageMetadata(),versions); // mismo límite y validación exacta
 assert.equal(new Set(versions).size,versions.length,"Versiones adicionales de Pi duplicadas");
 return versions;
}

// Ensayo de referencia separado: ni sustituye ni repite las celdas del cierre.
export function matrixReferenceVersion(env=process.env){
 const version=env.ASEN_PI_MATRIX_REFERENCE_VERSION;
 if(version===undefined)return undefined;
 assert.equal(version,"1.8.0","La prueba de referencia exige Pi 1.8.0 exacto");
 assert.ok(env.ASEN_PI_MATRIX_EXTRA_VERSION===undefined&&env.ASEN_PI_MATRIX_EXTRA_VERSIONS===undefined,
  "No combinar la referencia con ensayos adicionales");
 return version;
}

export function planPiSupportMatrix(metadata,additionalVersions=[]){
 const versions=piVersionAnchors(metadata,additionalVersions);
 return ["linux","win32","darwin"].flatMap(platform=>versions.flatMap(version=>
  ["tui","rpc","json","print"].map(mode=>({platform,version,mode,id:`${platform}-${version}-${mode}`}))));
}

// Solo se conserva evidencia acotada del estado RPC, no el estado completo,
// rutas, modelos, credenciales ni contenido del anfitrión.
export function observeMatrixRpcReply(records,id="matrix-state",trailingOutput=""){
 const matches=records.filter(value=>value&&typeof value==="object"&&!Array.isArray(value)&&value.type==="response"&&value.id===id);
 const reply=matches.length===1?matches[0]:undefined;
 const state=reply?.data;
 return {responseCount:matches.length,correlated:trailingOutput.trim()===""&&reply?.command==="get_state"&&reply.success===true&&
  state!==null&&typeof state==="object"&&!Array.isArray(state)&&
  typeof state.sessionId==="string"&&state.sessionId.length>0&&state.sessionId.length<=1024&&
  state.isStreaming===false&&state.isCompacting===false&&state.pendingMessageCount===0};
}
export function validateCellObservation(cell,result){
 assert.equal(result.mode,cell.mode);
 assert.equal(typeof result.hasUI,"boolean");
 assert.ok(result.commands.includes("asen"),"primary command must be registered");
 assert.ok(result.tools.includes("asen_ask_choice"),"primary tool must be registered");
 assert.ok(result.tools.includes("ask_user_choice"),"canonical choice alias must be registered");
 assert.ok(result.tools.includes("ask_user_question"),"canonical question alias must be registered");
 assert.equal(result.modelCalls,0);
 assert.equal(result.shutdownObserved,true,"host must deliver session shutdown");
 assert.equal(result.exitCode,0);
 assert.equal(result.signal,null);
 assert.equal(result.timedOut,false,"forced shutdown is not natural exit");
 if(cell.mode==="tui")assert.equal(result.keyboardCommandObserved,true,"real Pi TUI must run the keyboard-submitted ASEN changes command");
 if(cell.mode==="rpc"){
  assert.equal(result.rpc?.responseCount,1,"Pi RPC debe responder exactamente una vez a la petición");
  assert.equal(result.rpc?.correlated,true,"Pi RPC debe confirmar get_state de la sesión en reposo");
 }
}

export function buildMatrixProbe({observation,ready,ack,primary}){
 return `import {writeFileSync,readFileSync} from 'node:fs';
 export default function(pi){
  let modelCalls=0;
  const themeFile=${JSON.stringify(observation+".theme")};
  const emptyTheme={themeAtStart:null,themeAfterNew:null};
  const readTheme=()=>{
   try{return JSON.parse(readFileSync(themeFile,"utf8"));}
   catch(error){if(error?.code==="ENOENT")return undefined;throw error;}
  };
  pi.on('before_agent_start',()=>{modelCalls++;throw Error('Matrix forbids model calls');});
  const observe=(ctx,shutdownObserved)=>{
   writeFileSync(${JSON.stringify(observation)},JSON.stringify({mode:ctx.mode,hasUI:ctx.hasUI,
    commands:pi.getCommands().filter(c=>c.source==='extension'&&c.sourceInfo.path===${JSON.stringify(primary)}).map(c=>c.name),
    tools:pi.getAllTools().filter(c=>c.sourceInfo.path===${JSON.stringify(primary)}).map(c=>c.name),modelCalls,shutdownObserved,...(readTheme()??emptyTheme)}));
  };
  pi.on('session_shutdown',(_event,ctx)=>observe(ctx,true));
  pi.on('session_start',(event,ctx)=>{
   if(ctx.mode==='tui'){
    const theme=ctx.ui.theme?.name??null;
    // Pi vuelve a cargar la extensión en /new; el testigo de arranque
    // pertenece al proceso observado, no a una instancia de la sonda.
    const seen=readTheme();
    if(event?.reason==='new')writeFileSync(themeFile,JSON.stringify({...(seen??emptyTheme),themeAfterNew:theme}));
    else if(!seen)writeFileSync(themeFile,JSON.stringify({...emptyTheme,themeAtStart:theme}));
   }
   observe(ctx,false);
   if(ctx.mode==='tui'){
    writeFileSync(${JSON.stringify(ready)},"ready");
    const pulse=setInterval(()=>{
     try{if(readFileSync(${JSON.stringify(ack)},"utf8")==="ack"){clearInterval(pulse);clearTimeout(safety);ctx.shutdown();}}catch{}
    },80);
    const safety=setTimeout(()=>{clearInterval(pulse);ctx.shutdown();},15000);
   }
  });
 }`;
}

/** La matriz vincula el paquete externo al SHA antes de invocar la PTY. */
export function bindPackagedPtyReceipt(receipt,{candidate,version,platform,input,slug,artifactSha256}){
 if(slug==="nocturno-chat-panel-changes"){
  assert.equal(receipt.checkoutHead,candidate,"El recorrido debe verificar el checkout que lo ejecuta");
  assert.equal(receipt.head,null,"El recorrido autónomo no atribuye un paquete externo al checkout");
 }else assert.equal(receipt.head,candidate);
 assert.equal(receipt.pi,version);
 assert.equal(receipt.platform,platform);
 assert.equal(receipt.result,"PASS");
 assert.equal(receipt.modelCalls,0);
 if(input)assert.equal(receipt.input,input);
 if(slug==="nocturno-settings-page")assert.deepEqual(receipt.events,[
  "ajustes-a-pantalla-completa-105","teclado-clic-cancelar-y-guardar-58",
  "diagnostico-local-solo-lectura-raton-58-y-42",
  "estilo-explica-opciones-y-cancela","permisos-desde-ajustes-cancela-a-42-sin-escrituras",
  "permisos-oculto-a-32-vuelve-a-cancelar",
  "datos-privados-no-salen-del-almacen",
  "retirar-cabecera-devuelve-pie-propio","retirar-cabecera-preserva-pie-ajeno",
 ]);
 if(slug==="nocturno-skills"){
  assert.deepEqual(receipt.scenarios,["manual-duplicada-y-catalogo","catalogo-no-insertable-y-escape",
   "borrador-sin-enviar","raton-y-58x15","auditoria-incremental"]);
  assert.equal(receipt.persistedChanges,0);
 }
 if(slug==="nocturno-changes-page")assert.deepEqual(receipt.events,[
  "misma-ruta-en-worktrees-separados","clic-ancho-una-vista","bloques-y-numeros-alternables-sin-escrituras",
  "raiz-y-archivo-largo-visibles-a-42","teclado-estrecho-devuelve-borrador-y-cursor",
 ]);
 if(slug==="nocturno-history"){
  assert.deepEqual(receipt.dimensions,{cols:110,rows:32});
  assert.deepEqual(receipt.commands,["Datos > buscar > vista previa > recuperar"]);
  assert.equal(receipt.keyboardAndMouse,true);
  assert.equal(receipt.gitUnchanged,true);
  assert.equal(receipt.persistenceUnchanged,true);
 }
 if(slug==="nocturno-command-queries"){
  assert.deepEqual(receipt.commands,[
   "/asen-help asen-status","/asen-help zz-no-existe","/asen-commands asen-help","/asen-status","/asen-doctor",
   "/asen-todos","/asen-todos history","/asen-continue","/asen-banner","/asen-presentation status","/asen-telemetry",
   "/asen","/asen-mode status","/asen-language show","/asen-yolo status","/asen-usage telemetry preview",
   "/asen-stats --by-day","/asen-flow-metrics","/asen-worktrees","/asen-worktrees review","/asen-changes","/asen-agent-inspect agente-que-no-existe",
   "/asen-agent-follow diario-prueba","/asen-agent-follow diario-prueba","/asen-job-inspect trabajo-que-no-existe","/asen-research-probe","/asen-palette",
  ]);
  assert.equal(receipt.diaryVisits,2);
  assert.equal(receipt.paletteFullscreen,true);
  assert.equal(receipt.paletteDispatches,0);
  assert.equal(receipt.gitUnchanged,true);
  assert.equal(receipt.persistenceUnchanged,true);
 }
 return {...receipt,head:candidate,artifactSha256};
}

async function runCell(cell,cli,packageRoot,root){
 const work=join(root,cell.id);mkdirSync(work);
 const observation=join(work,"observation.json"),probe=join(work,"probe.ts"),ready=join(work,"tui-ready"),ack=join(work,"tui-ack");
 const primary=join(packageRoot,"extensions","asen.ts");
 writeFileSync(probe,buildMatrixProbe({observation,ready,ack,primary}));
 const args=[cli,"--no-extensions","--extension",primary,"--extension",probe,
  "--no-skills","--no-builtin-tools","--provider","openai","--model","gpt-4o"];
 if(cell.mode==="print")args.push("--print");
 else if(cell.mode!=="tui")args.push("--mode",cell.mode);
 const env={...createPiVerifierEnvironment(process.env),HOME:work,USERPROFILE:work,
  PI_CODING_AGENT_DIR:join(work,"agent"),ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color"};
 let log="",timedOut=false,exitCode,signal=null,keyboardAcknowledged=false;
 const checkWelcome=cell.mode==="tui"&&(cell.version==="1.6.0"||cell.version==="1.8.0");
 let welcomeObserved=false,welcomeBeforeNew=false,startupMarkObserved=false;
 let rpcReplies=[],rpcMalformed=false,rpcTrailingOutput="";
 if(cell.mode==="tui"){
  prepareDarwinPtyHelper();
  const pty=await import("node-pty");
  const child=pty.spawn(process.execPath,args,{cwd:work,env,cols:100,rows:30,name:"xterm-256color"});
  await new Promise((done,reject)=>{
   const timer=setTimeout(()=>{timedOut=true;child.kill();},60_000);
   const finalTimer=setTimeout(()=>reject(Error("PTY cleanup unconfirmed")),65_000);
   let sent=false,newRequested=false;
   const sendKeyboard=setInterval(()=>{
    if(!sent&&existsSync(ready)){
     sent=true;
     setTimeout(()=>{try{newRequested=checkWelcome;child.write(checkWelcome?"/new\r":"/asen-changes\r");}catch{/* Natural-exit and keyboard admission still fail. */}},1500);
    }
   },100);
   child.onData(data=>{
    log=(log+data).slice(-1_000_000);
    if(checkWelcome&&!newRequested&&log.includes("¿Qué quieres hacer?"))welcomeBeforeNew=true;
    if(checkWelcome&&!newRequested&&log.includes("PI Shell"))startupMarkObserved=true;
    if(checkWelcome&&newRequested&&!welcomeBeforeNew&&!welcomeObserved&&log.includes("¿Qué quieres hacer?")){
     welcomeObserved=true;
     setTimeout(()=>{try{child.write("/asen-changes\r");}catch{/* La salida natural y el comando siguen siendo obligatorios. */}},100);
    }
    if(!keyboardAcknowledged&&log.includes("Current Git state")&&log.includes("Session-attributed changes:")){
     keyboardAcknowledged=true;writeFileSync(ack,"ack");
    }
   });
   child.onExit(result=>{clearTimeout(timer);clearTimeout(finalTimer);clearInterval(sendKeyboard);exitCode=result.exitCode;signal=result.signal?String(result.signal):null;done();});
  });
 }else{
  const child=spawn(process.execPath,args,{cwd:work,env,stdio:["pipe","pipe","pipe"]});
  await new Promise((done,reject)=>{
   const timer=setTimeout(()=>{timedOut=true;child.kill();},60_000);
   const finalTimer=setTimeout(()=>{child.kill("SIGKILL");reject(Error("Process cleanup unconfirmed"));},65_000);
   let rpcBuffer="",rpcInputClosed=false;
   child.stdout.setEncoding("utf8");
   child.stdout.on("data",data=>{
    log=(log+data).slice(-1_000_000);
    if(cell.mode!=="rpc"||rpcMalformed)return;
    rpcBuffer+=data;
    let end;
    while((end=rpcBuffer.indexOf("\n"))>=0){
     const line=rpcBuffer.slice(0,end);rpcBuffer=rpcBuffer.slice(end+1);
     if(!line.trim())continue;
     if(line.length>1_000_000){rpcMalformed=true;child.kill();return;}
     let record;try{record=JSON.parse(line);}catch{rpcMalformed=true;child.kill();return;}
     if(record?.type==="response"&&record.id==="matrix-state"){
      if(rpcReplies.length>=2){rpcMalformed=true;child.kill();return;}
      rpcReplies.push(record);
      // Mantener vivo el proceso hasta recibir la respuesta; cerrar stdin
      // solo después de observarla para no confundir salida con respuesta.
      if(!rpcInputClosed){rpcInputClosed=true;child.stdin.end();}
     }
     if(record?.type==="agent_start"){rpcMalformed=true;child.kill();return;}
    }
    if(rpcBuffer.length>1_000_000){rpcMalformed=true;child.kill();}
   });
   child.stdin.on("error",()=>{rpcMalformed=true;child.kill();});
   child.stderr.on("data",data=>{log=(log+data).slice(-1_000_000);});
   child.on("error",error=>{clearTimeout(timer);clearTimeout(finalTimer);reject(error);});
   child.on("close",(code,stop)=>{clearTimeout(timer);clearTimeout(finalTimer);if(cell.mode==="rpc")rpcTrailingOutput=rpcBuffer;exitCode=code;signal=stop;done();});
   if(cell.mode==="rpc")child.stdin.write(JSON.stringify({type:"get_state",id:"matrix-state"})+"\n");
   else child.stdin.end();
  });
 }
 let observed;
 try{observed=JSON.parse(readFileSync(observation,"utf8"));}
 catch{observed={mode:null,hasUI:null,commands:[],tools:[],modelCalls:null};}
 assert.ok(!log.includes('"type":"agent_start"'),"host must not start an agent");
 return {...observed,...(cell.mode==="tui"?{keyboardCommandObserved:keyboardAcknowledged,...(checkWelcome?{welcomeObserved,welcomeBeforeNew,startupMarkObserved}:{})}:{}),...(cell.mode==="rpc"?{rpc:rpcMalformed?{responseCount:rpcReplies.length,correlated:false}:observeMatrixRpcReply(rpcReplies,"matrix-state",rpcTrailingOutput)}:{}),exitCode,signal,timedOut,logSha256:createHash("sha256").update(log).digest("hex"),log};
}

/** Completar diagnósticos independientes nunca admite una matriz parcial. */
export function assertPiSupportResult(results,expected,ptyFailures){
 assert.equal(results.length,expected,"Faltan celdas reales de compatibilidad");
 const failures=[...results.filter(row=>row.result!=="PASS").map(row=>row.id),...ptyFailures];
 assert.deepEqual(failures,[],"Fallaron celdas reales o recorridos PTY; consultar sus recibos");
}
export async function main({tarball=process.argv[2],output=process.argv[3],candidate=process.env.ASEN_EXPECTED_SHA}={}){
 assert.match(candidate??"",/^[a-f0-9]{40}$/);
 // La versión adicional solo se prueba cuando una ejecución concreta la solicita.
 // No sustituye el Pi principal ni se usan proveedores o modelos.
 const reference=matrixReferenceVersion();
 const additionalVersions=reference?[reference]:supplementalPiVersions();
 const versions=reference?[reference]:piVersionAnchors(packageMetadata(),additionalVersions);
 assert.equal(execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),candidate);
 execFileSync("git",["diff","--exit-code","HEAD"],{stdio:"pipe"});
 assert.ok(tarball&&output,"Usage: pi-support-matrix.mjs <tarball> <output-directory>");
 const out=resolve(output);
 const artifactSha256=createHash("sha256").update(readFileSync(resolve(tarball))).digest("hex");
 const baseline=JSON.parse(readFileSync(new URL("../registry/parity/ecosystem-sources-v1.json",import.meta.url),"utf8"));
 const results=[],ptyFailures=[];
 const npmCli=process.env.npm_execpath;
 assert.ok(npmCli,"Run through npm run verify:pi-matrix");
 mkdirSync(out,{recursive:true});
 const root=mkdtempSync(join(tmpdir(),"asen-pi-matrix-"));
 try{
  const packed=JSON.parse(execFileSync(process.execPath,[npmCli,"pack","--json","--pack-destination",root],{encoding:"utf8",timeout:90_000}));
  const artifact=join(root,packed[0].filename);
  const expected=createHash("sha256").update(readFileSync(artifact)).digest("hex");
  assert.equal(artifactSha256,expected,"Tarball must match the clean exact candidate checkout");
  for(const version of versions){
   const host=join(root,version);mkdirSync(host);
   const locked=prepareLockedPiMatrixHost(host,artifact,packageMetadata(),version);
   assert.ok(!reference||locked,"La referencia Pi requiere un lock exacto");
   if(!locked)writeFileSync(join(host,"package.json"),'{"private":true}');
   const install=locked?["ci","--ignore-scripts","--no-audit","--no-fund"]:
    ["install","--no-audit","--no-fund","--package-lock=false",artifact,`@earendil-works/pi-coding-agent@${version}`];
   execFileSync(process.execPath,[npmCli,...install],{cwd:host,stdio:"inherit",timeout:piInstallTimeoutMs});
   const peer=join(host,"node_modules","@earendil-works","pi-coding-agent");
   const metadata=JSON.parse(readFileSync(join(peer,"package.json"),"utf8"));assert.equal(metadata.version,version);
   const cli=join(peer,typeof metadata.bin==="string"?metadata.bin:metadata.bin.pi);
   for(const cell of planPiSupportMatrix(packageMetadata(),additionalVersions).filter(c=>c.platform===process.platform&&c.version===version)){
    let record={...cell,candidate,sourceCommit:baseline.commit,artifactSha256,result:"FAIL"};
    try{const observation=await runCell(cell,cli,join(host,"node_modules","asen"),root);
     writeFileSync(join(out,`${cell.id}.log`),observation.log);delete observation.log;
     record={...record,observation};validateCellObservation(cell,observation);
     if(cell.mode==="tui"&&(version==="1.6.0"||version==="1.8.0")){
      assert.equal(observation.welcomeBeforeNew,false,"El arranque ambiguo no debe mostrar una bienvenida de sesión nueva");
      assert.equal(observation.welcomeObserved,true,"La bienvenida de una sesión nueva debe aparecer tras /new");
     }
     if(reference&&cell.mode==="tui"){
      assert.equal(observation.themeAtStart,"ASEN-Nocturno","Pi debe cargar el tema ASEN por defecto en el anfitrión limpio");
      if(reference==="1.8.0")assert.equal(observation.startupMarkObserved,true,"El arranque limpio debe dibujar la firma ASEN");
     }
     record.result="PASS";
    }catch(error){record.error=String(error);}
    writeFileSync(join(out,`${cell.id}.json`),JSON.stringify(record,null,2)+"\n");results.push(record);
    console.log(`${cell.id}: ${record.result}`);
   }
   if(reference==="1.8.0"){
    // Validar el recorrido real contra el paquete y el Pi recién instalados
    // por el lock exacto, no contra las dependencias de desarrollo.
    for(const [name,slug,arg,input,mode] of [
     ["nocturno-chat-panel-cambios","nocturno-chat-panel-changes",version],
     ["nocturno-cambios-pagina","nocturno-changes-page"],
     ["nocturno-profiles-session-settings","nocturno-profiles-session-settings",version],
     ["nocturno-perfiles-editor","nocturno-profiles-session-settings",version,"keyboard-and-sgr-mouse","editor"],
     ["nocturno-panel-raton","nocturno-panel-profiles","mouse","mouse"],
     ["nocturno-panel-teclado","nocturno-panel-profiles","keyboard","keyboard"],
     ["nocturno-barra-superior","nocturno-command-bar","fullscreen","fullscreen"],
     ["nocturno-pie-en-panel","nocturno-footer-panel"],
     ["nocturno-ajustes-pagina","nocturno-settings-page"],
     ["nocturno-consultas-publicas","nocturno-command-queries"],
     ["nocturno-historial-pagina","nocturno-history"],
     ["nocturno-skills","nocturno-skills"]
    ]){
     const script=fileURLToPath(new URL("./"+slug+"-pty.mjs",import.meta.url));
     const receiptPath=join(out,name+".json");
     try{
      const raw=execFileSync(process.execPath,[script,host,...(arg===undefined?[]:[arg]),...(mode===undefined?[]:[mode])],{
       stdio:["ignore","pipe","inherit"],encoding:"utf8",timeout:100_000,
       env:{...process.env,ASEN_EXPECTED_SHA:candidate}
      });
      const receipt=JSON.parse(raw);
      const verified=bindPackagedPtyReceipt(receipt,{candidate,version,platform:process.platform,input,slug,artifactSha256});
      writeFileSync(receiptPath,JSON.stringify(verified,null,2)+"\n");
     }catch(error){
      writeFileSync(receiptPath,JSON.stringify({
       result:"FAIL",head:candidate,pi:version,platform:process.platform,artifactSha256,error:String(error)
      },null,2)+"\n");
      ptyFailures.push(name);
      console.error("Fallo PTY:",name,String(error));
     }
    }
    if(process.platform==="linux"){
     const name="nocturno-instalacion-npm";
     const receiptPath=join(out,name+".json");
     try{
      const script=fileURLToPath(new URL("./nocturno-npm-install-smoke.mjs",import.meta.url));
      const raw=execFileSync(process.execPath,[script,artifact,peer],{
       stdio:["ignore","pipe","inherit"],encoding:"utf8",timeout:100_000,
      });
      const receipt=JSON.parse(raw);
      assert.equal(receipt.artifactSha256,artifactSha256);
      assert.equal(receipt.pi,version);
      assert.equal(receipt.platform,process.platform);
      assert.equal(receipt.externalConnections,0);
      assert.equal(receipt.agentStartsObserved,0);
      for(const field of ["packageDiscovered","helpExecutedOverRpc","listBeforeAfter","remove",
       "commandAbsentAfterRemove","settingsPreserved","projectUnchanged","networkGuardControlPassed"])
       assert.equal(receipt[field],true,field);
      writeFileSync(receiptPath,JSON.stringify({...receipt,result:"PASS",head:candidate},null,2)+"\n");
     }catch(error){
      writeFileSync(receiptPath,JSON.stringify({
       result:"FAIL",head:candidate,pi:version,platform:process.platform,artifactSha256,error:String(error)
      },null,2)+"\n");
      ptyFailures.push(name);
      console.error("Fallo npm en Pi:",String(error));
     }
    }
    const themePath=join(out,"nocturno-tema-reapertura.json");
    try{
     const script=fileURLToPath(new URL("./nocturno-theme-rebind-pty.mjs",import.meta.url));
     const raw=execFileSync(process.execPath,[script,peer,join(host,"node_modules","asen")],{
      stdio:["ignore","pipe","inherit"],encoding:"utf8",timeout:110_000,
      env:{...process.env,ASEN_EXPECTED_SHA:candidate}
     });
     const scenarios=raw.trim().split(/\r?\n/u).map(line=>JSON.parse(line));
     assert.deepEqual(scenarios.map(row=>row.scen),["implícito","Sistema explícito","--use-theme"]);
     assert.equal(scenarios[0]?.reviewFullscreenAndFocusRestored,true);
     assert.equal(scenarios[0]?.welcomeHeightReflows,true);
     assert.equal(scenarios[0]?.planAndActivityFullscreen,true);
     for(const scenario of scenarios){
      assert.equal(scenario.head,candidate);
      assert.equal(scenario.pi,version);
      assert.equal(scenario.modelCalls,0);
      assert.equal(scenario.result,"PASS");
     }
     writeFileSync(themePath,JSON.stringify({result:"PASS",head:candidate,pi:version,platform:process.platform,artifactSha256,scenarios},null,2)+"\n");
    }catch(error){
     writeFileSync(themePath,JSON.stringify({result:"FAIL",head:candidate,pi:version,platform:process.platform,artifactSha256,error:String(error)},null,2)+"\n");
     ptyFailures.push("nocturno-tema-reapertura");
     console.error("Fallo PTY: reapertura del tema",String(error));
    }
   }
  }
 }finally{
  console.log("MATRIX_CLEANUP_STARTED");cleanupMatrixWorkspace(root);console.log("MATRIX_CLEANUP_COMPLETED");
 }
 assertPiSupportResult(results,versions.length*4,ptyFailures);
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 let exitCode=0;
 try{await main();console.log("MATRIX_CONTROLLER_COMPLETED");}catch(error){console.error(error);exitCode=1;}
 await Promise.all([process.stdout,process.stderr].map(stream=>new Promise(resolve=>stream.write("",resolve))));
 // This is the verifier controller. Each real Pi child must already have passed natural-exit admission.
 process.exit(exitCode);
}
