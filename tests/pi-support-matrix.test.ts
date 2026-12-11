import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
// @ts-expect-error CI-only matrix planner.
import {planPiSupportMatrix,validateCellObservation,supplementalPiVersions,observeMatrixRpcReply,matrixReferenceVersion,buildMatrixProbe,bindPackagedPtyReceipt,assertPiSupportResult} from "../scripts/pi-support-matrix.mjs";

test("La matriz normal conserva Pi 1.2.0 y prueba la versión de desarrollo 1.6.0",()=>{
 const cells=planPiSupportMatrix();
 assert.equal(cells.length,24);
 assert.deepEqual([...new Set(cells.map((c:{version:string})=>c.version))],["1.2.0","1.6.0"]);
 assert.equal(new Set(cells.map((c:{id:string})=>c.id)).size,24);
 for(const platform of ["linux","win32","darwin"])assert.equal(cells.filter((c:{platform:string})=>c.platform===platform).length,8);
});

test("support matrix derives its floor and development witnesses from the uncapped package contract",()=>{
 const metadata={
  peerDependencies:{"@earendil-works/pi-coding-agent":">=1.2.0"},
  devDependencies:{"@earendil-works/pi-coding-agent":"^2.0.0"},
 };
 const cells=planPiSupportMatrix(metadata as any);
 assert.deepEqual([...new Set(cells.map((c:{version:string})=>c.version))],["1.2.0","2.0.0"]);
 assert.equal(cells.length,24);
});

test("support matrix deduplicates a peer floor that matches the development version",()=>{
 const metadata={
  peerDependencies:{"@earendil-works/pi-coding-agent":">=1.2.3"},
  devDependencies:{"@earendil-works/pi-coding-agent":"^1.2.3"},
 };
 const cells=planPiSupportMatrix(metadata as any);
 assert.equal(new Set(cells.map((c:{version:string})=>c.version)).size,1);
 assert.equal(cells.length,12);
 for(const platform of ["linux","win32","darwin"])assert.equal(cells.filter((c:{platform:string})=>c.platform===platform).length,4);
});

test("support matrix rejects malformed or below-floor Pi version contracts",()=>{
 const base={
  peerDependencies:{"@earendil-works/pi-coding-agent":">=1.2.0"},
  devDependencies:{"@earendil-works/pi-coding-agent":"^1.2.3"},
 };
 assert.throws(()=>planPiSupportMatrix({...base,peerDependencies:{"@earendil-works/pi-coding-agent":">=1.2"}}),/exact minimum/);
 assert.throws(()=>planPiSupportMatrix({...base,devDependencies:{"@earendil-works/pi-coding-agent":"^1.1.0"}}),/at or above the declared peer dependency floor/);
});

test("matrix admission rejects forced exit, model calls and missing host inventory",()=>{
 const cell=planPiSupportMatrix()[0];
 const valid={mode:cell.mode,hasUI:true,commands:["asen"],tools:["asen_ask_choice","ask_user_choice","ask_user_question"],modelCalls:0,shutdownObserved:true,exitCode:0,signal:null,timedOut:false,keyboardCommandObserved:true};
 assert.doesNotThrow(()=>validateCellObservation(cell,valid));
 for(const patch of [{mode:"unknown"},{commands:[]},{tools:[]},{tools:["asen_ask_choice"]},{modelCalls:1},{shutdownObserved:false},{exitCode:1},{signal:"SIGTERM"},{timedOut:true},{keyboardCommandObserved:false}])
  assert.throws(()=>validateCellObservation(cell,{...valid,...patch}));
});

test("Pi 1.5.2 se añade solo bajo petición y no reemplaza la línea base",()=>{
 const metadata={
  peerDependencies:{"@earendil-works/pi-coding-agent":">=1.2.0"},
  devDependencies:{"@earendil-works/pi-coding-agent":"^1.2.0"}
 };
 const normal=planPiSupportMatrix(metadata);
 const extended=planPiSupportMatrix(metadata,["1.5.2"]);
 assert.equal(normal.length,12);
 assert.equal(extended.length,24);
 assert.equal(extended.filter((cell:{version:string})=>cell.version==="1.5.2").length,12);
 assert.equal(new Set(extended.map((cell:{id:string})=>cell.id)).size,24);
});
test("La prueba de Pi adicional rechaza versiones ambiguas o inferiores",()=>{
 const metadata={
  peerDependencies:{"@earendil-works/pi-coding-agent":">=1.2.0"},
  devDependencies:{"@earendil-works/pi-coding-agent":"^1.2.0"}
 };
 for(const invalid of [["1.1.0"],["latest"],["1.5.x"],["1.5.2","1.5.3","1.5.4"]])
  assert.throws(()=>planPiSupportMatrix(metadata,invalid),/Supplemental Pi version/u);
});

test("G01 conserva Pi 1.2 y añade 1.5.2 y 1.6.0 en los tres sistemas y cuatro modos",()=>{
 const versions=supplementalPiVersions({ASEN_PI_MATRIX_EXTRA_VERSIONS:"1.5.2,1.6.0"});
 const cells=planPiSupportMatrix(undefined,versions);
 assert.deepEqual([...new Set(cells.map((cell:{version:string})=>cell.version))].sort(),["1.2.0","1.5.2","1.6.0"]);
 assert.equal(cells.length,36);
 assert.equal(new Set(cells.map((cell:{id:string})=>cell.id)).size,36);
 for(const platform of ["linux","win32","darwin"])for(const version of ["1.2.0","1.5.2","1.6.0"])
  assert.deepEqual(cells.filter((cell:{platform:string;version:string})=>cell.platform===platform&&cell.version===version).map((cell:{mode:string})=>cell.mode),["tui","rpc","json","print"]);
 assert.deepEqual(supplementalPiVersions({ASEN_PI_MATRIX_EXTRA_VERSION:"1.5.2"}),["1.5.2"]);
 assert.deepEqual(supplementalPiVersions({}),[]);
});
test("G01 rechaza solicitudes de versiones duplicadas, ambiguas o excesivas",()=>{
 for(const env of [{ASEN_PI_MATRIX_EXTRA_VERSIONS:""},{ASEN_PI_MATRIX_EXTRA_VERSIONS:"1.6.0,"},
  {ASEN_PI_MATRIX_EXTRA_VERSIONS:"1.6.0,1.6.0"},{ASEN_PI_MATRIX_EXTRA_VERSIONS:"1.5.2, 1.6.0"},
  {ASEN_PI_MATRIX_EXTRA_VERSIONS:"1.4.0,1.5.2,1.6.0"},{ASEN_PI_MATRIX_EXTRA_VERSION:"latest"},
  {ASEN_PI_MATRIX_EXTRA_VERSION:"1.5.2",ASEN_PI_MATRIX_EXTRA_VERSIONS:"1.6.0"}])
  assert.throws(()=>supplementalPiVersions(env));
});

test("G01 RPC exige una respuesta correlacionada de una sesión en reposo",()=>{
 const cell=planPiSupportMatrix().find((value:{mode:string})=>value.mode==="rpc");
 assert.ok(cell);
 const valid={mode:"rpc",hasUI:true,commands:["asen"],tools:["asen_ask_choice","ask_user_choice","ask_user_question"],modelCalls:0,shutdownObserved:true,exitCode:0,signal:null,timedOut:false};
 const reply={type:"response",id:"matrix-state",command:"get_state",success:true,data:{sessionId:"private-session",isStreaming:false,isCompacting:false,pendingMessageCount:0}};
 const observed=observeMatrixRpcReply([reply]);
 assert.deepEqual(observed,{responseCount:1,correlated:true});
 assert.deepEqual(observeMatrixRpcReply([reply],"matrix-state"," \r\t"),observed);
 assert.deepEqual(observeMatrixRpcReply([reply],"matrix-state",JSON.stringify(reply)),{responseCount:1,correlated:false});
 assert.deepEqual(observeMatrixRpcReply([reply],"matrix-state","{incompleto"),{responseCount:1,correlated:false});
 assert.doesNotThrow(()=>validateCellObservation(cell,{...valid,rpc:observed}));
 for(const records of [[],[reply,reply],[{...reply,id:"other"}],[{...reply,command:"prompt"}],[{...reply,success:false}],[{...reply,data:null}],
  [{...reply,data:{...reply.data,isStreaming:true}}],[{...reply,data:{...reply.data,isCompacting:true}}],[{...reply,data:{...reply.data,pendingMessageCount:1}}],
  [{...reply,data:{...reply.data,sessionId:""}}]]){
  assert.throws(()=>validateCellObservation(cell,{...valid,rpc:observeMatrixRpcReply(records)}));
 }
 assert.throws(()=>validateCellObservation(cell,valid));
});


test("la instalación de las anclas Pi reutiliza el grafo íntegro y liga el paquete ASEN",async()=>{
 const {readFileSync}=await import("node:fs");
 // @ts-expect-error Proyector JavaScript de infraestructura CI.
 const {projectPiMatrixHostLock}=await import("../scripts/pi-matrix-install-lock.mjs");
 const read=(name:string)=>JSON.parse(readFileSync(new URL(name,import.meta.url),"utf8"));
 const manifest=read("../package.json"),pi="@earendil-works/pi-coding-agent";
 const piPath="node_modules/"+pi,integrity="sha512-"+"A".repeat(86)+"==";
 for(const [version,file] of [
  ["1.2.0","../registry/parity/pi-matrix/pi-1.2.0.package-lock.json"],
  ["1.6.0","../package-lock.json"],
  ["1.8.0","../registry/parity/pi-matrix/pi-1.8.0.package-lock.json"]
 ] as const){
  const source=read(file);
  const {pkg,lock}=projectPiMatrixHostLock(source,manifest,version,integrity);
  assert.equal(pkg.dependencies[pi],version);
  assert.deepEqual(pkg.overrides,manifest.overrides);
  assert.equal(lock.packages["node_modules/asen"].integrity,integrity);
  assert.equal(lock.packages["node_modules/asen"].resolved,"file:asen-candidate.tgz");
  assert.equal(lock.packages[piPath].integrity,source.packages[piPath].integrity);
  assert.equal(lock.packages[piPath].dev,undefined);
  assert.equal(lock.packages["node_modules/@earendil-works/pi-codemode"].version,
   version==="1.2.0"?"1.5.0":version);
  assert.equal(lock.packages["node_modules/typescript"],undefined);
  assert.throws(()=>projectPiMatrixHostLock(source,manifest,"9.9.9",integrity),/versión Pi/u);
  source.packages[piPath].integrity="sin-fijar";
  assert.throws(()=>projectPiMatrixHostLock(source,manifest,version,integrity),/integridad/u);
 }
});

test("la referencia Pi 1.8.0 es exacta y no cambia la matriz de cierre",()=>{
 assert.equal(matrixReferenceVersion({}),undefined);
 assert.equal(matrixReferenceVersion({ASEN_PI_MATRIX_REFERENCE_VERSION:"1.8.0"}),"1.8.0");
 assert.throws(()=>matrixReferenceVersion({ASEN_PI_MATRIX_REFERENCE_VERSION:"1.8"}),/1\.8\.0 exacto/u);
 assert.throws(()=>matrixReferenceVersion({ASEN_PI_MATRIX_REFERENCE_VERSION:"1.8.0",ASEN_PI_MATRIX_EXTRA_VERSION:"1.6.0"}),/combinar/u);
 assert.equal(planPiSupportMatrix().some((c:{version:string})=>c.version==="1.8.0"),false);
});

test("una configuración de matriz inválida termina sin crear salida ni área de trabajo",async t=>{
 const {mkdtemp,readdir,rm}=await import("node:fs/promises");
 const {spawnSync}=await import("node:child_process");
 const {tmpdir}=await import("node:os");
 const {join}=await import("node:path");
 const {fileURLToPath}=await import("node:url");
 const root=await mkdtemp(join(tmpdir(),"asen-invalid-matrix-"));
 t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5}));
 const cli=fileURLToPath(new URL("../scripts/pi-support-matrix.mjs",import.meta.url));
 const result=spawnSync(process.execPath,[cli,"no-se-lee.tgz",join(root,"salida")],{
  cwd:root,env:{...process.env,TMPDIR:root,TEMP:root,TMP:root,ASEN_EXPECTED_SHA:"a".repeat(40),
   ASEN_PI_MATRIX_REFERENCE_VERSION:"1.8"},encoding:"utf8",timeout:10000
 });
 assert.ifError(result.error);
 assert.equal(result.status,1);
 assert.match(result.stderr,/1\.8\.0 exacto/u);
 assert.deepEqual(await readdir(root),[]);
});

test("el hash del lock coincide exactamente con los bytes que instala el anfitrión",async t=>{
 const {mkdtemp,readFile,rm,writeFile}=await import("node:fs/promises");
 const {createHash}=await import("node:crypto");
 const {tmpdir}=await import("node:os");
 const {join}=await import("node:path");
 // @ts-expect-error Preparador JavaScript de infraestructura CI.
 const {prepareLockedPiMatrixHost}=await import("../scripts/pi-matrix-install-lock.mjs");
 const root=await mkdtemp(join(tmpdir(),"asen-matrix-bytes-"));
 t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5}));
 const source=join(root,"entrada.tgz"),bytes=Buffer.from([0,31,255,1,128,65]);
 await writeFile(source,bytes);
 const manifest=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8"));
 assert.equal(prepareLockedPiMatrixHost(root,source,manifest,"1.8.0"),true);
 const copied=await readFile(join(root,"asen-candidate.tgz"));
 assert.deepEqual(copied,bytes);
 const lock=JSON.parse(await readFile(join(root,"package-lock.json"),"utf8"));
 assert.equal(lock.packages["node_modules/asen"].integrity,"sha512-"+createHash("sha512").update(copied).digest("base64"));
});

test("El recibo TUI conserva el primer tema incluso si /new lo corrige",async t=>{
 const root=await mkdtemp(join(tmpdir(),"asen-matrix-probe-"));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const file=join(root,"probe.mjs"),observation=join(root,"observation.json"),ack=join(root,"ack");
 await writeFile(file,buildMatrixProbe({observation,ready:join(root,"ready"),ack,primary:"main.ts"}));
 await writeFile(ack,"ack");
 const url=pathToFileURL(file).href;
 const install=async(instance:string)=>{
  const {default:probe}=await import(url+"?instance="+instance);
  const hooks=new Map<string,(event:unknown,ctx:unknown)=>void>();
  probe({on:(name:string,handler:(_event:unknown,_ctx:unknown)=>void)=>hooks.set(name,handler),
   getCommands:()=>[],getAllTools:()=>[]});
  return hooks;
 };
 // Pi reconstruye el anfitrión al cambiar de sesión. Instalar la sonda de
 // nuevo comprueba que la continuidad no depende de la clausura anterior.
 const firstHooks=await install("startup"),secondHooks=await install("new");
 let release!:()=>void;
 const shutdown=new Promise<void>(resolve=>{let count=0;release=()=>{if(++count===2)resolve();};});
 const first={mode:"tui",hasUI:true,ui:{theme:{}},shutdown:release};
 const next={...first,ui:{theme:{name:"ASEN-Nocturno"}}};
 firstHooks.get("session_start")!({reason:"startup"},first);
 secondHooks.get("session_start")!({reason:"new"},next);
 await shutdown;
 secondHooks.get("session_shutdown")!({},next);
 const received=JSON.parse(await readFile(observation,"utf8"));
 assert.equal(received.themeAtStart,null,"un tema desconocido al arrancar no se sustituye con /new");
 assert.equal(received.themeAfterNew,"ASEN-Nocturno");
 assert.equal(received.shutdownObserved,true);
});

test("El recibo autónomo no da un SHA al paquete externo; lo liga la matriz",()=>{
 const candidate="a".repeat(40),artifactSha256="b".repeat(64),version="1.8.0",platform="linux";
 const options={candidate,version,platform,artifactSha256,slug:"nocturno-chat-panel-changes"};
 const external={head:null,checkoutHead:candidate,pi:version,platform,result:"PASS",modelCalls:0};
 assert.deepEqual(bindPackagedPtyReceipt(external,options),{...external,head:candidate,artifactSha256});
 assert.throws(()=>bindPackagedPtyReceipt({...external,head:candidate},options),/paquete externo/u);
 assert.throws(()=>bindPackagedPtyReceipt({...external,checkoutHead:null},options),/verificar el checkout/u);
 assert.throws(()=>bindPackagedPtyReceipt({...external,modelCalls:1},options));
 const changes={...external,head:candidate,events:[
  "misma-ruta-en-worktrees-separados","clic-ancho-una-vista","bloques-y-numeros-alternables-sin-escrituras",
  "raiz-y-archivo-largo-visibles-a-42","teclado-estrecho-devuelve-borrador-y-cursor",
 ]};
 assert.deepEqual(bindPackagedPtyReceipt(changes,{...options,slug:"nocturno-changes-page"}),{...changes,artifactSha256});
 assert.throws(()=>bindPackagedPtyReceipt({...changes,events:changes.events.filter(s=>!s.includes("-a-42"))},
  {...options,slug:"nocturno-changes-page"}));
});

test("El recibo de consultas exige recorrido completo y ninguna mutación o activación",()=>{
 const candidate="a".repeat(40),artifactSha256="b".repeat(64),version="1.8.0",platform="linux";
 const options={candidate,version,platform,artifactSha256,slug:"nocturno-command-queries"};
 const commands=[
  "/asen-help asen-status","/asen-help zz-no-existe","/asen-commands asen-help","/asen-status","/asen-doctor",
  "/asen-todos","/asen-todos history","/asen-continue","/asen-banner","/asen-presentation status","/asen-telemetry",
  "/asen","/asen-mode status","/asen-language show","/asen-yolo status","/asen-usage telemetry preview",
  "/asen-stats --by-day","/asen-flow-metrics","/asen-worktrees","/asen-worktrees review","/asen-changes","/asen-agent-inspect agente-que-no-existe",
  "/asen-agent-follow diario-prueba","/asen-agent-follow diario-prueba","/asen-job-inspect trabajo-que-no-existe","/asen-research-probe","/asen-palette",
 ];
 const receipt={head:candidate,pi:version,platform,result:"PASS",commands,diaryVisits:2,modelCalls:0,paletteFullscreen:true,paletteDispatches:0,gitUnchanged:true,persistenceUnchanged:true};
 assert.deepEqual(bindPackagedPtyReceipt(receipt,options),{...receipt,artifactSha256});
 for(const partial of [{commands:commands.slice(1)},{commands:[...commands.slice(0,-2),commands.at(-1),commands.at(-1)]},{diaryVisits:1},{paletteFullscreen:false},{paletteDispatches:1},{gitUnchanged:false},{persistenceUnchanged:false}]){
  assert.throws(()=>bindPackagedPtyReceipt({...receipt,...partial},options));
 }
});


test("Historial de Pi requiere navegación real y borrador sin persistir",()=>{
 const candidate="a".repeat(40),artifactSha256="b".repeat(64),version="1.8.0",platform="linux";
 const options={candidate,version,platform,artifactSha256,slug:"nocturno-history"};
 const receipt={head:candidate,pi:version,platform,result:"PASS",dimensions:{cols:110,rows:32},
  commands:["Datos > buscar > vista previa > recuperar"],keyboardAndMouse:true,modelCalls:0,gitUnchanged:true,persistenceUnchanged:true};
 assert.deepEqual(bindPackagedPtyReceipt(receipt,options),{...receipt,artifactSha256});
 for(const partial of [{commands:[]},{keyboardAndMouse:false},{persistenceUnchanged:false},{modelCalls:1}])
  assert.throws(()=>bindPackagedPtyReceipt({...receipt,...partial},options));
});

test("La matriz no admite celdas ausentes ni fallos acumulados por recorrido",()=>{
 const cells=[{id:"pi-tui",result:"PASS"},{id:"pi-rpc",result:"PASS"}];
 assert.doesNotThrow(()=>assertPiSupportResult(cells,2,[]));
 assert.throws(()=>assertPiSupportResult(cells,3,[]),/Faltan celdas reales/u);
 assert.throws(()=>assertPiSupportResult([{id:"pi-tui",result:"FAIL"},cells[1]],2,["editar-perfil","habilidades"]),(error:any)=>{
  assert.deepEqual(error.actual,["pi-tui","editar-perfil","habilidades"]);return true;
 });
});

test("El recibo de Ajustes exige el diagnóstico de sólo lectura con ratón y dos tamaños",()=>{
 const candidate="a".repeat(40),artifactSha256="b".repeat(64),version="1.8.0",platform="linux";
 const options={candidate,version,platform,artifactSha256,slug:"nocturno-settings-page"};
 const events=[
  "ajustes-a-pantalla-completa-105","teclado-clic-cancelar-y-guardar-58",
  "diagnostico-local-solo-lectura-raton-58-y-42",
  "estilo-explica-opciones-y-cancela","permisos-desde-ajustes-cancela-a-42-sin-escrituras",
  "permisos-oculto-a-32-vuelve-a-cancelar","datos-privados-no-salen-del-almacen",
  "retirar-cabecera-devuelve-pie-propio","retirar-cabecera-preserva-pie-ajeno",
 ];
 const receipt={head:candidate,pi:version,platform,result:"PASS",modelCalls:0,events};
 assert.deepEqual(bindPackagedPtyReceipt(receipt,options),{...receipt,artifactSha256});
 for(let i=0;i<events.length;i++)
  assert.throws(()=>bindPackagedPtyReceipt({...receipt,events:events.filter((_,index)=>index!==i)},options),events[i]);
});

test("fuzz reproducible: RPC de Pi sólo admite una respuesta completa de la petición activa",()=>{
 const valid={type:"response",id:"matrix-state",command:"get_state",success:true,
  data:{sessionId:"sesión 🧭",isStreaming:false,isCompacting:false,pendingMessageCount:0}};
 const cases=[
  {name:"respuesta única",records:[valid],tail:"",expected:true},
  {name:"ACK no equivale a estado",records:[{...valid,command:"prompt"}],tail:"",expected:false},
  {name:"ID obsoleto",records:[{...valid,id:"intento-anterior"}],tail:"",expected:false},
  {name:"duplicada",records:[valid,valid],tail:"",expected:false},
  {name:"estado ocupado",records:[{...valid,data:{...valid.data,isStreaming:true}}],tail:"",expected:false},
  {name:"bytes sin cerrar",records:[valid],tail:'{"tipo":"incompleto"',expected:false},
 ] as const;
 let seed=0x6d7218aa;
 const next=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;};
 const noise=[null,0,"fin",[],{}, {type:"event",id:"matrix-state"},
  {type:"response",id:"otra-sesión",command:"get_state",success:true,data:valid.data}];
 for(let i=0;i<60;i++)for(const row of cases){
  const stream:unknown[]=[...row.records];
  for(let n=next()%12;n>0;n--)stream.splice(next()%(stream.length+1),0,noise[next()%noise.length]);
  const result=observeMatrixRpcReply(stream,"matrix-state",row.tail);
  assert.equal(result.correlated,row.expected,`semilla 0x6d7218aa, iteración ${i}: ${row.name}`);
 }
});
